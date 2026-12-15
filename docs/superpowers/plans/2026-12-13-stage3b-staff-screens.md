# Stage 3b — Staff Screens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can sign in and run the whole stage-3 flow in the browser: register a request, build a quote's items with live totals, submit, approve or reject, and start a new version.

**Architecture:** The Next.js app is a thin server-side client of the API. Tokens live in httpOnly cookies, and only server code (Server Components, Server Actions, `proxy.ts`) talks to the API through a server-only `API_URL`. `proxy.ts` refreshes an expiring access token before a page renders. `@sitequote/shared` gains a build step, so both apps import the same status names, labels, prefix and money arithmetic. The editor's live totals use the server's own rounding code. The API tells the screen which actions the caller may take, so buttons never guess at permissions.

**Tech Stack:** Next.js 16.5 (App Router, `cacheComponents`, Server Actions, `proxy.ts`), React 19, CSS Modules, `next/font/google` (IBM Plex Sans KR), Vitest, Playwright (`@playwright/test`, Chromium), NestJS 12 API from stage 3a.

**Spec:** `docs/superpowers/specs/2026-12-13-sitequote-design.md` (§3 roles, §4.1–4.2 requests and versions, §5 stack, §9 the builder owns layout and design). The 3a plan `docs/superpowers/plans/2026-12-13-stage3a-quotes-api.md` defines the API this plan consumes.

## Global Constraints

- Read the relevant guide in `node_modules/next/dist/docs/` before writing Next code (`apps/web/AGENTS.md`). In this version middleware is `proxy.ts` (`export function proxy(request: NextRequest)`), `refresh()` from `next/cache` works only inside Server Actions, and with `cacheComponents: true` every cookie or request read sits under a `<Suspense>` boundary (`app/guides/authentication-with-cache-components.md`).
- Tokens never reach browser JavaScript: cookies `sq_access` and `sq_refresh` are `httpOnly`, `sameSite: 'lax'`, `path: '/'`, and `secure` when `NODE_ENV === 'production'`. Max ages: access 15 minutes, refresh 14 days. Every API call comes from server code that imports `server-only`.
- `API_URL` is read only on the server, at request time, never at import or build time. When it is missing, throw `API_URL is not set`. `NEXT_PUBLIC_API_URL` is removed.
- UI copy is Korean. Status labels use the spec's words exactly: draft 작성중, in_review 내부검토, ready_to_send 발송대기, sent 고객검토, accepted 계약확정, changes_requested 수정요청, declined 거절, expired 만료, withdrawn 회수됨, superseded 대체됨. Role labels: owner 대표, manager 팀장, estimator 견적 담당.
- Money is shown as `1,938,750원` (`Intl.NumberFormat('ko-KR')` + `원`) with tabular numerals.
- No UI framework or component library: CSS Modules plus one `globals.css` holding the tokens below.
- Design tokens (spec §9 lets the builder choose; this is a quiet working tool for site estimators):
  - Colors: paper `#F3F5F4`, surface `#FFFFFF`, ink `#1E2622`, muted `#5E6963`, line `#D3DAD6`, accent (survey green) `#2E6A4F`.
  - Status colors: draft `#6B7570`, in_review `#A86B12`, ready_to_send `#2F5D87`, superseded `#9AA39E`, danger `#A23B3B`.
  - Type: IBM Plex Sans KR (400/500/700) for everything. Scale: 13 / 15 / 18 / 24 px. Money and quantities use `font-variant-numeric: tabular-nums`.
  - Layout: a top bar (company name, nav, user and role, 로그아웃), content left-aligned with a max width of 1120px, and tables in the column order of a Korean 내역서.
  - One signature element: the status track on the quote page. Stations 작성중 → 내부검토 → 발송대기 → 고객검토 → 계약확정 sit along one line, like a level line. Passed stations are filled, the current one is ringed in its status color, and stations stage 4 owns are dashed. Everything else stays plain.
- The API keeps every stage-3a behavior; all 102 integration tests stay green.
- Commits carry no Claude attribution (no Co-Authored-By trailer, no "Generated with" line).

## Review Focus

1. An access token expires while a person works (15 min idle, then a click) → the next page load refreshes it silently. A refresh token that was revoked or reused → back to `/login` once, with no redirect loop. — Task 4 tests `needsRefresh` and `refreshSession` plus an e2e test with an expired cookie.
2. `/login?next=//evil.example` or `?next=https://evil.example` → after sign-in the user lands on `/requests`, never off-site. — Task 4 `safeNext` test.
3. Two tabs on the same version: approve in one, then approve in the stale other → the form says `다른 사람이 먼저 처리했습니다` and the page shows the current status, not an error page. — Task 6 `messageFor` test plus the e2e "stale tab" test.
4. Editor input as people type it: unit price `45,000` (commas), quantity `12.5`, `1,5`, `12.5000` or empty, a blank row at the end → commas in the price are accepted; a bad quantity is flagged on its row before saving; blank rows are dropped; a server 400 is shown on the form and the typed rows stay. — Task 6 `parseRow` / `toPayload` tests.
5. Buttons by role and authorship: an estimator never sees 승인 or 반려; an author never sees 승인 on their own version (except the sole-owner case); after a rejection the author can edit again. — Task 3 `allowedActions` integration tests and the e2e flow.

---

### Task 1: API hardening (stage-3a deferred minors)

**Files:**
- Modify: `apps/api/src/common/cursor.ts`, `apps/api/src/quotes/quotes.controller.ts`, `apps/api/src/quotes/quotes.service.ts`, `apps/api/src/tenancy/tenant-db.ts`, `apps/api/src/members/members.service.ts`, `apps/api/src/quotes/money.test.ts`
- Create: `apps/api/src/common/version-no.pipe.ts`
- Test: `apps/api/test/quote-requests.int.test.ts`, `apps/api/test/quotes.int.test.ts`, `apps/api/test/quote-transitions.int.test.ts`, `apps/api/test/tenant-db.int.test.ts`

**Interfaces:**
- Produces: `VersionNoPipe` (a positive int up to 2,147,483,647, otherwise 404; non-numeric input → 400). `TenantDb.lockUsers(tx, ids)` and `TenantDb.nextQuoteSequence(tx, year)` lose their `tenantId` parameter: `for(tenantId)` stores `{ raw, tenantId }` in the WeakMap.

- [ ] **Step 1: Failing tests**
  - quote-requests: `'a well-formed cursor with a non-UUID id is 400'` (cursor = base64url of `2026-01-01T00:00:00.000Z|x`).
  - quotes: `'a version number beyond int32 is 404'` (`GET /v1/quotes/:id/versions/3000000000`).
  - quote-transitions: `'an empty draft cannot be submitted, and the failed submit leaves it a draft with no history row'`. Save one item, delete the items in the DB, then submit → 409 `Add at least one item before submitting`; the version is `draft`, and there are 0 `submit` transitions. This pins that the 409 rolls back `move()`. The race itself (a save of `[]` racing the submit) is closed by construction, because the count runs after the row lock. It is not reproducible deterministically over HTTP; ledger that.
  - money.test: `'unit price 10,000,000,000 is accepted'`, `'a total of exactly 1,000,000,000,000 is accepted'` (items `90 × 10,000,000,000` and `1 × 9,090,909,091` give subtotal 909,090,909,091, VAT 90,909,090,909 and total 1,000,000,000,000), `'1,000 × 333 is 333,000'`.
  - tenant-db: `'lockUsers uses the tenant of the transaction'` (call with only ids; returns only the scoped tenant's rows).
- [ ] **Step 2: Run, expect FAIL** — the cursor test is 500, the int32 test is 500, and the tenant-db test fails to compile. The money tests and the empty-submit test pass already: keep them as pins and ledger it.
- [ ] **Step 3: Implement** — `decodeCursor` checks the id against the UUID regex and throws `Invalid cursor`. `VersionNoPipe` replaces `ParseIntPipe` on every `:no`. In `transition()` for `submit`, move the item count after `move()`: the count runs while holding the row lock, and a 409 rolls the move back. Store the tenantId with the raw tx and update both callers.
- [ ] **Step 4: Run, expect PASS** — `npm run typecheck -w apps/api && npm run test:unit -w apps/api && npm run test:int -w apps/api`.
- [ ] **Step 5: Commit** — `fix(api): Harden cursors, version numbers and submit against races`

### Task 2: `@sitequote/shared` builds; one prefix, one vocabulary, one money module

**Files:**
- Modify: `packages/shared/package.json`, `packages/shared/tsconfig.json`, `packages/shared/src/index.ts`, `apps/api/src/app.setup.ts`, `apps/api/src/quotes/quotes.service.ts`, `apps/web/next.config.ts`
- Create: `packages/shared/tsconfig.build.json`, `packages/shared/src/money.ts` (moved from `apps/api/src/quotes/money.ts`), `packages/shared/src/money.test.ts` (moved), `packages/shared/src/vocabulary.ts`, `packages/shared/src/api-types.ts`, `packages/shared/vitest.config.ts`, `apps/api/src/quotes/vocabulary.test.ts`
- Delete: `apps/api/src/quotes/money.ts`, `apps/api/src/quotes/money.test.ts`

**Interfaces:**
- Produces from `@sitequote/shared`:
  - `API_PREFIX = '/v1'`
  - `QUOTE_STATUSES` (the 10 statuses in the 3a enum order), `type QuoteStatus`, `STATUS_LABELS: Record<QuoteStatus, string>`
  - `ROLES = ['owner','manager','estimator'] as const`, `type Role`, `ROLE_LABELS`
  - `computeTotals`, `lineAmount`, `MoneyError`, `MAX_UNIT_PRICE`, `MAX_TOTAL`, `type ItemInput` (unchanged signatures from 3a)
  - Response types: `QuoteRequestView`, `Page<T> = { items: T[]; nextCursor: string | null }`, `QuoteListItem`, `QuoteDetail`, `VersionSummary`, `VersionView`, `ItemView`, `HistoryEntry`, `MeView`, `VersionAction = 'edit' | 'submit' | 'approve' | 'reject'`. These match the 3a responses plus Task 3's additions.
- Package shape: `"exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } }`, `"scripts": { "build": "tsc -p tsconfig.build.json", "postinstall": "npm run build", "typecheck": ..., "test:unit": "vitest run" }`. Relative imports inside `src` use `.js` specifiers. The root `build` script runs `npm run build -w @sitequote/shared` before the workspaces.

- [ ] **Step 1: Failing tests** — `apps/api/src/quotes/vocabulary.test.ts`: `'shared statuses match the database enum'` (`QUOTE_STATUSES` equals `Object.values(QuoteStatus)` from the generated Prisma enums) and `'shared roles match the database enum'`. The moved `money.test.ts` runs in shared.
- [ ] **Step 2: Run, expect FAIL** (module not found).
- [ ] **Step 3: Implement** — build config, the moved files, `app.setGlobalPrefix(API_PREFIX.slice(1))`, API imports from `@sitequote/shared`. Remove `transpilePackages` from `next.config.ts` (the web app now consumes `dist`). Annotate the quote and request service return types with the shared response types, so a drift is a type error.
- [ ] **Step 4: Run, expect PASS** — `npm ci` (proves postinstall builds shared from clean), then `npm run lint && npm run typecheck && npm run test:unit && npm run build && npm run test:int`.
- [ ] **Step 5: Commit** — `build(shared): Build the shared package and share statuses, labels and money`

### Task 3: API tells the screen what the caller may do

**Files:**
- Modify: `apps/api/src/quotes/quotes.service.ts`, `apps/api/src/quotes/quote-views.ts`, `apps/api/src/quotes/quote-state.ts`, `packages/shared/src/api-types.ts`
- Test: `apps/api/src/quotes/quote-state.test.ts`, `apps/api/test/quote-actions.int.test.ts`

**Interfaces:**
- Produces:
  - `allowedActions(version: { status; authorId }, actor, approverCount): VersionAction[]` in `quote-state.ts`. Rules: `edit` and `submit` when draft and the actor is the author; `approve` and `reject` when in_review and `checkActor` allows them.
  - `GET /v1/quotes/:id/versions/:no` adds `allowedActions` and `author: { id, name }`.
  - `GET /v1/quotes/:id` adds `canStartNewVersion` (live version is ready_to_send) and `request` keeps its fields.
  - Version summaries add `author: { id, name }`.
- [ ] **Step 1: Failing tests**
  - unit: `'the author of a draft may edit and submit'`, `'an estimator may not approve'`, `'the author sees no approve on their own version'`, `'the sole owner sees approve on their own version'`, `'a superseded version allows nothing'`.
  - integration `quote-actions.int.test.ts`: `'an estimator sees edit and submit on their draft, nothing on the in-review version'`, `'a manager sees approve and reject on an estimator's submitted version'`, `'after a rejection the author sees edit again'`, `'canStartNewVersion is true only when the live version is ready_to_send'`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** — reuse `checkActor`; count approvers once per request.
- [ ] **Step 4: Run, expect PASS**; full API suite.
- [ ] **Step 5: Commit** — `feat(api): Return the caller's allowed actions on quote versions`

### Task 4: Web session — sign-in, refresh in `proxy.ts`, server-only API client

**Files:**
- Create:
  - `apps/web/src/lib/server-env.ts`
  - `apps/web/src/lib/session.ts` (cookie names, set/clear helpers)
  - `apps/web/src/lib/jwt-exp.ts`
  - `apps/web/src/lib/refresh.ts`
  - `apps/web/src/lib/api.ts`
  - `apps/web/src/lib/safe-next.ts`
  - `apps/web/src/proxy.ts`
  - `apps/web/src/app/login/page.tsx`, `apps/web/src/app/login/actions.ts`, `apps/web/src/app/login/login.module.css`
  - `apps/web/src/app/status/page.tsx` (the stage-1 health page moves here)
  - `apps/web/.env.example` (`API_URL=http://localhost:4000`)
  - tests next to each lib file
- Modify: `apps/web/src/app/page.tsx` (redirects to `/requests`), `apps/web/package.json` (add `server-only`), `README.md` (web env)

**Interfaces:**
- Produces:
  - `apiUrl(): string` — throws `API_URL is not set`.
  - `decodeExp(token): number | null` — reads the payload's `exp` without verifying.
  - `needsRefresh(accessToken: string | undefined, nowSec: number): boolean` — true when the token is missing, undecodable, or expires within 60 s.
  - `refreshSession(refreshToken, fetchImpl = fetch): Promise<{ accessToken; refreshToken } | null>` — null on any non-200 or network error.
  - `safeNext(next: string | null | undefined): string` — returns a path starting with a single `/`, otherwise `/requests`.
  - `api<T>(method, path, body?): Promise<ApiResult<T>>` with `ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string }`. It reads `sq_access` and sends it as a Bearer token. `message` is the API's `message` (the first one when it is an array).
  - `apiOrRedirect<T>(method, path)` — 401 → `redirect('/login')`, 404 → `notFound()`, other failures throw; returns `T`.
  - `proxy` matcher: every path except `/login`, `/status`, `/_next/*` and `/favicon.ico`.
    - With no `sq_refresh` → redirect to `/login?next=<path>`.
    - When `needsRefresh(sq_access)` → `refreshSession`. On success, set both cookies on the response and on the forwarded request (so this render uses the new token). On failure, delete both cookies and redirect to `/login`.
  - Login action messages:
    - 401 → `이메일 또는 비밀번호가 맞지 않습니다.`
    - 429 → `로그인 시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.`
    - other → `지금은 로그인할 수 없습니다. 잠시 뒤 다시 시도하세요.`
    - Success → `redirect(safeNext(next))`.
  - The `signOut` action revokes the refresh token, clears the cookies and redirects to `/login`.

- [ ] **Step 1: Failing tests**
  - `apiUrl`: `'throws when API_URL is missing'`, `'returns API_URL without a trailing slash'`.
  - `decodeExp`: `'reads exp'`, `'returns null for garbage'`.
  - `needsRefresh`: `'missing token'`, `'expires in 30s → true'`, `'expires in 10 min → false'`.
  - `refreshSession`: `'posts the refresh token to /v1/auth/token/refresh and returns the pair'`, `'returns null on 401'`, `'returns null when fetch throws'`.
  - `safeNext`: `'/quotes/1 is kept'`, `'//evil.example → /requests'`, `'https://evil.example → /requests'`, `'/\\evil.example → /requests'`, `'empty → /requests'`.
  - `api` (fake fetch via an injectable `fetchImpl` and a cookie reader): `'sends the bearer token and returns data'`, `'maps a 409 body to { ok: false, status: 409, message }'`, `'uses the first message of a validation array'`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** — read `node_modules/next/dist/docs/app/api-reference/file-conventions/proxy.md`, `app/guides/authentication.md`, `app/guides/authentication-with-cache-components.md` and `app/api-reference/functions/cookies.md` first. The login page is a plain form with `useActionState`, email and password fields, and the error under the button.
- [ ] **Step 4: Run, expect PASS** — `npm run lint -w apps/web && npm run typecheck -w apps/web && npm run test:unit -w apps/web && npm run build -w apps/web` (the build must pass without `API_URL` set).
- [ ] **Step 5: Manual check** — run `npm run dev:api` and `npm run dev:web`. Sign in, and see `/requests` (a placeholder is fine until Task 5). Delete `sq_access` in devtools and reload → still signed in, with a new `sq_access`. Delete `sq_refresh` → `/login`.
- [ ] **Step 6: Commit** — `feat(web): Sign in with httpOnly cookies and refresh tokens in the proxy`

### Task 5: App shell and request screens

**Files:**
- Create:
  - `apps/web/src/app/globals.css` (tokens)
  - `apps/web/src/app/(staff)/layout.tsx` (top bar, `/v1/me` under Suspense)
  - `apps/web/src/app/(staff)/requests/page.tsx`, `requests/new/page.tsx`, `requests/new/actions.ts`, `requests/[id]/page.tsx`, `requests/[id]/actions.ts`
  - `apps/web/src/components/StatusBadge.tsx`, `apps/web/src/lib/format.ts` + test, CSS modules beside each
- Modify: `apps/web/src/app/layout.tsx` (font via `next/font/google`, `globals.css`)

**Interfaces:**
- Consumes: `api`, `apiOrRedirect` (Task 4), shared types and labels (Task 2).
- Produces:
  - `formatWon(n: number): string` → `1,938,750원`
  - `formatPhone(digits: string): string` — `02` numbers: 9 digits → `02-123-4567`, 10 → `02-1234-5678`. Others: 11 digits → 3-4-4 (`010-1234-5678`), 10 → 3-3-4 (`031-123-4567`). Anything else is returned unchanged.
  - `formatDate(iso: string): string` → `2026. 12. 13.` (Seoul)
  - `<StatusBadge status>` (label + status color)
- Screens:
  - `/requests`: a table (고객, 연락처, 지역, 분야, 접수일, 견적서) with 견적서 showing the quote link or `없음`. A `더 보기` link carries `?cursor=`. The primary button `견적 요청 등록` is top-right.
  - `/requests/new`: a form with the six fields (이메일 marked 선택). Errors from the API show under the form, and the typed values stay. Success → `/requests/[id]`.
  - `/requests/[id]`: the details, plus `견적서 만들기` (action → `POST /quote-requests/:id/quote` → redirect `/quotes/[quoteId]`), or a link to the existing quote.
  - Empty list: `아직 견적 요청이 없습니다. 첫 요청을 등록하세요.` with the register button.

- [ ] **Step 1: Failing tests** — `formatWon`: `0 → '0원'`, `1938750 → '1,938,750원'`. `formatPhone`: `'01012345678' → '010-1234-5678'`, `'0212345678' → '02-1234-5678'`, `'021234567' → '02-123-4567'`, `'0311234567' → '031-123-4567'`. `formatDate`: `'2026-12-31T15:00:00Z' → '2027. 1. 1.'`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the screens (read `app/guides/forms.md` first).
- [ ] **Step 4: Run, expect PASS** — the web lint, typecheck, unit and build commands from Task 4.
- [ ] **Step 5: Manual check** — register a request with phone `010 1234 5678` and see `010-1234-5678` on the detail page. Create its quote and land on `/quotes/[id]` (a placeholder is fine until Task 6).
- [ ] **Step 6: Commit** — `feat(web): Request list, registration and detail screens`

### Task 6: Quote screens — list, editor with live totals, approval

**Files:**
- Create:
  - `apps/web/src/app/(staff)/quotes/page.tsx`, `quotes/[id]/page.tsx`, `quotes/[id]/actions.ts`
  - `apps/web/src/components/StatusTrack.tsx`, `ItemsEditor.tsx` (client), `ItemsTable.tsx`, `ReviewActions.tsx` (client), `History.tsx`
  - `apps/web/src/lib/items-form.ts` + test, `apps/web/src/lib/action-messages.ts` + test, CSS modules

**Interfaces:**
- Consumes: Task 3 fields (`allowedActions`, `canStartNewVersion`, `author`), `computeTotals` from shared, the Task 5 formatters.
- Produces:
  - `type Row = { name; spec; unit; quantity; unitPrice; note }` (all strings, as typed).
  - `parseRow(row): { item?: ItemInput & {...}; errors: Partial<Record<keyof Row, string>> }`
    - unitPrice: strip commas and spaces; must be digits; 0 to 10,000,000,000.
    - quantity: must match `^\d{1,9}(\.\d{1,3})?$` after trimming. Otherwise `수량은 소수 셋째 자리까지 숫자로 입력하세요`.
    - name and unit are required: `공종명을 입력하세요` / `단위를 입력하세요`.
  - `toPayload(rows, validUntil): { body?: SaveContentBody; rowErrors: Record<number, ...> }` — drops fully blank rows; any error → no body.
  - `messageFor(result: ApiResult): string | null`
    - 409 `Already handled` → `다른 사람이 먼저 처리했습니다. 화면을 새로 고쳤습니다.`
    - 409 `Version is not editable` → `이 버전은 더 이상 고칠 수 없습니다.`
    - 403 → `이 작업을 할 권한이 없습니다.`
    - other → the API message.
- Screens:
  - `/quotes`: a table (번호, 고객, 상태, 합계, 작성일) using the live version; `없음` when no version is live.
  - `/quotes/[id]?v=<no>`:
    - Header: 번호, 고객 이름 and phone, a link to the request.
    - `StatusTrack`: the stations line. A superseded version shows `대체됨 — n판이 새로 만들어졌습니다` instead of the track.
    - Version tabs `1판 · 2판 …`, defaulting to the live (otherwise the latest) version.
    - Body:
      - When `edit` is allowed: `ItemsEditor`. Columns 공종 · 규격 · 단위 · 수량 · 단가 · 금액 · 비고, a row delete button, `행 추가`, a 유효기한 date field. A totals block (공급가액 / 부가세 / 합계) recomputes on every keystroke with `computeTotals` and shows `—` while any row is invalid. `저장` posts the content.
      - Otherwise: a read-only `ItemsTable` with the same columns and totals.
    - `ReviewActions` shows only what `allowedActions` lists:
      - `승인 요청`
      - `승인`
      - `반려`, which opens an inline form with a required 사유 textarea (1–500 characters) and `반려하기`
    - `새 버전 만들기` appears when `canStartNewVersion` is true.
    - `History`: oldest first — `작성자 이름 · 2026. 12. 13. 14:05 · 작성중 → 내부검토`, the reason under a rejection, and `단독 승인` when `selfApproved` is set.
  - Every action uses `refresh()` after success. On failure it returns `messageFor(result)` to the form and still calls `refresh()` on 409, so the stale tab shows the current status.

- [ ] **Step 1: Failing tests**
  - items-form:
    - `'45,000 is accepted as 45000'`
    - `'1,5 is a quantity error'`
    - `'12.5000 is a quantity error'`
    - `'a blank last row is dropped'`
    - `'a missing name is reported on its row'`
    - `'10000000001 is a unit price error'`
    - `'two valid rows produce the save body'` (validUntil kept, numbers converted)
  - action-messages: one case per mapping above.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Apply the frontend-design guidance within the Global Constraints tokens. The status track is the one expressive element.
- [ ] **Step 4: Run, expect PASS** — the web lint, typecheck, unit and build commands.
- [ ] **Step 5: Manual check** — the full flow with two browsers (estimator and manager). Rows `철거 / 식 / 1 / 1,200,000` and `타일 / m² / 12.5 / 45,000` → totals 1,762,500 / 176,250 / 1,938,750원 before saving. Approve in two tabs → the second shows the 409 message and the current status.
- [ ] **Step 6: Commit** — `feat(web): Quote list, item editor with live totals, and review actions`

### Task 7: End-to-end tests, CI job, README with screenshots

**Files:**
- Create: `apps/web/playwright.config.ts`, `apps/web/e2e/global-setup.ts`, `apps/web/e2e/approval-flow.spec.ts`, `apps/web/e2e/session.spec.ts`, `docs/screenshots/quote-editor.png`, `docs/screenshots/requests.png`
- Modify: `apps/web/package.json` (`@playwright/test`, script `test:e2e`), `.github/workflows/ci.yml` (job `e2e`), `README.md`

**Interfaces:**
- `global-setup.ts` builds a company through the API, using emails unique per run:
  - `POST /v1/auth/sign-up` (owner)
  - two invitations (manager, estimator), accepted
  - writes the emails to `e2e/.auth-users.json` (git-ignored)
- `playwright.config.ts`:
  - Chromium only, `baseURL http://localhost:3000`
  - `webServer`: the API (`npm run start:prod -w apps/api`, port 4000, `SIGNUP_ENABLED=true`) and the web app (`npm run start -w apps/web`, port 3000, `API_URL=http://localhost:4000`), both `reuseExistingServer: !process.env.CI`
- CI job `e2e`:
  - same Postgres and Redis services as `integration`, but with DB `sitequote`
  - `npm ci`, `npx prisma migrate deploy -w apps/api`, `npm run build`
  - `npx playwright install --with-deps chromium`, `npm run test:e2e -w apps/web`
  - uploads `playwright-report` on failure

- [ ] **Step 1: Write the specs**
  - approval-flow:
    - `'estimator builds and submits a quote; manager approves; estimator starts version 2'`: asserts the `1,938,750원` total before saving, the status track station 발송대기 after approval, and a `2판` tab.
    - `'rejecting with a reason returns the version to its author'`: the reason shows in the history, and the editor is back.
    - `'an estimator sees no approve button'`.
    - `'approving in a stale tab shows 다른 사람이 먼저 처리했습니다'`.
  - session:
    - `'an unauthenticated visit to /quotes lands on /login and returns after sign-in'`
    - `'a wrong password shows the error'`
    - `'an expired access cookie is refreshed silently'` (overwrite `sq_access` with a token whose `exp` is in the past)
    - `'next=//evil.example lands on /requests'`
- [ ] **Step 2: Run** `npm run test:e2e -w apps/web` with Docker infra up → all pass. If one fails, debug the app, not the test's expectations.
- [ ] **Step 3: CI job** as above; push only with the user's consent at the finishing step (the job runs on the PR).
- [ ] **Step 4: Screenshots** at 1280×800 of `/requests` and of a quote with two items in the editor → `docs/screenshots/`.
- [ ] **Step 5: README** — add a "직원 화면 (3단계)" section:
  - how to run: `apps/web/.env.local` with `API_URL`, then `npm run dev:api` + `npm run dev:web`
  - the two screenshots
  - the sign-in model in two lines (httpOnly cookies, refresh in the proxy)
  - `npm run test:e2e -w apps/web`
  - a note that the e2e tests sign up a fresh company each run, and that local sign-up is limited to 10 per hour per IP
- [ ] **Step 6: Whole repo** — `npm run lint && npm run typecheck && npm run test:unit && npm run build && npm run test:int && npm run test:e2e -w apps/web`.
- [ ] **Step 7: Commit** — `test(web): End-to-end approval and session tests in CI, README screens`

## Deferred on purpose

- Customer link, send, customer decisions, expiry, withdraw/resend, outbox, PDF: stage 4. The status track already draws their stations dashed.
- Member and invitation management screens: these stay API-only (`/docs`) until stage 8's demo work decides what demo accounts may do.
- Mobile layout beyond "readable at 390px": the editor is a desktop tool.
- A global per-email sign-in cap (open since stage 2), and `ON DELETE CASCADE` on invitations and audit entries when member removal is built.
