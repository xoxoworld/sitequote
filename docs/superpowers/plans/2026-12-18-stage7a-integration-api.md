# Stage 7a: Integration API (sitequote side) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A partner site (jayeon) can create quote requests in one company with an integration key, exactly once per `Idempotency-Key`; the demo company stores only masked personal data, keeps these requests through the daily reset for 7 days, and every staff member gets a live "new request" notification.

**Architecture:** A new `IntegrationsModule` in the API holds key management (owner endpoints + a one-off script) and the inbound endpoint. The inbound route is `@Public()` for staff auth and guarded by its own key guard, which resolves the tenant from the key hash. Masking is a pure function applied before the insert, only for `DEMO_TENANT_ID`. Notifications gain an optional `request_id`, so the existing bell, list and socket carry the new kind. The demo reset deletes by a "removable request" filter instead of the whole company and renumbers its seed quotes after the kept ones.

**Tech Stack:** NestJS 12, Prisma 7 / Postgres 17, `@nestjs/throttler`, Next.js 16.5, Vitest, Playwright. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-18-stage7-jayeon-integration-design.md` (approved 2026-12-18). The jayeon side is a separate plan (7b), written after this one ships.

## Global Constraints

- Branch `stage7-jayeon-integration` (already holds the spec). Commits and the PR carry no Claude attribution lines.
- `apps/web/AGENTS.md`: read the matching guide in `node_modules/next/dist/docs/` before writing Next.js code.
- Migrations only add, except `notifications.version_id` becoming nullable (decided: one migration; the old code may 500 on the bell for the minute a deploy overlaps, and the bell recovers on its next read).
- Key format: `sq_` + 32 random bytes as base64url. Stored: SHA-256 hex (unique) and the first 8 characters as `prefix`. The full key is returned once and never logged.
- Inbound: `POST /v1/integrations/inquiries`, `Authorization: Bearer <key>`, `Idempotency-Key` 1–100 chars. 201 `{ id }` new, 200 `{ id }` existing. 400 header/format, 401 key (missing, unknown, revoked alike), 413 over 10 KB, 422 validation, 429 limits.
- Body: `name` 1–30, `phone` digits/dashes with 9–11 digits (same Korean phone rule as staff: `^0\d{8,10}$` after removing dashes and spaces), `email` optional, `category` optional ≤50, `region` optional ≤50, `description` 10–2000. Missing or empty category/region → `미지정`.
- Limits: 60 per key per hour; demo company 100 integration requests between resets (separate from the 50 staff requests), 429 with `Retry-After` = seconds until the next 04:00 KST.
- Masking (demo company only, before insert): name keeps first and last character (`홍길동`→`홍*동`, `남궁민수`→`남**수`, 2 chars `홍*`, 1 char `*`); phone digits keep first 3 and last 4 (`01012345678`→`010****1234`); email dropped; in the description, runs of digits/dashes/spaces holding 9+ digits and anything shaped like an email become `[가림]`. Region and category unchanged.
- Demo company keys cannot be listed, created or revoked: 403 `데모 계정에서는 할 수 없습니다.` (`DEMO_REFUSED`).
- Audit actions: `integration_key.created`, `integration_key.revoked`.
- Copy, verbatim: badge `홈페이지 문의`; notification `홈페이지에서 새 견적 요청이 들어왔습니다 · {customerName}`; nav `연동`.
- Integration and e2e runs need Docker (`npm run infra:up`). On this machine e2e runs with `PW_CHANNEL=chrome`. After a schema change run `npx prisma generate` in `apps/api`.

## Review Focus

1. Two deliveries with the same `Idempotency-Key` arriving together → one row, both answered with its id (Task 3 test "concurrent duplicates").
2. A description that mixes a phone number with ordinary numbers (`30평`, `2026-12-18`, `2,000,000원`) → only the phone number is masked (Task 1 test).
3. A key from company A can never create a row in company B, whatever the body says (Task 3 test "tenant comes from the key").
4. A kept integration quote numbered `Q-YYYY-0008` survives a reset and the next staff quote does not collide (Task 5 test), including the 1 January case where a kept quote holds `0001` of the new year.
5. The bell list with a request notification next to quote notifications renders both and links each correctly (Task 4 API test, Task 6 unit test).

---

### Task 1: Masking and key helpers (pure)

**Files:**
- Create: `apps/api/src/integrations/mask.ts`, `apps/api/src/integrations/mask.test.ts`
- Create: `apps/api/src/integrations/integration-key.ts`, `apps/api/src/integrations/integration-key.test.ts`

**Interfaces:**
- Produces: `maskName(name: string): string`, `maskPhone(digits: string): string`, `maskText(text: string): string`, `maskInquiry<T extends { customerName: string; customerPhone: string; customerEmail: string | null; description: string }>(row: T): T`
- Produces: `generateIntegrationKey(): { key: string; prefix: string; hash: string }`, `hashIntegrationKey(key: string): string`

- [ ] **Step 1: Write the failing tests**

```ts
describe('maskName', () => {
  it.each([['홍길동', '홍*동'], ['남궁민수', '남**수'], ['홍길', '홍*'], ['홍', '*']])('%s', (a, b) =>
    expect(maskName(a)).toBe(b));
});
it('maskPhone keeps 3 + 4', () => {
  expect(maskPhone('01012345678')).toBe('010****1234');
  expect(maskPhone('0212345678')).toBe('021***5678');
});
describe('maskText', () => {
  it('masks phone numbers in any spacing', () => {
    expect(maskText('연락은 010-1234-5678 로')).toBe('연락은 [가림] 로');
    expect(maskText('010 1234 5678')).toBe('[가림]');
    expect(maskText('01012345678번')).toBe('[가림]번');
  });
  it('masks emails', () => expect(maskText('메일 a.b@c.co.kr 주세요')).toBe('메일 [가림] 주세요'));
  it('leaves ordinary numbers', () => {
    const s = '30평 아파트, 2026-12-18 시작, 예산 2,000,000원';
    expect(maskText(s)).toBe(s);
  });
});
it('maskInquiry masks all personal fields and drops the email', () => {
  expect(maskInquiry({ customerName: '홍길동', customerPhone: '01012345678', customerEmail: 'a@b.co', description: '010-1234-5678 연락 주세요' }))
    .toEqual({ customerName: '홍*동', customerPhone: '010****1234', customerEmail: null, description: '[가림] 연락 주세요' });
});
it('keys: prefix, hash, uniqueness', () => {
  const a = generateIntegrationKey();
  expect(a.key).toMatch(/^sq_[A-Za-z0-9_-]{43}$/);
  expect(a.prefix).toBe(a.key.slice(0, 8));
  expect(a.hash).toBe(hashIntegrationKey(a.key));
  expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
  expect(generateIntegrationKey().key).not.toBe(a.key);
});
```

- [ ] **Step 2: Run** `npm run test:unit -w apps/api -- src/integrations` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** `maskText`: find candidates with `/\d[\d\s-]*\d/g`, replace a candidate only when it holds 9+ digits; emails with `/[^\s@]+@[^\s@]+\.[^\s@]+/g`. Keys: `randomBytes(32).toString('base64url')`, `createHash('sha256')`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Add masking and integration key helpers`.

---

### Task 2: Schema and key management

**Files:**
- Modify: `apps/api/prisma/schema.prisma`; Create: `apps/api/prisma/migrations/<timestamp>_stage7_integration/migration.sql` (via `npx prisma migrate dev --name stage7_integration`, then hand-add the check constraint)
- Create: `apps/api/src/integrations/integrations.module.ts`, `integration-keys.controller.ts`, `integration-keys.service.ts`, `integration-keys.dto.ts`
- Modify: `apps/api/src/app.module.ts` (import the module), `apps/api/src/tenancy/tenant-db.ts` (add `integrationKey` to the scoped models)
- Modify: `packages/shared/src/api-types.ts` (`IntegrationKeyView`, `CreatedIntegrationKey`)
- Create: `apps/api/scripts/integration-key.mjs`
- Test: `apps/api/test/integration-keys.int.test.ts`

**Schema (all in this one migration):**
- `QuoteRequest.externalKey String? @map("external_key")` + `@@unique([tenantId, externalKey])`.
- `IntegrationKey` → `integration_keys`: `id`, `tenantId`, `name` (1–50), `prefix`, `hash @unique`, `createdById String?` (relation on `[tenantId, createdById]` → User `[tenantId, id]`, `onDelete: Restrict` like the other user references; null when the script made it), `createdAt`, `lastUsedAt DateTime?`, `revokedAt DateTime?`; `@@unique([tenantId, id])`, `@@index([tenantId, createdAt])`.
- `NotificationKind` gains `request_received`. `Notification.versionId` becomes optional; new `requestId String? @map("request_id")` → `(tenantId, requestId)` of `QuoteRequest`, `onDelete: Cascade`. SQL check: `CHECK ((version_id IS NULL) <> (request_id IS NULL))`.

**Interfaces:**
- Consumes: `generateIntegrationKey` (Task 1), `refuseInDemo` (`demo/demo.ts`), `AuditService`.
- Produces (shared): `IntegrationKeyView<D = string> = { id: string; name: string; prefix: string; createdAt: D; lastUsedAt: D | null; revokedAt: D | null }`, `CreatedIntegrationKey = IntegrationKeyView & { key: string }`.
- Produces (API, owner only, `@Roles('owner')`): `GET /v1/integration-keys` → `IntegrationKeyView[]` newest first; `POST /v1/integration-keys` `{ name }` → 201 `CreatedIntegrationKey`; `POST /v1/integration-keys/:id/revoke` → 204 (idempotent; another company's id → 404).
- Produces: `IntegrationKeysService.findActiveByKey(key: string): Promise<{ id: string; tenantId: string } | null>` and `touch(id: string, now: Date): Promise<void>` (updates `lastUsedAt` only when it is null or older than 1 hour).

- [ ] **Step 1: Write the failing integration tests** in `test/integration-keys.int.test.ts`: owner creates → body has `key` matching `/^sq_/` and the DB row's `hash` equals `hashIntegrationKey(key)` and no column holds the key; list never contains `key`; manager and estimator → 403; revoke twice → 204 both, `revokedAt` set once; other company's key id → 404; demo owner (`demoTokens`) list/create/revoke → 403 with `DEMO_REFUSED`; audit rows `integration_key.created` and `integration_key.revoked` exist.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- integration-keys` — Expected: FAIL.
- [ ] **Step 3: Schema + migration**, `npx prisma generate`, then the module, service and controller. Fix every compile error that `versionId` becoming optional causes in `notifications.service.ts` by narrowing (`versionId!` is not allowed; filter `version: { isNot: null }` where the code needs a version) — Task 4 finishes the notification side.
- [ ] **Step 4: Script** `scripts/integration-key.mjs`: `node scripts/integration-key.mjs --tenant <uuid> --name <text>` reads `DATABASE_URL`, imports `generateIntegrationKey` from `../dist/integrations/integration-key.js` (requires `npm run build -w apps/api`), inserts with `pg` (`created_by_id` null), prints the key once with a line saying it is not shown again. Refuses without both flags. Add `"integration-key": "node scripts/integration-key.mjs"` to `apps/api/package.json`.
- [ ] **Step 5: Run** the integration tests, `npm run typecheck`, and the script once against the local DB (`DATABASE_URL` from `.env`, the demo tenant id) — Expected: tests PASS, the script prints `sq_…` and the row exists.
- [ ] **Step 6: Commit** `feat(api): Add integration keys and the stage 7 schema`.

---

### Task 3: Inbound endpoint

**Files:**
- Create: `apps/api/src/integrations/integration-key.guard.ts`, `inquiries.controller.ts`, `inquiries.service.ts`, `inquiries.dto.ts`
- Modify: `apps/api/src/integrations/integrations.module.ts`, `apps/api/src/app.module.ts` (throttler), `apps/api/src/demo/demo-limits.service.ts`
- Test: `apps/api/test/integration-inquiries.int.test.ts`, `apps/api/src/demo/demo-limits` unit if pure parts change

**Interfaces:**
- Consumes: `IntegrationKeysService.findActiveByKey/touch` (Task 2), `maskInquiry` (Task 1), `isDemo`, `lastBoundary` (`demo/reset-time.ts`).
- Produces: `IntegrationKeyGuard` sets `req.integration = { keyId: string; tenantId: string }`; `InquiriesService.receive(tenantId: string, externalKey: string, dto: InboundInquiryDto, now: Date): Promise<{ id: string; created: boolean }>`; `DEMO_LIMITS.integration = 100`; `DemoLimitsService.integrationRetryAfter(tenantId: string, now: Date): Promise<number | null>` (seconds until the next 04:00 KST when the demo company is at the limit, else null).
- Leaves for Task 4: no notification here. Task 4 adds the call inside `receive`'s transaction and the publish after commit.

- [ ] **Step 1: Write the failing integration tests:**
  - no / unknown / revoked key → 401, same body for all three.
  - missing or 101-char `Idempotency-Key` → 400.
  - valid body → 201 `{ id }`; row has `source: 'integration'`, `externalKey`, `createdById: null`; empty category/region → `미지정`.
  - same key again (different body) → 200 with the same id, one row.
  - "concurrent duplicates": `Promise.all` of two identical posts → statuses `[200, 201]` in some order, one row.
  - "tenant comes from the key": key of company A, then `GET /v1/quote-requests` as company B's owner shows nothing new.
  - demo company (`seedDemoCompany` + a key inserted for `DEMO_TENANT_ID`): send name `홍길동`, phone `010-1234-5678`, email `a@b.co`, description `010-1234-5678 로 연락 주세요`; the stored row is `홍*동` / `010****1234` / `customerEmail: null` / `[가림] 로 연락 주세요`, and `JSON.stringify(row)` contains neither `홍길동` nor `12345678`.
  - non-demo company: stored as sent (phone as digits).
  - 422 for a 9-char description and for phone `12345`; 413 for an 11 KB body.
  - demo limit: with `demoState.resetAt` set and 100 integration rows created after it, the next call → 429 with a numeric `Retry-After`; 50 staff-created requests do not count toward it.
  - per-key limit: after `resetThrottle`, 60 calls with one key and distinct `Idempotency-Key`s succeed, the 61st → 429; a second key still gets 201.
  - after a successful call the key's `lastUsedAt` is set; the response body never contains the key.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- integration-inquiries` — Expected: FAIL.
- [ ] **Step 3: Implement.** Controller `@Public()` + `@UseGuards(IntegrationKeyGuard)` at `integrations/inquiries`; reject `content-length` > 10240 with 413 before parsing work. Service: one `tenantDb.for(tenantId).$transaction`: find by `externalKey` → return existing; else create (masked when `isDemo`); on a unique violation (`P2002`) re-read and return `created: false`. Throttler: add `{ name: 'integration', ttl: hours(1), limit: 60, skipIf: (ctx) => !ctx.switchToHttp().getRequest().path.startsWith('/v1/integrations/'), getTracker: (req) => hashIntegrationKey(bearer token or '') }` to `app.module.ts`. `@HttpCode` by `created`: set `res.status(created ? 201 : 200)`.
- [ ] **Step 4: Run** the tests and the whole API integration suite (`npm run test:int -w apps/api`) — Expected: PASS (the new throttler must not change other suites).
- [ ] **Step 5: Commit** `feat(api): Receive partner inquiries with an integration key`.

---

### Task 4: "New request" notifications

**Files:**
- Modify: `apps/api/src/notifications/notifications.service.ts`, `notification-bus.ts`, `apps/api/src/realtime/notifications.gateway.ts`, `packages/shared/src/api-types.ts`
- Test: `apps/api/test/notifications.int.test.ts` (add cases), `apps/api/test/realtime.int.test.ts` (one case)

**Interfaces:**
- Produces: `NotificationsService.recordRequestReceived(tx: TenantTx, e: { tenantId: string; requestId: string }): Promise<string[]>` — one row per user of the tenant, kind `request_received`, `actorId: null`; returns the user ids.
- Produces: `NotificationEvent = { userIds: string[]; quoteId?: string; requestId?: string }`; the socket emits `{ quoteId?, requestId? }`.
- Produces (shared): `NotificationView` becomes `{ id; kind; quoteId: string | null; quoteNumber: string | null; versionNo: number | null; requestId: string | null; customerName: string; actorName: string | null; createdAt; readAt }` — for `request_received` the quote fields are null and `customerName` comes from the request.

- [ ] **Step 1: Write the failing tests:** after an inbound inquiry, every member of that company has one unread `request_received` with `requestId` set and quote fields null; the list mixes it with a `submitted` notification and returns both in order; another company's members get nothing; a socket joined as the estimator receives `{ requestId }`.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- notifications realtime` — Expected: FAIL.
- [ ] **Step 3: Implement** the method, the list mapping (select `request: { select: { id, customerName } }` beside `version`), the bus/gateway payload, and wire the call into `InquiriesService.receive` (Task 3).
- [ ] **Step 4: Run** the full API integration suite and `npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Notify staff when a partner inquiry arrives`.

---

### Task 5: Demo reset keeps integration requests

**Files:**
- Modify: `apps/api/src/demo/demo-reset.service.ts`, `apps/api/src/demo/demo-seed.ts`
- Test: `apps/api/src/demo/demo-seed.test.ts`, `apps/api/test/demo-reset.int.test.ts`

**Interfaces:**
- Produces: `withNumberOffset(seed: DemoSeed, offset: number): DemoSeed` (pure) — seed quote `i` gets `formatQuoteNumber(seed.counter.year, offset + i + 1)` in `quotes[].number` and in the matching `snapshots[].data.quoteNumber`; `counter.last = offset + seed.quotes.length`.
- Produces: `deleteData(tx, now)` removes only requests matching `REMOVABLE(now) = { OR: [{ source: 'staff' }, { createdAt: { lt: now − 7 days } }] }` and the quotes whose request matches it (quotes first, then requests); notifications, counters, invitations and audit rows as today.
- Inside the reset transaction, after `deleteData`: `offset` = the largest sequence among remaining demo quotes whose number is in `seed.counter.year` (0 if none); write `withNumberOffset(seed, offset)`.

- [ ] **Step 1: Write the failing tests.** Unit: `withNumberOffset(seed, 5)` → first quote `Q-<year>-0006`, its snapshot says the same, `counter.last === 5 + quotes.length`; offset 0 leaves numbers unchanged. Integration (`demo-reset.int.test.ts`): put one integration request with a quote (via the inbound endpoint and the staff API as the demo estimator) and one 8-day-old integration request; reset → the fresh one and its quote remain, the old one is gone, seed requests are back; then the demo estimator creates a new quote → 201 (no number collision). A second case seeds a kept integration quote numbered `Q-<year>-0001` directly and resets → seed quotes start after it.
- [ ] **Step 2: Run** `npm run test:unit -w apps/api -- demo-seed` and `npm run test:int -w apps/api -- demo-reset` — Expected: FAIL.
- [ ] **Step 3: Implement.** `resetIfDue` passes `now` to `deleteData`; files of kept quotes stay because rows still point to them (no change to `cleanFiles`).
- [ ] **Step 4: Run** both commands plus `demo-scheduler` and `demo-limits` integration tests — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Keep partner inquiries through the demo reset for 7 days`.

---

### Task 6: Staff screens

**Files:**
- Modify: `apps/web/src/app/(staff)/requests/page.tsx`, `requests/[id]/page.tsx`, `apps/web/src/lib/notification-text.ts` (+ test), `apps/web/src/lib/notification-socket.ts`, `apps/web/src/components/NotificationBell.tsx`, `apps/web/src/components/NavLinks.tsx`, `apps/web/src/lib/format.test.ts`
- Create: `apps/web/src/app/(staff)/settings/integrations/page.tsx`, `actions.ts`, a CSS module beside it

**Interfaces:**
- Consumes: Task 2 endpoints, Task 4 `NotificationView` and socket payload.
- Produces: `notificationText(n)` for `request_received` → `홈페이지에서 새 견적 요청이 들어왔습니다 · ${n.customerName}`; `notificationHref(n)` → `/requests/${n.requestId}`. `onNotification` receives `{ quoteId?: string; requestId?: string }` and refreshes the page only when its quote id matches (unchanged behaviour for quotes).

- [ ] **Step 1: Write the failing unit tests:** the two `request_received` cases in `notification-text.test.ts`; `formatPhone('010****1234') === '010-****-1234'` in `format.test.ts`; `notification-socket.test.ts` gets a `{ requestId }` event without throwing.
- [ ] **Step 2: Run** `npm run test:unit -w apps/web` — Expected: FAIL.
- [ ] **Step 3: Implement.** Badge `홈페이지 문의` next to the name in the list and on the detail page when `source === 'integration'`. Settings page (owner only; others get `notFound()`): table of keys, a create form (name) that shows the new key once with a copy button and the line `이 키는 다시 볼 수 없습니다.`, revoke with a confirm step. A 403 from the API renders `데모 계정에서는 할 수 없습니다.` instead of the table. Nav link `연동` → `/settings/integrations`, rendered only for owners (pass the role into `NavLinks` from the staff layout's `getMe()`).
- [ ] **Step 4: Run** `npm run test:unit -w apps/web`, `npm run typecheck`, `npm run lint` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Show partner inquiries and manage integration keys`.

---

### Task 7: End to end and docs

**Files:**
- Create: `apps/web/e2e/integration.spec.ts`; Modify: `apps/web/e2e/api.ts` (helper `inboundInquiry(key, body, idempotencyKey)`) and `global-setup.ts` (create a key for the e2e company through the owner endpoint and store it in the users file)
- Modify: `README.md` (integration section: flow, curl example with a placeholder key, masking rule, 7-day keep), `.env.example` if anything new (nothing expected)

- [ ] **Step 1: Write the e2e test:** the estimator has the requests page open live; `inboundInquiry` posts → the bell badge increments, the newest item reads `홈페이지에서 새 견적 요청이 들어왔습니다 · …`, clicking it opens the request with the `홈페이지 문의` badge; from there the estimator creates a quote (reuse existing helpers for the rest of the flow up to sending). The e2e company is not the demo company, so values are unmasked here; masking is covered by Task 3.
- [ ] **Step 2: Run** `PW_CHANNEL=chrome npm run test:e2e -w apps/web -- integration` — Expected: PASS; then the whole e2e suite — Expected: PASS.
- [ ] **Step 3: README** section as listed; keep the existing tone (Korean, short sentences, a table for status codes).
- [ ] **Step 4: Run** `npm run lint && npm run typecheck && npm run test:unit && npm run test:int` at the root — Expected: all PASS.
- [ ] **Step 5: Commit** `docs: Describe the jayeon integration`.

## After merge (user steps, from the spec's deploy order)

1. Render deploys on green CI. 2. The user runs, from `apps/api` with the Neon URL in `DATABASE_URL`: `npm run build && npm run integration-key -- --tenant d0000000-0000-4000-8000-000000000001 --name "jayeon 홈페이지"` and keeps the printed key for jayeon's Vercel settings. 3. Plan 7b (jayeon) follows.
