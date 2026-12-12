# Stage 3a: Quote Requests, Quotes and Internal Approval (API) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff register quote requests, turn one into a numbered quote, write versions with line items whose totals the server computes, and move a version through submit → internal approve / reject under one transition table, with history, role rules and race safety.

**Architecture:** New tenant-owned models (`QuoteRequest`, `Quote`, `QuoteVersion`, `QuoteItem`, `QuoteTransition`, `QuoteNumberCounter`) go through `TenantDb`. A pure `quote-state` module holds every status, every action and the rules for who may take it; the service applies a transition with one conditional update (`WHERE status = <expected>`), writes history in the same transaction, and answers 409 when it lost a race. Money is integer KRW computed with BigInt in a pure `money` module. Customer-facing states (sent, accepted, …) are declared now and wired in stage 4. Staff screens are stage 3b.

**Tech Stack:** NestJS 12, Prisma 7 (migrations, raw SQL for the partial unique index and the counter), class-validator, Vitest + supertest on real Postgres.

**Spec:** `docs/superpowers/specs/2026-12-13-sitequote-design.md` (§3 roles, §4.1 requests, §4.2 versions and states, §6)

## Global Constraints

- Request fields: customer name, phone, email (optional), region, category (공사 분야), description — matching jayeon's inquiry form.
- One quote per request; a quote has many versions. Number per company per year: `Q-2027-0012` (4-digit, zero-padded; year by Asia/Seoul time).
- Version content: items (공종명 `name`, 규격 `spec`, 단위 `unit`, 수량 `quantity`, 단가 `unitPrice`, 비고 `note`) and 유효기간 `validUntil`.
- Content changes only while the version is `draft` (작성중). After that it is fixed; change it with a new version.
- At most one live version (`draft` … `sent`) per quote.
- Every transition is defined in one place (the transition table); anything not allowed, or outside the caller's role, is refused.
- Reject (반려) needs a reason. Every transition is recorded: who, when, from → to, reason.
- Transitions update only when the current status is the expected one; the loser of a race gets **409 `이미 처리됨`** (message `Already handled`).
- Money: integer KRW. Server computes line amounts, subtotal, VAT and total and stores them on the version.
- Approval (§3): an estimator cannot approve their own version; owners and managers also need someone else to approve their own — except when the company has exactly one approver (owner + manager count = 1): then the owner may approve their own, and the history records it (`selfApproved: true`).
- Everything company-owned goes through `TenantDb`; another company's ids answer 404.
- Commits: Conventional Commits, no Claude attribution lines.

## Plan decisions (builder calls the spec leaves open)

- Status names: `draft` 작성중, `in_review` 내부검토, `ready_to_send` 발송대기, `sent` 고객검토, `accepted` 계약확정, `changes_requested` 수정요청, `declined` 거절, `expired` 만료, `withdrawn` 회수됨, `superseded` 대체됨 (a version replaced by a newer one). Stage 3a implements `submit`, `approve`, `reject` and `supersede`; the rest are declared for stage 4.
- Only the version's author edits and submits it. Approve/reject are owner and manager actions.
- A new version can be started in 3a when the live version is `ready_to_send` (approved but not sent): the old one becomes `superseded`. Stage 4 adds new versions after `changes_requested`, `expired` and `withdrawn`.
- Amounts: `quantity` up to 3 decimals (stored `Decimal(12,3)`, sent as a string like `"12.5"`), `unitPrice` an integer 0 – 10,000,000,000. Line amount = `quantity × unitPrice` rounded half-up to the won; VAT = `floor(subtotal / 10)` (10%, 원 미만 절사); total = subtotal + VAT; at most 200 items; a total above 1,000,000,000,000 is rejected. Stored as `BIGINT`, returned as JSON numbers (exact below 2^53).

## Review Focus

1. Two approvers press approve on the same version at once → one 200, the other 409 `Already handled`; one history row. — Task 5 test.
2. Editing content of a version that is `in_review` (direct API call) → 409, content and totals unchanged. — Task 4 test.
3. Boundary money (`quantity "0.001"`, `"999999.999"`, unit price 10,000,000,000; 1,000 × ₩333 with 0.5 rounding cases) → exact integers, never float drift; over-cap totals → 400. — Task 3 tests.
4. The author approving their own version → 403; the only approver (owner, no managers) approving their own → 200 with `selfApproved: true` in history. — Task 5 tests.
5. Two "new version" requests at once → exactly one new version; a database partial unique index makes a second live version impossible. — Task 6 test.

---

### Task 1: Stage-2 carry-overs

**Files:**
- Modify: `apps/api/src/tenancy/tenant-db.ts`
- Create: `apps/api/test/whitelist.int.test.ts`

**Interfaces:**
- Produces: `TenantClient` narrowed to the scoped models plus `$transaction` (no `tenant`, `refreshToken`, `$queryRaw`, `$executeRaw`). Each later task adds its models to the scoped list **and** this type. The raw SQL needed inside a tenant transaction (Stage 2's role-change lock) goes through a named method on `TenantDb`, not the client: `lockUsers(tx, tenantId, ids): Promise<{ id: string; role: Role }[]>`.

- [ ] **Step 1: Failing tests** — `whitelist.int.test.ts`: `'invite with tenantId or role owner is 400'`, `'accept with tenantId, role or email is 400'`, `'role change with tenantId is 400'`. Add a type-level test to `test/tenant-db.int.test.ts`: `// @ts-expect-error` on `tenantDb.for(id).refreshToken` and `.$queryRaw` (typecheck fails until narrowed).
- [ ] **Step 2: Run** — the whitelist tests pass already (probe in the stage-2 review): ledger them as pins. `npm run typecheck -w apps/api` → FAIL (unused `@ts-expect-error`).
- [ ] **Step 3: Implement** the narrowed type and `lockUsers`; move `MembersService`'s raw lock onto it.
- [ ] **Step 4: Run** typecheck and `test:int` → pass.
- [ ] **Step 5: Commit** — `refactor(api): Narrow the tenant client and pin whitelist rejections`

### Task 2: Quote requests

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (+ migration `quote_requests`), `apps/api/src/tenancy/tenant-db.ts`, `apps/api/src/app.module.ts`, `apps/api/test/tenant-isolation.int.test.ts`
- Create: `apps/api/src/quote-requests/{quote-requests.module,controller,service,dto}.ts`, `apps/api/test/quote-requests.int.test.ts`

**Interfaces:**
- Produces model `QuoteRequest { id uuid; tenantId; customerName String; customerPhone String; customerEmail String?; region String; category String; description String; source QuoteRequestSource @default(staff) /* enum staff | integration (stage 7) */; createdById uuid? (composite FK to User); createdAt; @@unique([tenantId, id]); @@index([tenantId, createdAt]) }`.
- Routes (any staff):
  - `POST /v1/quote-requests` → 201 request. Validation: name 1–50, phone Korean digits after removing `-` and spaces (`^0\d{8,10}$`, stored as digits), email optional and normalized with `normalizeEmail`, region 1–50, category 1–50, description 1–2000.
  - `GET /v1/quote-requests?cursor=&limit=` → newest first, `limit` 1–50 (default 20), `{ items, nextCursor }` with an opaque cursor (`createdAt|id`). Each item carries `quoteId` (null until a quote exists — Task 4 fills it).
  - `GET /v1/quote-requests/:id` → request; another company's id 404.

- [ ] **Step 1: Failing tests** — `'staff registers a request and reads it back'` (phone `010-1234-5678` stored `01012345678`); `'email is optional and normalized'`; `'rejects a bad phone and an empty description'` (400); `'lists newest first with a cursor'` (25 requests → 20 + 5, no overlap); isolation sweep: `GET /quote-requests/:id` of B → 404 and B's ids absent from A's list.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** (model in `TenantDb` scope list and type).
- [ ] **Step 4: Run, expect PASS**; full suite green.
- [ ] **Step 5: Commit** — `feat(api): Register and list quote requests`

### Task 3: Money

**Files:**
- Create: `apps/api/src/quotes/money.ts`, `apps/api/src/quotes/money.test.ts`

**Interfaces:**
- Produces: `type ItemInput = { quantity: string; unitPrice: number }`; `lineAmount(quantity: string, unitPrice: number): bigint`; `computeTotals(items: ItemInput[]): { lines: bigint[]; subtotal: bigint; vat: bigint; total: bigint }` — throws `MoneyError` when a quantity is not `^\d{1,9}(\.\d{1,3})?$`, a price is not an integer in 0–10,000,000,000, or the total exceeds 1,000,000,000,000. Pure BigInt arithmetic on milli-units; no `Number` multiplication.

- [ ] **Step 1: Failing tests** — `'1.5 × 333 rounds half-up to 500'` (499.5 → 500); `'0.001 × 1 rounds to 0'`; `'0.0005 has too many decimals'` (throws); `'999999.999 × 1,000,000 is exact'` (= 999,999,999,000); `'VAT is 10% rounded down'` (subtotal 12,345 → 1,234; total 13,579); `'empty list totals zero'`; `'a total over one trillion throws'`; `'a fractional or negative unit price throws'`.
- [ ] **Step 2: Run, expect FAIL** (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit** — `feat(api): Compute quote amounts in integer won`

### Task 4: Quotes, numbering and draft content

**Files:**
- Modify: `schema.prisma` (+ migration `quotes`), `tenant-db.ts`, `app.module.ts`, `quote-requests.service.ts` (`quoteId`), `tenant-isolation.int.test.ts`
- Create: `apps/api/src/quotes/{quotes.module,quotes.controller,quotes.service,quotes.dto,quote-number}.ts`, `quote-number.test.ts`, `apps/api/test/quotes.int.test.ts`

**Interfaces:**
- Produces models (all with `tenantId`, composite FKs `(tenantId, x)` → `(tenantId, id)`, `@@unique([tenantId, id])`, `onDelete: Cascade, onUpdate: Restrict`):
  - `QuoteNumberCounter { tenantId; year Int; last Int; @@id([tenantId, year]) }` — not in `TenantDb` (used only by `nextQuoteNumber`).
  - `Quote { id; tenantId; requestId (unique per tenant: @@unique([tenantId, requestId])); number String (@@unique([tenantId, number])); createdById; createdAt }`
  - `QuoteVersion { id; tenantId; quoteId; versionNo Int (@@unique([tenantId, quoteId, versionNo])); status QuoteStatus @default(draft); authorId; validUntil DateTime @db.Date; subtotal BigInt @default(0); vat BigInt @default(0); total BigInt @default(0); createdAt; updatedAt }`
  - `QuoteItem { id; tenantId; versionId; position Int; name; spec String?; unit; quantity Decimal @db.Decimal(12,3); unitPrice BigInt; amount BigInt; note String? }`
  - `enum QuoteStatus { draft in_review ready_to_send sent accepted changes_requested declined expired withdrawn superseded }`
- `formatQuoteNumber(year: number, seq: number): string` (`Q-2027-0012`; 5+ digits stay unpadded beyond 4) and `quoteYear(now: Date): number` (Asia/Seoul). `nextQuoteNumber(tx, tenantId, now)` = one `INSERT … ON CONFLICT (tenant_id, year) DO UPDATE SET last = last + 1 RETURNING last`.
- Routes:
  - `POST /v1/quote-requests/:id/quote` (any staff) → 201 `{ id, number, versions: [{ versionNo: 1, status: 'draft' }] }`; second time → 409. Version 1: author = caller, `validUntil` = today (Seoul) + 30 days, no items.
  - `GET /v1/quotes` → `{ items: [{ id, number, customerName, liveVersion: { versionNo, status, total } | null, createdAt }], nextCursor }` (same cursor scheme as Task 2).
  - `GET /v1/quotes/:id` → quote, its request summary, and every version `{ versionNo, status, authorId, total, createdAt }`.
  - `GET /v1/quotes/:id/versions/:no` → version with items (quantity as string, money as numbers) and totals; history comes in Task 5.
  - `PUT /v1/quotes/:id/versions/:no/content { validUntil, items[] }` → replaces all items, recomputes and stores totals; only the author, only in `draft` (conditional on status inside the transaction: `UPDATE … WHERE status = 'draft'` first, 0 rows → 409 `Version is not editable`). `validUntil` must not be before today (Seoul). `MoneyError` → 400 with its message.

- [ ] **Step 1: Failing tests** — `quote-number.test.ts`: `'formats Q-2027-0012'`, `'uses the Seoul year at 2026-12-31T15:00Z'` (→ 2027). `quotes.int.test.ts`: `'creating a quote numbers it and opens version 1 as a draft'`; `'two quotes created at once get consecutive numbers'` (`Promise.all` of 2 → `…-0001`, `…-0002`); `'a request has at most one quote'` (409); `'the author saves items and the server computes totals'` (two items → stored line amounts, subtotal, VAT, total); `'content of an in_review version cannot change'` (set status via raw client → 409, items unchanged — Review Focus 2); `'another staff member cannot edit the author's draft'` (403); `'a past validUntil is 400'`; `'over-cap totals are 400'`; isolation sweep: B's quote id on `GET /quotes/:id`, `GET …/versions/1`, `PUT …/content`, and B's request id on `POST /quote-requests/:id/quote` → 404.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS**; full suite green.
- [ ] **Step 5: Commit** — `feat(api): Create numbered quotes and edit draft versions`

### Task 5: The transition table and internal approval

**Files:**
- Create: `apps/api/src/quotes/quote-state.ts`, `quote-state.test.ts`, `apps/api/test/quote-transitions.int.test.ts`
- Modify: `schema.prisma` (+ migration `quote_transitions`), `tenant-db.ts`, `quotes.service.ts`, `quotes.controller.ts`, `tenant-isolation.int.test.ts`

**Interfaces:**
- Produces model `QuoteTransition { id; tenantId; versionId; actorId uuid? (null = customer, stage 4); action String; fromStatus QuoteStatus; toStatus QuoteStatus; reason String?; selfApproved Boolean @default(false); createdAt }`.
- `quote-state.ts` (pure, the one transition table):
  - `type QuoteAction = 'submit' | 'approve' | 'reject' | 'supersede'` (stage 4 adds `send`, `accept`, `request_changes`, `decline`, `expire`, `withdraw`, `resend`).
  - `TRANSITIONS: Record<QuoteAction, { from: QuoteStatus; to: QuoteStatus; needsReason: boolean }>` — submit draft→in_review; approve in_review→ready_to_send; reject in_review→draft (reason); supersede ready_to_send→superseded.
  - `checkActor(action, actor: { id; role }, version: { authorId }, approverCount: number): { allowed: true; selfApproved: boolean } | { allowed: false; reason: 'role' | 'own_version' }` — submit: author only; approve/reject: owner or manager and not the author, except approve by an owner when `approverCount === 1` (→ `selfApproved: true`); reject of your own version is also refused unless the same single-approver exception applies.
- Routes: `POST /v1/quotes/:id/versions/:no/submit`, `…/approve`, `…/reject { reason }` (1–500 chars). Each: load version (404), `checkActor` (403), then in one transaction `updateMany({ where: { id, status: from }, data: { status: to } })` → 0 rows → 409 `Already handled`; insert `QuoteTransition`. Submitting requires at least one item (409 `Add at least one item before submitting`). Returns the version summary.
- `GET /v1/quotes/:id/versions/:no` now includes `history: [{ action, fromStatus, toStatus, actor: { id, name } | null, reason, selfApproved, createdAt }]` oldest first.

- [ ] **Step 1: Failing tests** — `quote-state.test.ts`: one case per table row; `'an estimator cannot approve'`; `'an approver cannot approve their own version'`; `'the only approver may approve their own version, marked selfApproved'`; `'with two approvers, the owner cannot approve their own'`; `'reject needs a reason'` (`TRANSITIONS.reject.needsReason`). `quote-transitions.int.test.ts`: `'estimator submits, manager approves: ready_to_send with two history rows'`; `'reject without a reason is 400; with one it returns to draft and is editable again'`; `'two approvers approving at once: one 200, one 409, one history row'` (Review Focus 1); `'the author cannot approve their own version'` (owner+manager company, manager authors → manager approve 403 — Review Focus 4); `'a one-owner company: the owner approves their own version, selfApproved recorded'` (Review Focus 4); `'approve on a draft is 409'`; `'submitting an empty version is 409'`; isolation sweep for the three routes on B's quote → 404.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS**; full suite green.
- [ ] **Step 5: Commit** — `feat(api): Submit, approve and reject versions through one transition table`

### Task 6: New versions and the one-live-version rule

**Files:**
- Modify: migration `one_live_version` (raw SQL), `quotes.service.ts`, `quotes.controller.ts`, `tenant-isolation.int.test.ts`, `README.md`

**Interfaces:**
- Produces: partial unique index `CREATE UNIQUE INDEX quote_versions_one_live ON quote_versions (tenant_id, quote_id) WHERE status IN ('draft','in_review','ready_to_send','sent')` (Prisma can't express it; write the migration with `--create-only` and add the SQL).
- Route: `POST /v1/quotes/:id/versions` (owner, manager, estimator) → 201 new version: `versionNo` = max + 1, status `draft`, author = caller, items and `validUntil` copied (a past `validUntil` becomes today + 30 days), totals recomputed. Allowed only when the live version is `ready_to_send`; that version is superseded in the same transaction through the transition table (`supersede`, history row). Otherwise 409 `A new version can't be started now`. A unique violation on the index → 409 `Already handled`.

- [ ] **Step 1: Failing tests** — `'a new version supersedes the approved one and copies its items'`; `'a new version while a draft is live is 409'`; `'two new-version requests at once create exactly one'` (Review Focus 5); `'the database refuses a second live version'` (raw insert → unique violation); isolation sweep: `POST /quotes/:id/versions` on B → 404.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS**; whole repo: `npm run lint && npm run typecheck && npm run test:unit && npm run build && npm run test:int`.
- [ ] **Step 5: README** — a "견적 (3단계)" section: routes table, the status diagram for 3a, money rules, approval rules.
- [ ] **Step 6: Manual check** — in `/docs`: register a request → quote → items → submit (estimator) → approve (manager) → new version.
- [ ] **Step 7: Commit** — `feat(api): Start new versions and allow only one live version`

## Deferred on purpose

- Customer link, send, customer decisions, expiry, withdraw/resend, outbox, PDF: stage 4.
- Staff screens (sign-in, request list, quote editor, approval): stage 3b, which also moves the status names into `@sitequote/shared` (with a build step so the API can import it) and unifies the `/v1` prefix.
- Integration requests and masking for demo accounts: stage 7.
- A global per-email sign-in cap: still open from stage 2.
