# Stage 2: Auth, Companies and Roles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can create a company (sign-up), sign in, refresh with rotation, invite colleagues and change roles, and no request can read or change another company's rows.

**Architecture:** `@nestjs/authentication` issues 15-minute access JWTs and rotating refresh tokens kept as hashes in Postgres (Prisma store). A bearer provider loads the user on every request, so role and membership changes apply at once. Everything outside the auth module reaches tenant data through `TenantDb.for(tenantId)`, a Prisma query extension that adds `tenantId` to every read, write and create; composite `(tenantId, id)` foreign keys make cross-company references impossible in the database too. API only: staff screens start in stage 3.

**Tech Stack:** NestJS 12, `@nestjs/authentication` 1.x (TokenService, PasswordHasher, JwtBearerProvider, `@Public`, `@CurrentUser`), `@nestjs/throttler` 6.x, Prisma 7 (migrations), class-validator DTOs, Vitest + supertest against real Postgres.

**Spec:** `docs/superpowers/specs/2026-12-13-sitequote-design.md` (§3 roles, §6 data and security, §8 stage 2)

## Global Constraints

- One user belongs to one company. Another company's data is not visible by any path; touching another company's row answers **404**, never 403 (spec §6: "다른 회사 데이터에 접근하면 404").
- The request's company comes **only from the signed-in user** loaded from the DB, never from the body, query or token claims.
- Roles: `owner` (invite, change roles), `manager`, `estimator`. Stage 2 has only owner-only admin actions; the rest is any signed-in staff member.
- Passwords: strong hash via `PasswordHasher`. 10–128 characters.
- Refresh tokens, invitation tokens: stored only as hashes. A reused refresh token revokes its whole family.
- Sign-in attempts are rate limited.
- Sign-up (company creation) exists and is tested, but `SIGNUP_ENABLED` defaults to `false`; local `.env` sets it `true`.
- Audit log for admin actions: role change, invitation created, invitation cancelled.
- Emails are normalized (trim, NFC, lowercase) everywhere they are stored or looked up; email is unique across all companies.
- Integration tests run against `sitequote_test`, never the dev DB.
- All API routes under `/v1`; every route requires a signed-in user unless marked `@Public()` (health, sign-up, token, refresh, revoke, invitation accept).
- Commits: Conventional Commits, no Claude attribution lines.

## Review Focus

1. The same refresh token sent twice in parallel → exactly one 200; the other 401; afterwards the winner's new refresh token is also rejected (family revoked). — Task 4 test.
2. Email variants (`" Kim@Example.COM "` vs `kim@example.com`) → same account for sign-in, 409 on sign-up and on invite. — Tasks 3 and 5 tests.
3. A user whose role was lowered while holding a still-valid access token → the next owner-only request is 403 at once. — Task 6 test.
4. A body that carries `tenantId` (or `role` on sign-up) → 400 from `forbidNonWhitelisted`, never honored. — Task 3 test.
5. One invitation accepted twice in parallel → one account, one 201, the other 400. — Task 5 test.

---

### Task 1: Stage-1 carry-overs: test database, env paths, test helper, Redis log

**Files:**
- Create: `apps/api/test/setup/global-setup.ts`, `apps/api/test/setup/use-test-db.ts`, `apps/api/test/helpers/db.ts`, `apps/api/test/test-db.int.test.ts`, `apps/api/test/helpers/app.int.test.ts`, `apps/api/src/redis/outage-logger.ts`, `apps/api/src/redis/outage-logger.test.ts`
- Modify: `apps/api/vitest.config.ts`, `apps/api/test/helpers/app.ts`, `apps/api/src/app.module.ts`, `apps/api/prisma.config.ts`, `apps/api/src/redis/redis.module.ts`, `.github/workflows/ci.yml`

**Interfaces:**
- Produces: `resetDb(): Promise<void>` in `test/helpers/db.ts` — truncates every table in `public` except `_prisma_migrations` (`TRUNCATE ... RESTART IDENTITY CASCADE`), via a `pg` client on `process.env.DATABASE_URL`. Every later integration file calls it in `beforeEach`.
- Produces: integration workers see `process.env.DATABASE_URL === process.env.DATABASE_URL_TEST`.
- Produces: `createOutageLogger(warn: (msg: string) => void): { onError(err: Error): void; onReady(): void }`.

- [ ] **Step 1: Write the failing tests**
  - `test/test-db.int.test.ts` › `'integration tests run against sitequote_test'`: `SELECT current_database()` through the app's `PrismaService` → `'sitequote_test'`.
  - `test/helpers/app.int.test.ts` › `'restores env when the app fails to start'`: `createTestApp({ REDIS_URL: 'not-a-url' })` rejects with `/REDIS_URL/`, and afterwards `process.env.REDIS_URL` equals its value before the call.
  - `src/redis/outage-logger.test.ts`: `'warns once per outage'` (three `onError` → one warn); `'warns again after a recovery'` (error, ready, error → two warns).
- [ ] **Step 2: Run them, expect FAIL** — `npx vitest run test/test-db.int.test.ts test/helpers/app.int.test.ts src/redis/outage-logger.test.ts` → `current_database` is `sitequote`, env not restored, module not found.
- [ ] **Step 3: Implement**
  - `global-setup.ts` (vitest `globalSetup` of the integration project): load the root `.env` (path from `import.meta.dirname`), then run `npx prisma migrate deploy` with `DATABASE_URL=DATABASE_URL_TEST`. With no migrations yet it is a no-op.
  - `use-test-db.ts` (`setupFiles` of the integration project): set `process.env.DATABASE_URL = process.env.DATABASE_URL_TEST` (after loading the root `.env` the same way); throw if `DATABASE_URL_TEST` is missing.
  - `createTestApp`: wrap compile/init in try/catch; on failure restore env, then rethrow.
  - `app.module.ts` and `prisma.config.ts`: build the `.env` path from `import.meta.dirname` (repo root), not `'../../.env'`.
  - `redis.module.ts`: route the `error` listener through `createOutageLogger`, and call `onReady` on the client's `ready` event.
  - CI `integration` job: name the Postgres service DB `sitequote_test` and add `DATABASE_URL_TEST` to the job env (same URL).
- [ ] **Step 4: Run them, expect PASS**; then `npm run test:int -w apps/api` and `npm run test:unit -w apps/api` → all pass.
- [ ] **Step 5: Verify from the repo root** — `node apps/api/dist/main.js` (after `npm run build -w apps/api`) starts and `/v1/health/ready` is 200: the `.env` is found from any working directory.
- [ ] **Step 6: Commit** — `test(api): Run integration tests on sitequote_test and tidy stage-1 leftovers`

### Task 2: Schema and the tenant-scoped data layer

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/<timestamp>_auth_tenancy/` (generated), `apps/api/src/tenancy/tenant-db.ts`, `apps/api/src/tenancy/tenancy.module.ts`, `apps/api/test/tenant-db.int.test.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- Produces (Prisma models; tables in snake_case via `@@map`, columns via `@map`):
  - `Tenant { id String @id @default(uuid()) @db.Uuid; name String; createdAt }`
  - `enum Role { owner manager estimator }`
  - `User { id uuid; tenantId uuid; email String @unique; name; passwordHash; role Role; createdAt; @@unique([tenantId, id]) }`
  - `Invitation { id uuid; tenantId; email; role Role; tokenHash String @unique; invitedById; expiresAt; acceptedAt DateTime?; createdAt; @@unique([tenantId, id]); invitedBy → User via fields [tenantId, invitedById] references [tenantId, id] }`
  - `AuditLog { id uuid; tenantId; actorId; action String; targetId String; data Json?; createdAt; actor → User via [tenantId, actorId] → [tenantId, id]; @@index([tenantId, createdAt]) }`
  - `RefreshToken` with exactly the fields of `@nestjs/authentication`'s `RefreshTokenRecord` (`id, familyId, userId, createdAt, expiresAt, familyExpiresAt, usedAt?, claims Json?`) plus `revoked Boolean @default(false)`; indexes on `familyId`, `userId`, `familyExpiresAt`. Not tenant-scoped (auth infrastructure, keyed by user).
- Produces: `TenantDb` (injectable, global module) with `for(tenantId: string)` returning a Prisma client extended so that, for the models `User`, `Invitation`, `AuditLog`:
  - every operation with a `where` (find*, count, aggregate, groupBy, update*, delete*, upsert) gets `tenantId` added;
  - `create` / `createMany` / `upsert.create` get `data.tenantId` set; a `data.tenantId` that differs throws.
  - Type: `export type TenantClient = ReturnType<TenantDb['for']>`.

- [ ] **Step 1: Write the schema and run** `npx prisma migrate dev --name auth_tenancy` (dev DB). Expected: migration created, client generated.
- [ ] **Step 2: Write the failing tests** in `test/tenant-db.int.test.ts` (two tenants A and B seeded with the raw `PrismaService`, one user each):
  - `'findMany returns only the given tenant's rows'`
  - `'findUnique by another tenant's id returns null'`
  - `'update of another tenant's row throws P2025 and changes nothing'`
  - `'deleteMany with no filter deletes only the given tenant's rows'`
  - `'create sets tenantId'` and `'create with a different tenantId throws'`
  - `'the database rejects an invitation whose inviter belongs to another tenant'` (raw client, expect FK violation `P2003`)
- [ ] **Step 3: Run, expect FAIL** (`TenantDb` not found).
- [ ] **Step 4: Implement `TenantDb`** with one `$extends({ query: { user, invitation, auditLog: { $allOperations } } })` per call. Merge filters as `where: { ...args.where, tenantId }`, so a caller cannot override it.
- [ ] **Step 5: Run, expect PASS**; full `test:int` green.
- [ ] **Step 6: Commit** — `feat(api): Add the tenant schema and a tenant-scoped data layer`

### Task 3: Sign-up, sign-in and the current user

**Files:**
- Create: `apps/api/src/auth/auth.module.ts`, `auth.controller.ts`, `auth.service.ts`, `auth.dto.ts`, `jwt.auth.ts`, `prisma-refresh-token.store.ts`, `principal.ts`, `normalize-email.ts`, `normalize-email.test.ts`, `apps/api/src/me/me.controller.ts`, `apps/api/test/helpers/auth.ts`, `apps/api/test/auth.int.test.ts`
- Modify: `apps/api/src/config/env.ts` (+test), `.env.example`, `apps/api/src/app.module.ts`, `apps/api/src/health/health.controller.ts`, CI env

**Interfaces:**
- Consumes: `PrismaService`, `TenantDb`, models from Task 2.
- Produces:
  - Env: `JWT_SECRET` (required, ≥ 32 chars), `SIGNUP_ENABLED` (`'true' | 'false'`, default `false`, parsed to boolean).
  - `type Principal = { id: string; tenantId: string; role: Role; email: string; name: string }` — what `@CurrentUser()` returns everywhere.
  - `normalizeEmail(raw: string): string` (trim, NFC, lowercase).
  - Routes: `POST /v1/auth/sign-up {companyName, name, email, password}` → 201 token pair; `POST /v1/auth/token {email, password}` → 200 token pair; `GET /v1/me` → `{ id, email, name, role, company: { id, name } }`.
  - Test helper: `signUp(server, overrides?)` and `signIn(server, email, password)` returning `{ accessToken, refreshToken }`.
- Config: `AuthenticationModule.forRootAsync` with `accessToken { key: JWT_SECRET, issuer: 'sitequote', audience: 'sitequote-api', ttl: '15m' }`, `refreshToken { ttl: '14d', absoluteTtl: '30d' }`. Token claims only `amr: ['pwd']` — never role or tenant (they change; `JwtAuth.validate` loads the user each request and returns a `Principal`, or `null` if the user is gone).
- Sign-up creates the `Tenant` and its first `User` with role `owner` in one transaction. `SIGNUP_ENABLED=false` → 404, nothing written. Duplicate email → 409.
- Sign-in: wrong email and wrong password give the same 401 `'Invalid email or password'`; verify against `PasswordHasher.verify(password, undefined)` when the email is unknown.
- `HealthController` gets `@Public()`.

- [ ] **Step 1: Write the failing tests**
  - `env.test.ts`: `'requires JWT_SECRET of at least 32 characters'`, `'SIGNUP_ENABLED defaults to false'`, `'SIGNUP_ENABLED=true parses to true'`.
  - `normalize-email.test.ts`: `'trims, lowercases and NFC-normalizes'`.
  - `auth.int.test.ts`:
    - `'sign-up creates a company and an owner, then /me shows them'` (role `owner`, company name)
    - `'sign-up is 404 and writes nothing when SIGNUP_ENABLED is false'` (count tenants = 0)
    - `'sign-up with an email in a different case is 409'` (Review Focus 2)
    - `'sign-up with tenantId or role in the body is 400'` (Review Focus 4)
    - `'sign-up rejects a 9-character password'` (400)
    - `'sign-in works with a padded, upper-case email'` (Review Focus 2)
    - `'sign-in with a wrong password or unknown email is 401 with the same message'`
    - `'/me without a token is 401'`; `'/me with a token of a deleted user is 401'`
    - `'health stays public'` (`/v1/health/live` 200 with no token)
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Install** `@nestjs/authentication` and `@nestjs/throttler` (with any peers npm reports) in `apps/api`.
- [ ] **Step 4: Implement** the env fields, `PrismaRefreshTokenStore` (implements `RefreshTokenStore`; registers with `AuthenticationStorage`; `markRefreshTokenUsed` is one conditional `updateMany ... where usedAt null`; revocations lock rows in id order with `SELECT ... ORDER BY id FOR UPDATE` in a transaction, as the library docs warn about deadlocks), `JwtAuth extends JwtBearerProvider<Principal>`, the DTOs (class-validator; Swagger plugin picks them up), the service and controllers.
- [ ] **Step 5: Run, expect PASS**; whole suite green; `/docs-json` lists the new routes.
- [ ] **Step 6: Commit** — `feat(api): Add company sign-up, sign-in and the current user`

### Task 4: Refresh rotation, sign-out and rate-limited sign-in

**Files:**
- Modify: `apps/api/src/auth/auth.controller.ts`, `apps/api/src/app.module.ts`
- Create: `apps/api/test/refresh.int.test.ts`, `apps/api/test/throttle.int.test.ts`

**Interfaces:**
- Consumes: Task 3 routes and store.
- Produces: `POST /v1/auth/token/refresh {refreshToken}` → 200 new pair, unknown, expired or reused → 401; `POST /v1/auth/token/revoke {refreshToken}` → 204 (unknown tokens too, RFC 7009).
- Throttling: `ThrottlerModule` with `default` 100/min per IP on every route and `account` 5 per 15 min per normalized email + IP (skipped when the body names no email); `POST /auth/token` also limited `default` 30/15 min; `POST /auth/sign-up` 10/hour per IP and skips `account`. In-memory storage: one API instance (ledger this as a ruling: Redis storage when we scale out).

- [ ] **Step 1: Write the failing tests**
  - `'refresh returns a new pair and the old refresh token stops working'`
  - `'reusing a used refresh token revokes the family'` (old → 401, then the newest → 401)
  - `'two parallel refreshes with one token: one 200, one 401, family revoked'` (Review Focus 1, `Promise.all`)
  - `'revoke signs the device out'` (then refresh → 401); `'revoke of an unknown token is 204'`
  - throttle file: `'the sixth failed sign-in for one email within 15 minutes is 429'`; `'another email from the same IP is not blocked'`
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the two routes (call `TokenService.refresh` / `revoke`) and the throttler config.
- [ ] **Step 4: Run, expect PASS**; full suite green (other suites must not hit 429: reset the throttler between test files by building a fresh app, which `createTestApp` already does).
- [ ] **Step 5: Commit** — `feat(api): Rotate refresh tokens and limit sign-in attempts`

### Task 5: Staff invitations

**Files:**
- Create: `apps/api/src/auth/roles.decorator.ts`, `apps/api/src/auth/roles.guard.ts`, `apps/api/src/invitations/invitations.module.ts`, `invitations.controller.ts`, `invitations.service.ts`, `invitations.dto.ts`, `apps/api/src/audit/audit.service.ts`, `apps/api/test/invitations.int.test.ts`

**Interfaces:**
- Consumes: `TenantDb`, `Principal`, `@CurrentUser()`, `TokenService`, `PasswordHasher`, `normalizeEmail`.
- Produces:
  - `@Roles(...roles: Role[])` — `applyDecorators(SetMetadata(...), UseGuards(RolesGuard))`, so it runs after the global auth guard; a principal without one of the roles → 403.
  - `AuditService.record(db: TenantClient, actor: Principal, action: string, targetId: string, data?: object): Promise<void>`.
  - Routes (owner only unless noted):
    - `POST /v1/invitations {email, role: 'manager'|'estimator'}` → 201 `{ id, email, role, expiresAt, token }`. `token` (32 random bytes, base64url) appears only in this response; the DB keeps its SHA-256. Expires in 7 days. Email already a user anywhere → 409. A pending invitation for the same email in this company is replaced (deleted). Audit `invitation.created`.
    - `GET /v1/invitations` → pending (not accepted, not expired) invitations without tokens.
    - `DELETE /v1/invitations/:id` → 204; another company's id → 404. Audit `invitation.cancelled`.
    - `POST /v1/invitations/accept {token, name, password}` (`@Public`) → 201 token pair; creates the user in the inviting company with the invited role. Unknown, expired, cancelled or already used → 400 `'Invitation is invalid or expired'`. Claiming is one conditional update (`acceptedAt` set where null and not expired) inside the transaction that creates the user.
- Ruling to ledger: the invite link is not emailed in stage 2 — email delivery needs the outbox and queue of stage 4; the owner copies the token for now.

- [ ] **Step 1: Write the failing tests**
  - `'owner invites, invitee accepts, and signs in as a manager of the same company'`
  - `'a manager or estimator cannot invite'` (403)
  - `'inviting an existing user's email in another case is 409'` (Review Focus 2)
  - `'a second invitation to the same email replaces the first'` (first token → 400)
  - `'an expired invitation is rejected'` (set `expiresAt` in the past with the raw client)
  - `'accepting one invitation twice in parallel creates one user'` (Review Focus 5)
  - `'list shows only this company's pending invitations, without tokens'`
  - `'cancelling another company's invitation is 404'`
  - `'invite and cancel write audit entries'`
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS**; full suite green.
- [ ] **Step 5: Commit** — `feat(api): Let owners invite staff by a one-time link`

### Task 6: Members, role changes and the isolation sweep

**Files:**
- Create: `apps/api/src/members/members.module.ts`, `members.controller.ts`, `members.service.ts`, `members.dto.ts`, `apps/api/test/members.int.test.ts`, `apps/api/test/tenant-isolation.int.test.ts`
- Modify: `README.md` (stage 2 section: routes, how to try them in `/docs`)

**Interfaces:**
- Consumes: `TenantDb`, `@Roles`, `AuditService`, `Principal`.
- Produces:
  - `GET /v1/members` (any staff) → `{ id, email, name, role, createdAt }[]` of this company.
  - `PATCH /v1/members/:id/role {role}` (owner) → 200 member. Changing your own role → 409 `'You cannot change your own role'` (keeps at least one owner). Another company's id → 404. Audit `member.role_changed` with `{ from, to }`.

- [ ] **Step 1: Write the failing tests**
  - `members.int.test.ts`: `'lists only this company's members'`; `'owner changes a member's role and it is audited'`; `'owner cannot change their own role'`; `'a manager cannot change roles'` (403); `'a lowered role applies to the very next request'` (Review Focus 3: promote to owner, they invite OK, demote, their next invite with the same access token → 403)
  - `tenant-isolation.int.test.ts`: two companies; with company A's owner token, every id-taking route on company B's ids → 404 (`PATCH /members/:id/role`, `DELETE /invitations/:id`), and every list route (`/members`, `/invitations`) contains no B rows. Keep this file as the place each later stage adds its routes.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS**; then the whole repo: `npm run lint && npm run typecheck && npm run test:unit && npm run build && npm run test:int` → all pass.
- [ ] **Step 5: Manual check** — `npm run dev:api`, open `http://localhost:4000/docs`: sign up, authorize with the access token, invite, accept, list members.
- [ ] **Step 6: Commit** — `feat(api): Manage members and roles; test company isolation across routes`

## Deferred on purpose

- `/v1` prefix shared with `@sitequote/shared`: the API still can't consume the TS-source package; decide with the first shared type the API needs (stage 3 states).
- Web `API_URL` (server-only, required) and `NODE_ENV=production`: stage 8 deploy.
- Staff sign-in screen: stage 3, with the first staff screens.
- Demo-account restrictions (no invites or role changes): stage 8 with the demo seed.
