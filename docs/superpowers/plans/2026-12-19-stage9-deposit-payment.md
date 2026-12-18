# Stage 9: Deposit Payment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer pays the 10% deposit of an accepted quote through Toss (test keys) from their link; staff see the payment and owners/managers refund it fully or in part; approval, webhooks and a 5-minute reconcile keep sitequote and Toss in step without double charges or double refunds.

**Architecture:** A new `PaymentsModule` in the API: a pure rules file (amounts, status mapping), one `TossClient` that is the only code talking to Toss, `PaymentsService` (orders, confirm, refunds, apply-Toss-state), a public controller under the customer link, a webhook controller, a staff controller, and a BullMQ reconcile scheduler like `ExpiryScheduler`. Every state change is a conditional update; every Toss write carries an `Idempotency-Key`. Tests run against a fake Toss HTTP server. The web gets a deposit panel on `/q/[token]` (Toss browser SDK, card) with success/fail pages, and a deposit panel with a refund form on the staff quote page.

**Tech Stack:** NestJS 12, Prisma 7 / Postgres 17, BullMQ, Next.js 16.5, Vitest, Playwright. New dependency: `@tosspayments/tosspayments-sdk` (web only). Check its current API with Context7 / Toss docs before Task 8.

**Spec:** `docs/superpowers/specs/2026-12-19-stage9-deposit-payment-design.md` (approved 2026-12-19).

## Global Constraints

- Branch `stage9-deposit-payment` (already holds the spec). Commits and the PR carry no Claude attribution lines. PR title in Korean, named after the stage.
- `apps/web/AGENTS.md`: read the matching guide in `node_modules/next/dist/docs/` before writing Next.js code.
- Migrations only add. After a schema change run `npx prisma generate` in `apps/api`. Integration and e2e runs need Docker (`npm run infra:up`); e2e on this machine runs with `PW_CHANNEL=chrome`.
- API env (all optional): `TOSS_CLIENT_KEY`, `TOSS_SECRET_KEY`, `TOSS_API_URL` (default `https://api.tosspayments.com`), `TOSS_TIMEOUT_MS` (default 30000). Payments are **on** only when both keys are set **and** both start with `test_`; otherwise off, with one warning log at start when keys are set but not test keys. When off: public `payment` is `null`, payment/refund routes answer 404, webhook answers 200 and does nothing. The web needs no new env (the API returns the client key).
- Deposit = `floor(total * 10 / 100)` won (`DEPOSIT_RATE_PERCENT = 10`). Deposit 0 → no payment offered.
- `orderId` = `sq-` + 24 random base64url chars (fits Toss: 6–64 chars of `[A-Za-z0-9_=-]`). `orderName` = `${quoteNumber} 계약금`.
- Toss calls: `Authorization: Basic base64(secretKey + ':')`. Confirm `Idempotency-Key` = orderId. Refund `Idempotency-Key` = the refund's key. Duplicate auto-refund `Idempotency-Key` = `dup-${paymentKey}`.
- Payment status (DB): `ready → confirming → done | aborted | expired`; `done → partial_refunded → refunded`. Refund status: `requested → done | failed`; refund `source`: `staff | external`.
- Public status: `unpaid | processing | paid | partially_refunded | refunded`.
- Reconcile every 5 minutes: `confirming` older than 2 minutes → query by orderId; `aborted` once 10 minutes have passed since `confirming_since` without `DONE`. `requested` refunds older than 2 minutes → re-send the cancel with the same key. `ready` older than 30 minutes with no Toss payment → `expired`.
- Who refunds: `owner` and `manager` (same as approving). Allowed in the demo company.
- Audit actions: `payment.completed`, `payment.refund_requested`, `payment.refunded`, `payment.refund_failed`, `payment.reconciled`.
- Notification kinds: `payment_completed` (to the author and the approver), `payment_refunded` (to the author and the approver, minus the actor).
- Error codes (body `code`): 400 `AMOUNT_MISMATCH`; 409 `PAYMENT_DONE`, `PAYMENT_PROCESSING`, `REFUND_IN_PROGRESS`; 422 `REFUND_TOO_LARGE`.
- Copy, verbatim (Korean): button `계약금 결제하기`; note `테스트 결제입니다. 실제로 돈이 나가지 않습니다.`; processing `결제를 확인하고 있습니다. 잠시 뒤 새로고침해 주세요.`; statuses `결제 대기` · `결제 확인 중` · `결제 완료` · `일부 환불` · `환불 완료`; external refund label `Toss에서 직접 취소`; notifications `계약금이 결제되었습니다 · {customerName}` and `계약금이 환불되었습니다 · {customerName}`; duplicate auto-refund reason `중복 결제 자동 환불`.
- Logs carry order ids, payment status and Toss error codes only, never the secret key or card data.

## Review Focus

1. The success page is refreshed or opened twice (back button, two tabs) → one `done` row, both show the paid result (Task 4 test "confirm twice").
2. A forged webhook says `DONE` for a real orderId, but Toss reports `READY`/404 → nothing changes (Task 5 test "forged webhook").
3. Confirm times out, Toss did approve, and no webhook arrives (Render asleep) → the reconcile marks it `done` and notifies (Task 5 test "timeout then reconcile").
4. Two owners refund the remaining balance at the same moment → one succeeds, the other gets 409 `REFUND_IN_PROGRESS` or 422, Toss receives one cancel (Task 6 test "concurrent refunds").
5. The order was closed as `aborted` and the customer paid again; then the late `DONE` of the first order arrives → the second stays, the first is auto-refunded in full (Task 5 test "late duplicate").

---

### Task 1: Rules, env and fake Toss

**Files:**
- Create: `apps/api/src/payments/payment-rules.ts`, `payment-rules.test.ts`
- Modify: `apps/api/src/config/env.ts`, `env.test.ts`, `.env.example`
- Create: `apps/api/test/fake-toss.mjs` (+ `fake-toss.d.mts` types), `apps/api/test/fake-toss.int.test.ts`

**Interfaces:**
- Produces: `DEPOSIT_RATE_PERCENT = 10`; `depositAmount(total: bigint): bigint`; `newOrderId(): string`; `paymentsEnabled(env: Pick<Env,'TOSS_CLIENT_KEY'|'TOSS_SECRET_KEY'>): boolean`; `publicStatus(p: { status: PaymentStatus } | null): PublicDepositStatus` (`null`/`ready`/`aborted`/`expired` → `unpaid`, `confirming` → `processing`, `done` → `paid`, `partial_refunded` → `partially_refunded`, `refunded` → `refunded`); `statusAfterRefunds(paid: bigint, refunded: bigint): 'done' | 'partial_refunded' | 'refunded'`.
- Produces: `startFakeToss(): Promise<FakeToss>` where `FakeToss = { url: string; close(): Promise<void>; payments: Map<string, TossPayment>; calls: { method: string; path: string; idempotencyKey: string | null; body: unknown }[]; approve(orderId: string, amount: number): string /* paymentKey, authorised but not confirmed */; failNext(kind: 'reject' | 'timeout' | 'server'): void; cancelExternally(paymentKey: string, amount: number, reason: string): void }`. Routes: `POST /v1/payments/confirm`, `GET /v1/payments/:paymentKey`, `GET /v1/payments/orders/:orderId`, `POST /v1/payments/:paymentKey/cancel`. Same `Idempotency-Key` on a POST → the first response again. `reject` → 400 `{ code: 'REJECT_CARD_COMPANY', message }`; `timeout` → no answer for 60 s; `server` → 500. Payments carry `paymentKey, orderId, status, totalAmount, balanceAmount, approvedAt, receipt: { url }, cancels: [{ transactionKey, cancelAmount, cancelReason, canceledAt }]`. Unknown key/order → 404 `{ code: 'NOT_FOUND_PAYMENT' }`.

- [ ] **Step 1: Write the failing tests.** `depositAmount(12_340_000n) === 1_234_000n`, `depositAmount(12_345_679n) === 1_234_567n`, `depositAmount(9n) === 0n`; `newOrderId()` matches `/^sq-[A-Za-z0-9_-]{24}$/` and two calls differ; `paymentsEnabled` true only for two `test_…` keys (false for `live_…`, for one missing); every `publicStatus` mapping above; `statusAfterRefunds(100n, 0n) === 'done'`, `(100n, 40n) === 'partial_refunded'`, `(100n, 100n) === 'refunded'`. `parseEnv` defaults `TOSS_API_URL` and `TOSS_TIMEOUT_MS`. Fake: approve → confirm with matching amount → `DONE`; a second confirm with the same key returns the identical body; cancel 40 then 60 → `PARTIAL_CANCELED` then `CANCELED`, two `cancels`; `cancelExternally` adds a cancel without a call.
- [ ] **Step 2: Run** `npm run test:unit -w apps/api -- payment-rules env` and `npm run test:int -w apps/api -- fake-toss` — Expected: FAIL.
- [ ] **Step 3: Implement.** Fake in plain Node `http`, listening on port 0 unless `FAKE_TOSS_PORT` is set; runnable standalone (`node apps/api/test/fake-toss.mjs` listens on `FAKE_TOSS_PORT`, used by e2e in Task 9). In standalone mode it also accepts `POST /__approve {orderId, amount}` → `{ paymentKey }` so e2e can authorise without the browser SDK.
- [ ] **Step 4: Run** the same commands — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Add deposit rules, Toss settings and a fake Toss server`.

---

### Task 2: Schema

**Files:**
- Modify: `apps/api/prisma/schema.prisma`; Create: migration `stage9_payments` (via `npx prisma migrate dev --name stage9_payments`, then hand-add the partial unique indexes)
- Modify: `apps/api/src/tenancy/tenant-db.ts` (`payment`, `paymentRefund` in `SCOPED_MODELS`)
- Modify: `packages/shared/src/api-types.ts`
- Test: `apps/api/test/payments-schema.int.test.ts`

**Schema:**
- `enum PaymentStatus { ready confirming done aborted expired partial_refunded refunded }`, `enum RefundStatus { requested done failed }`, `enum RefundSource { staff external }`.
- `Payment` → `payments`: `id`, `tenantId`, `versionId` (relation `[tenantId, versionId]` → QuoteVersion, `onDelete: Cascade`), `orderId @unique`, `orderName`, `amount BigInt`, `status PaymentStatus @default(ready)`, `paymentKey String? @unique`, `method String?`, `approvedAt`, `refundedAmount BigInt @default(0)`, `receiptUrl String?`, `lastError String?`, `confirmingSince DateTime?`, `createdAt`, `updatedAt`; `@@unique([tenantId, id])`, `@@index([status, updatedAt])`.
- `PaymentRefund` → `payment_refunds`: `id`, `tenantId`, `paymentId` (`[tenantId, paymentId]` → Payment, `onDelete: Cascade`), `source RefundSource`, `idempotencyKey String? @unique`, `amount BigInt`, `reason String`, `actorId String?` (→ User like other actor columns, `onDelete: Restrict`), `status RefundStatus`, `tossTransactionKey String? @unique`, `lastError String?`, `createdAt`, `updatedAt`; `@@unique([tenantId, id])`.
- `NotificationKind` gains `payment_completed`, `payment_refunded`.
- Hand-added SQL: `CREATE UNIQUE INDEX payments_one_paid ON payments(version_id) WHERE status IN ('done','partial_refunded','refunded');` `CREATE UNIQUE INDEX payments_one_open ON payments(version_id) WHERE status IN ('ready','confirming');` `CREATE UNIQUE INDEX payment_refunds_one_open ON payment_refunds(payment_id) WHERE status = 'requested';` `CHECK (amount > 0)` on both tables; `CHECK ((source = 'staff') = (idempotency_key IS NOT NULL AND actor_id IS NOT NULL))` on refunds.

**Interfaces (shared types):**
- `PublicDepositStatus = "unpaid" | "processing" | "paid" | "partially_refunded" | "refunded"`.
- `PublicDeposit<D = string> = { amount: number; status: PublicDepositStatus; paidAt: D | null; receiptUrl: string | null; refundedAmount: number }`; `PublicQuoteView` gains `payment: PublicDeposit<D> | null`.
- `PaymentOrder = { orderId: string; orderName: string; amount: number; clientKey: string; customerName: string }`.
- `RefundView<D = string> = { id: string; amount: number; reason: string; source: "staff" | "external"; actorName: string | null; status: "requested" | "done" | "failed"; error: string | null; createdAt: D }`.
- `DepositView<D = string> = PublicDeposit<D> & { refunds: RefundView<D>[] }`; `VersionSummary` gains `deposit: DepositView<D> | null` (non-null only for `accepted` versions while payments are on); `VersionAction` gains `"refund"`; `NotificationKind` gains the two kinds.

- [ ] **Step 1: Write the failing integration test:** with raw inserts, a second `done` payment on one version fails; a second `ready` on one version fails while a `ready` beside an `aborted` succeeds; a second `requested` refund on one payment fails; an `external` refund with an `actor_id` fails; deleting the version deletes its payments and refunds.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- payments-schema` — Expected: FAIL.
- [ ] **Step 3: Implement** the schema, migration, scoped models and shared types; fix compile errors the new fields cause by returning `payment: null` / `deposit: null` for now.
- [ ] **Step 4: Run** the test, `npm run typecheck`, and the whole API integration suite — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Add the payment tables`.

---

### Task 3: Toss client

**Files:**
- Create: `apps/api/src/payments/toss.client.ts`; Test: `apps/api/test/toss-client.int.test.ts` (against the fake)

**Interfaces:**
- Produces: `TossPayment = { paymentKey: string; orderId: string; status: 'READY'|'IN_PROGRESS'|'WAITING_FOR_DEPOSIT'|'DONE'|'CANCELED'|'PARTIAL_CANCELED'|'ABORTED'|'EXPIRED'; totalAmount: number; balanceAmount: number; method: string | null; approvedAt: string | null; receipt: { url: string } | null; cancels: { transactionKey: string; cancelAmount: number; cancelReason: string; canceledAt: string }[] | null }`.
- Produces: `TossResult<T> = { ok: true; value: T } | { ok: false; kind: 'rejected'; status: number; code: string; message: string } | { ok: false; kind: 'unknown'; reason: 'timeout' | 'network' | 'server' }` (4xx → rejected, 5xx/timeout/network → unknown; 404 on a GET → rejected with code `NOT_FOUND_PAYMENT`).
- Produces: `@Injectable() TossClient` with `confirm(i: { paymentKey: string; orderId: string; amount: number }): Promise<TossResult<TossPayment>>`, `getPayment(paymentKey: string)`, `getByOrderId(orderId: string)`, `cancel(paymentKey: string, i: { amount: number; reason: string; idempotencyKey: string })`; reads `TOSS_SECRET_KEY`, `TOSS_API_URL`, `TOSS_TIMEOUT_MS`; never throws.

- [ ] **Step 1: Write the failing tests:** confirm sends Basic auth with the secret key and `Idempotency-Key` = orderId (check `fake.calls`); `failNext('reject')` → `{ ok: false, kind: 'rejected', code: 'REJECT_CARD_COMPANY' }`; `failNext('timeout')` with `TOSS_TIMEOUT_MS=300` → `{ kind: 'unknown', reason: 'timeout' }`; `failNext('server')` → unknown/server; closed server port → unknown/network; `getByOrderId` of an unknown order → rejected `NOT_FOUND_PAYMENT`; cancel passes `cancelAmount`, `cancelReason`, the key.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- toss-client` — Expected: FAIL.
- [ ] **Step 3: Implement** with `fetch` + `AbortSignal.timeout`. Log `{ op, orderId|paymentKey, status|reason, durationMs }` only.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Add the Toss client`.

---

### Task 4: Customer payment (order, confirm, public view)

**Files:**
- Create: `apps/api/src/payments/payments.module.ts`, `payments.service.ts`, `public-payments.controller.ts`, `payments.dto.ts`
- Modify: `apps/api/src/app.module.ts`, `apps/api/src/links/public-links.service.ts` (fill `payment`), `apps/api/src/notifications/notifications.service.ts` + `recipients.ts`
- Test: `apps/api/test/payments-public.int.test.ts`

**Interfaces:**
- Consumes: Task 1 rules, Task 3 `TossClient`, `acceptedQuote` helper, `AuditService.record`, the notification bus.
- Produces: `PaymentsService.openOrder(link): Promise<PaymentOrder>`; `confirm(link, i: { paymentKey: string; orderId: string; amount: number }): Promise<PublicDeposit>`; `applyTossState(tx, payment, toss: TossPayment, via: 'confirm' | 'webhook' | 'reconcile'): Promise<{ notify: string[] }>` — the one place that maps a Toss payment onto our row (DONE with matching `orderId` and `totalAmount === amount` → `done`; cancels → Task 6's external-refund rule; ABORTED/EXPIRED → `aborted`/`expired`), conditional on the current status, idempotent.
- Produces: `NotificationsService.recordPayment(tx, e: { tenantId: string; versionId: string; kind: 'payment_completed' | 'payment_refunded'; actorId: string | null }): Promise<string[]>`; `paymentRecipients(i: { authorId: string; approverId: string | null; actorId: string | null }): string[]`.
- Routes (under `public/links/:token`, same throttling and link rules as `PublicLinksController`): `POST payment` → 200 `PaymentOrder`; `POST payment/confirm` `{ paymentKey (1–200), orderId (6–64), amount (int ≥ 1) }` → 200 `PublicDeposit`, or 202 `PublicDeposit` with status `processing` when the outcome is unknown.

- [ ] **Step 1: Write the failing tests** (API with `TOSS_*` pointing at the fake):
  - `GET /public/links/:token` before acceptance → `payment: null`; after → `{ amount: <10% floor>, status: 'unpaid' }`; with keys unset → `null`, and `POST payment` → 404.
  - `POST payment` twice → same `orderId`; amount from the server; `clientKey` returned.
  - Happy path: `fake.approve` → confirm → 200 `paid`, `paidAt`, `receiptUrl`; one audit `payment.completed`; author and approver each get a `payment_completed` notification.
  - "confirm twice": the same confirm again → 200 `paid`, fake saw one confirm per idempotency key, one `done` row.
  - Amount mismatch → 400 `AMOUNT_MISMATCH`, fake saw no confirm. Another version's orderId → 404.
  - `failNext('reject')` → 400 with the Toss code, row `aborted`, next `POST payment` → a new orderId.
  - `failNext('timeout')` → 202 `processing`; `GET` shows `processing`; `POST payment` → 409 `PAYMENT_PROCESSING`.
  - After paid: `POST payment` → 409 `PAYMENT_DONE`. A declined or not-yet-accepted link → 404 on both routes.
  - Concurrent: two confirms together → one Toss confirm, both end `paid`.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- payments-public` — Expected: FAIL.
- [ ] **Step 3: Implement.** Confirm: in one transaction lock the payment row, check ownership/amount, `ready → confirming` (`confirmingSince = now`); call Toss outside the transaction; then a transaction with `applyTossState`. If the row is already `confirming` by another request, poll the row for up to 5 s, then answer with what it shows. Rejected → `aborted` + `lastError = code`. Publish notifications after commit.
- [ ] **Step 4: Run** the test file and the whole API integration suite — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Let customers pay the deposit through their link`.

---

### Task 5: Webhook and reconcile

**Files:**
- Create: `apps/api/src/payments/webhooks.controller.ts`, `payments-reconcile.service.ts`, `payments.scheduler.ts`
- Test: `apps/api/test/payments-webhook.int.test.ts`, `apps/api/test/payments-reconcile.int.test.ts`

**Interfaces:**
- Consumes: `applyTossState` (Task 4), `TossClient`.
- Produces: `POST /v1/webhooks/toss` (`@Public()`, reachable without the web proxy secret the way `/v1/integrations/inquiries` is, throttle 120/min) → 200 `{ ok: true }`; 500 only when our DB fails. `PaymentsReconcileService.run(now: Date): Promise<{ confirmed: number; aborted: number; expired: number; refunds: number }>` under a Postgres advisory lock (skip when held). `PaymentsScheduler` like `ExpiryScheduler`: queue `payments`, scheduler id `payments-reconcile`, every 5 minutes, only with `WORKER_ENABLED` and payments on.
- Produces: duplicate rule inside `applyTossState`: Toss says `DONE` for a row that is `aborted`/`expired` while another payment of the same version is already paid → this row stays out of the "one paid" index (keep it `aborted`, set `paymentKey`), and after commit cancel it in full at Toss with key `dup-${paymentKey}` and reason `중복 결제 자동 환불`; audit `payment.reconciled`. No refund row (the row was never paid in sitequote); a failed or unknown cancel is retried by the next reconcile run, which re-sends with the same key while Toss still reports `DONE` for an `aborted` row.
- Refund reconcile (`requested` refunds) and the external-cancel rule are added to `run` and `applyTossState` in Task 6.

- [ ] **Step 1: Write the failing tests:**
  - Webhook for an unknown orderId → 200, nothing written. Non-`PAYMENT_STATUS_CHANGED` event → 200, nothing.
  - "forged webhook": a `ready` order, a webhook body claiming `DONE` with a made-up paymentKey → Toss lookup 404 → row unchanged.
  - Webhook after a timed-out confirm (fake has it `DONE`) → `done`, one notification; the same webhook again → no second notification.
  - Webhook with a body whose `orderId` differs from Toss's answer → unchanged.
  - "timeout then reconcile": confirm timed out, no webhook, `run(now + 3 min)` → `done`, notified.
  - `confirming` where Toss has nothing, `run(now + 11 min)` → `aborted`; at `now + 5 min` it stays `confirming`.
  - `ready` older than 30 minutes with no Toss payment → `expired`.
  - "late duplicate": order A `aborted` by reconcile; customer pays order B (`done`); then Toss reports A `DONE` (webhook) → the fake saw a full cancel of A with key `dup-<A's paymentKey>`, A stays `aborted`, B stays `paid`, public status stays `paid`; a second webhook for A sends the same key again (fake answers the first response).
  - Two `run` calls in parallel → the second returns all zeros.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- payments-webhook payments-reconcile` — Expected: FAIL.
- [ ] **Step 3: Implement.** Webhook reads `data.paymentKey`/`data.orderId` only as hints and always re-reads via `getPayment`. Reconcile uses `getByOrderId` for orders and never re-sends a confirm.
- [ ] **Step 4: Run** both files and the whole API integration suite — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Reconcile payments from Toss webhooks and a 5-minute sweep`.

---

### Task 6: Staff deposit view and refunds

**Files:**
- Create: `apps/api/src/payments/refunds.controller.ts`
- Modify: `payments.service.ts`, `apps/api/src/quotes/quote-views.ts` (fill `deposit`, add `refund` to allowed actions), `apps/api/src/quotes/quote-state.ts` if allowed actions live there
- Test: `apps/api/test/payments-refunds.int.test.ts`

**Interfaces:**
- Produces: `POST /v1/quotes/:id/versions/:no/payment/refunds` `{ amount: int ≥ 1, reason: 1–200 chars }`, header `Idempotency-Key` (UUID) required → 201 `DepositView` (refund `done` or `failed`), 202 `DepositView` while the outcome is unknown. Roles `owner`, `manager`; others 403. 400 without the header.
- Produces: `PaymentsService.refund(user, versionRef, i: { amount: number; reason: string; idempotencyKey: string }): Promise<{ deposit: DepositView; settled: boolean }>`; `retryRefund(refundId: string): Promise<void>` (re-sends the same cancel; matches by the returned last `transactionKey`, never by amount).
- Produces: external-cancel rule used by `applyTossState`: each Toss `cancels[].transactionKey` not on any refund row → a `done` refund with `source: 'external'`, `reason = cancelReason`, notification `payment_refunded` with no actor, audit `payment.reconciled`. `refundedAmount` always equals the sum of `done` refunds; status from `statusAfterRefunds`.
- `allowedActions` includes `refund` when the version has a `done`/`partial_refunded` payment, the user is owner/manager, and no refund is `requested`.

- [ ] **Step 1: Write the failing tests:**
  - Paid deposit (helper: accepted quote + approve + confirm). Owner refunds 300,000 → `partially_refunded`, `refundedAmount` 300000, refund `done` with `actorName`; then the rest → `refunded`. Audit `payment.refund_requested` + `payment.refunded` per refund. The author gets `payment_refunded`; the acting owner does not.
  - Same `Idempotency-Key` twice → same refund, fake saw one cancel.
  - Over the balance → 422 `REFUND_TOO_LARGE`, no Toss call. Estimator → 403. Without the header → 400. Another company's quote → 404.
  - "concurrent refunds": two different keys for the full balance at once → one `done`; the other 409 `REFUND_IN_PROGRESS` or 422; fake saw one cancel.
  - `failNext('timeout')` on cancel → 202, refund `requested`, `refund` missing from allowed actions; reconcile `run(now + 3 min)` → `done` via a re-send with the same key (fake returns the first response).
  - `failNext('reject')` → refund `failed` with the code, balance unchanged, audit `payment.refund_failed`.
  - `fake.cancelExternally(…, 100000, '테스트 취소')` + webhook → an `external` refund row, `refundedAmount` 100000, staff view shows it with `actorName: null`.
  - `GET /v1/quotes/:id` shows `deposit` for the accepted version, `null` for others.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- payments-refunds` — Expected: FAIL.
- [ ] **Step 3: Implement.** Add `requested` refunds older than 2 minutes to `PaymentsReconcileService.run` (via `retryRefund`) and the external-cancel rule to `applyTossState`. Refund: transaction 1 locks the payment (`SELECT … FOR UPDATE` via the tenant-db raw helper pattern), checks the balance minus any `requested`, inserts `requested`; Toss call outside; transaction 2 settles from the cancel response (last `cancels` entry's `transactionKey`).
- [ ] **Step 4: Run** the file, `payments-reconcile`, and the whole API integration suite — Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Show the deposit to staff and refund it`.

---

### Task 7: Demo

**Files:**
- Modify: `apps/api/test/demo-reset.int.test.ts` (case), `apps/api/src/demo/demo-reset.service.ts` only if the cascade does not already cover it
- Modify: `apps/api/src/notifications/*` only if the demo reset deletes notifications by kind

- [ ] **Step 1: Write the failing test:** in the demo company, pay the deposit of the seeded accepted quote (demo customer link) and refund part of it; reset → no `payments`/`payment_refunds` rows for the demo tenant, the seeded accepted quote's link shows `payment.status === 'unpaid'` again, and the reset returned true.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- demo-reset` — Expected: FAIL only if the cascade misses something; if it passes at once, keep the test as the guard and note it in the commit.
- [ ] **Step 3: Implement** whatever the test shows missing.
- [ ] **Step 4: Run** `demo-reset demo-scheduler demo-guard` integration tests — Expected: PASS.
- [ ] **Step 5: Commit** `test(api): Cover payments in the demo reset`.

---

### Task 8: Customer screens

**Files:**
- Create: `apps/web/src/components/DepositPanel.tsx` (+ `.module.css`), `apps/web/src/app/q/[token]/payment/success/page.tsx`, `apps/web/src/app/q/[token]/payment/fail/page.tsx`, `apps/web/src/lib/deposit.ts` (+ test)
- Modify: `apps/web/src/app/q/[token]/page.tsx`, `actions.ts` (+ test), `apps/web/package.json`

**Interfaces:**
- Consumes: `PublicQuoteView.payment`, `PaymentOrder`, the two public routes via `publicApi`.
- Produces: `depositLabel(status: PublicDepositStatus): string` (the five Korean statuses); `tossFailMessage(code: string | null): string` (`PAY_PROCESS_CANCELED` / `USER_CANCEL` → `결제를 취소했습니다.`, anything else → `결제하지 못했습니다. 다시 시도해 주세요.`); server action `startDepositPayment(token: string): Promise<PaymentOrder | { error: string }>`.

- [ ] **Step 1: Write the failing unit tests** for `depositLabel`, `tossFailMessage`, and `startDepositPayment` mapping 409 `PAYMENT_PROCESSING` / `PAYMENT_DONE` to the processing copy / a refresh.
- [ ] **Step 2: Run** `npm run test:unit -w apps/web` — Expected: FAIL.
- [ ] **Step 3: Implement.** Panel under the totals for `payment !== null`: `unpaid` → amount (`계약금(10%)`), button `계약금 결제하기`, the test-payment note; click → `startDepositPayment` → Toss SDK (`loadTossPayments(clientKey)`, `payment({ customerKey: ANONYMOUS })`, `requestPayment({ method: 'CARD', amount: { currency: 'KRW', value }, orderId, orderName, customerName, successUrl: <origin>/q/<token>/payment/success, failUrl: <origin>/q/<token>/payment/fail })` — confirm the exact SDK calls in the current docs). `processing` → the processing copy, no button. `paid`/`partially_refunded`/`refunded` → status, paid time, refunded amount, receipt link. Success page (server): read `paymentKey`, `orderId`, `amount`, call confirm, render the panel result; refresh-safe (confirm is idempotent). Fail page: `tossFailMessage(code)` and a link back to `/q/<token>`. Never call confirm from the fail page.
- [ ] **Step 4: Run** `npm run test:unit -w apps/web`, `npm run typecheck`, `npm run lint` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Let customers pay the deposit`.

---

### Task 9: Staff screens, e2e and docs

**Files:**
- Create: `apps/web/src/components/DepositStaffPanel.tsx` (+ css)
- Modify: `apps/web/src/app/(staff)/quotes/[id]/page.tsx`, `actions.ts`, `apps/web/src/lib/notification-text.ts` (+ test), `apps/web/src/lib/action-messages.ts` (+ test)
- Create: `apps/web/e2e/payment.spec.ts`; Modify: `apps/web/playwright.config.ts` (start `node apps/api/test/fake-toss.mjs` with `FAKE_TOSS_PORT=4010`; API env `TOSS_CLIENT_KEY=test_ck_e2e`, `TOSS_SECRET_KEY=test_sk_e2e`, `TOSS_API_URL=http://localhost:4010`), `.github/workflows/*` only if the e2e job needs it
- Modify: `README.md`, `.env.example`, `render.yaml` (env keys, `sync: false`)

**Interfaces:**
- Consumes: `VersionSummary.deposit`, `VersionAction` `refund`, the refund route.
- Produces: `notificationText` for `payment_completed` / `payment_refunded` (copy above), href to the quote; server action `refundDeposit(quoteId: string, versionNo: number, form: FormData)` that sends the `Idempotency-Key` from a hidden field generated when the form renders (`crypto.randomUUID()`), so a double submit reuses it.

- [ ] **Step 1: Write the failing unit tests** for the two notification texts and the refund error messages (`REFUND_TOO_LARGE` → `남은 금액보다 많이 환불할 수 없습니다.`, `REFUND_IN_PROGRESS` → `다른 환불을 처리하고 있습니다.`).
- [ ] **Step 2: Run** `npm run test:unit -w apps/web` — Expected: FAIL.
- [ ] **Step 3: Implement** the panel on the accepted version: amount, status, paid time, receipt link, refunds table (amount, reason, who — `Toss에서 직접 취소` for external —, when, result), and for `refund` in allowed actions a form (amount defaulting to the balance, reason) with a confirm step.
- [ ] **Step 4: Write the e2e test** `payment.spec.ts`: accept a quote (existing helpers), open the customer link → `계약금 결제하기` visible; instead of the Toss window, the test calls the fake's `/__approve` with the order from `POST /v1/public/links/:token/payment`, then visits the success URL → `결제 완료`; the manager's quote page shows `결제 완료`, refunds part with a reason → `일부 환불` on both pages; the author's bell shows `계약금이 결제되었습니다 · …`.
- [ ] **Step 5: Run** `PW_CHANNEL=chrome npm run test:e2e -w apps/web -- payment`, then the whole e2e suite — Expected: PASS.
- [ ] **Step 6: Docs.** README section "계약금 결제 (9단계)": flow diagram, the status table, the three confirmation paths, refund rules, test-keys-only guard, and the user's setup steps (Toss 개발자센터 test keys → Render `TOSS_CLIENT_KEY`/`TOSS_SECRET_KEY` → webhook URL `https://sitequote-api.onrender.com/v1/webhooks/toss` for `PAYMENT_STATUS_CHANGED`). Korean, short sentences, like the existing sections.
- [ ] **Step 7: Run** `npm run lint && npm run typecheck && npm run test:unit && npm run test:int` at the root — Expected: all PASS.
- [ ] **Step 8: Commit** `feat(web): Show deposits to staff and refund them` and `docs: Describe the deposit payment`.

## After merge (user steps)

1. Toss 개발자센터: sign up, copy the test client and secret keys (API 개별 연동 keys).
2. Render: set `TOSS_CLIENT_KEY`, `TOSS_SECRET_KEY` on the API service; redeploy.
3. Toss 개발자센터 → 웹훅: add `https://sitequote-api.onrender.com/v1/webhooks/toss`, event `PAYMENT_STATUS_CHANGED`.
4. Live check together: pay with a test card on a demo accepted quote, refund part, check the webhook log; record the measured times in the README.
