# Stage 4a: Customer Links, Customer Decisions, Outbox and Email (API) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An approved version is sent to the customer as an unguessable link (emailed when there is an address), the customer opens it without signing in and accepts, requests changes or declines exactly once, staff can withdraw and resend, overdue versions expire, and every side effect (email) leaves through a transactional outbox and a BullMQ queue.

**Architecture:** The transition table grows the customer-facing rows; every status change still goes through `move()` (one conditional update + one history row). Links live in `customer_links` (hash only). The raw token is `base64url(HMAC-SHA256(LINK_SECRET, linkId))`, so the outbox payload carries only the link id and the email worker re-derives the token. Side effects are rows in `outbox_messages`, written in the same transaction as the transition; a dispatcher moves them to BullMQ (`jobId` = outbox id) and a worker in the same process sends the email through a `Mailer` (Resend in production, log in development, memory in tests). Public link routes find the company by token hash through one unscoped lookup, then use `TenantDb` like every other route. Customer-link web page, PDF and the staff send/withdraw screens are stage 4b.

**Tech Stack:** NestJS 12, Prisma 7, BullMQ (new) on the existing Redis, Resend over `fetch`, Vitest + supertest on real Postgres and Redis.

**Spec:** `docs/superpowers/specs/2026-12-13-sitequote-design.md` (§4.2 states, §4.3 customer link, §4.5 email column, §5 queue, §6 secrets and audit, §7 one process)

## Global Constraints

- Flow (§4.2): `ready_to_send ─send→ sent ─accept→ accepted`; from `sent`: `request_changes` (reason required) → `changes_requested`; `decline` (reason) → `declined`; validity passed → `expired`; `withdraw` → `withdrawn`; `withdrawn ─resend→ sent`.
- 고객 승인 = 계약확정: no separate staff confirmation. At accept, store a snapshot of the whole version (items, amounts, company info).
- Expired versions are handled like change requests: staff may start a new version, the quote stays open. Only `declined` closes the quote.
- Resend: same version, new link token, back to `sent`; the old token stops working; validity unchanged; not allowed once validity has passed.
- At most one live version (`draft` … `sent`); after a newer version exists, the old link shows "새 버전이 있습니다" and cannot be approved.
- Every transition goes through the one table, is refused when not allowed or outside the role, records who/when/from→to/reason; the race loser gets 409 `Already handled`.
- Link token: random-looking, unguessable, **stored as a hash only**. Link expiry while `sent` = the version's `validUntil`. After `accepted` the same link keeps opening (read-only).
- Customer decides without signing in; the decision counts once (double click / resend safe); time, version and connection info (IP, user agent) are recorded.
- Link endpoints are rate-limited.
- Email (§4.5): on send, the customer gets the link by email when the request has an email (staff may enter one at send time); otherwise staff copy the link. No SMS. Expiry reminder 3 days before, email only if there is an address.
- Side effects are written as outbox rows **in the same transaction** as the transition; jobs retry; running a job twice produces one result.
- API and worker run in one process (Render free), but the worker can be switched off by env so it can be split later.
- Audit: link withdraw (§6). Commits: Conventional Commits, no Claude attribution lines.

## Plan decisions (builder calls the spec leaves open)

- **Who:** `send`, `withdraw`, `resend` are owner and manager actions (the people who approve). Customer actions have `actorId = null`.
- **Token:** 32 bytes `base64url(HMAC-SHA256(LINK_SECRET, linkId))`; `customer_links.token_hash = sha256 hex(token)`. The token is returned in the send/resend response (`linkUrl`) and in the email; it can't be shown again later — to get a fresh one, withdraw and resend. `linkUrl = ${PUBLIC_WEB_URL}/q/${token}`.
- **Decline reason:** required, one of `price` 가격, `schedule` 일정, `other_company` 다른 업체 선택, `cancelled` 공사 취소, `other` 기타 (with `detail` text required for `other`). Stored as `reason = "<code>"` or `"other: <detail>"`.
- **Same decision twice** → 200 with the current view (idempotent). A different decision after one was made → 409 `Already handled`.
- **New version** now starts from the latest version when it is `ready_to_send` (superseded, as in 3a), `withdrawn` (superseded, so it can't be resent), `changes_requested` or `expired` (left as they are). Never from `sent`, `accepted`, `declined`. Not automatic on `request_changes`: the author starts it, like for `expired`.
- **Expiry:** a BullMQ job scheduler every 10 minutes runs `expireDue()`: `sent` versions whose `validUntil` (a Seoul date, inclusive) is before today's Seoul date → `expire` (`actorId` null). The public routes also treat such a version as expired immediately (they run the same transition for that one version), so a sleeping server never lets a stale quote be accepted. The same sweep writes the `expiry_reminder` outbox row once for `sent` versions whose `validUntil` is exactly 3 days away (unique on `(version_id, kind)` prevents duplicates).
- **Snapshot:** `quote_snapshots` row: `{ quoteNumber, versionNo, companyName, customer: { name, phone, email }, region, category, validUntil, items[], subtotal, vat, total, acceptedAt }`.
- **Public view** (`GET /v1/public/links/:token`): `{ quoteNumber, versionNo, companyName, customerName, validUntil, items, subtotal, vat, total, status, notice, decidedAt }` where `notice` is `null | 'newer_version' | 'expired' | 'declined'`. Unknown or withdrawn-old tokens → 404 (no hints).
- **Rate limit:** public link routes: 30 per minute per client IP (named throttler `link`), on top of the default.
- **Mailer:** `MAIL_DRIVER` = `log` (default in development), `memory` (tests), `resend` (needs `RESEND_API_KEY`, `MAIL_FROM`). Resend call sends `Idempotency-Key: outbox-<outboxId>`.
- **Queue env:** `WORKER_ENABLED` (default `true`), `QUEUE_PREFIX` (default `sitequote`; tests use a random one per app).
- **Carry-over:** CI workflow gets `WEB_PROXY_SECRET` (3b TODO).

## Review Focus

1. The customer double-clicks 승인 (two concurrent POSTs) → one transition, one snapshot, both responses 200 with status `accepted`. — Task 5 test.
2. A transition commits but the email cannot be sent (mailer throws twice, then succeeds) → the email is sent exactly once in the end; a rolled-back transition sends nothing. — Task 3 tests.
3. The customer opens a link whose `validUntil` passed while the server slept (sweep not run) → view says `expired`, accept → 409, the version is `expired` in history. — Task 5 test.
4. Staff resend after withdraw → the old token is 404, the new one works; resend after validity passed → 409. — Task 4 test.
5. A token from company A never reaches company B's data, and a version of B can't be decided with A's token — and a staff member of B gets 404 sending A's quote. — Task 4 and Task 5 tests.

---

### Task 1: Transition table and allowed actions for stage 4

**Files:**
- Modify: `apps/api/src/quotes/quote-state.ts`, `apps/api/src/quotes/quote-state.test.ts`, `packages/shared/src/api-types.ts`, `.github/workflows/ci.yml`

**Interfaces:**
- Produces: `QuoteAction` = 3a's four + `'send' | 'withdraw' | 'resend' | 'accept' | 'request_changes' | 'decline' | 'expire'`. `TRANSITIONS` rows: send `ready_to_send→sent`, withdraw `sent→withdrawn`, resend `withdrawn→sent`, accept `sent→accepted`, request_changes `sent→changes_requested` (needsReason), decline `sent→declined` (needsReason), expire `sent→expired`. `supersede` becomes `from: QuoteStatus[]` = `['ready_to_send','withdrawn']` — change the row type to `from: QuoteStatus | QuoteStatus[]` and `move()` to use `status: { in: [...] }`.
- `type StaffAction`, `type CustomerAction = 'accept' | 'request_changes' | 'decline'`, `type SystemAction = 'expire' | 'supersede'`. `checkActor` handles `send|withdraw|resend` = owner or manager (`reason: 'role'` otherwise); customer/system actions are not passed to it.
- Shared `VersionAction` += `'send' | 'withdraw' | 'resend'`. `allowedActions`: `ready_to_send` → `['send']` for owner/manager; `sent` → `['withdraw']`; `withdrawn` → `['resend']` when `validUntil >= today` (add param `today: string`, Seoul ISO date).
- `canStartNewVersionFrom(status): boolean` — true for `ready_to_send`, `withdrawn`, `changes_requested`, `expired`.

- [ ] **Step 1: Failing unit tests** in `quote-state.test.ts`: `'send, withdraw and resend are owner and manager actions'` (estimator → `{allowed:false, reason:'role'}`), `'request_changes and decline need a reason'` (`TRANSITIONS.request_changes.needsReason === true`), `'allowedActions on a sent version is withdraw for a manager, nothing for an estimator'`, `'resend is offered only while validUntil >= today'` (`'2027-01-10'` vs today `'2027-01-10'` → `['resend']`, today `'2027-01-11'` → `[]`), `'new versions start from ready_to_send, withdrawn, changes_requested and expired only'`.
- [ ] **Step 2: Run** `npm run test:unit -w apps/api` → FAIL.
- [ ] **Step 3: Implement**; update `QuotesService.readVersion` to pass `seoulDate(new Date())`, and the vocabulary drift test if it lists actions.
- [ ] **Step 4: Run** `npm run test:unit -w apps/api && npm run typecheck && npm run test:int -w apps/api` → PASS (3a behaviour unchanged).
- [ ] **Step 5:** Add `WEB_PROXY_SECRET: ci-only-web-proxy-secret-of-32-characters` to the CI workflow `env`.
- [ ] **Step 6: Commit** — `feat(api): Add customer-facing rows to the transition table`

### Task 2: Schema — links, outbox, snapshots, decision info

**Files:**
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/tenancy/tenant-db.ts`, `apps/api/src/config/env.ts`, `apps/api/src/config/env.test.ts`, `.env.example`, `.github/workflows/ci.yml`, `apps/web/playwright.config.ts` (API env)
- Create: migration `stage4a_customer_links`, `apps/api/src/links/link-token.ts`, `apps/api/src/links/link-token.test.ts`, `apps/api/test/links-schema.int.test.ts`

**Interfaces:**
- Models (all with `tenantId` + `(tenant_id, id)` keys, added to `SCOPED_MODELS`):
  - `CustomerLink { id, tenantId, versionId, tokenHash @unique, createdById, createdAt, revokedAt? }` — partial unique index `customer_links_one_active` on `(tenant_id, version_id) WHERE revoked_at IS NULL` (raw SQL in the migration).
  - `OutboxMessage { id, tenantId, kind: 'quote_link_email' | 'expiry_reminder' (enum OutboxKind), versionId, payload Json, createdAt, dispatchedAt?, processedAt?, attempts Int @default(0), lastError? }` — `@@unique([versionId, kind, dedupeKey])` where `dedupeKey String` (link id for link emails, `'once'` for reminders).
  - `QuoteSnapshot { id, tenantId, versionId @@unique([tenantId, versionId]), data Json, createdAt }`.
  - `QuoteTransition` += `clientIp String?`, `userAgent String?` (customer actions only).
  - `QuoteRequest.customerEmail` unchanged (send may fill it).
- Env: `LINK_SECRET` (min 32, required), `PUBLIC_WEB_URL` (URL, default `http://localhost:3000`), `MAIL_DRIVER` (`log|memory|resend`, default `log`), `RESEND_API_KEY?`, `MAIL_FROM?` (both required when driver is `resend`, refine), `WORKER_ENABLED` (`true|false`, default `true`), `QUEUE_PREFIX` (default `sitequote`).
- `link-token.ts`: `deriveLinkToken(secret: string, linkId: string): string` (base64url, 43 chars), `hashLinkToken(token: string): string` (sha256 hex), `looksLikeLinkToken(s: string): boolean` (`/^[A-Za-z0-9_-]{43}$/`).

- [ ] **Step 1: Failing tests** — `link-token.test.ts`: `'same id and secret give the same 43-char token'`, `'another secret gives another token'`, `'looksLikeLinkToken rejects 42 chars and "+"'`. `env.test.ts`: `'LINK_SECRET is required and at least 32 characters'`, `'MAIL_DRIVER resend needs RESEND_API_KEY and MAIL_FROM'`. `links-schema.int.test.ts`: `'a second active link for one version violates customer_links_one_active'`, `'a revoked link and a new active one can coexist'`, `'tenant-scoped client cannot read another company's outbox rows'`.
- [ ] **Step 2: Run** unit + int → FAIL.
- [ ] **Step 3: Implement** the schema; `npx prisma migrate dev --name stage4a_customer_links --create-only`, add the partial index SQL, `migrate dev`, then `npx prisma generate` (Prisma 7 doesn't regenerate on migrate). Add `LINK_SECRET` to `.env.example`, CI `env` and the Playwright API `env`.
- [ ] **Step 4: Run** `npm run test:unit -w apps/api && npm run test:int -w apps/api && npm run typecheck` → PASS.
- [ ] **Step 5: Commit** — `feat(api): Store customer links, outbox messages and acceptance snapshots`

### Task 3: Outbox, queue and mailer

**Files:**
- Create: `apps/api/src/outbox/outbox.module.ts`, `outbox.service.ts`, `outbox.dispatcher.ts`, `outbox.worker.ts`, `apps/api/src/mail/mailer.ts`, `mail/resend.mailer.ts`, `mail/resend.mailer.test.ts`, `mail/templates.ts`, `mail/templates.test.ts`, `apps/api/test/outbox.int.test.ts`
- Modify: `apps/api/package.json` (add `bullmq`), `apps/api/src/app.module.ts`, `apps/api/test/helpers/app.ts` (random `QUEUE_PREFIX`, `MAIL_DRIVER=memory`, `LINK_SECRET`)

**Interfaces:**
- `OutboxService.add(tx: TenantTx, msg: { kind: OutboxKind; versionId: string; dedupeKey: string; payload: object }): Promise<void>` — inside the caller's transaction; a duplicate `(versionId, kind, dedupeKey)` is ignored (use `createMany({ skipDuplicates: true })`). `OutboxService.kick(): void` — after commit, asks the dispatcher to run now (no await).
- `OutboxDispatcher.dispatchPending(): Promise<number>` — selects up to 50 rows `dispatched_at IS NULL` with `FOR UPDATE SKIP LOCKED` (raw SQL on `PrismaService`, cross-tenant by design: infrastructure, like refresh tokens), `queue.add(kind, { outboxId }, { jobId: outboxId, attempts: 5, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 1000 })`, sets `dispatched_at`. Runs on `kick()` and every 30 s when `WORKER_ENABLED`.
- `OutboxWorker.process(outboxId: string): Promise<void>` — loads the row; if `processed_at` is set, returns (second run = no second email). Builds the email from `kind` + payload (re-derives the link token for `quote_link_email`), `mailer.send(...)`, then sets `processed_at`. On throw: increments `attempts`, stores `lastError` (first 500 chars), rethrows so BullMQ retries.
- `interface Mailer { send(m: { to: string; subject: string; text: string; html: string; idempotencyKey: string }): Promise<void> }`, token `MAILER`. `MemoryMailer` exposes `sent: Mail[]` and `failNext(n: number)` for tests.
- `templates.ts`: `linkEmail({ companyName, customerName, quoteNumber, validUntil, linkUrl })` and `expiryReminderEmail({ ... })` → `{ subject, text, html }`; Korean copy, e.g. subject `[자연건축] 견적서 Q-2027-0012를 보내드립니다`; HTML escapes every value.
- Queue name `outbox`; Redis connection for BullMQ is a new `ioredis` from `REDIS_URL` with `maxRetriesPerRequest: null`, closed on shutdown.

- [ ] **Step 1: Failing tests** — `templates.test.ts`: `'link email names the company, number, validity and link'`, `'customer name with <script> is escaped in html'`. `resend.mailer.test.ts` (stub `fetch`): `'posts to api.resend.com/emails with Idempotency-Key'`, `'a 429 or 5xx throws (so the job retries)'`, `'a 4xx other than 409/429 throws a non-retryable error'` (BullMQ `UnrecoverableError`). `outbox.int.test.ts`: `'a committed message is emailed once'`, `'a rolled-back transaction leaves no message and no email'`, `'dispatching the same message twice sends one email'` (call `dispatchPending` twice and run `process` twice), `'two failures then success: one email, attempts = 2'` (`failNext(2)`), `'a duplicate dedupeKey is ignored'`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Tests drive `process()` and `dispatchPending()` directly and wait for the queue with a polling helper `waitFor(() => mailer.sent.length === 1)`; no fixed sleeps.
- [ ] **Step 4: Run** `npm run test:unit -w apps/api && npm run test:int -w apps/api` → PASS; `npm run dev:api` starts and logs the worker once.
- [ ] **Step 5: Commit** — `feat(api): Send side effects through an outbox, a BullMQ queue and a mailer`

### Task 4: Send, withdraw and resend (staff)

**Files:**
- Create: `apps/api/src/links/links.service.ts`, `links/links.dto.ts`, `apps/api/test/quote-send.int.test.ts`
- Modify: `apps/api/src/quotes/quotes.controller.ts`, `quotes.service.ts` (newVersion rule), `quotes.module.ts`, `apps/api/test/helpers/quotes.ts` (`readyToSend(server, ...)` helper: request → quote → save → submit → approve)

**Interfaces:**
- `POST /v1/quotes/:id/versions/:no/send` body `{ customerEmail?: string }` (email, max 254; saved on the request, normalized) → `201 { version: VersionSummary, linkUrl: string, emailed: boolean }`.
- `POST .../withdraw` → `200 VersionSummary`; revokes the active link (`revokedAt = now`) and writes an audit row `quote.link_withdrawn`.
- `POST .../resend` → `201 { version, linkUrl, emailed }`; refused with 409 `Validity has passed; start a new version` when `validUntil < today` (Seoul).
- `LinksService.issue(tx, actor, versionId): Promise<{ linkId: string; token: string }>` — creates the row (id from `randomUUID()` first, so the token can be derived), stores `hashLinkToken(token)`.
- Email: when the request has an email after the send, `OutboxService.add(tx, { kind: 'quote_link_email', versionId, dedupeKey: linkId, payload: { linkId } })`, then `kick()` after commit.
- `QuotesService.newVersion`: uses `canStartNewVersionFrom(latest.status)`; supersedes only `ready_to_send` and `withdrawn`; `get()`'s `canStartNewVersion` uses the same rule.

- [ ] **Step 1: Failing tests** (`quote-send.int.test.ts`): `'manager sends: status sent, linkUrl under PUBLIC_WEB_URL/q/, one email to the request address'`, `'no email on the request: emailed false, no outbox row'`, `'customerEmail at send is saved on the request and emailed'`, `'estimator cannot send (403)'`, `'two concurrent sends: one 201, one 409, one active link'`, `'withdraw revokes the link and writes audit quote.link_withdrawn'`, `'resend gives a new token; the old one no longer resolves'` (check through `hashLinkToken` lookup in DB; public route comes in Task 5), `'resend after validity passed is 409'` (set `validUntil` in the past directly in DB), `'another company's quote is 404 for send, withdraw and resend'`, `'new version after withdrawn supersedes it and it cannot be resent'`, `'new version from sent is 409'`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test:int -w apps/api` → PASS.
- [ ] **Step 5: Commit** — `feat(api): Send a version to the customer as a link, withdraw and resend it`

### Task 5: Public link — view and decide

**Files:**
- Create: `apps/api/src/links/public-links.controller.ts`, `links/public-links.service.ts`, `links/public-links.dto.ts`, `apps/api/test/public-links.int.test.ts`
- Modify: `apps/api/src/app.module.ts` (throttler `link`: 30/min per client IP, skipped on non-link routes), `apps/api/src/links/links.module.ts`, `packages/shared/src/api-types.ts` (`PublicQuoteView`, `DeclineReason`)

**Interfaces:**
- `@Public()` `GET /v1/public/links/:token` → `PublicQuoteView` (fields in Plan decisions). `POST /v1/public/links/:token/accept`, `/request-changes` body `{ reason: string }` (1–1000), `/decline` body `{ reason: DeclineReason; detail?: string }` → `200 PublicQuoteView`.
- `PublicLinksService.resolve(token): Promise<{ tenantId: string; linkId: string; versionId: string }>` — the one unscoped lookup (`PrismaService.customerLink.findUnique({ where: { tokenHash } })`). Malformed token (`!looksLikeLinkToken`), no row, or `revokedAt` set → `NotFoundException` (same body for all).
- `notice`: `'newer_version'` when the quote has a version with a higher number; else `'expired'` / `'declined'` by status; else `null`. (Withdrawn links are revoked, so they are 404 — drop `'withdrawn'` from the notice union.)
- Everything after `resolve` uses `TenantDb.for(tenantId)`.
- Decisions run `move()` with `actorId: null`, `clientIp: clientIp(req, WEB_PROXY_SECRET)`, `userAgent` (first 300 chars). Expose `QuotesService.move` as `applyTransition(tx, actor: { id: string | null; tenantId }, version, action, extra)` instead of a private method.
- Before any decision and in the view: if `status === 'sent'` and `validUntil < seoulDate(now)`, run `expire` (system) in its own transaction first.
- Accept writes the `QuoteSnapshot` in the same transaction as the transition (company name from `tenants`).
- Same decision repeated: if the version's last transition is the same customer action → return the view with 200; otherwise 409 from `move()`.

- [ ] **Step 1: Failing tests**: `'view shows company, number, items and totals without signing in'`, `'unknown, malformed and revoked tokens are 404 with the same body'`, `'accept: status accepted, snapshot stored, history actor null with ip and user agent'`, `'two concurrent accepts: both 200 accepted, one transition, one snapshot'`, `'accept then decline is 409'`, `'request-changes needs a reason (400 without)'`, `'decline other needs detail'`, `'expired while asleep: view notice expired, accept 409, history has expire'`, `'after a new version the old link shows newer_version and accept is 409'`, `'accepted link keeps opening read-only'`, `'31st request in a minute from one IP is 429'`, `'company A token cannot touch company B'` (A's token resolves only A's version; B's data never appears).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test:int -w apps/api` and `npm run test:int` (whole repo) → PASS.
- [ ] **Step 5: Commit** — `feat(api): Let customers view a quote link and accept, request changes or decline once`

### Task 6: Expiry sweep, reminder email, docs

**Files:**
- Create: `apps/api/src/links/expiry.service.ts`, `apps/api/test/expiry.int.test.ts`
- Modify: `apps/api/src/outbox/outbox.module.ts` (job scheduler `expiry-sweep`, `every: 600_000`, only when `WORKER_ENABLED`), `README.md` (stage 4a section: routes table, flow diagram with customer states, link token note, env vars), `apps/api/test/openapi.int.test.ts` (new routes present)

**Interfaces:**
- `ExpiryService.expireDue(now: Date): Promise<number>` — cross-tenant select of `sent` version ids with `valid_until < seoulDate(now)` (raw SQL on `PrismaService`, ids only), then per version `TenantDb.for(tenantId)` + `applyTransition(..., 'expire')`; a 409 (someone decided first) is skipped.
- `ExpiryService.remindDue(now: Date): Promise<number>` — `sent` versions with `valid_until = seoulDate(now) + 3 days` and a request email → `OutboxService.add(kind 'expiry_reminder', dedupeKey 'once')`.

- [ ] **Step 1: Failing tests**: `'expireDue expires sent versions past validity in every company and leaves others'`, `'validUntil today is still valid'`, `'a version decided between select and update is skipped, not an error'`, `'remindDue writes one reminder; running twice still one email'`, `'no email on the request: no reminder'`, OpenAPI test lists `/v1/public/links/{token}` and `/send`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**; README section.
- [ ] **Step 4: Run the whole suite**: `npm run lint && npm run typecheck && npm run test:unit && npm run build && npm run test:int`, then e2e (`PW_CHANNEL=chrome npm run test:e2e -w apps/web`, Docker up) → all PASS (3b screens unaffected).
- [ ] **Step 5: Commit** — `feat(api): Expire overdue links and remind customers three days before`
