# Stage 6b: Construction Progress Screens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff record progress and photos on an accepted quote's screen, the quote list shows each contracted job's progress, and the customer sees steps and photos on the same link, all on the 6a API.

**Architecture:** The staff quote page gets a "공정" section, shown only for an accepted version. It is a server component that reads `GET /quotes/:id/progress`, plus small client components whose writes are Server Actions (same `settle` pattern as the quote actions). Photos never go through a Server Action, because those are capped at 1 MB. Instead the browser posts `multipart/form-data` to a web route handler that streams the body to the API with the session token. Photo bytes come back through route handlers that stream from the API (the same pattern as the PDF downloads), so the bucket stays private. The customer page renders `PublicQuoteView.progress` above the quote sheet.

**Tech Stack:** Next.js 16.5 (cacheComponents, proxy.ts), React 19.3, Vitest, Playwright; one small NestJS change (quote list).

**Spec:** `docs/superpowers/specs/2026-12-17-stage6-construction-progress-design.md` ("직원 화면 (6b)", "고객 진행 화면", "사진", "링크 닫힘", 제약). The 6a API is merged (PR #8); its README section lists the routes.

## Global Constraints

- Photos: jpeg · png · webp, 10 MB each, 30 per step. The staff screen shows **"고객 진행 화면에 보입니다"** next to the upload button.
- "처리 중" placeholder until the thumbnail exists; **"처리 실패"** for a photo that could not be read (staff delete it).
- Buttons: add · delete · reorder · rename only for owner and manager. Dates · status · percent · memo · photo upload and delete for every staff member.
- Memo is staff-only; the customer page never renders it (the API never sends it).
- Customer view: overall progress, and per step the name · dates · status · percent · thumbnails (a thumbnail opens the 1600 px "view" size). The PDF download stays.
- Closed link: same 404 as a revoked link (6a ruling, spec "닫힌 링크는 회수된 링크와 같은 404"). The not-found copy must cover closing.
- Next.js forwards uploads with a body limit ≥ 10 MB (spec 제약): `experimental.proxyClientMaxBodySize: "11mb"`, because proxy.ts buffers request bodies and its default is 10 MB.
- Web user-facing copy is in Korean. Commits use Conventional Commits with no Claude attribution lines. Run e2e locally with `PW_CHANNEL=chrome`.

## Plan decisions (builder calls the spec leaves open)

- **Status labels:** `pending` 대기 · `in_progress` 진행 중 · `done` 완료. Dates display as `YYYY-MM-DD`, and a range as `2027-01-04 ~ 2027-01-10`. Overall progress is shown as a bar plus `45%`.
- **Step form:**
  - Status is a select. The percent input is enabled only while 진행 중. On save the form sends only the changed fields; when the result is 진행 중 it always sends `percent` (this addresses 6a deferred minor "done → in_progress keeps 100").
  - Empty date or memo → `null`.
  - The client checks start ≤ end before saving ("시작일이 종료일보다 늦습니다.").
- **Reorder:** ↑ / ↓ buttons send the whole id list (`PUT /progress/order`); a 409 refreshes and says "다른 사람이 공정을 바꿨습니다. 화면을 새로 고쳤습니다."
- **Delete:** a step asks once ("공정과 사진이 모두 지워집니다."); a photo asks once ("사진을 지울까요?").
- **Upload:**
  - `<input type="file" accept="image/jpeg,image/png,image/webp" multiple>`.
  - Files are sent one at a time to `POST /files/progress/steps/:stepId/photos`, then the page refreshes.
  - While any photo is `processing`, the section calls `router.refresh()` every 2 s, at most 15 times.
  - Refusals:
    - 413 → "사진은 10MB까지 올릴 수 있습니다."
    - 415 → "JPEG, PNG, WebP 사진만 올릴 수 있습니다."
    - 409 → "공정 하나에 사진은 30장까지 올릴 수 있습니다."
    - other → "사진을 올리지 못했습니다. 잠시 후 다시 시도해 주세요."
- **File routes (web):**
  - `GET /files/progress/photos/:photoId/:size` (staff, behind the session proxy).
  - `GET /q/:token/photos/:photoId/:size` (customer; `view` | `thumb` only).
  - Both stream with the upstream `content-type`. A refusal is a short Korean text with the same status.
  - `pdf-proxy.ts` becomes `file-proxy.ts` with `proxyFile(path, headers, kind: "pdf" | "image")`; the two PDF routes keep working.
- **Quote list:** `QuoteListItem` gains `progress: { versionNo: number; overall: number; completed: boolean } | null`, set for the accepted version. The status cell shows the badge "계약확정" + `진행 45%` (or `완료`). Today accepted quotes show "없음" because `liveVersion` excludes accepted, so this also fixes that cell.
- **Customer page:**
  - The progress block goes between the accepted banner and the quote sheet, headed "공사 진행".
  - When complete: "공사가 완료되었습니다. 이 화면은 {closesAt 서울 날짜}까지 볼 수 있습니다."
  - Not-found copy becomes "링크를 찾을 수 없습니다 / 회수되었거나, 공사가 끝나고 열람 기간이 지났거나, 주소가 잘못되었을 수 있습니다. 견적을 보낸 업체에 문의해 주세요."

## Review Focus

1. An 11 MB photo or a cross-site POST to the upload route: refused by the web route (413 / 403) before any byte reaches the API, and the screen shows the Korean message (Task 2 unit tests, Task 5 e2e for the message).
2. An upload body between 10 MB and 11 MB through proxy.ts: forwarded whole, not truncated at the proxy's default 10 MB. The API then answers 413, not 415 for a cut-off file (Task 2 unit test on the size check; config value pinned in Task 2).
3. The customer page with a step whose photos are all `processing` or `failed`: no broken images, no empty grid heading (Task 4 test on the render helper).
4. Two staff reordering at once: the second gets the refresh message, not a crash (Task 3 action test of the 409 mapping; Task 5 covers the happy path).
5. An estimator: no add / delete / reorder / rename controls rendered, but status and photo controls are (Task 5 e2e).

---

### Task 1: Quote list shows contracted progress

**Files:**
- Modify: `packages/shared/src/api-types.ts`, `apps/api/src/quotes/quotes.service.ts` (`list`), `apps/web/src/app/(staff)/quotes/page.tsx`
- Test: `apps/api/test/quotes.int.test.ts` (or the file that holds the list tests), `apps/api/test/progress.int.test.ts`

**Interfaces:**
- Produces: `QuoteListItem.progress: { versionNo: number; overall: number; completed: boolean } | null`. `overall` comes from `overallPercent` (apps/api/src/progress/step-rules.ts); `completed` is `progressCompletedAt !== null`.

- [ ] **Step 1: Write the failing tests:**
  - `the quote list carries progress only for an accepted quote`: one `acceptedQuote` with one step patched to `done` (2 steps → overall 50), one `sentQuote`. Expect `progress` `{ versionNo: 1, overall: 50, completed: false }` and `null`.
  - The existing list tests still pass with `progress: null`.
- [ ] **Step 2: Run** `npx vitest run --project integration test/progress.int.test.ts` in `apps/api`. Expected: FAIL (`progress` undefined).
- [ ] **Step 3: Implement.** In the list query, select the accepted version (`versionNo`, `progressCompletedAt`, steps' `percent`) next to the live ones. In the web list, render the accepted state as `<StatusBadge status="accepted" />` plus ` 진행 {overall}%` (or ` 완료`) and the accepted total. The total needs `total` in the accepted select.
- [ ] **Step 4: Run** that file and the full integration suite. Expected: PASS. Build shared (`npm run build -w @sitequote/shared`).
- [ ] **Step 5: Commit** `feat: Show contracted progress in the quote list`

### Task 2: Photo routes in the web app

**Files:**
- Create: `apps/web/src/lib/photo-upload.ts`, `photo-upload.test.ts`, `apps/web/src/app/files/progress/steps/[stepId]/photos/route.ts`, `apps/web/src/app/files/progress/photos/[photoId]/[size]/route.ts`, `apps/web/src/app/q/[token]/photos/[photoId]/[size]/route.ts`
- Rename: `apps/web/src/lib/pdf-proxy.ts` → `file-proxy.ts` (update the two PDF routes)
- Modify: `apps/web/next.config.ts` (`experimental.proxyClientMaxBodySize: "11mb"`)

**Interfaces:**
- Produces: `MAX_UPLOAD_BYTES = 10 * 1024 * 1024 + 64 * 1024` (multipart overhead).
- Produces: `forwardPhotoUpload(request: Request, deps: { url: string; headers: Record<string, string>; fetchImpl?: typeof fetch }): Promise<Response>` in `photo-upload.ts`:
  - `sec-fetch-site` present and not `same-origin` → 403 without fetching.
  - `content-length` missing, non-numeric or over the limit → 413 with the Korean text, without fetching.
  - Content type not `multipart/form-data` → 400.
  - Otherwise POST `request.body` with `duplex: "half"`, the original `content-type` and `deps.headers`.
  - Upstream 201 JSON passes through. Upstream errors become `{ message: <Korean> }` with the same status, per the Plan decisions.
- Produces: `uploadMessage(status: number): string` (the Korean refusals).
- Produces: `proxyFile(path: string, headers: Record<string, string>, kind: "pdf" | "image"): Promise<Response>`:
  - Images pass the upstream `content-type` through with `cache-control: private, no-store`.
  - The refusal texts add 409 "사진을 처리하고 있습니다. 잠시 후 다시 시도해 주세요." for images.

- [ ] **Step 1: Write the failing unit tests** `photo-upload.test.ts` (a fake fetch records its calls):
  - `a cross-site post is refused with 403 and never reaches the API`
  - `a body over the limit is refused with 413 and the Korean text, without fetching`
  - `a missing content-length is refused with 413`
  - `a multipart body is forwarded with its content type, the token and duplex half`
  - `API 201 passes through; 415 → "JPEG, PNG, WebP 사진만 올릴 수 있습니다."; 409 → 30장 text`
- [ ] **Step 2: Run** `npx vitest run src/lib/photo-upload.test.ts` in `apps/web`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `photo-upload.ts` and `file-proxy.ts`. Then add the three routes:
  - Upload: UUID check → 404 text; cookie token + forwarding headers; API path `/progress/steps/:stepId/photos`.
  - Staff photo GET: UUID + `size ∈ original|view|thumb`.
  - Customer photo GET: `isLinkToken` + UUID + `size ∈ view|thumb`, else 404 without calling the API.

  Then set the config value.
- [ ] **Step 4: Run** the unit test, `npm run test:unit -w apps/web`, `npm run typecheck -w apps/web` and `npm run lint -w apps/web`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Stream step photos through the web app`

### Task 3: Staff progress section

**Files:**
- Create:
  - `apps/web/src/lib/progress-form.ts`, `progress-form.test.ts`
  - `apps/web/src/app/(staff)/quotes/[id]/progress-actions.ts`
  - `apps/web/src/components/progress/ProgressSection.tsx` (server), `StepEditor.tsx`, `StepPhotos.tsx`, `StepOrderControls.tsx`, `AddStepForm.tsx` (client), `progress.module.css`
- Modify: `apps/web/src/app/(staff)/quotes/[id]/page.tsx`, `apps/web/src/lib/action-messages.ts`

**Interfaces:**
- Consumes: `StepView`, `ProgressView` (shared); Task 2's upload route and `uploadMessage`.
- Produces (pure, in `progress-form.ts`):
  - `STATUS_LABEL: Record<StepStatus, string>`
  - `type StepForm = { name: string; startDate: string; endDate: string; status: StepStatus; percent: string; memo: string }`
  - `formFor(step: StepView): StepForm`
  - `stepPatch(step: StepView, form: StepForm): { patch: PatchStepBody } | { error: string } | null`: `null` when nothing changed; `PatchStepBody` is added to shared, matching 6a's `PatchStepDto`.
  - `moveStep(ids: string[], index: number, by: -1 | 1): string[]`
- Produces (Server Actions, all returning `Promise<string | null>` like `moveVersion`):
  - `saveStep(stepId, patch)`, `addStep(quoteId, name)`, `deleteStep(stepId)`, `reorderSteps(quoteId, stepIds)`, `deletePhoto(photoId)`
  - UUID-checked; 401 → `/login`; ok/409 → `refresh()`.
- `messageFor` gains:
  - "The steps changed; reload and try again" → "다른 사람이 공정을 바꿨습니다. 화면을 새로 고쳤습니다."
  - "startDate must not be after endDate" → "시작일이 종료일보다 늦습니다."
  - "percent can be set only while the step is in progress" → "진행률은 진행 중일 때만 입력할 수 있습니다."

- [ ] **Step 1: Write the failing unit tests** `progress-form.test.ts`:
  - `no change → null`
  - `status done sends status only (no percent)`
  - `done → in_progress always sends percent from the form`
  - `empty dates and memo become null`
  - `start after end → { error: "시작일이 종료일보다 늦습니다." }`
  - `percent outside 0–100 or not an integer → error "진행률은 0~100 사이 정수입니다."`
  - `moveStep moves up and down and keeps the ends`
  - Add to `action-messages.test.ts`: the three new messages map as listed.
- [ ] **Step 2: Run** `npx vitest run src/lib/progress-form.test.ts src/lib/action-messages.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the pure module, the actions and the components:
  - `page.tsx` renders `<ProgressSection quoteId canManage />` when `version.status === "accepted"`, with `canManage` from `getMe().role ∈ {owner, manager}`.
  - The section heading is "공정", followed by the overall bar and one card per step: name, date range, status label, percent bar, photo count, an editor toggle "기록".
  - Photo grid: `thumb` images; "처리 중" / "처리 실패" tiles; a "크게 보기" link to `view`; a delete button.
  - Upload button "사진 올리기" with the note "고객 진행 화면에 보입니다".
  - The empty state is "공정이 없습니다." with the add form for managers.
  - Use `data-step` attributes on step cards so e2e can scope.
- [ ] **Step 4: Run** the web unit suite, typecheck and lint. Then open an accepted quote in `npm run dev` and confirm the section renders. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Let staff record steps and photos on the quote screen`

### Task 4: Customer progress view

**Files:**
- Create: `apps/web/src/components/CustomerProgress.tsx`, `apps/web/src/lib/customer-progress.ts`, `customer-progress.test.ts`
- Modify: `apps/web/src/app/q/[token]/page.tsx`, `not-found.tsx`, `customer.module.css`

**Interfaces:**
- Consumes: `PublicProgressView` (shared), Task 3's `STATUS_LABEL`.
- Produces: `completionNote(progress: PublicProgressView): string | null`, which returns the "공사가 완료되었습니다…" sentence with the Seoul date of `closesAt`, or null.
- Produces: `dateRange(start: string | null, end: string | null): string | null`, giving `"2027-01-04 ~ 2027-01-10"`, `"2027-01-04 ~"`, `"~ 2027-01-10"` or null.

- [ ] **Step 1: Write the failing unit tests:**
  - `completionNote` is null while not complete.
  - With `closesAt` `2027-04-10T15:30:00Z` it says `2027-04-11까지` (Seoul).
  - `dateRange` covers all four shapes.
  - `a step with no ready photos renders no photo list`: a `renderToStaticMarkup` of `CustomerProgress` contains no `<ul` for that step and no `<img`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The block goes under the accepted banner. Thumbnails are `<a href="/q/<token>/photos/<id>/view"><img src="…/thumb" alt="<공정명> 사진 n" loading="lazy" width=… /></a>`. It must work at 375 px with no horizontal scroll, using a 3-column grid. Update the not-found copy.
- [ ] **Step 4: Run** the web unit suite, typecheck and lint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Show construction progress on the customer link`

### Task 5: End-to-end flows, README, screenshots

**Files:**
- Create: `apps/web/e2e/progress.spec.ts`, `docs/screenshots/progress-staff.png`, `docs/screenshots/progress-customer.png`
- Modify: `apps/web/e2e/api.ts` (`acceptedQuote(customerName): Promise<{ quoteId: string; link: string }>`: `sentQuote`, then `POST /public/links/<token>/accept`), `README.md`

- [ ] **Step 1: Write the e2e tests.** Photos are `apps/api/test/fixtures/photo.png` and `not-an-image.pdf`, the latter renamed `photo.jpg` via `setInputFiles` with a buffer.
  - `manager records a step, uploads a photo, and the customer sees progress and the photo but not the memo`:
    - Dates, 진행 중, 40 and a memo; the overall bar shows 20% for 2 steps.
    - Upload → "처리 중" → a thumbnail img.
    - The customer page shows "공사 진행", the step, `40%`, one thumbnail, and not the memo text.
  - `manager adds, moves and deletes a step`
  - `a pdf named photo.jpg shows "JPEG, PNG, WebP 사진만 올릴 수 있습니다."`
  - `an estimator records status and uploads, but sees no add, delete, move or rename controls`
  - `the quote list shows 진행 n% for the contracted quote`
  - `all steps done: the customer sees the completion note`
- [ ] **Step 2: Run** `PW_CHANNEL=chrome npx playwright test` in `apps/web`. Expected: all pass (20 + 6).
- [ ] **Step 3: README and screenshots.**
  - Add a "공정 관리 화면 (6단계 b)" section with the staff screen description, the two screenshots (staff at 1280 px with a photo; customer at 390 px), and the web upload path with the 11 MB proxy limit.
  - Fix the 6a line "매일 도는 작업이 닫고" to "10분마다 도는 만료 점검이 닫고" (6a deferred minor).
- [ ] **Step 4: Run** the whole repo: `npm run test:unit`, the API integration suite, `npm run typecheck`, `npm run lint`, e2e. Expected: all PASS.
- [ ] **Step 5: Commit** `test(web): Cover progress screens end to end and document stage 6b`
