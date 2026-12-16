# Stage 6a — Construction Progress API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a customer accepts, the accepted version gets a step list grouped by trade name; staff record schedule, status, progress, memo and photos per step; the customer's link serves a read-only progress view (no memos) with photos; one email goes out the first time every step is done; the link closes for good 90 days after the last full completion.

**Architecture:** A new `progress` module. Steps are created inside the acceptance transaction (`PublicLinksService.decide`). Every step write runs in a tenant transaction that first locks the version row (`TenantDb.lockVersion`) and ends with `syncCompletion`, which maintains `progress_completed_at` / `progress_first_completed_at` and writes the completion email to the outbox. Photos go browser → web → API (multipart, memory, 10 MB); the original is stored at once and a `step_photo` outbox job renders WebP sizes with `sharp`. Closure is a one-way `progress_closed_at`, written when the link is read after the deadline or by the existing 10-minute sweep.

**Tech Stack:** NestJS 12 (`FileInterceptor`, multer memory storage from `@nestjs/platform-express`), Prisma 7, PostgreSQL 17, BullMQ outbox worker, S3-compatible storage (SeaweedFS locally), `sharp` (new dependency), Vitest, supertest.

**Spec:** `docs/superpowers/specs/2026-12-17-stage6-construction-progress-design.md` (parent: `docs/superpowers/specs/2026-12-13-sitequote-design.md` §4.3, §4.4, §4.5, §6, §7)

## Global Constraints

- Steps exist only on versions with status `accepted`; any step or photo write for another status → 409 `Progress is only for an accepted quote`.
- Grouping: trade name = item `name` with `trim()` only; exact match; order of first appearance; new steps start `pending`, percent 0, no dates.
- Roles: add / delete / reorder / rename steps → owner, manager (403 otherwise). Dates, status, percent, memo, photo upload / delete → every role.
- Fields: name 1–100 chars; startDate / endDate `YYYY-MM-DD`, optional, start ≤ end when both; status `pending | in_progress | done`; percent integer 0–100; memo ≤ 2,000 chars.
- Status rule: `done` → percent 100; `pending` → percent 0; percent may be set only when the resulting status is `in_progress` (else 400).
- Photos: jpeg, png, webp detected from the bytes (not the name or Content-Type); ≤ 10 MB each (413 above); ≤ 30 per step (409 above). Sizes: `view` long edge 1600 px, `thumb` 400 px, WebP, auto-rotated, metadata stripped. Customers never get the original.
- Overall progress = round(mean of step percents); 0 when there are no steps.
- Completion: all steps done and ≥ 1 step → set `progress_completed_at` (if null); otherwise clear it. First time ever → set `progress_first_completed_at` and, if the request has a customer email, outbox `progress_complete_email` with dedupe key `once`. Never again for that version.
- Closure: `progress_closed_at` is set once `progress_completed_at + 90 days` has passed and is never cleared. A closed link answers 404 on every public route. Staff routes ignore closure.
- Memos never appear in a public response. Public photos only for steps of the link's own version.
- Tenant isolation as everywhere: `tenant_id`, composite `(tenant_id, …)` FKs, access through `TenantDb`, another company's step / photo id → 404; add every new route to `test/tenant-isolation.int.test.ts`.
- All customer-facing copy Korean. No Claude attribution in commits.

## Review Focus

1. Two staff finishing the last two steps at the same moment: exactly one `progress_first_completed_at` and one email row (Task 3 concurrency test).
2. A step deleted while its thumbnail job is queued: the job finds no photo and completes without error; stored files are removed by the delete job (Task 4).
3. A file renamed `.jpg` that is really a PDF or a truncated JPEG: refused at upload (415) or, if it passes the sniff but sharp cannot decode it, marked `failed` without retries (Task 4).
4. A link opened after 90 days on a sleeping server: closed on that request, not only at the next sweep; reopening a step afterwards does not reopen the link (Task 5).
5. Repeated `accept` (double click, lost race): steps are created once (Task 1).

---

### Task 1: Steps created with the acceptance

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (+ migration `*_stage6_progress`), `apps/api/src/tenancy/tenant-db.ts` (`SCOPED_MODELS` += `progressStep`, `stepPhoto`; new `lockVersion`), `apps/api/src/links/public-links.service.ts` (`decide`), `apps/api/src/links/public-links.module.ts`, `apps/api/src/app.module.ts`
- Create: `apps/api/src/progress/group-steps.ts`, `group-steps.test.ts`, `progress.module.ts`, `steps.service.ts`
- Modify: `apps/api/test/helpers/quotes.ts` (new `acceptedQuote`)
- Test: `apps/api/test/progress.int.test.ts`

**Interfaces:**
- Produces (Prisma): enum `StepStatus { pending in_progress done }` (`step_status`); enum `PhotoState { processing ready failed }` (`photo_state`); `OutboxKind` += `step_photo`, `step_photo_delete`, `progress_complete_email`.
- Produces: model `ProgressStep { id, tenantId, versionId, position Int, name, startDate Date?, endDate Date?, status StepStatus @default(pending), percent Int @default(0), memo String?, updatedById Uuid?, createdAt, updatedAt }` table `progress_steps`, `@@unique([tenantId, id])`, `@@index([tenantId, versionId, position])`, FK `(tenantId, versionId)` → quote_versions Cascade, `(tenantId, updatedById)` → users Restrict.
- Produces: model `StepPhoto { id, tenantId, stepId, state PhotoState @default(processing), contentType, originalKey, viewKey?, thumbKey?, createdById, createdAt }` table `step_photos`, `@@unique([tenantId, id])`, `@@index([tenantId, stepId, createdAt])`, FK `(tenantId, stepId)` → progress_steps Cascade.
- Produces: `QuoteVersion` += `progressCompletedAt?`, `progressFirstCompletedAt?`, `progressClosedAt?` (timestamptz, `progress_completed_at` …).
- Produces: `groupSteps(itemNames: string[]): string[]` (pure).
- Produces: `TenantDb.lockVersion(tx: TenantTx, versionId: string): Promise<{ status: QuoteStatus } | null>` — `SELECT status FROM quote_versions WHERE tenant_id = … AND id = … FOR UPDATE`.
- Produces: `StepsService.createForAcceptance(tx: TenantTx, tenantId: string, versionId: string): Promise<void>`.
- Produces (test helper): `acceptedQuote(server: App, opts?: { customerEmail?: string | null }): Promise<{ owner; manager; estimator; quoteId: string; token: string }>` — `readyToSend`, manager sends, customer accepts through `/v1/public/links/:token/accept`.

- [ ] **Step 1: Write the failing unit test** `group-steps.test.ts`:
  - `['철거', '타일', ' 타일 ', '도배', '철거']` → `['철거', '타일', '도배']`
  - `['타일', '타일 시공']` → `['타일', '타일 시공']` (no fuzzy match)
  - `[]` → `[]`
- [ ] **Step 2: Run** `npx vitest run --project unit src/progress` in `apps/api` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement `groupSteps`.**
- [ ] **Step 4: Run** the unit test — Expected: PASS.
- [ ] **Step 5: Write the failing integration test** `test/progress.int.test.ts` (describe `steps on acceptance`), reading rows with the test Prisma client:
  - `accepting creates one step per trade name in item order` — `ITEMS` from the helper; names, positions 0.., status `pending`, percent 0, dates null.
  - `accepting twice (double click) creates the steps once` — two concurrent accepts; step count equals `groupSteps(ITEMS names).length`.
  - `request_changes and decline create no steps`.
- [ ] **Step 6: Run** `npm run test:int -w apps/api -- progress` — Expected: FAIL (table missing).
- [ ] **Step 7: Add the schema, run** `npx prisma migrate dev --name stage6_progress && npx prisma generate`, **implement** `lockVersion`, `createForAcceptance` (`createMany` from the version's items via `groupSteps`), call it in `decide` next to `snapshot` for `accept`, add `acceptedQuote`.
- [ ] **Step 8: Run** the integration test, then `npm run test:int -w apps/api` — Expected: PASS, whole suite green.
- [ ] **Step 9: Commit** `feat(api): Create construction steps when the customer accepts`

### Task 2: Staff step API

**Files:**
- Create: `apps/api/src/progress/steps.controller.ts`, `steps.dto.ts`, `progress-views.ts`, `step-rules.ts`, `step-rules.test.ts`
- Modify: `steps.service.ts`, `progress.module.ts`, `packages/shared/src/api-types.ts`
- Test: `apps/api/test/progress.int.test.ts`, `apps/api/test/tenant-isolation.int.test.ts`, `apps/api/test/openapi.int.test.ts`

**Interfaces:**
- Consumes: Task 1 models, `lockVersion`, `acceptedQuote`.
- Produces (shared): `StepStatus = "pending" | "in_progress" | "done"`; `PhotoState = "processing" | "ready" | "failed"`; `StepPhotoView<D = string> = { id; state: PhotoState; createdAt: D }`; `StepView<D = string> = { id; name; startDate: string | null; endDate: string | null; status: StepStatus; percent: number; memo: string | null; photos: StepPhotoView<D>[]; updatedAt: D }`; `ProgressView<D = string> = { versionNo: number; overall: number; completedAt: D | null; closesAt: D | null; closedAt: D | null; steps: StepView<D>[] }`.
- Produces: `applyStepPatch(current: { status: StepStatus; percent: number }, patch: { status?: StepStatus; percent?: number }): { status: StepStatus; percent: number } | 'percent_not_in_progress'` and `overallPercent(percents: number[]): number` in `step-rules.ts` (pure).
- Produces (routes, signed-in staff):
  - `GET /v1/quotes/:id/progress` → `ProgressView` (the quote's accepted version; 404 when none)
  - `POST /v1/quotes/:id/progress/steps` `{ name }` → 201 `StepView`, appended last — owner, manager
  - `PATCH /v1/progress/steps/:stepId` `{ name?, startDate?, endDate?, status?, percent?, memo? }` (null clears dates / memo) → `StepView`; `name` from an estimator → 403
  - `DELETE /v1/progress/steps/:stepId` → 204 — owner, manager
  - `PUT /v1/quotes/:id/progress/order` `{ stepIds: string[] }` → `ProgressView`; ids must equal the current set exactly, else 409 — owner, manager
- Produces: `StepsService.syncCompletion(tx: TenantTx, tenantId: string, versionId: string): Promise<void>` — called last in every step write (body in Task 3; here a stub that sets/clears `progressCompletedAt` only).

- [ ] **Step 1: Write the failing unit test** `step-rules.test.ts`:
  - `{pending,0}` + `{status:'done'}` → `{done,100}`; `{done,100}` + `{status:'pending'}` → `{pending,0}`
  - `{in_progress,40}` + `{percent:60}` → `{in_progress,60}`; `{pending,0}` + `{status:'in_progress', percent:30}` → `{in_progress,30}`
  - `{pending,0}` + `{percent:30}` → `'percent_not_in_progress'`; `{in_progress,40}` + `{status:'done', percent:50}` → `'percent_not_in_progress'`
  - `overallPercent([])` → 0; `overallPercent([100, 0, 50])` → 50; `overallPercent([33, 34])` → 34
- [ ] **Step 2: Run** `npx vitest run --project unit src/progress` — Expected: FAIL.
- [ ] **Step 3: Implement `step-rules.ts`.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Write the failing integration tests** (describe `staff step api`):
  - `GET progress lists the steps with overall 0 and memo`
  - `PATCH sets dates, status and memo; done makes percent 100; overall follows`
  - `PATCH percent while pending → 400; startDate after endDate → 400; name of 101 chars → 400`
  - `an estimator records progress but cannot rename, add, delete or reorder (403)`
  - `POST appends a step at the end; DELETE removes it`
  - `PUT order reorders; a stale id set (one step added meanwhile) → 409`
  - `every write on a quote that is not accepted → 409; GET progress on it → 404`
  - isolation file: company A on B's `GET …/progress`, `PATCH`/`DELETE …/steps/:id`, `PUT …/order` → 404.
  - openapi: the five paths are documented.
- [ ] **Step 6: Run** `npm run test:int -w apps/api -- progress tenant-isolation openapi` — Expected: FAIL.
- [ ] **Step 7: Implement** DTOs (class-validator, `@IsDateString({ strict: true })` + `YYYY-MM-DD` regex, `@ValidateIf` for nullables), controller with `@Roles('owner', 'manager')` on add/delete/order, service (every write: `$transaction` → `lockVersion` → status check → change → `syncCompletion`), `progress-views.ts` mapping (dates via `isoDate`), shared types.
- [ ] **Step 8: Run** the three test files and the whole integration suite — Expected: PASS.
- [ ] **Step 9: Commit** `feat(api): Let staff record progress on accepted quotes`

### Task 3: Completion and the completion email

**Files:**
- Modify: `apps/api/src/progress/steps.service.ts` (`syncCompletion`), `apps/api/src/outbox/outbox.worker.ts` (`compose`), `apps/api/src/mail/templates.ts`
- Test: `apps/api/test/progress.int.test.ts`, `apps/api/src/mail/templates.test.ts` (create if missing)

**Interfaces:**
- Consumes: Task 2 routes, `OutboxService.add`, `deriveLinkToken`, `MemoryMailer`.
- Produces: `progressCompleteEmail(q: QuoteEmailInput & { closesOn: string }): RenderedEmail` — subject `[{companyName}] {quoteNumber} 공사가 완료되었습니다`; body has the link, `closesOn` (YYYY-MM-DD, Seoul) and the sentence `공정이 다시 진행되면 닫히는 날짜가 늦춰집니다.`
- Worker: `progress_complete_email` → active (not revoked) link of the version, mail to `customerEmail`; nothing when the link is revoked, the version is closed, or the email is gone. `closesOn` = `progressCompletedAt + 90 days` at send time.

- [ ] **Step 1: Write the failing tests:**
  - template unit: subject and both sentences present, `closesOn` printed.
  - `the first full completion writes one email row; undo and redo writes none` (rows by kind).
  - `no customer email: first completion is recorded, no email row, and a later completion still writes none`.
  - `two staff finishing the last two steps concurrently: one first-completed time, one email row`.
  - `deleting the only unfinished step completes the version; adding a step un-completes it`.
  - `the worker sends the completion email with the link and closing date` (run `worker.process`, read `mailer.sent`).
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- progress` and the unit test — Expected: FAIL.
- [ ] **Step 3: Implement** `syncCompletion` (count all / done under the version lock; set or clear `progressCompletedAt`; first time → `progressFirstCompletedAt` + outbox row when `customerEmail`), the template and the worker branch; `outbox.kick()` after commit when a row was written.
- [ ] **Step 4: Run** — Expected: PASS, whole suite green.
- [ ] **Step 5: Commit** `feat(api): Email the customer once when every step is done`

### Task 4: Photos

**Files:**
- Create: `apps/api/src/progress/image.ts`, `image.test.ts`, `photos.service.ts`, `photos.controller.ts`, `apps/api/test/fixtures/` (small jpeg with EXIF orientation 6 + GPS, png, webp, a pdf, a truncated jpeg)
- Modify: `apps/api/package.json` (`sharp`), `apps/api/src/storage/storage.service.ts` (`delete`), `apps/api/src/outbox/outbox.worker.ts`, `steps.service.ts` (step delete writes `step_photo_delete` rows), `packages/shared/src/api-types.ts`
- Test: `apps/api/test/progress-photos.int.test.ts`, `tenant-isolation.int.test.ts`, `openapi.int.test.ts`, `storage.int.test.ts`

**Interfaces:**
- Produces: `sniffImage(bytes: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null` (magic bytes) and `renderSizes(bytes: Buffer): Promise<{ view: Buffer; thumb: Buffer }>` (sharp `.rotate()`, resize `fit: 'inside'` 1600 / 400, `withoutEnlargement`, `.webp()`; metadata not kept) in `image.ts`.
- Produces: `StorageService.delete(key: string): Promise<void>` (missing object is fine).
- Produces (routes, signed-in staff):
  - `POST /v1/progress/steps/:stepId/photos` multipart field `file` → 201 `StepPhotoView` (`processing`); 413 over 10 MB; 415 not jpeg/png/webp; 409 at 30 photos or version not accepted
  - `DELETE /v1/progress/photos/:photoId` → 204 (row now, files via `step_photo_delete`)
  - `GET /v1/progress/photos/:photoId/:size` `size ∈ original | view | thumb` → bytes with the stored content type; 409 while `processing`, 404 when `failed` (except `original`)
- Keys: `keyFor('photos', tenantId, photoId, 'original' | 'view.webp' | 'thumb.webp')`. Outbox rows: `step_photo` dedupe `photoId`, `step_photo_delete` dedupe `photoId`, payload `{ photoId, keys }` for deletes (keys listed because the row is gone).
- Worker: `step_photo` — no photo row → done; render, put both, set `ready` + keys; a sharp decode error → `failed`, processed (no retry); storage errors rethrow (retry).

- [ ] **Step 1: Add `sharp`** (`npm i sharp -w apps/api`) and **write the failing unit tests** `image.test.ts`:
  - `sniffImage` recognizes the jpeg, png and webp fixtures; the pdf and an empty buffer → null.
  - `renderSizes` of the EXIF jpeg: both WebP; `thumb` long edge 400; `view` ≤ 1600; rotated (width/height swapped vs. raw); `sharp(view).metadata()` has no `exif`.
  - `renderSizes` of the truncated jpeg rejects.
- [ ] **Step 2: Run** `npx vitest run --project unit src/progress` — Expected: FAIL.
- [ ] **Step 3: Implement `image.ts`.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Write the failing integration tests** `progress-photos.int.test.ts`:
  - `upload stores the original and answers processing; the job makes view and thumb; GET serves each size`
  - `a pdf named photo.jpg → 415; 10 MB + 1 byte → 413; the 31st photo → 409`
  - `a truncated jpeg is marked failed and the job does not retry` (attempts stays 0, processedAt set)
  - `deleting a photo removes the row at once and its files after the job`
  - `deleting a step with photos queues one delete per photo; a queued thumbnail job for it finishes quietly`
  - `an estimator can upload and delete photos`
  - storage: `delete of a missing key resolves`.
  - isolation: B's photo id on upload / delete / GET → 404. openapi: the three paths.
- [ ] **Step 6: Run** `npm run test:int -w apps/api -- progress-photos storage tenant-isolation openapi` — Expected: FAIL.
- [ ] **Step 7: Implement** `FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } })` with the multer limit error mapped to 413, sniff → 415, count under `lockVersion` → 409, put original then insert row + `step_photo` outbox in one transaction (on transaction failure delete the stored original), `outbox.kick()`; the worker branches; `StepView.photos` filled (oldest first).
- [ ] **Step 8: Run** — Expected: PASS, whole suite green.
- [ ] **Step 9: Commit** `feat(api): Upload step photos and render their sizes in the queue`

### Task 5: Customer progress view and link closure

**Files:**
- Modify: `apps/api/src/links/public-links.service.ts` (`resolve`, `read`, new `photo`), `public-links.controller.ts`, `apps/api/src/links/expiry.service.ts` (+ `closeDue`), `expiry.scheduler.ts` (`sweep`), `progress-views.ts`, `packages/shared/src/api-types.ts`, `README.md` (API table + "공정 관리 (6단계 a)" section)
- Test: `apps/api/test/public-links.int.test.ts`, `apps/api/test/progress.int.test.ts`, `apps/api/test/expiry.int.test.ts`

**Interfaces:**
- Produces (shared): `PublicStepView = { id; name; startDate: string | null; endDate: string | null; status: StepStatus; percent: number; photos: { id: string }[] }` (ready photos only); `PublicProgressView<D = string> = { overall: number; completedAt: D | null; closesAt: D | null; steps: PublicStepView[] }`; `PublicQuoteView` += `progress: PublicProgressView<D> | null` (null unless `accepted`).
- Produces: `ExpiryService.closeDue(now: Date): Promise<number>` — sets `progress_closed_at = now` where `progress_closed_at IS NULL AND progress_completed_at <= now - interval '90 days'` (all companies, like `expireDue`); `sweep` calls it.
- Changes: `PublicLinksService.resolve` → 404 when the version has `progressClosedAt`; before that, if `progressCompletedAt + 90 days ≤ now`, sets `progressClosedAt` and answers 404.
- Produces (route): `GET /v1/public/links/:token/photos/:photoId/:size` `size ∈ view | thumb` → WebP; own `@Throttle({ default: { limit: 300, ttl: minutes(1) } })`; another version's photo → 404; `original` → 404.

- [ ] **Step 1: Write the failing tests:**
  - `the public view of an accepted quote has progress: steps, overall, ready photos; no memo anywhere` — `JSON.stringify(body)` does not contain the memo text, and no step object has a `memo` key.
  - `before acceptance progress is null`
  - `a public photo of another version → 404; original → 404; thumb and view → image/webp`
  - `completed 91 days ago: the next view answers 404 and records the closure; reopening a step afterwards keeps it closed` (set `progressCompletedAt` directly in the DB)
  - `completed 89 days ago: still open`
  - `closeDue closes overdue versions in every company and leaves the others` (expiry.int)
  - `staff routes still work on a closed version`
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- public-links progress expiry` — Expected: FAIL.
- [ ] **Step 3: Implement** the closure in `resolve` and `closeDue`, the progress part of `read` (public mapper in `progress-views.ts` built field by field, not by spreading the staff view), the photo route, the README section.
- [ ] **Step 4: Run** those files, then `npm run test:unit -w apps/api`, `npm run test:int -w apps/api`, `npm run typecheck`, `npm run lint` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat(api): Show progress on the customer link and close it 90 days after completion`
