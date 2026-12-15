# Stage 4b: Customer Link Page, Staff Send Screens and PDF Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The customer opens `/q/<token>` on a phone without signing in, reads the quote and accepts, asks for changes or declines; staff send, withdraw and resend from the quote screen and copy the link; on acceptance a queue job renders the snapshot as a Korean PDF into S3-compatible storage, downloadable from both screens.

**Architecture:** Files go to S3-compatible storage (SeaweedFS locally and in CI, Cloudflare R2 in production) through one `Storage` service. On accept, the same transaction that writes the snapshot writes a `quote_pdf` outbox row; the existing worker renders the snapshot with PDFKit and an embedded Pretendard font, stores it at a fixed key and marks the snapshot. The API streams PDFs (staff route and public link route); the web app proxies them through route handlers, so the bucket stays private. The customer page is a thin Next.js page whose Server Actions call the public link routes with the customer's forwarded IP.

**Tech Stack:** NestJS 12, Prisma 7, BullMQ, PDFKit (new), `@aws-sdk/client-s3` (new), SeaweedFS, Next.js 16.5 (cacheComponents), Vitest, `pdfjs-dist` (new, tests only), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-sitequote-design.md` (§2 반목표 "가짜 PDF", §3 roles, §4.2–4.3 customer link, §4.6 PDF, §5 storage, §7 free server memory, §9 PDF method is the builder's call)

## Global Constraints

- §4.6: when the customer accepts, a **queue job** renders the PDF **from the acceptance snapshot** and stores it; **Korean fonts embedded**; downloadable **from the staff screen and from the customer link**. No fake PDF (§2): the download is the real stored file.
- §4.3: "발송" issues the link; with an email the link is mailed, otherwise staff **copy it on screen** and send it themselves (email can be entered right before sending). No SMS.
- §4.3: customer decides without signing in: accept, request changes (reason required), decline (reason chosen); once only; double click / resend safe.
- §4.2: an older version's link shows "새 버전이 있습니다" and can't be approved; expired and declined links say so.
- §3: send, withdraw, resend are owner and manager actions; estimators see the state but not the buttons (the API's `allowedActions` decides).
- §7: PDF rendering must fit in the free server's memory (512 MB, one process with the API): render in-process with a small library, no headless browser.
- §5: files in S3-compatible storage (SeaweedFS locally, R2 in production). Integration tests use real services.
- 4a review lessons: nothing on the boot path may wait on Redis or S3; no DB transaction waits on a network call.
- Commits: Conventional Commits, no Claude attribution lines. User-facing copy in Korean.

## Plan decisions (builder calls the spec leaves open)

- **PDF library:** PDFKit (`doc.table` with `headerRows: 1` repeats the header on each page; fonts are subset when embedded). Font: Pretendard Regular and Bold **TTF** (SIL OFL 1.1), committed under `apps/api/assets/fonts/` with `OFL.txt`. Loaded once per process from a path resolved relative to the module file, so `src` (tests) and `dist` (built API) both find it.
- **PDF layout (A4, 40pt margins):** title "견적서"; `Q-2027-0012 · 1판`; 공급자 `<company>`; 고객 `<name> · <phone>`; 지역 · 공종; 유효기간 `YYYY-MM-DD까지`; table `No | 공종명 | 규격 | 단위 | 수량 | 단가 | 금액 | 비고`; totals 공급가액 · 부가세 · 합계 (`1,100,000원`); line "고객 승인 YYYY-MM-DD HH:mm (서울)"; footer page numbers `n / m`.
- **Storage:** `@aws-sdk/client-s3` with `forcePathStyle: true` and `requestChecksumCalculation`/`responseChecksumValidation: 'WHEN_REQUIRED'` (SeaweedFS and R2 don't accept the SDK's default CRC checksums everywhere). The bucket is checked (`HeadBucket`, created if missing) lazily on first use, memoized, reset on failure, never at boot. Keys: `${STORAGE_PREFIX}pdf/<tenantId>/<versionId>.pdf`; tests set `STORAGE_PREFIX=test-<uuid>/`.
- **Env:** `S3_ENDPOINT` (default `http://localhost:8333`), `S3_REGION` (default `auto`), `S3_BUCKET` (default `sitequote`), `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (defaults `dev`/`dev`; **required when `NODE_ENV=production`**), `STORAGE_PREFIX` (default empty).
- **PDF state:** `quote_snapshots.pdf_key` (nullable) and `pdf_ready_at`. Views report `pdf: 'none' | 'preparing' | 'ready'` (`none` = not accepted / no snapshot). Download when not ready → 409 `PDF is being prepared`; when no snapshot → 404.
- **Routes:** `GET /v1/quotes/:id/versions/:no/pdf` (any staff role of the company) and `GET /v1/public/links/:token/pdf` (same throttle as other link routes); both `200 application/pdf` with `Content-Disposition: attachment; filename="Q-2027-0012-v1.pdf"; filename*=UTF-8''Q-2027-0012-1%ED%8C%90.pdf`.
- **Web downloads:** route handlers `app/files/quotes/[id]/[no]/route.ts` (staff, cookie token; behind the proxy like every staff path) and `app/q/[token]/pdf/route.ts` (public). They stream the API body and pass through `content-type`, `content-disposition`; non-200 → a short Korean text response with the same status.
- **Customer page:** `/q/[token]` is excluded from the staff proxy. Response headers for `/q/:path*`: `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`. Tokens not matching `^[A-Za-z0-9_-]{43}$` → `notFound()` without calling the API. API 404 → not-found copy "링크를 찾을 수 없습니다. 회수되었거나 주소가 잘못되었을 수 있습니다. 견적을 보낸 업체에 문의해 주세요."; 429 → "요청이 많습니다. 잠시 후 다시 열어 주세요."
- **Customer copy:** notices — `newer_version` "새 버전의 견적서가 있습니다. 업체에서 보낸 새 링크를 확인해 주세요.", `expired` "유효기간이 지난 견적서입니다. 업체에 문의해 주세요.", `declined` "거절하신 견적서입니다."; states — accepted "YYYY-MM-DD에 승인하셨습니다. 계약이 확정되었습니다.", changes_requested "YYYY-MM-DD에 수정을 요청하셨습니다. 업체가 새 견적서를 보내 드립니다."; accept asks once more: "승인하면 계약이 확정됩니다." with buttons "승인하고 계약 확정" / "취소"; PDF: ready → "견적서 PDF 내려받기", preparing → "PDF를 만들고 있습니다. 잠시 후 새로 고침해 주세요."
- **Staff send panel:** shows the request's email or an optional email field ("이메일이 없으면 링크만 만듭니다"). After send/resend: read-only link field + "링크 복사" + either "고객 이메일(<addr>)로 보냈습니다." or "이메일이 없어 메일은 보내지 않았습니다. 링크를 복사해 문자나 메신저로 보내 주세요." + "이 링크는 지금만 볼 수 있습니다. 다시 필요하면 회수한 뒤 재발송하세요." Withdraw asks once: "회수하면 고객 링크가 바로 막힙니다." → "회수하기".
- **Staff extras:** status colors for all ten statuses; history shows decline codes as labels (`price` → "가격", `other: 상세` → "기타: 상세") and "고객" as actor; "새 버전 만들기" shows when `quote.canStartNewVersion` and the shown version is the latest (fixes the 3b condition that only allowed `ready_to_send`); accepted version shows "PDF 내려받기" / "PDF 준비 중".

## Review Focus

1. The customer double-clicks "승인하고 계약 확정" (two Server Action calls) → the page shows 계약확정 with no error message; one history row; one PDF job.
2. The PDF job runs twice, or the worker dies after uploading but before marking the row → one object at the same key, `pdf_key` set once, download works.
3. Korean in the PDF: every string (company, items, totals) extracts as Korean text (font embedded, not tofu); 120 items paginate with the header row on each page and nothing cut at the bottom; output stays small (font subset).
4. The token in the URL: `/q/*` answers with no-referrer, noindex and no-store; a malformed token never reaches the API path; a withdrawn link shows the not-found copy, not a 500.
5. S3 down at boot or during the job → the API boots and the customer's accept still succeeds; the job retries; downloads say "preparing" (409) rather than 500 until the file exists.

---

### Task 1: Storage service (S3-compatible)

**Files:**
- Create: `apps/api/src/storage/storage.service.ts`, `storage.module.ts` (`@Global`), `apps/api/test/storage.int.test.ts`
- Modify: `apps/api/src/config/env.ts` (+ `env.test.ts`), `apps/api/src/app.module.ts`, `apps/api/test/helpers/app.ts` (`STORAGE_PREFIX=test-<uuid>/`), `.env.example`, `.github/workflows/ci.yml` (integration and e2e jobs: a step that runs `docker run -d -p 8333:8333 chrislusf/seaweedfs server -dir=/data -s3 -s3.port=8333 -master.volumeSizeLimitMB=64` and waits until `http://localhost:8333/healthz` answers; plus `S3_*` env), `apps/api/package.json` (`@aws-sdk/client-s3`)

**Interfaces:**
- Produces: `StorageService.put(key: string, body: Buffer, contentType: string): Promise<void>`, `get(key: string): Promise<Buffer | null>` (null when the key is missing), `keyFor(...parts: string[]): string` (adds `STORAGE_PREFIX`).

- [ ] **Step 1: Failing tests** — `storage.int.test.ts`: `'put then get returns the same bytes'`, `'get of a missing key is null'`, `'the first put creates the bucket when it does not exist'` (use a fresh bucket name via env override), `'the app boots while S3 is unreachable'` (`S3_ENDPOINT=http://127.0.0.1:1`, boot within 5 s, `/v1/health/live` 200 — same shape as `redis-down.int.test.ts`). `env.test.ts`: `'S3 keys are required in production'`.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- storage` and `npm run test:unit -w apps/api -- env` → FAIL.
- [ ] **Step 3: Implement** per Plan decisions (lazy memoized bucket check; no boot-time network call).
- [ ] **Step 4: Run** the same → PASS; `docker compose up -d s3` locally first.
- [ ] **Step 5: Commit** — `feat(api): Store files in S3-compatible storage`

### Task 2: PDF renderer with Korean fonts

**Files:**
- Create: `apps/api/src/documents/quote-pdf.ts`, `apps/api/src/documents/snapshot.ts` (zod schema + `parseSnapshot(json: unknown): SnapshotData` for the 4a snapshot shape), `apps/api/src/documents/quote-pdf.test.ts`, `apps/api/assets/fonts/Pretendard-Regular.ttf`, `Pretendard-Bold.ttf`, `OFL.txt` (from the Pretendard GitHub release)
- Modify: `apps/api/package.json` (`pdfkit`, `@types/pdfkit`; dev `pdfjs-dist`), `.gitattributes` if needed (`*.ttf binary`)

**Interfaces:**
- Produces: `renderQuotePdf(snapshot: SnapshotData): Promise<Buffer>`; `SnapshotData` = the 4a snapshot shape (`quoteNumber, versionNo, companyName, customer{name,phone,email}, region, category, validUntil, items: ItemView[], subtotal, vat, total, acceptedAt`).

- [ ] **Step 1: Failing tests** (`quote-pdf.test.ts`, unit project; extract text with `pdfjs-dist/legacy/build/pdf.mjs` → `getDocument({ data }).promise`, `page.getTextContent()`): `'renders the snapshot as Korean text'` (contains "견적서", "Q-2027-0001", the company name, an item "철거 및 폐기물 처리", "1,100,000원", "고객 승인"); `'120 items take several pages and repeat the header'` (pages ≥ 3, "공종명" appears once per page, page footer "3 / N" present); `'long item names wrap instead of overflowing'` (a 200-character name: every text item's x + width ≤ page width − 40); `'output stays small'` (< 400 KB for 10 items); `'parseSnapshot rejects a malformed snapshot'`.
- [ ] **Step 2: Run** `npm run test:unit -w apps/api -- quote-pdf` → FAIL.
- [ ] **Step 3: Implement** per the layout in Plan decisions. Fonts read once (module-level lazy cache).
- [ ] **Step 4: Run** → PASS. Save one sample to the plan workspace and open it once to eyeball the layout.
- [ ] **Step 5: Commit** — `feat(api): Render an accepted quote as a PDF with embedded Korean fonts`

### Task 3: PDF job on accept, and downloads

**Files:**
- Create: `apps/api/src/documents/documents.service.ts`, `documents.module.ts`, `apps/api/test/quote-pdf.int.test.ts`, migration `stage4b_quote_pdf`
- Modify: `prisma/schema.prisma` (`OutboxKind += quote_pdf`; `QuoteSnapshot += pdfKey String? @map("pdf_key")`, `pdfReadyAt DateTime? @map("pdf_ready_at") @db.Timestamptz`), `src/links/public-links.service.ts` (accept writes the outbox row in the same transaction, `kick()` after commit), `src/outbox/outbox.worker.ts` (dispatch by kind; `quote_pdf` → `DocumentsService.generate`), `src/outbox/outbox.module.ts` (imports `DocumentsModule`), `src/quotes/quotes.controller.ts` + `quotes.service.ts` (staff pdf route, `pdf` in `VersionView`), `src/links/public-links.controller.ts` + service (public pdf route, `pdf` in view), `packages/shared/src/api-types.ts` (`PdfState = 'none' | 'preparing' | 'ready'`; `VersionView.pdf`, `PublicQuoteView.pdf`), `test/openapi.int.test.ts`

**Interfaces:**
- Consumes: Task 1 `StorageService`, Task 2 `renderQuotePdf`, `parseSnapshot`; 4a `OutboxService.add(tx, { tenantId, kind, versionId, dedupeKey: 'once', payload: {} })`.
- Produces: `DocumentsService.generate(tenantId: string, versionId: string): Promise<void>` (scoped by `TenantDb.for(tenantId)`; skips when `pdfKey` is set; puts at the fixed key, then sets `pdfKey`, `pdfReadyAt`); `DocumentsService.download(tenantId, versionId): Promise<{ body: Buffer; filename: string }>` (404 no snapshot, 409 `PDF is being prepared`).

- [ ] **Step 1: Failing tests** (`quote-pdf.int.test.ts`, use `readyToSend` + send + public accept): `'accept writes one quote_pdf outbox row in the same transaction'`, `'processing it stores the PDF and the view says ready'` (staff `VersionView.pdf` and public view `pdf` go `preparing` → `ready`), `'processing twice stores one object and keeps the first pdf_ready_at'`, `'staff download returns the PDF with a Korean filename'` (`content-type`, `%PDF-` prefix, `filename*=UTF-8''…%ED%8C%90.pdf`), `'download before the PDF exists is 409 PDF is being prepared'`, `'download of a version that was never accepted is 404'`, `'customer downloads through the link; a withdrawn link is 404'`, `'another company's staff gets 404 for the pdf route'`, `'with S3 unreachable the accept succeeds and the job fails for retry'` (attempts incremented, `processedAt` null), `'two concurrent accepts write one outbox row'`. `openapi.int.test.ts`: `'lists the pdf routes'`.
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- quote-pdf openapi` → FAIL.
- [ ] **Step 3: Implement.** Build shared first (`npm run build -w @sitequote/shared`); `npx prisma generate` after the migration.
- [ ] **Step 4: Run** `npm run test:int -w apps/api` → PASS. Boot the built API once and check it starts with no errors.
- [ ] **Step 5: Commit** — `feat(api): Render the PDF in the queue on acceptance and serve it to staff and customer`

### Task 4: Customer link page

**Files:**
- Create: `apps/web/src/app/q/[token]/page.tsx`, `q/[token]/actions.ts`, `q/[token]/not-found.tsx`, `q/[token]/pdf/route.ts`, `q/[token]/customer.module.css`, `apps/web/src/components/CustomerDecision.tsx` (client: accept confirm, request-changes form, decline form), `apps/web/src/lib/link-token.ts` + `link-token.test.ts`, `apps/web/src/lib/public-api.ts` (`publicApi` = `createApi` without a token, with `requestForwarding`)
- Modify: `apps/web/src/proxy.ts` (matcher excludes `q/`), `apps/web/next.config.ts` (`headers()` for `/q/:path*`), `apps/web/src/components/ItemsTable.tsx` (accept `{ items, subtotal, vat, total }` so both screens share it), `apps/web/src/lib/action-messages.ts` (+ customer messages)

**Interfaces:**
- Consumes: 4a public routes; Task 3 `PublicQuoteView.pdf` and `GET /public/links/:token/pdf`; shared `DECLINE_REASONS`, `DECLINE_REASON_LABELS`.
- Produces: `isLinkToken(s: string): boolean`; Server Actions `acceptQuote(token)`, `requestChanges(token, reason)`, `declineQuote(token, reason, detail?)` → `Promise<string | null>` (a 409 or success refreshes the page).

- [ ] **Step 1: Failing unit tests** — `link-token.test.ts`: `'accepts a 43-character base64url token'`, `'rejects other lengths, slashes, dots and percent signs'`; `action-messages.test.ts`: `'customer 409 says the quote was already handled'`, `'429 asks to retry later'`.
- [ ] **Step 2: Run** `npm run test:unit -w apps/web` → FAIL.
- [ ] **Step 3: Implement** the page and actions with the copy in Plan decisions. Mobile first: the items table scrolls inside its own box at 375 px; buttons are full width on narrow screens.
- [ ] **Step 4: Run** unit tests → PASS; `npm run typecheck && npm run lint` → PASS. Open a sent link in the browser (`npm run dev`) at 375 px and 1280 px.
- [ ] **Step 5: Commit** — `feat(web): Let customers open a quote link and decide on it`

### Task 5: Staff send, withdraw, resend and PDF on the quote screen

**Files:**
- Create: `apps/web/src/components/SendPanel.tsx` (+ `.module.css`), `apps/web/src/app/files/quotes/[id]/[no]/route.ts`, `apps/web/src/lib/history-labels.ts` + `.test.ts`
- Modify: `apps/web/src/app/(staff)/quotes/[id]/actions.ts` (`sendVersion(quoteId, no, mode: 'send' | 'resend', customerEmail?)` → `{ error: string | null; linkUrl?: string; emailed?: boolean }`, `withdrawVersion`), `ReviewActions.tsx`, `(staff)/quotes/[id]/page.tsx` (new-version condition, PDF link, pass the request email), `History.tsx`, `globals.css` (`--status-sent`, `accepted`, `changes_requested`, `declined`, `expired`, `withdrawn`), `action-messages.ts` (`Validity has passed; start a new version` → "유효기간이 지났습니다. 새 버전을 만들어 보내세요.", the 403 send message)

**Interfaces:**
- Consumes: 4a staff routes; Task 3 `VersionView.pdf`, staff pdf route; Task 4 `ItemsTable` props.
- Produces: `historyReason(action: string, reason: string | null): string | null`.

- [ ] **Step 1: Failing unit tests** — `history-labels.test.ts`: `'decline codes become labels'`, `'other keeps the detail'`, `'other actions keep the reason as written'`; `action-messages.test.ts`: `'validity passed asks for a new version'`; a CSS test `'every status has a color'` (reads `globals.css`, expects `--status-<s>` for each of `QUOTE_STATUSES`).
- [ ] **Step 2: Run** `npm run test:unit -w apps/web` → FAIL.
- [ ] **Step 3: Implement** with the copy in Plan decisions; validate ids in actions as the existing `versionPath` does; the email field uses `type="email"`.
- [ ] **Step 4: Run** unit, typecheck, lint → PASS; check the screen in the browser as manager and as estimator (estimator sees no send buttons).
- [ ] **Step 5: Commit** — `feat(web): Send, withdraw and resend from the quote screen and download the PDF`

### Task 6: End-to-end flows, README, screenshots

**Files:**
- Create: `apps/web/e2e/customer-link.spec.ts`, `docs/screenshots/customer-link.png`, `docs/screenshots/quote-sent.png`
- Modify: `apps/web/e2e/api.ts` (helper to reach `ready_to_send` through the API), `apps/web/playwright.config.ts` (API env `STORAGE_PREFIX=e2e/`, worker on), `README.md` (stage 4b section: screens, PDF, storage env, screenshots; update the 4a "4단계 b에서" lines)

- [ ] **Step 1: Write the e2e specs** — `'manager sends without email, copies the link, the customer accepts with a double click, and both download the PDF'` (customer in a fresh browser context without cookies; double click on the confirm button; expect one "고객 · 승인" history row; staff download's first bytes `%PDF-`; wait for ready via reload, ≤ 30 s); `'the customer asks for changes and staff start a new version; the old link says a newer version exists'`; `'the customer declines with a reason and staff see the label in history'`; `'a withdrawn link shows the not-found page'`; `'the customer page works at 375 px: no horizontal page scroll'` (`document.documentElement.scrollWidth <= 375`); `'customer page sends no-referrer and noindex headers'`; `'an estimator sees the status but no send buttons'`.
- [ ] **Step 2: Run** `PW_CHANNEL=chrome npm run test:e2e -w apps/web` (Docker up: postgres, redis, s3) → the new specs FAIL only where a gap remains; fix in the owning code, not in the spec.
- [ ] **Step 3: README and screenshots** (Playwright screenshots of the customer page at 390 px and the staff screen after sending).
- [ ] **Step 4: Whole suite** — `npm run lint && npm run typecheck && npm run test:unit && npm run build && npm run test:int`, then e2e → all PASS.
- [ ] **Step 5: Commit** — `test(web): Cover the customer link flow end to end and document stage 4b`
