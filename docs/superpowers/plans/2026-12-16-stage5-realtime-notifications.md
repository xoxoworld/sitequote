# Stage 5 — Realtime Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff get a stored notification, pushed live when they are connected, whenever a quote reaches their turn; the header shows a bell with an unread count and a list.

**Architecture:** Notification rows are written inside the same transaction as the quote transition (`applyTransition`) or the staff expiry reminder. After commit the API publishes `{userIds, quoteId}` on a Redis channel; a Socket.IO gateway subscribed to that channel emits a bare `notification` event into each user's room. Browsers never hold the access token: the web server trades the cookie for a 30-second single-use ticket (`POST /v1/realtime/tickets`, hashed in Redis), and the browser connects to the API with it. The socket carries no quote data; the client re-reads through Server Actions.

**Tech Stack:** NestJS 12 (`@nestjs/websockets` 12.7, `@nestjs/platform-socket.io` 12.7, `socket.io` 4.8), ioredis pub/sub, Prisma 7, Next.js 16 (client component + Server Actions + one route handler), `socket.io-client` 4.8, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-stage5-realtime-notifications-design.md` (parent: `docs/superpowers/specs/2026-12-13-sitequote-design.md` §4.5, §6, §7)

## Global Constraints

- Recipients (spec table): submit → every owner and manager of the company; approve → author; reject → author; customer accept / request_changes / decline → author and the user who internally approved that version; expiry in 3 days → author. Never the actor. One row per person per event.
- Notifications are written in the transition's transaction; a rolled-back transition leaves none. A failed push never fails the request.
- Tenant isolation: `tenant_id` on the table, composite `(tenant_id, …)` foreign keys, all reads through `TenantDb`; another user's or company's notification id → 404.
- No access token in browser JavaScript. Tickets: 32 random bytes base64url, stored only as SHA-256 hex, TTL 30 s, single use (`GETDEL`).
- The socket joins only `user:<id>`; the client cannot name a room. Connection re-checks the user row (`id` and `tenantId`) at handshake.
- Socket transport `websocket` only; the handshake is refused when an `Origin` header is present and differs from `PUBLIC_WEB_URL`'s origin.
- Redis channel and ticket keys carry `QUEUE_PREFIX` so parallel test apps never cross.
- All UI copy Korean. No Claude attribution in commits.

## Review Focus

1. A transition that loses a race (409) or rolls back writes no notification, and the push is not sent.
2. A ticket replayed, expired, or issued for a user who is no longer in that company is refused; a socket of company A never receives company B's event.
3. Redis down: transitions and the notification list still work; the ticket endpoint answers 503; the bell still shows the stored count.
4. The expiry reminder job running twice the same day creates one notification per author, also when the customer has no email.
5. The browser reconnecting after the API sleeps (Render free) fetches a fresh ticket each time instead of replaying the used one.

---

### Task 1: Notification rows written with each transition

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (+ migration `*_stage5_notifications`)
- Create: `apps/api/src/notifications/notifications.service.ts`, `notifications.module.ts`, `recipients.ts`, `recipients.test.ts`
- Modify: `apps/api/src/quotes/quotes.service.ts` (`applyTransition`, `transition`), `apps/api/src/links/public-links.service.ts` (`decide`), `quotes.module.ts`, `public-links.module.ts`, `app.module.ts`
- Test: `apps/api/test/notifications.int.test.ts`

**Interfaces:**
- Produces: Prisma `NotificationKind` = `submitted | approved | rejected | customer_accepted | customer_requested_changes | customer_declined | expiring_soon`; model `Notification { id, tenantId, recipientId, kind, versionId, actorId?, dedupeKey?, readAt?, createdAt }`, table `notifications`, `@@unique([tenantId, id])`, `@@unique([tenantId, recipientId, dedupeKey])`, `@@index([tenantId, recipientId, createdAt(sort: Desc), id(sort: Desc)])`, FKs `(tenantId, recipientId)`/`(tenantId, actorId)` → users, `(tenantId, versionId)` → quote_versions, all `onDelete: Restrict` except tenant Cascade.
- Produces: `kindFor(action: QuoteAction): NotificationKind | null` and `pickRecipients(input: { action: QuoteAction; actorId: string | null; authorId: string; approverId: string | null; reviewers: string[] }): string[]` in `recipients.ts` (pure).
- Produces: `NotificationsService.recordTransition(tx: TenantTx, e: { tenantId: string; versionId: string; action: QuoteAction; actorId: string | null }): Promise<string[]>` → recipient ids written.
- Changes: `QuotesService.applyTransition(...)` now returns `Promise<string[]>` (recipients). `transition()` and `PublicLinksService.decide()` keep their return types; they hold the recipients for Task 3's push.

- [ ] **Step 1: Write the failing unit test** `recipients.test.ts`:
  - `kindFor('submit')` → `'submitted'`; `kindFor('accept')` → `'customer_accepted'`; `kindFor` of `send`, `withdraw`, `resend`, `supersede`, `expire` → `null`.
  - submit by estimator E with reviewers [O, M] → `[O, M]`; submit by owner O with reviewers [O, M] → `[M]`.
  - approve by M, author E → `[E]`; approve by O of O's own version (self-approved) → `[]`.
  - accept (actor null), author E, approver M → `[E, M]`; author = approver = O → `[O]` (one entry).
- [ ] **Step 2: Run** `npx vitest run --project unit src/notifications` in `apps/api` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement `recipients.ts`.**
- [ ] **Step 4: Run** the unit test — Expected: PASS.
- [ ] **Step 5: Write the failing integration test** `test/notifications.int.test.ts` (use `readyToSend`/`companyWithMember`/`addMember`; read rows with the test Prisma client):
  - `submit writes one row for each owner and manager, none for the author`
  - `approve and reject notify the author only`
  - `a customer decision notifies the author and the approver` (send via `POST …/send`, decide via the public route with the returned link token)
  - `a transition that loses a race writes no notification` (approve twice concurrently: exactly one set of rows)
  - `an owner approving their own version (sole approver) notifies no one`
- [ ] **Step 6: Run** `npm run test:int -w apps/api -- notifications` — Expected: FAIL (table missing).
- [ ] **Step 7: Add the schema, run** `npx prisma migrate dev --name stage5_notifications && npx prisma generate`, **implement** `recordTransition` (reviewers = users with role owner|manager; approverId = `actorId` of the latest `approve` transition for the version; author from the version; `createMany`), call it at the end of `applyTransition` and return its result.
- [ ] **Step 8: Run** the integration test and `npm run test:int -w apps/api` — Expected: PASS, whole API integration suite green.
- [ ] **Step 9: Commit** `feat(api): Record notifications with each quote transition`

### Task 2: Notifications API and the staff expiry reminder

**Files:**
- Create: `apps/api/src/notifications/notifications.controller.ts`, `notifications.dto.ts`, `notification-views.ts`
- Modify: `notifications.service.ts`, `apps/api/src/links/expiry.service.ts` (`remindDue`), `packages/shared/src/api-types.ts`
- Test: `apps/api/test/notifications.int.test.ts`, `apps/api/test/expiry.int.test.ts`, `apps/api/test/openapi.int.test.ts`

**Interfaces:**
- Consumes: Task 1 model and service.
- Produces (shared): `NotificationKind` union (same 7 names); `NotificationView<D = string> = { id; kind; quoteId; quoteNumber; versionNo; customerName; actorName: string | null; createdAt: D; readAt: D | null }`; `NotificationPage = { items: NotificationView[]; nextCursor: string | null }`; `UnreadCount = { unread: number }`.
- Produces (routes, all signed-in staff, own rows only):
  - `GET /v1/notifications?cursor&limit` → `NotificationPage` (newest first, `PageQueryDto`, `encodeCursor`/`afterCursor`)
  - `GET /v1/notifications/unread-count` → `UnreadCount`
  - `POST /v1/notifications/:id/read` → 204 (idempotent; keeps the first `readAt`)
  - `POST /v1/notifications/read-all` → 204
- Produces: `NotificationsService.recordExpiringSoon(tx, { tenantId, versionId, authorId }): Promise<string[]>` with `dedupeKey = 'expiring_soon'` and `skipDuplicates`.

- [ ] **Step 1: Write failing tests:**
  - `lists my notifications newest first with quote number, version, customer and actor names`
  - `the unread count drops after reading one and after read-all`
  - `reading another user's notification is 404, also in another company`
  - `pages with a cursor`
  - expiry: `the staff reminder notifies the author once per version, also without a customer email` (call `remindDue` twice)
  - openapi: `lists the notification routes`
- [ ] **Step 2: Run** `npm run test:int -w apps/api -- notifications expiry openapi` — Expected: FAIL (404 routes / missing rows).
- [ ] **Step 3: Implement** the service reads (scoped `findMany` with `recipientId: actor.id`; `readAt` via `updateMany where readAt null`), the controller, shared types (rebuild shared), and in `remindDue` a second query for `status = 'sent' AND valid_until = target` without the email condition that calls `recordExpiringSoon` per version in its own tenant transaction.
- [ ] **Step 4: Run** the same command — Expected: PASS. Then `npm run typecheck && npm run lint`.
- [ ] **Step 5: Commit** `feat(api): List and mark notifications, and remind authors before expiry`

### Task 3: Realtime: tickets, gateway and the Redis bridge

**Files:**
- Create: `apps/api/src/realtime/realtime.module.ts`, `tickets.service.ts`, `tickets.controller.ts`, `notifications.gateway.ts`, `notification-bus.ts`, `realtime-adapter.ts`
- Modify: `apps/api/src/app.setup.ts` (use the adapter), `app.module.ts`, `quotes.service.ts` / `public-links.service.ts` / `expiry.service.ts` (publish after commit), `apps/api/package.json`
- Test: `apps/api/test/realtime.int.test.ts`

**Interfaces:**
- Consumes: `REDIS`, `QUEUE_PREFIX`, `PUBLIC_WEB_URL`, Task 1–2 recipients.
- Produces: `POST /v1/realtime/tickets` → `201 { ticket: string, expiresIn: 30 }`; 503 `Realtime is unavailable` when Redis fails.
- Produces: `TicketsService.issue(p: Principal): Promise<string>`, `TicketsService.redeem(ticket: string): Promise<{ userId: string; tenantId: string } | null>` (GETDEL of `${QUEUE_PREFIX}:rt:ticket:<sha256>`).
- Produces: `NotificationBus.publish(e: { userIds: string[]; quoteId: string }): Promise<void>` (never throws; logs) on channel `${QUEUE_PREFIX}:notifications`; `NotificationBus.subscribe(handler)` on a `redis.duplicate()` connection, closed on module destroy.
- Produces: socket event `notification` with payload `{ quoteId: string }` only.
- Produces: `RealtimeIoAdapter extends IoAdapter` setting `transports: ['websocket']` and `allowRequest` that refuses a present `Origin` ≠ origin of `PUBLIC_WEB_URL`.

- [ ] **Step 1: Install** `@nestjs/websockets@^12.7 @nestjs/platform-socket.io@^12.7 socket.io@^4.8` and dev `socket.io-client@^4.8` in `apps/api`.
- [ ] **Step 2: Write failing tests** (`app.listen(0)`; connect with `io(url, { transports: ['websocket'], auth: { ticket }, reconnection: false, extraHeaders: { origin } })`):
  - `a ticket connects and the socket receives a notification after a transition` (estimator connected; manager approves; event `{ quoteId }` arrives)
  - `a ticket works once` (second connect is disconnected)
  - `an unknown ticket and no ticket are refused`
  - `a socket in another company receives nothing` (second company's estimator connected during the approval)
  - `a foreign Origin is refused`
  - `the ticket endpoint needs a signed-in user` (401)
  - `with Redis down the transition succeeds and the ticket endpoint answers 503` (point `REDIS_URL` at a closed port as `redis-down.int.test.ts` does)
- [ ] **Step 3: Run** `npm run test:int -w apps/api -- realtime` — Expected: FAIL.
- [ ] **Step 4: Implement:** gateway `handleConnection` redeems `client.handshake.auth.ticket`, loads `prisma.user.findFirst({ where: { id, tenantId } })`, joins `user:<id>` or `client.disconnect(true)`; the bus handler emits to each room. `transition()` / `decide()` return the recipients from their transaction and call `bus.publish` after it (with the version's `quoteId`); `remindDue` publishes per version after its transaction.
- [ ] **Step 5: Run** the realtime tests, then `npm run test:int -w apps/api` — Expected: PASS, suite green.
- [ ] **Step 6: Commit** `feat(api): Push notifications over Socket.IO with single-use tickets`

### Task 4: The bell in the staff header

**Files:**
- Create: `apps/web/src/lib/notification-text.ts` (+ `.test.ts`), `apps/web/src/app/(staff)/notifications/actions.ts`, `apps/web/src/app/realtime/ticket/route.ts`, `apps/web/src/components/NotificationBell.tsx` (+ `.module.css`)
- Modify: `apps/web/src/app/(staff)/layout.tsx`, `apps/web/src/lib/server-env.ts` (+ test), `apps/web/package.json`

**Interfaces:**
- Consumes: Task 2 routes and shared types, Task 3 ticket route and event.
- Produces: `notificationText(n: NotificationView): string` — exact copy:
  - submitted: `{actor}님이 {번호} {n}판 승인을 요청했습니다.`
  - approved: `{actor}님이 {번호} {n}판을 승인했습니다. 고객에게 보낼 수 있습니다.`
  - rejected: `{actor}님이 {번호} {n}판을 반려했습니다.`
  - customer_accepted: `{고객} 님이 {번호} {n}판을 승인했습니다. 계약이 확정되었습니다.`
  - customer_requested_changes: `{고객} 님이 {번호} {n}판의 수정을 요청했습니다.`
  - customer_declined: `{고객} 님이 {번호} {n}판을 거절했습니다.`
  - expiring_soon: `{번호} {n}판의 유효기간이 3일 남았습니다.`
- Produces: `apiPublicUrl(env)` = `API_PUBLIC_URL` or `apiUrl(env)`, trailing slashes trimmed.
- Produces: Server Actions `listNotifications(): Promise<NotificationView[]>` (first 20), `unreadCount(): Promise<number>` (0 on failure), `markRead(id)`, `markAllRead()`.
- Produces: `POST /realtime/ticket` route → `{ ticket, url }` or the API's status.
- Produces: `<NotificationBell initialUnread={n} />`: button `aria-label="알림, 안 읽음 {n}개"` with a badge when n > 0; panel (`role="dialog"`, `aria-label="알림"`) with items (text, relative Seoul time via `formatDateTime`, unread dot), empty copy `새 알림이 없습니다.`, button `모두 읽음`; clicking an item marks it read and navigates to `/quotes/{quoteId}?v={versionNo}`. Socket: `io(url, { transports: ['websocket'], auth: (cb) => fetch ticket then cb({ ticket }) })` so every reconnect gets a fresh ticket; on `notification` → re-read count (and the list if open); if `pathname === /quotes/{quoteId}` → `router.refresh()`. Stops retrying when the ticket route answers 401.

- [ ] **Step 1: Write failing unit tests** for `notificationText` (each kind, exact strings) and `apiPublicUrl` (set, unset, trailing slash).
- [ ] **Step 2: Run** `npm run test:unit -w apps/web` — Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, actions, route, component and the header slot (Suspense-wrapped server component that reads `unreadCount()` and renders the bell left of the user name).
- [ ] **Step 4: Run** `npm run test:unit -w apps/web && npm run typecheck && npm run lint` — Expected: PASS.
- [ ] **Step 5: Browser check** (API dist on :4000 with worker on, web dev on :3000): two contexts, estimator watching a quote in review, manager approves → estimator's badge goes to 1 and the page shows 발송대기 without reload; panel item navigates and clears the badge; 390 px header fits.
- [ ] **Step 6: Commit** `feat(web): Show live notifications in the staff header`

### Task 5: End to end, README and screenshot

**Files:**
- Create: `apps/web/e2e/notifications.spec.ts`
- Modify: `apps/web/playwright.config.ts` (web env `API_PUBLIC_URL: "http://localhost:4000"`), `README.md`, `docs/screenshots/notifications.png`

- [ ] **Step 1: Write e2e tests:**
  - `the estimator sees the manager's approval live: badge, list item, page refresh` (estimator page open on the quote; manager approves in a second context; no reload)
  - `a customer decision reaches the author; clicking it opens the quote and clears the badge`
  - `read-all clears the badge`
- [ ] **Step 2: Run** `npm run build && cd apps/web && PW_CHANNEL=chrome npx playwright test` — Expected: all pass (old 17 + new).
- [ ] **Step 3: README** section `## 실시간 알림 (5단계)`: who gets what (table from the spec), ticket flow, Redis bridge, what happens while the free server sleeps, the routes table; screenshot of the open panel at 1280 px.
- [ ] **Step 4: Whole suite** `npm run lint && npm run typecheck && npm run test:unit && npm run build && npm run test:int` plus e2e — Expected: all green.
- [ ] **Step 5: Commit** `test(web): Cover live notifications end to end and document stage 5`
