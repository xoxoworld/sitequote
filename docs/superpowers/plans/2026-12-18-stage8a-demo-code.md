# Stage 8a: Demo and Deploy Code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything the public demo needs in code: one-click demo sign-in, a demo company the API resets by itself every day, limits on what visitors can do, a "waking the server" notice, photos shrunk in the browser, and the Render Blueprint. All of it runs and is tested locally and in CI; creating accounts and deploying comes after.

**Architecture:** The demo company is a fixed tenant id in code, so "is this the demo?" is one comparison and needs no column. A global `DemoModule` in the API holds the limits, the seed and the reset; a scheduler resets at boot (before the port opens, 30 s at most) and checks every 10 minutes without Redis. On the web, one small readiness check (`/v1/health/live`) drives every waking notice, and nothing signs a visitor out just because the API is asleep.

**Tech Stack:** NestJS 12, Prisma 7 / Postgres 17, S3 (SeaweedFS locally, R2 in production), Next.js 16.5, React 19.3, Vitest, Playwright, Render Blueprint. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-17-stage8-deploy-demo-design.md` (approved 2026-12-18)

## Global Constraints

- Work on a new branch `stage8a-demo-code` cut from `stage8-design`. Commits and the PR carry no Claude attribution lines.
- `apps/web/AGENTS.md`: read the matching guide in `node_modules/next/dist/docs/` before writing Next.js code.
- The reset touches only the demo company (`DEMO_TENANT_ID`) and runs only with `DEMO_ENABLED=true` (default `false`).
- Daily limits between resets, for the whole company: 50 quote requests, 100 photos, 50 added steps.
- Photos: long edge at most 2560 px, JPEG quality 0.85; web route limit 4 MB plus multipart overhead. The API's own 10 MB limit and type check do not change.
- Migrations only add (the old code keeps running while a deploy builds).
- Copy, verbatim:
  - `데모로 둘러보기(매일 새벽 4시 초기화)` · `대표로 시작` · `팀장으로 시작` · `견적담당으로 시작` · `고객 화면 예시`
  - `데모 계정에서는 할 수 없습니다.`
  - `데모 한도에 도달했습니다. 내일 초기화됩니다.`
  - `서버를 깨우는 중입니다. 최대 1분 정도 걸립니다.`
  - `서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.`
  - `사진 준비 중…` · `사진이 너무 큽니다.`
- Integration and e2e runs need Docker (`npm run infra:up`). On this machine e2e runs with `PW_CHANNEL=chrome`. After a schema change run `npx prisma generate` in `apps/api`.

## Review Focus

1. A signed-in visitor returns after the API fell asleep: they wait on the notice and stay signed in (today a refresh that cannot reach the API signs them out). → Task 6
2. Render answers a sleeping service with an HTML page and status 200: it must count as "not awake", never as an empty success. → Task 6
3. The API wakes between midnight and 04:00 KST: one reset at most, not one every 10 minutes. → Task 3
4. A visitor deletes photos and uploads again to get past the limit: deleted photos still count. → Task 2
5. A visitor withdraws the example quote: the login page's example link lands on the "링크를 찾을 수 없습니다" page, not an error. → Task 7

## Decisions made here

- **Demo flag:** no tenant column. `actor.tenantId === DEMO_TENANT_ID` is the test everywhere, so a demo account is restricted even if `DEMO_ENABLED` is off.
- **Demo password:** a constant in `@sitequote/shared`, used by a Server Action. It is public by design (spec).
- **Refusals:** both demo refusals are 403 with fixed English messages that the web translates. 429 stays reserved for rate limits.
- **Waking check:** `/v1/health/live`, not `/ready`. The API only listens once it is usable, and a Redis outage must not look like a sleeping server.
- **Direct Neon address:** `PrismaService` sends `statement_timeout` as a startup parameter, which Neon's pooler may refuse, so production uses the direct address for the API and for migrations. One API instance needs no pooler.
- **Known limit, unchanged:** `lib/refresh.ts` shares a refresh between parallel requests per process only. On Vercel two tabs on different instances could race and lose the session. Check this after deploying; not part of 8a.

## File Structure

| File | Responsibility |
| --- | --- |
| `packages/shared/src/demo.ts` | Demo emails, password, refusal messages |
| `apps/api/src/demo/demo.ts` | Fixed ids, `isDemo`, `refuseInDemo` |
| `apps/api/src/demo/demo-limits.service.ts` | Daily limits |
| `apps/api/src/demo/reset-time.ts` | When a reset is due (pure) |
| `apps/api/src/demo/demo-seed.ts` | The starting data as plain objects (pure) |
| `apps/api/src/demo/demo-reset.service.ts` | Reset transaction and file cleanup |
| `apps/api/src/demo/demo-reset.scheduler.ts` | Boot gate and 10-minute check |
| `apps/api/src/demo/demo-links.controller.ts` | Today's example customer links |
| `apps/api/src/demo/demo.module.ts` | Global module for the above |
| `apps/api/assets/demo/` | Four sample drawings, each as original, view, thumb |
| `apps/web/src/lib/awake.ts` | `fetchApiAwake`, `watchAwake` |
| `apps/web/src/components/waking/` | Notices built on `watchAwake` |
| `apps/web/src/lib/shrink-photo.ts` | Browser resize |
| `render.yaml`, `apps/web/vercel.json` | Deploy configuration |

---

### Task 1: Demo identity, blocked actions, no demo mail

**Files:**
- Create: `packages/shared/src/demo.ts` (export from `index.ts`), `apps/api/src/demo/demo.ts`, `apps/api/test/helpers/demo.ts`
- Modify: `apps/api/src/config/env.ts`, `.env.example`, `apps/api/src/invitations/invitations.controller.ts`, `apps/api/src/members/members.controller.ts`, `apps/api/src/outbox/outbox.worker.ts`
- Test: `apps/api/test/demo-guard.int.test.ts`, existing `src/config/env` unit test

**Interfaces — Produces:**

```ts
// @sitequote/shared
export const DEMO_PASSWORD = "sitequote-demo-2026";
export const DEMO_EMAILS: Record<Role, string> = {
  owner: "owner@sitequote.example",
  manager: "manager@sitequote.example",
  estimator: "estimator@sitequote.example",
};
export const DEMO_REFUSED = "Demo accounts cannot do this";
export const DEMO_LIMIT_REACHED = "Demo limit reached";

// apps/api/src/demo/demo.ts
export const DEMO_TENANT_ID = "d0000000-0000-4000-8000-000000000001";
export const DEMO_USER_IDS: Record<Role, string>; // …8000-000000000011 owner, …12 manager, …13 estimator
export function isDemo(tenantId: string): boolean;
export function refuseInDemo(actor: Principal): void; // ForbiddenException(DEMO_REFUSED)

// apps/api/test/helpers/demo.ts — the demo tenant and its three users with DEMO_PASSWORD, no quotes
export async function seedDemoCompany(app: INestApplication): Promise<void>;

// Env
DEMO_ENABLED: boolean; // "true" | "false", default "false", same shape as SIGNUP_ENABLED
```

- [ ] **Step 1: Write the failing tests** in `demo-guard.int.test.ts`, signing in through `POST /v1/auth/token`:
  - `demo owner: POST /invitations, DELETE /invitations/:id and PATCH /members/:id/role are 403 "Demo accounts cannot do this"`, and no row changed
  - `demo owner can still list members and invitations` → 200
  - `another company's owner can still invite and change roles` → 201, 200
  - `a demo quote_link_email is marked processed and nothing is sent`: send a demo quote to `customer@example.com`, run `worker.process(row.id)`, expect `MemoryMailer.sent` toEqual `[]` and `processedAt` not null
  - `another company's link email is still sent` → `sent` has length 1
  - Env unit test: `DEMO_ENABLED` defaults to `false`, `"yes"` is rejected
- [ ] **Step 2:** Run `npm run test:int -w apps/api -- demo-guard` and `npm run test:unit -w apps/api`. Expected: FAIL.
- [ ] **Step 3: Implement.** Call `refuseInDemo(actor)` first in `create`, `cancel` and `changeRole`. In `OutboxWorker.process`, the email branch logs `demo: <kind> <row.id> not sent` for a demo row and skips `send`; no address or link in the log.
- [ ] **Step 4:** Run both again. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): Restrict demo accounts and keep demo mail in`.

---

### Task 2: Reset record and daily limits

**Files:**
- Modify: `apps/api/prisma/schema.prisma`, `apps/api/src/app.module.ts`, `quote-requests.service.ts`, `progress/photos.service.ts`, `progress/steps.service.ts`
- Create: migration `stage8_demo_state`, `apps/api/src/demo/demo-limits.service.ts`, `apps/api/src/demo/demo.module.ts` (`@Global`)
- Test: `apps/api/test/demo-limits.int.test.ts`

**Interfaces**
- Consumes: Task 1.
- Produces:

```prisma
/// One row, for the demo company: when its data was last reset, and today's example quotes.
model DemoState {
  tenantId          String   @id @map("tenant_id") @db.Uuid
  resetAt           DateTime @map("reset_at") @db.Timestamptz
  pendingVersionId  String   @map("pending_version_id") @db.Uuid
  progressVersionId String   @map("progress_version_id") @db.Uuid
  tenant Tenant @relation(fields: [tenantId], references: [id], onDelete: Cascade, onUpdate: Restrict)
  @@map("demo_states")
}
```

```ts
export const DEMO_LIMITS = { request: 50, photo: 100, step: 50 } as const;
class DemoLimitsService {
  /** Nothing for other companies, or before the first reset. 403 DEMO_LIMIT_REACHED at the limit. */
  assertBelow(actor: Principal, kind: keyof typeof DEMO_LIMITS): Promise<void>;
}
```

Version ids are plain values, not foreign keys, so deleting quotes never fails on this row.

What is counted, always with `createdAt > resetAt` in the demo company: `request` = quote requests with `source: 'staff'`; `step` = audit rows `progress.step_added` (Step 3 explains why); `photo` = outbox rows of kind `step_photo`, which stay when the photo is deleted.

- [ ] **Step 1: Write the failing tests** (seed the demo company plus a `DemoState` with `resetAt` one hour ago; insert rows with `createMany` to get near a limit):
  - `the 50th request is accepted, the 51st is 403 "Demo limit reached"`
  - `requests from before resetAt do not count`; `requests with source integration do not count`
  - `the 101st photo is 403 and nothing is stored` (spy on `StorageService.put`)
  - `deleting a photo does not free a place`
  - `the 51st added step is 403`; `steps created by accepting a quote do not count`
  - `another company is not limited`: 51 requests, then one more → 201
- [ ] **Step 2:** Run `npm run test:int -w apps/api -- demo-limits`. Expected: FAIL.
- [ ] **Step 3: Implement.** Steps made by an acceptance and steps added by hand differ only in `updatedById`, and editing an accepted step sets it too. So write an audit row in `StepsService.add` inside its transaction (`audit.record(tx, actor, 'progress.step_added', step.id, { quoteId })`) and count those audit rows for `step` (add the name to `AuditAction` and import `AuditModule` in `ProgressModule`). Call `assertBelow` at the top of `QuoteRequestsService.create`, `StepsService.add`, and in `PhotosService.upload` after the type check and before `storage.put`. Two requests racing past the last place are accepted.
- [ ] **Step 4:** Run the new file, then the whole `npm run test:int -w apps/api`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): Add daily limits for the demo company`.

---

### Task 3: When to reset, and the starting data

**Files:**
- Create: `apps/api/src/demo/reset-time.ts`, `apps/api/src/demo/demo-seed.ts`, `apps/api/scripts/make-demo-photos.mjs`, `apps/api/assets/demo/{demolition,waterproof,tile-1,tile-2}/{original.jpg,view.webp,thumb.webp}`
- Test: `reset-time.test.ts`, `demo-seed.test.ts` beside them

**Interfaces — Produces:**

```ts
/** The most recent 04:00 in Seoul at or before `now`. */
export function lastBoundary(now: Date): Date;
export function needsReset(resetAt: Date | null, now: Date): boolean; // null, or resetAt < lastBoundary(now)

export type DemoPhoto = { id: string; stepId: string; sample: "demolition" | "waterproof" | "tile-1" | "tile-2" };
export type DemoSeed = {
  requests: Prisma.QuoteRequestCreateManyInput[];
  quotes: Prisma.QuoteCreateManyInput[];
  versions: Prisma.QuoteVersionCreateManyInput[];
  items: Prisma.QuoteItemCreateManyInput[];
  transitions: Prisma.QuoteTransitionCreateManyInput[];
  links: Prisma.CustomerLinkCreateManyInput[];
  snapshots: Prisma.QuoteSnapshotCreateManyInput[];
  steps: Prisma.ProgressStepCreateManyInput[];
  photos: DemoPhoto[];
  notifications: Prisma.NotificationCreateManyInput[];
  outbox: Prisma.OutboxMessageCreateManyInput[]; // quote_pdf for the two contracts
  counter: { year: number; last: number };
  pendingVersionId: string;
  progressVersionId: string;
};
export function demoSeed(now: Date, linkSecret: string): DemoSeed;
```

Starting data. Estimator writes, manager approves and sends, every id is a fresh `randomUUID()`, phones are `0100000000N`, emails `customerN@sitequote.example`, `createdAt` values lie in the past, `validUntil` is today + 30 days (Seoul):

| No. | Customer · region · category | Status | Created | Items (name, spec, unit, quantity, unit price) |
| --- | --- | --- | --- | --- |
| 0001 | 정하늘 · 서울 마포구 · 욕실 | accepted, every step done | −40 d | 철거, –, 식, 1, 450000 / 방수, 2회 도막, m², 12, 55000 / 타일, 300×600, m², 24, 68000 |
| 0002 | 오세린 · 경기 고양시 · 주방 | accepted, in progress | −14 d | 철거, –, 식, 1, 600000 / 방수, 1회 도막, m², 6.5, 55000 / 타일, 600×600, m², 18, 72000 / 가구, 싱크대 3 m, 식, 1, 3200000 |
| 0003 | 한지우 · 서울 은평구 · 단열 | changes_requested, "창호 등급을 한 단계 올려 주세요." | −6 d | 단열, 압출법 50 mm, m², 42, 38000 / 창호, 이중창, 개소, 4, 520000 |
| 0004 | 문도현 · 인천 부평구 · 도배 · 장판 | sent | −4 d | 도배, 실크, m², 96, 14000 / 장판, 2.2 mm, m², 32, 27000 |
| 0005 | 배수아 · 서울 강서구 · 외벽 | ready_to_send | −3 d | 비계, –, 식, 1, 1200000 / 도장, 수성 2회, m², 130, 16000 |
| 0006 | 류이안 · 경기 파주시 · 옥상 방수 | in_review | −2 d | 바탕 정리, –, m², 85, 9000 / 방수, 우레탄 3회, m², 85, 42000 |
| 0007 | 신유나 · 서울 성북구 · 현관 | draft | −1 d | 타일, 600×600, m², 5.5, 72000 |

- Transitions follow `submit → approve → send → request_changes | accept`, ascending in time, matching the status. 0001 to 0004 have one active link each (token from `deriveLinkToken`).
- 0002 steps: 철거 done, 방수 done, 타일 in_progress 60, 가구 pending; dates around today; memo on 타일 `줄눈 색상 확인 후 진행`. Photos: demolition on 철거, waterproof on 방수, tile-1 and tile-2 on 타일. 0001 steps are all done, with `progressCompletedAt` and `progressFirstCompletedAt` at −5 d.
- Notifications: owner and manager `submitted` (0006); estimator `approved` (0005), `customer_requested_changes` (0003), `customer_accepted` (0002, already read).
- `pendingVersionId` is 0004, `progressVersionId` is 0002. The counter is `{ year: quoteYear(now), last: 7 }`.

- [ ] **Step 1: Write the failing tests.**

```ts
it.each([
  ['2026-12-17T18:59:00Z', '2026-12-16T19:00:00Z'], // 03:59 KST → yesterday 04:00
  ['2026-12-17T19:00:00Z', '2026-12-17T19:00:00Z'], // 04:00 KST exactly
  ['2026-12-17T15:30:00Z', '2026-12-16T19:00:00Z'], // 00:30 KST → yesterday 04:00
])('lastBoundary(%s) is %s', (now, expected) =>
  expect(lastBoundary(new Date(now)).toISOString()).toBe(new Date(expected).toISOString()));
```

  - `needsReset`: null → true; reset at 00:10 KST and checked at 00:20 KST → false; reset at 03:59 and checked at 04:00 → true
  - `demoSeed`: statuses in number order equal the table; each version's totals equal `computeTotals(items)`; `parseSnapshot` accepts both snapshots; `customer_links.tokenHash` equals `hashLinkToken(deriveLinkToken(secret, id))`; no `createdAt` is after `now`; each version's last transition `toStatus` equals its status; every `validUntil` is 30 days after the Seoul date of `now`
- [ ] **Step 2:** Run `npm run test:unit -w apps/api -- demo reset-time`. Expected: FAIL.
- [ ] **Step 3: Implement** both modules, reusing `computeTotals`, `groupSteps`, `formatQuoteNumber`, `seoulDate`, `addDays`.
- [ ] **Step 4: Make the pictures.** `make-demo-photos.mjs` draws four simple SVG scenes (bare wall with debris, membrane on a floor, half-tiled wall, finished tiled wall) at 1600×1200, writes them with sharp as JPEG, then runs the same sizes as `renderSizes` (1600 and 400 px WebP). Our own drawings, so no licence question. Run it once, look at the four originals, commit the output. Expected: twelve files, under 1.5 MB together.
- [ ] **Step 5:** Run the unit tests. Expected: PASS. Commit `feat(api): Add the demo company's starting data`.

---

### Task 4: The reset and file cleanup

**Files:**
- Create: `apps/api/src/demo/demo-reset.service.ts`
- Modify: `apps/api/src/storage/storage.service.ts`, `demo.module.ts`
- Test: `apps/api/test/demo-reset.int.test.ts`, `apps/api/test/storage.int.test.ts`

**Interfaces**
- Consumes: `demoSeed`, `needsReset`, `photoKeys(storage, tenantId, photoId)`, `PasswordHasher`.
- Produces:

```ts
// StorageService — every page of ListObjectsV2
list(prefix: string): Promise<{ key: string; lastModified: Date }[]>;

class DemoResetService {
  /** Resets when due. False when not due, or when another instance holds the lock. */
  resetIfDue(now: Date): Promise<boolean>;
  /** Deletes demo files no row points to, older than an hour. Returns how many. */
  cleanFiles(now: Date): Promise<number>;
}
```

- [ ] **Step 1: Write the failing tests:**
  - `first run creates the company 자연건축, three users who can sign in with DEMO_PASSWORD, and seven quotes`
  - `a second run the same day changes nothing` → false, same quote ids
  - `the next day visitor data is gone, user ids are the same, an access token from before still works, and a changed role, name or password is back`
  - `another company's requests, quotes, users and files are untouched`
  - `two resets at once: exactly one returns true, and there are seven quotes`
  - `a failure inside the transaction leaves yesterday's data and resetAt` (make `quoteItem.createMany` throw)
  - `storage down while uploading samples: rejects, the old data stays`
  - `seeded photos are ready and serve original, view and thumb`; `both contracts get a PDF once their outbox rows run`
  - `cleanFiles removes an unreferenced demo photo and PDF older than an hour; keeps a newer one, a live one, every size of a processing photo, and another company's file` (pass `now` two hours ahead)
  - `creating a quote after a reset gives number 0008`
  - storage: `list returns all keys under the prefix, beyond one page` (1001 tiny objects, put 50 at a time)
- [ ] **Step 2:** Run `npm run test:int -w apps/api -- demo-reset storage`. Expected: FAIL.
- [ ] **Step 3: Implement `resetIfDue`** in this order:
  1. Read `DemoState`; return false unless `needsReset`.
  2. Hash the password; build the seed; upload the twelve sample files to their new `photoKeys`.
  3. One `prisma.$transaction` (`maxWait: 10_000, timeout: 20_000`): `pg_try_advisory_xact_lock` on a constant key (false → return false); read `DemoState` again and return false unless still due; upsert tenant and users by fixed id; delete for `tenantId = DEMO_TENANT_ID` in the order notifications, quotes (cascades to versions and everything under them), quote requests, counters, invitations, audit logs; insert the seed; upsert `DemoState` with `resetAt: now`.
  4. `OutboxService.kick()` for the PDFs; return true.
- [ ] **Step 4: Implement `cleanFiles`:** list `photos/<demo>/` and `pdf/<demo>/` through `keyFor`; live keys are all three `photoKeys` of every demo photo row and `pdf/<demo>/<versionId>.pdf` of every demo snapshot.
- [ ] **Step 5:** Run again. Expected: PASS. Commit `feat(api): Reset the demo company in one transaction`.

---

### Task 5: Scheduler, example links, memory settings

**Files:**
- Create: `apps/api/src/demo/demo-reset.scheduler.ts`, `apps/api/src/demo/demo-links.controller.ts`
- Modify: `demo.module.ts`, `apps/api/src/health/health.controller.ts`, `apps/api/src/progress/image.ts`
- Test: `apps/api/test/demo-scheduler.int.test.ts`, `apps/api/src/demo/demo-reset.scheduler.test.ts`

**Interfaces — Produces:**
- `DemoResetScheduler` with `BOOT_WAIT_MS = 30_000`, `EVERY_MS = 600_000`.
- `GET /v1/public/demo/links/:kind`, `kind` = `pending | progress`, public → `{ token: string }`; 404 when the demo is off, the kind is unknown, or the version has no active link.

- [ ] **Step 1: Write the failing tests.**
  - Unit, with fake timers and a fake service: `boot waits for the reset`; `boot goes on after 30 s when the reset hangs`; `boot goes on when the reset rejects, logs an error, and tries again after 10 minutes`; `a check while one is running does not start another`; `a failing cleanFiles does not fail the reset`; `with DEMO_ENABLED=false nothing is called`
  - Integration: `an app started with DEMO_ENABLED=true serves the demo at once`; `it starts with Redis unreachable too` (see `redis-down.int.test.ts`); `the pending link opens a sent quote, the progress link shows steps and photos`; `after withdrawing the pending quote its link is 404`; `health/live is not rate limited` (150 calls, all 200)
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3: Implement.** `onApplicationBootstrap` runs inside `app.listen()` before the port opens, so awaiting there is the gate; `main.ts` does not change. Start `cleanFiles` after a successful reset without awaiting it at boot. Use `setInterval(...).unref()`, not BullMQ. `onModuleDestroy` clears the timer and waits for a running reset or cleanup. Put `@SkipThrottle({ default: true, account: true })` on `live`. The links controller derives the token with `deriveLinkToken`. In `image.ts` add `sharp.concurrency(1)` and `sharp.cache(false)` (512 MB server).
- [ ] **Step 4:** Run the whole `npm run test:int -w apps/api` and `npm run test:unit -w apps/api`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): Reset the demo at boot and every day at 04:00 KST`.

---

### Task 6: Web survives a sleeping API

**Files:**
- Create: `apps/web/src/lib/awake.ts`, `apps/web/src/components/waking/{useAwake.ts,WakingNotice.tsx,LoadingNotice.tsx,RefreshWhenAwake.tsx}`, `apps/web/src/app/wake/page.tsx`, `apps/web/src/app/wake/status/route.ts`, `apps/web/src/app/error.tsx`
- Modify: `apps/web/src/lib/api.ts`, `file-proxy.ts`, `photo-upload.ts`, `proxy.ts`, `app/q/[token]/page.tsx`, the four staff pages whose fallback is `불러오는 중…`
- Test: `awake.test.ts`, `api.test.ts`, new `proxy.test.ts`, `apps/web/e2e/waking.spec.ts`

**Interfaces — Produces:**

```ts
/** GET /v1/health/live within 2.5 s, JSON with status "ok". Anything else is false. */
export function fetchApiAwake(baseUrl: string, fetchImpl?: typeof fetch): Promise<boolean>;

export type AwakeState = "checking" | "waking" | "awake" | "failed";
/** Checks at once, then every intervalMs; "waking" after delayMs; "failed" after giveUpMs. */
export function watchAwake(opts: {
  check: () => Promise<boolean>;
  onState: (s: AwakeState) => void;
  signal: AbortSignal;
  delayMs?: number;    // 3_000
  intervalMs?: number; // 3_000
  giveUpMs?: number;   // 90_000
}): Promise<void>;

export function useAwake(): AwakeState; // polls GET /wake/status → { awake: boolean }
```

Time limits for one web → API call: GET 10 s, other methods 30 s, photo upload 60 s, file download 30 s.

- [ ] **Step 1: Write the failing unit tests:**
  - `fetchApiAwake`: live JSON → true; HTML with status 200 → false; 503 → false; thrown → false
  - `watchAwake` (fake timers): awake on the first check never reports `waking`; `waking` at 3 s, then `awake`; `failed` at 90 s; abort stops checking
  - `createApi`: a 200 that is not JSON is `{ ok: false, status: 503 }`; 204 still succeeds; a GET that never answers becomes 503 after 10 s
  - `proxy`, with an expired access token and the API asleep: a page visit redirects to `/wake?next=%2Fquotes` and **sets or deletes no cookie**, and `/auth/token/refresh` is never called; a `next-action` request gets `x-action-redirect: /wake?next=…;replace`; `/files/...` and `/realtime/ticket` get 503 JSON with the Korean message; with the API awake and the refresh refused, `/login` and cleared cookies as today
- [ ] **Step 2:** Run `npm run test:unit -w apps/web`. Expected: FAIL.
- [ ] **Step 3: Implement the library and the proxy.** The proxy checks `fetchApiAwake` **before** refreshing. Cutting off a refresh instead would be wrong: the API may still process it after waking, and the browser's old token would then count as reuse and end the session. Exclude `wake` and `demo/` in the matcher.
- [ ] **Step 4: Implement the screens.**
  - `WakingNotice` (`role="status"`) renders nothing for `checking` and `awake`, and the two fixed texts for `waking` and `failed`.
  - `LoadingNotice` replaces the `불러오는 중…` fallbacks: that text first, the waking text after 3 s.
  - `/wake` shows the notice and calls `location.replace(safeNext(next))` once awake.
  - `RefreshWhenAwake` calls `router.refresh()` once awake; the customer page renders it when the API call fails with 503.
  - `app/error.tsx` (it sits above the staff layout, which also calls the API): not awake → the notice, then `retry()` once awake; already awake → `화면을 불러오지 못했습니다.` and a `다시 시도` button, with no automatic retry, so a real error cannot loop.
- [ ] **Step 5: e2e `waking.spec.ts`.** Intercept `/wake/status` in the browser with `page.route`: `/wake?next=/login` shows the waking text while it answers `{ awake: false }` and lands on `/login` after it turns true.
- [ ] **Step 6:** Run `npm run test:unit -w apps/web`, `npm run typecheck`, `npm run build`, then `npm run test:e2e -w apps/web -- waking session customer-link`. Expected: PASS. Commit `feat(web): Wait for a sleeping API instead of signing out`.

---

### Task 7: Demo entry on the login page

**Files:**
- Create: `apps/web/src/app/login/DemoEntry.tsx`, `apps/web/src/app/demo/customer/[kind]/route.ts`
- Modify: `login/page.tsx`, `login/LoginForm.tsx`, `login/actions.ts`, `login/login.module.css`, `lib/action-messages.ts`, `requests/new/actions.ts`, `lib/photo-upload.ts`, `apps/web/.env.example`, `playwright.config.ts`
- Test: `action-messages.test.ts`, `photo-upload.test.ts`, `apps/web/e2e/demo.spec.ts`

**Interfaces**
- Consumes: `DEMO_EMAILS`, `DEMO_PASSWORD`, the two messages, `GET /public/demo/links/:kind`, `useAwake`, `fetchApiAwake`.
- Produces: `signInAsDemo(role: Role): Promise<string | null>` (Server Action; refuses unless the web's `DEMO_ENABLED` is `"true"` and the role is known); `demoMessage(message: string): string | null`, the one place the two refusals become Korean.

The login page reads the web's `DEMO_ENABLED` inside the existing Suspense boundary, so it is read per request and the page shows even while the API sleeps.

- [ ] **Step 1: Write the failing tests.** Unit: `messageFor` and `uploadMessage` give the two Korean texts for a 403 carrying each message, and the old text for any other 403. `forwardPhotoUpload` passes the API's demo message through. e2e (`DEMO_ENABLED=true` for both servers in `playwright.config.ts`):
  - `each button signs in with its role`: the header shows that role's `ROLE_LABELS` text (대표, 팀장, 견적 담당)
  - `the pending example shows the decision buttons; the progress example shows 공사 진행 and four photos`
  - `after the manager withdraws the pending example, its link shows 링크를 찾을 수 없습니다` (last in the file; it changes shared demo data)
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** `DemoEntry` sits under the form: heading, three buttons, then the two links labelled `승인 대기 중인 견적` and `공사 진행 중인 견적`. `WakingNotice` is shown above the form; while `waking`, the submit and demo buttons are disabled and typed text stays. The route handler: unknown kind → 404; API asleep → `/wake?next=/demo/customer/<kind>`; token → `/q/<token>`; no link → `/q/none`, which renders the existing not-found page.
- [ ] **Step 4:** Check the page at 360 px and 1280 px wide with screenshots.
- [ ] **Step 5:** Run unit tests, build, and `npm run test:e2e -w apps/web -- demo session`. Expected: PASS. Commit `feat(web): Add one-click demo sign-in`.

---

### Task 8: Shrink photos in the browser

**Files:**
- Create: `apps/web/src/lib/shrink-photo.ts`, `apps/api/test/fixtures/photo-large-exif.jpg` (4000×3000, EXIF orientation 6 and GPS, made once with sharp, under 500 KB)
- Modify: `components/progress/StepPhotos.tsx`, `lib/photo-upload.ts`, `next.config.ts`
- Test: `shrink-photo.test.ts`, `photo-upload.test.ts`, `apps/web/e2e/progress.spec.ts`

**Interfaces — Produces:**

```ts
export const MAX_EDGE_PX = 2560;
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
export function fitWithin(w: number, h: number, max: number): { width: number; height: number };
/** Upright, at most 2560 px, JPEG 0.85. A file the browser cannot decode comes back unchanged. */
export function shrinkPhoto(file: File): Promise<Blob>;
// photo-upload.ts
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 + 64 * 1024;
```

- [ ] **Step 1: Write the failing tests.** Unit: `fitWithin(4000, 3000, 2560)` → 2560×1920; `(3000, 4000)` → 1920×2560; `(800, 600)` unchanged; `(10000, 1, 2560)` keeps height 1. The 413 text is `사진이 너무 큽니다.`. e2e:
  - `a large phone photo arrives upright, at most 2560 px and without EXIF`: upload the fixture, fetch `/files/progress/photos/<id>/original`, expect 1920×2560 (measure with `createImageBitmap` in the page) and no `Exif` in the bytes
  - Replace the two 10 MB cases: a 5 MB file that is not an image → `huge.png: 사진이 너무 큽니다.`, with no request sent. The PDF named `photo.jpg` still gets the 415 text.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement** with `createImageBitmap(file, { imageOrientation: 'from-image' })` and a canvas filled white first (transparent PNGs). Call `bitmap.close()`; phones run out of memory otherwise. One file at a time: `사진 준비 중…` while shrinking, then `올리는 중…`; over 4 MB stops with the message. Set `proxyClientMaxBodySize` to `"5mb"` and correct the two comments that mention 10 or 11 MB.
- [ ] **Step 4:** Run `npm run test:unit -w apps/web`, build, `npm run test:e2e -w apps/web -- progress`. Expected: PASS. Commit `feat(web): Shrink photos before uploading`.

---

### Task 9: Deploy configuration and the full check

**Files:**
- Create: `render.yaml`, `apps/web/vercel.json` (`{ "regions": ["sin1"] }`)
- Modify: `.env.example`, `apps/web/.env.example`, `README.md` (photo limits in the 6a and 6b sections; how to run the demo locally)

- [ ] **Step 1: Write `render.yaml`.**

```yaml
services:
  - type: keyvalue
    name: sitequote-redis
    plan: free
    region: singapore
    maxmemoryPolicy: noeviction # BullMQ must not lose keys
    ipAllowList: [] # internal only

  - type: web
    name: sitequote-api
    runtime: node
    plan: free
    region: singapore
    branch: main
    autoDeployTrigger: checksPass
    healthCheckPath: /v1/health/live
    # NODE_ENV=production would skip the build tools. Migrations run last: no pre-deploy on free.
    buildCommand: >-
      npm ci --include=dev &&
      npm run build -w @sitequote/shared &&
      npm run build -w @sitequote/api &&
      npm exec -w apps/api -- prisma migrate deploy
    startCommand: node apps/api/dist/main.js
    envVars:
      - { key: NODE_ENV, value: production }
      - { key: SIGNUP_ENABLED, value: "false" }
      - { key: DEMO_ENABLED, value: "true" }
      - { key: WORKER_ENABLED, value: "true" }
      - { key: MAIL_DRIVER, value: log }
      - { key: TRUST_PROXY_HOPS, value: "1" } # confirm by measuring after the first deploy
      - { key: S3_REGION, value: auto }
      - { key: JWT_SECRET, generateValue: true }
      - { key: LINK_SECRET, generateValue: true }
      - key: REDIS_URL
        fromService: { type: keyvalue, name: sitequote-redis, property: connectionString }
      - { key: DATABASE_URL, sync: false } # Neon, the direct (not pooled) address
      - { key: PUBLIC_WEB_URL, sync: false }
      - { key: WEB_PROXY_SECRET, sync: false } # same value on Vercel
      - { key: S3_ENDPOINT, sync: false }
      - { key: S3_BUCKET, sync: false }
      - { key: S3_ACCESS_KEY_ID, sync: false }
      - { key: S3_SECRET_ACCESS_KEY, sync: false }
```

- [ ] **Step 2: Check it.** Validate against Render's published Blueprint schema. Compare its keys with `env.ts`: every variable required in production is present. In a clean clone in the scratchpad, run the build command with `NODE_ENV=production` against the local Postgres, then the start command with `DEMO_ENABLED=true`. Expected: `/v1/health/live` answers 200 and the demo owner can sign in.
- [ ] **Step 3:** Update the env examples and README.
- [ ] **Step 4: Full check:** `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run test:int`, `npm run build`, `npm run test:e2e -w apps/web`. Expected: all pass. `lint:types` runs in CI only on this machine.
- [ ] **Step 5:** Commit `chore: Add the Render Blueprint and deploy settings`. Final review, one fix pass, then PR `8a`.

## Spec coverage

| Spec section | Task |
| --- | --- |
| 사진 업로드 · 축소 | 8 |
| 데모 계정 · 버튼 · 고객 예시 링크 | 3, 5, 7 |
| 막는 것 · 하루 한도 · 메일 | 1, 2, 7 |
| 데모 초기화 (시점 · 순서 · 한 번만 · 파일 정리 · 안전장치) | 3, 4, 5 |
| 서버가 잠든 동안 | 6, 7 |
| 배포 구조 · 환경 값 · 512 MB | 5, 9 |
| 계정 만들기 · 실제 배포 · 8b 문서와 블로그 | after this plan |
