# 10b: sitequote 기성 청구 연결 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** sitequote 직원과 고객이 승인된 판의 기성 청구를 만들고, 보고, 입금 확인 · 취소할 수 있게 한다. 청구 계산과 저장은 배포된 billing 서비스(10a)가 맡는다.

**Architecture:** sitequote API에 `billing/` 모듈을 하나 추가한다. 이 모듈은 HMAC으로 서명한 요청으로 billing `/internal/v1`을 부르고, 청구를 저장하지 않고 billing 응답을 화면 모양으로 바꿔 돌려준다. 공정 행에는 승인 순간의 공종 금액(`contract_amount`)을 저장한다. 금액이 있는 공정은 삭제할 수 없다. 데모 초기화는 지운 판 목록을 `DemoState`에 남겨 두고 billing `reset`을 보낸다. 실패하면 10분마다 다시 보낸다.

**Tech Stack:** NestJS + Prisma (apps/api), Next.js App Router (apps/web), `@sitequote/shared` 타입, Vitest(단위 · 통합), Playwright(E2E), Node `fetch` + `node:crypto`.

**Spec:** `docs/superpowers/specs/2026-12-21-stage10-progress-billing-design.md` ("sitequote 쪽 변경", "화면", 서명 · 로그 절). billing 쪽 실제 계약은 `xoxoworld/sitequote-billing` main(10a, 배포됨 https://sitequote-billing.onrender.com).

## Global Constraints

- 금액은 원 단위 정수. DB는 `BigInt`, API 응답은 `won()`(기존 `quotes/quote-views.ts`)으로 number. 2^53 − 1 이하.
- 서명: 헤더 `X-Billing-Timestamp`(유닉스 초), `X-Billing-Signature` = hex(HMAC-SHA256(secret, `ts\nMETHOD\npath\nhex(sha256(body))`)). `path`는 쿼리 없는 요청 경로 그대로(`/internal/v1/...`). 본문 없는 요청은 빈 바이트의 sha256.
- 알려진 값: secret `"k".repeat(32)`, ts `1700000000`, `POST`, `/internal/v1/claims`, body `{}` → `8d8f7ae8c5619e62828c1af0f29f04b31ff9bd493b254b33950a56194912902c` (billing `SignatureTest`와 같음).
- 환경 값: `BILLING_URL`(http(s), 끝 `/` 없음), `BILLING_HMAC_SECRET`(32자 이상). 둘 중 하나라도 비면 청구 기능이 꺼진다. 꺼지면 API는 404, 화면에서는 칸이 안 보이고, 고객 응답의 `billing`은 `null`이다.
- 시간 제한: 조회 5,000 ms, 만들기 · 입금 확인 · 취소 · 초기화 30,000 ms(잠든 Render가 깨는 시간).
- 호출마다 `X-Request-Id`에 UUID를 보내고, 실패 로그에 같은 값을 남긴다. 이 요청 ID는 billing 호출에만 쓴다.
- 권한: 조회는 모든 직원, 만들기 · 입금 확인 · 취소는 `owner` · `manager`. 데모 회사도 같다.
- 감사 기록 action: `billing.claim_created`, `billing.claim_paid`, `billing.claim_canceled`.
- billing 오류 코드(응답 `{code, message}`): `invalid_request` 400, `nothing_to_claim` 400, `trades_mismatch` 400, `unauthorized` 401, `not_found` 404, `contract_mismatch` 409, `invalid_state` 409, `not_latest` 409, `idempotency_conflict` 422. 이미 입금 확인된 청구에 다시 입금 확인을 보내면 200이다(10a 결정).
- 화면 문구는 한국어. 고객 화면에는 취소된 회차, `createdBy`, `cancelReason`을 보이지 않는다.
- 커밋에 Claude 표기(Co-Authored-By 등)를 넣지 않는다.

## Review Focus

1. **품목 이름이 공정으로 묶이지 않는 견적**(빈 이름, 공백만 있는 이름): 공정 금액 합 ≠ subtotal이면 billing이 `trades_mismatch`를 준다. 이때 직원에게는 500이 아니라 "공정 금액이 견적 공급가액과 맞지 않습니다"라는 400이 가야 한다. Task 3에 테스트가 있다.
2. **billing이 잠들어 있거나 꺼진 동안**: 직원 화면과 고객 링크는 그대로 열리고 청구 칸만 "깨우는 중"이 되어야 한다. 만들기가 시간 초과로 끝나면 같은 Idempotency-Key로 다시 보냈을 때 회차가 두 번 생기지 않아야 한다. 가짜 billing의 지연 모드로 Task 3과 4에서 테스트한다.
3. **계약금을 일부 환불한 판**: 받은 계약금은 `amount − refundedAmount`, 전액 환불이면 0이다. Task 3에서 테스트한다.
4. **금액이 있는 공정을 지우려는 경우**(이름 변경 · 순서 변경은 허용): 409를 주고, 화면에서 삭제 버튼을 숨긴다. Task 1에서 테스트한다.
5. **데모 초기화 직후 billing이 실패한 경우**: 판 목록이 남아 있다가 다음 10분 확인 때 다시 보내져야 하고, 성공하면 비워져야 한다. 그 사이 다음 날 초기화가 오면 목록을 덮어쓰지 않고 합친다. Task 5에서 테스트한다.

---

### Task 1: 공정 금액 저장과 금액 있는 공정 삭제 막기

**Files:**
- Create: `apps/api/prisma/migrations/<timestamp>_stage10_step_amount/migration.sql`
- Modify: `apps/api/prisma/schema.prisma` (ProgressStep에 `contractAmount BigInt @default(0) @map("contract_amount")`)
- Modify: `apps/api/src/progress/steps.service.ts` (`createForAcceptance`, `remove`)
- Modify: `apps/api/src/progress/progress-views.ts`, `packages/shared/src/api-types.ts` (직원 step 보기에 `contractAmount: number`)
- Modify: `apps/web/src/components/progress/StepEditor.tsx` (금액이 0보다 크면 삭제 버튼 대신 "금액이 있는 공정은 지울 수 없습니다" 안내)
- Test: `apps/api/test/progress.int.test.ts`, `apps/api/src/progress/group-steps.test.ts`

**Interfaces:**
- Produces: `progress_steps.contract_amount`(BigInt, ≥ 0). 승인된 판에서는 공정 금액 합 = `subtotal`이다(품목 이름이 모두 공정으로 묶일 때). 직원 `ProgressView.steps[].contractAmount: number`. 고객 보기에는 넣지 않는다.
- Produces: `groupStepAmounts(items: {name: string; amount: bigint}[]): {name: string; amount: bigint}[]` (`group-steps.ts`) — `groupSteps`와 같은 묶음 · 순서에 금액 합을 붙인다. `createForAcceptance`가 이것을 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `group-steps.test.ts`: `groupStepAmounts([{name:' 철거 ',amount:100n},{name:'골조',amount:50n},{name:'철거',amount:20n}])` → `[{name:'철거',amount:120n},{name:'골조',amount:50n}]`.
  - `progress.int.test.ts`:
    - `acceptance stores each step's trade amount`: 승인된 판의 공정 `contractAmount` 합이 판 `subtotal`과 같다.
    - `a priced step cannot be deleted`: DELETE → 409, 공정은 그대로 남는다.
    - `an added step is 0 won and can be deleted`: 추가한 공정은 `contractAmount` 0이고 DELETE → 204.
    - `renaming a priced step keeps its amount`.
- [ ] **Step 2: 실행해서 실패 확인** — `npm run test:unit -w apps/api -- group-steps` 그리고 `npm run test:int -w apps/api -- progress.int`. Expected: FAIL (`groupStepAmounts` 없음, `contractAmount` 없음).
- [ ] **Step 3: 구현**
  - 스키마와 마이그레이션: `ALTER TABLE progress_steps ADD COLUMN contract_amount BIGINT NOT NULL DEFAULT 0 CHECK (contract_amount >= 0);`
  - 이미 승인된 판 채우기: `UPDATE progress_steps s SET contract_amount = t.sum FROM (SELECT version_id, tenant_id, btrim(name) AS name, sum(amount) FROM quote_items GROUP BY 1,2,3) t WHERE …` — 이 조건은 `groupSteps`의 trim 규칙과 같아야 한다. 마이그레이션 이름은 `npx prisma migrate dev --create-only --name stage10_step_amount`로 만든다.
  - `remove`: `lockStep` 뒤에 `step.contractAmount > 0n`이면 `ConflictException('금액이 있는 공정은 지울 수 없습니다')`.
- [ ] **Step 4: 통과 확인** — 같은 두 명령. Expected: PASS. 그다음 `npm run test:int -w apps/api`가 모두 통과하는지 본다(진행률 · 데모 시드 테스트 포함).
- [ ] **Step 5: 화면** — `StepEditor`가 `step.contractAmount > 0`일 때 삭제 버튼을 숨긴다. `npm run test:unit -w apps/web`가 통과해야 한다.
- [ ] **Step 6: 커밋** — `feat: Store step trade amounts and keep priced steps`

### Task 2: billing 클라이언트와 가짜 billing 서버

**Files:**
- Modify: `apps/api/src/config/env.ts` (`BILLING_URL`, `BILLING_HMAC_SECRET`, `blankIsUnset` 사용), `apps/api/src/config/env.test.ts`, `.env.example`
- Create: `apps/api/src/billing/billing-signature.ts`, `billing-signature.test.ts`
- Create: `apps/api/src/billing/billing.client.ts`, `apps/api/src/billing/billing.module.ts`(client만 export, `TossModule`처럼)
- Create: `apps/api/test/fake-billing.mjs`, `apps/api/test/fake-billing.d.mts`
- Test: `apps/api/test/billing-client.int.test.ts`

**Interfaces:**
- Produces: `signBilling(secret: string, ts: number, method: string, path: string, body: string): string`.
- Produces: `BillingClient` (Injectable):
  - `enabled: boolean` getter.
  - `createClaim(body: BillingCreateBody, idempotencyKey: string): Promise<BillingResult<BillingClaim>>`
  - `listClaims(tenantId: string, versionId: string): Promise<BillingResult<BillingList>>`
  - `markPaid(tenantId: string, claimId: string, actorId: string)`
  - `cancel(tenantId: string, claimId: string, actorId: string, reason: string)`
  - `reset(tenantId: string, versionIds: string[]): Promise<BillingResult<void>>`
  - 모두 `Promise<BillingResult<T>>`를 돌려주고 던지지 않는다.
- Produces: `type BillingResult<T> = { ok: true; value: T; status: number } | { ok: false; kind: 'rejected'; status: number; code: string; message: string } | { ok: false; kind: 'unavailable'; reason: 'timeout' | 'network' | 'server' | 'auth' }`.
  - 5xx, 응답 모양이 틀린 본문, 시간 초과, 네트워크 오류는 `unavailable`이다.
  - 401은 `unavailable/auth`이고 error 로그에 "check BILLING_HMAC_SECRET"를 남긴다(Toss의 `config`와 같은 취급).
  - 그 밖의 4xx는 `rejected`다.
- Produces: 타입 `BillingClaim`, `BillingLine`, `BillingList`. 10a `ClaimView` · `LineView` · `ClaimListView`의 필드 이름을 그대로 쓰고, `Instant`는 ISO 문자열이다.
- Produces: `startFakeBilling(secret: string): Promise<FakeBilling>`, `FakeBilling = { url; calls: {method; path; body; requestId}[]; setDelay(ms: number): void; failNext(status: number): void; reset(): void; close(): Promise<void> }`.
  - 서명이 틀리거나 5분 넘게 어긋나면 401.
  - 메모리에서 billing 규칙을 단순하게 흉내 낸다: 회차 번호, Idempotency-Key 재전송이면 200, 금액 = `Σ(amount × percent / 100) − 이전 공급가액`, 0 이하이면 `nothing_to_claim`.
  - 부가세 · 차감 계산은 billing 규칙 1–7을 그대로 옮기지 않고 sitequote가 그대로 전달하는지만 확인할 정도로 둔다.
  - Playwright용으로 직접 실행할 수 있다: `FAKE_BILLING_PORT`, `FAKE_BILLING_SECRET`.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `billing-signature.test.ts`: Global Constraints의 알려진 값 → `8d8f7ae8…902c`.
  - `env.test.ts`: `BILLING_URL`만 있으면 꺼짐, `BILLING_HMAC_SECRET` 31자 → 오류, `https://x/` → 오류.
  - `billing-client.int.test.ts` (가짜 billing):
    - `signed calls pass the fake's check`: createClaim → ok 201, 가짜가 받은 `X-Request-Id`가 UUID다.
    - `a repeat key returns the same claim with 200`.
    - `a 5xx is unavailable/server`, `a slow billing is unavailable/timeout` (`setDelay` 6,000ms로 listClaims, 시간 제한 5,000ms).
    - `a wrong secret is unavailable/auth`.
    - `nothing_to_claim is rejected with its code`.
- [ ] **Step 2: 실행해서 실패 확인** — `npm run test:unit -w apps/api -- billing-signature env` 그리고 `npm run test:int -w apps/api -- billing-client`. Expected: FAIL (모듈 없음).
- [ ] **Step 3: 구현** — `TossClient.call`의 구조(로그 한 줄, `AbortSignal.timeout`, 본문 검사)를 따른다. 본문 문자열은 한 번만 `JSON.stringify`하고, 그 같은 문자열을 서명과 전송에 쓴다. 시간 제한은 테스트에서 바꿀 수 있게 `BILLING_TIMEOUT_MS`를 두지 않는다. 대신 클라이언트 상수 `READ_TIMEOUT_MS = 5_000`, `WRITE_TIMEOUT_MS = 30_000`을 export하고, 테스트는 조회 시간 초과만 실제로 기다린다.
- [ ] **Step 4: 통과 확인** — 같은 명령. Expected: PASS.
- [ ] **Step 5: 커밋** — `feat: Add the signed billing client and a fake billing server`

### Task 3: 직원 billing API

**Files:**
- Create: `apps/api/src/billing/billing.service.ts`, `billing.controller.ts`, `billing.dto.ts`, `billing-views.ts`, `billing-views.test.ts`
- Modify: `apps/api/src/billing/billing.module.ts` (controller, service 추가; `AppModule`에 등록)
- Modify: `apps/api/src/audit/audit.service.ts` (`AuditAction`에 3개 추가)
- Modify: `packages/shared/src/api-types.ts` (`BillingView`, `BillingClaimView`, `BillingLineView`, `BillingAction`)
- Modify: `apps/api/test/helpers/` (가짜 billing을 켠 앱: `startBillingApp()`, `helpers/payments.ts`의 `startPaymentsApp` 방식)
- Test: `apps/api/test/billing.int.test.ts`, `apps/api/test/openapi.int.test.ts`(새 경로가 문서에 나오는지)

**Interfaces:**
- Consumes: Task 1의 `contractAmount`, Task 2의 `BillingClient`, 기존 `PAID_STATUSES`(payment-views), `won()`, `AuditService.record`, `@Roles`, `VersionNoPipe`.
- Produces (shared):
  - `BillingView<D = string> = { available: true; summary: {contractTotal; claimedGross; paidAmount; remainingContract; depositHeld; remainingDeposit}; claims: BillingClaimView<D>[]; allowedActions: BillingAction[] } | { available: false }`
  - `BillingClaimView<D> = { id; round; status: 'issued' | 'paid' | 'canceled'; supply; vat; gross; depositDeduction; amountDue; finalRound; createdAt: D; paidAt: D | null; canceledAt: D | null; cancelReason: string | null; lines: BillingLineView[]; allowedActions: BillingAction[] }`
  - `BillingLineView = { stepId; tradeName; tradeAmount; percent; cumulativeSupply; thisSupply }`
  - `BillingAction = 'create_claim' | 'mark_paid' | 'cancel_claim'`
  - 목록은 최근 회차가 먼저 오게 정렬한다(화면 순서).
- Produces (API, 모두 `quotes/:id/versions/:no/billing` 아래):
  - `GET` — 모든 직원. 200 `BillingView`. billing이 `unavailable`이면 `{available:false}`.
  - `POST claims` — owner · manager, `Idempotency-Key` UUID 필수(없으면 400). 201(billing 201) 또는 200(재전송). 본문은 `BillingClaimView`. `unavailable`이면 503 `{message:'청구 서비스를 깨우는 중입니다. 잠시 뒤 다시 시도해 주세요.'}`.
  - `POST claims/:claimId/paid` — owner · manager. 200 `BillingClaimView`.
  - `POST claims/:claimId/cancel` — owner · manager. 본문 `{reason}`(1~200자, trim). 200 `BillingClaimView`.
  - 기능이 꺼져 있으면 모든 경로가 404.
- billing `rejected` → sitequote 응답 매핑:

  | billing code | sitequote 응답 |
  |---|---|
  | `nothing_to_claim` | 400 "청구할 금액이 없습니다" |
  | `trades_mismatch` | 400 "공정 금액이 견적 공급가액과 맞지 않습니다" |
  | `not_latest`, `invalid_state` | 409, billing 메시지 그대로 |
  | `not_found` | 404 |
  | `idempotency_conflict` | 422 |
  | 그 밖 (`invalid_request`, `contract_mismatch`) | 500, error 로그 (sitequote 버그) |

- 만들기 요청 본문: `{tenantId, versionId, actorId, contract:{supply: subtotal, vat, total}, depositHeld, trades}`.
  - `trades`: 판의 공정을 `STEP_ORDER`대로 읽고 `contractAmount > 0`인 것만 `{stepId, name, amount, percent}`로 보낸다.
  - `depositHeld`: 그 판의 `PAID_STATUSES` 결제 중 `done` · `partial_refunded`이면 `amount − refundedAmount`, 아니면 0.
  - 보내기 전에 판이 `accepted`인지 확인한다(아니면 409). 금액 있는 공정이 없으면 400 "청구할 금액이 없습니다"로 billing을 부르지 않는다.
- 감사 기록: billing 결과가 성공(만들기는 201일 때만, 재전송 200은 기록하지 않음)이면 `audit.record(tenantDb, actor, 'billing.claim_*', claimId, {round, amountDue})`.
- `allowedActions`(`billing-views.ts`의 순수 함수 `billingActions(role, claims)`):
  - owner · manager: `create_claim`. 가장 최근 유효(취소 아님) 회차가 `issued`이면 그 회차에 `cancel_claim`. `issued`인 모든 회차에 `mark_paid`.
  - estimator: 아무것도 없다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `billing-views.test.ts`:
    - `billingActions('manager', [r2 issued, r1 issued])` → 전체 `['create_claim']`, r2 `['mark_paid','cancel_claim']`, r1 `['mark_paid']`.
    - `billingActions('estimator', …)` → 모두 빈 배열.
    - r2 canceled이면 r1에 `cancel_claim`.
  - `billing.int.test.ts` (`acceptedQuote` 도우미 + 가짜 billing):
    - `a manager creates a claim from the steps' amounts and percents`: 가짜가 받은 `trades`는 금액 있는 공정만이고, `contract.supply`는 판 subtotal이다. 201이고 감사 기록 1건.
    - `the same Idempotency-Key twice gives one claim`: 두 번째는 200이고 감사 기록은 여전히 1건.
    - `an estimator can read but not create`: GET 200, POST 403.
    - `depositHeld is the paid deposit minus refunds`: 결제 행을 `partial_refunded`, `refundedAmount` 50,000으로 만든 뒤 보낸 `depositHeld` = DEPOSIT − 50,000. `refunded` 상태이면 0.
    - `billing asleep: GET is available:false, POST is 503` (`setDelay`).
    - `nothing_to_claim maps to 400 with the Korean message`.
    - `trades_mismatch maps to 400` (가짜의 `failNext`로 400 `trades_mismatch`).
    - `cancel then GET shows it canceled`, `paid by an estimator is 403`.
    - `billing off (no BILLING_URL) → 404` (기본 앱).
    - `another tenant's quote id → 404`.
- [ ] **Step 2: 실행해서 실패 확인** — `npm run test:unit -w apps/api -- billing-views` 그리고 `npm run test:int -w apps/api -- billing.int`. Expected: FAIL.
- [ ] **Step 3: 구현** — 판 조회 · 잠금은 `PaymentsService`와 같은 tenant 범위 조회를 쓴다. billing 호출은 DB 트랜잭션 밖에서 한다(30초 대기 중 연결을 잡지 않게). 감사 기록만 짧은 트랜잭션으로 쓴다.
- [ ] **Step 4: 통과 확인** — 같은 명령, 그다음 `npm run test:int -w apps/api` 전체. Expected: PASS(openapi 테스트 포함).
- [ ] **Step 5: 커밋** — `feat: Add the staff billing API`

### Task 4: 고객 링크에 기성 청구 넣기

**Files:**
- Modify: `apps/api/src/links/public-links.service.ts` (응답에 `billing`), `apps/api/src/links/public-links.module.ts`(BillingModule import)
- Modify: `apps/api/src/billing/billing-views.ts` (`publicBilling(list): PublicBilling`)
- Modify: `packages/shared/src/api-types.ts` (`PublicBilling<D> = { summary: {contractTotal; claimedGross; paidAmount}; claims: {round; status: 'issued'|'paid'; amountDue; gross; depositDeduction; createdAt: D; paidAt: D | null; lines: BillingLineView[]}[] }`, 공개 응답에 `billing: PublicBilling<D> | null`)
- Test: `apps/api/src/billing/billing-views.test.ts`, `apps/api/test/public-links.int.test.ts`

**Interfaces:**
- Consumes: Task 2 `BillingClient.listClaims`, Task 3의 정렬 규칙(최근 회차 먼저).
- Produces: 공개 응답 `billing`. 판이 `accepted`이고 기능이 켜져 있으며 billing이 응답할 때만 값이 있다. 그 밖에는 `null`이다. 취소된 회차와 `id` · `createdBy` · `cancelReason`은 들어가지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `publicBilling`이 canceled 회차를 빼고, 결과 객체에 `cancelReason` · `createdBy` · `id` 키가 없다.
  - `public-links.int.test.ts`:
    - `an accepted link shows billing without canceled rounds`.
    - `billing asleep → billing null and the rest of the page is there` (지연 6초; 조회 시간 제한 5초).
    - `billing off → billing null`.
- [ ] **Step 2: 실패 확인** — `npm run test:unit -w apps/api -- billing-views`, `npm run test:int -w apps/api -- public-links`. Expected: FAIL.
- [ ] **Step 3: 구현** — 기존 `progress`, `payment`와 같은 자리에 넣는다. billing 조회는 링크 DB 트랜잭션이 끝난 뒤에 해서, 5초 대기 동안 DB 연결을 잡지 않게 한다.
- [ ] **Step 4: 통과 확인** — 같은 명령. Expected: PASS.
- [ ] **Step 5: 커밋** — `feat: Show billing rounds on the customer link`

### Task 5: 데모 초기화 때 billing 비우기

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (DemoState `billingResetPending Json @default("[]") @map("billing_reset_pending")`) + 마이그레이션 `<timestamp>_stage10_demo_billing_reset`
- Modify: `apps/api/src/demo/demo-reset.service.ts`, `apps/api/src/demo/demo-reset.scheduler.ts`, `apps/api/src/demo/demo.module.ts`
- Test: `apps/api/test/demo-reset.int.test.ts`, `apps/api/src/demo/demo-reset.scheduler.test.ts`

**Interfaces:**
- Consumes: Task 2 `BillingClient.reset(tenantId, versionIds)`. billing은 한 번에 최대 500개를 받으므로 500개씩 나눠 보낸다.
- Produces: `DemoResetService.flushBillingReset(): Promise<boolean>` — 목록이 비었거나 기능이 꺼져 있으면 아무것도 하지 않고 true. 모든 묶음이 ok이면 그 id들을 목록에서 빼고(그 사이 추가된 id는 남김) true. 하나라도 실패하면 warn 로그를 남기고 false. 던지지 않는다.
- 동작:
  - `deleteData`가 지우기 **전에** 삭제 대상 견적의 판 id를 모은다(`removable` 조건과 같은 where).
  - 초기화 트랜잭션 안에서 `billingResetPending`을 기존 목록과 새 목록의 합집합으로 저장한다.
  - 커밋 뒤 `flushBillingReset()`을 부른다.
  - 스케줄러의 `run()`은 `resetIfDue`의 결과와 상관없이 매번 `flushBillingReset()`을 부른다(10분마다 재시도).

- [ ] **Step 1: 실패하는 테스트 작성** (`demo-reset.int.test.ts`, 가짜 billing)
  - `a reset sends the deleted versions to billing and clears the list`: 가짜가 `POST /internal/v1/tenants/<demo>/reset` 1번을 받고, 보낸 versionIds가 지운 판들이다. 남겨 둔 파트너 요청 견적의 판은 들어가지 않는다. DemoState 목록은 `[]`이다.
  - `billing down: the reset still finishes and the list stays`: `failNext(503)`이면 데모 데이터는 새것이고 목록은 남는다. 다음 `flushBillingReset()`이 성공하면 비워진다.
  - `a second reset merges into a pending list`.
  - `scheduler.test.ts`: `run()`이 `resetIfDue`가 false여도 `flushBillingReset`을 부른다.
- [ ] **Step 2: 실패 확인** — `npm run test:int -w apps/api -- demo-reset`, `npm run test:unit -w apps/api -- demo-reset.scheduler`. Expected: FAIL.
- [ ] **Step 3: 구현** — 위 Interfaces대로.
- [ ] **Step 4: 통과 확인** — 같은 명령, 그다음 `npm run test:int -w apps/api` 전체. Expected: PASS(demo-scheduler · demo-guard 포함).
- [ ] **Step 5: 커밋** — `feat: Clear demo billing rounds on the daily reset`

### Task 6: 직원 · 고객 화면과 E2E

**Files:**
- Create: `apps/web/src/components/billing/BillingSection.tsx`(서버 컴포넌트), `ClaimActions.tsx`(클라이언트: 입금 확인 · 취소 폼), `CreateClaimButton.tsx`(확인 창 + Idempotency-Key UUID를 폼 열 때 생성), `billing.module.css`
- Create: `apps/web/src/app/(staff)/quotes/[id]/billing-actions.ts` (`createClaim`, `markClaimPaid`, `cancelClaim` 서버 액션; `refundDeposit`과 같은 `settle` 방식)
- Create: `apps/web/src/components/CustomerBilling.tsx`, `.module.css`
- Create: `apps/web/src/lib/billing-format.ts`, `billing-format.test.ts` (회차 줄 문구, 상태 라벨, 진행률 %)
- Modify: `apps/web/src/app/(staff)/quotes/[id]/page.tsx` (`ProgressSection` 아래에 `BillingSection`), `apps/web/src/app/q/[token]/page.tsx` (`CustomerProgress` 아래에 `CustomerBilling`)
- Modify: `apps/web/playwright.config.ts` (webServer에 `node apps/api/test/fake-billing.mjs`, 포트 4020; API env에 `BILLING_URL=http://127.0.0.1:4020`, `BILLING_HMAC_SECRET=<테스트용 32자>`)
- Create: `apps/web/e2e/billing.spec.ts`

**Interfaces:**
- Consumes: Task 3 API와 `BillingView`, Task 4 `PublicBilling`, 기존 `api()`, `apiOrRedirect()`, `formatWon`(lib/format), `SubmitButton`, `LoadingNotice`.
- Produces: 화면.
  - 직원 칸 제목은 "기성 청구"이고, 스펙 "화면"의 배치를 따른다. 요약 줄: 계약 총액 · 누적 기성(%) · 입금.
  - 회차는 최근 회차가 먼저 오고 펼치면 공종 표가 보인다. 취소된 회차는 흐리게 "취소됨 · 사유"로 보인다.
  - 버튼은 `allowedActions`에 있는 것만 보인다.
  - 만들기 확인 창 문구: "현재 진행률로 청구합니다. 만들까요?"
  - `available:false`이면 "청구 서비스를 깨우는 중입니다. 잠시 뒤 새로 고침해 주세요."
  - 고객 칸 제목도 "기성 청구"다. 회차 · 날짜 · 청구액 · 상태(입금 대기 · 입금 완료)를 보이고, 펼치면 공종 내역이 나온다. `billing`이 null이거나 회차가 0개이면 칸이 없다.

- [ ] **Step 1: 실패하는 단위 테스트** — `billing-format.test.ts`: `claimStatusLabel('issued')` → "발행됨", `customerStatusLabel('issued')` → "입금 대기", `cumulativePercent(7_150_000, 11_550_000)` → "62%"(내림), `deductionLine(-330000)` → "계약금 차감 −330,000".
- [ ] **Step 2: 실패 확인** — `npm run test:unit -w apps/web -- billing-format`. Expected: FAIL.
- [ ] **Step 3: 구현 후 통과 확인** — 같은 명령. Expected: PASS. 그다음 `npm run typecheck`(루트)와 `npm run lint`가 통과해야 한다.
- [ ] **Step 4: E2E 작성** — `billing.spec.ts`:
  - `a manager bills progress and the customer sees it`: 승인된 견적의 공정 하나를 50%로 바꾼다 → "기성 청구 만들기" → 확인 → "1회차"와 청구액이 보인다 → 고객 링크에 "1회차 · 입금 대기"가 보인다 → 직원이 "입금 확인"을 누르면 고객 화면이 "입금 완료"가 된다.
  - `the latest round can be canceled with a reason`.
  - 기존 `payment.spec.ts`의 승인 · 링크 도우미를 다시 쓴다.
- [ ] **Step 5: E2E 실행** — `npm run test:e2e -w apps/web -- billing`. Expected: 2 passed. 그다음 E2E 전체를 돌려 기존 spec이 깨지지 않았는지 본다.
- [ ] **Step 6: 커밋** — `feat: Add the billing screens for staff and customers`

### Task 7: 문서, 배포 값, 실제 연결 확인

**Files:**
- Modify: `README.md` (10단계 절: 구조 그림 sitequote → billing, 금액 규칙 요약, billing 저장소 링크, 스크린샷 2장), `docs/` 안의 배포 안내(있다면 Render 환경 값 목록)
- Create: `docs/screenshots/stage10-billing-staff.png`, `stage10-billing-customer.png` (E2E 화면에서 캡처)
- Modify: `.github/workflows/*.yml` (E2E 잡에 가짜 billing이 webServer로 뜨므로 추가 서비스는 없다. env에 `BILLING_*` 테스트 값이 필요하면 추가한다)

- [ ] **Step 1: README와 스크린샷** — 스펙 "의도"와 금액 규칙 1–7을 3~5줄로 요약하고, 저장소 `xoxoworld/sitequote-billing` 링크를 넣는다.
- [ ] **Step 2: 전체 확인** — `npm run typecheck && npm run lint && npm run test:unit && npm run test:int`. Expected: 모두 exit 0. 마지막에 E2E 전체.
- [ ] **Step 3: 커밋** — `docs: Document stage 10 progress billing`
- [ ] **Step 4: 사용자 손 작업 안내** (실행하지 않고 안내만 한다)
  - sitequote API의 Render 서비스에 `BILLING_URL=https://sitequote-billing.onrender.com`과 `BILLING_HMAC_SECRET`(billing과 같은 값)을 넣는다.
  - 머지 뒤 데모 계정으로 청구를 하나 만들고, 입금 확인 · 취소까지 손으로 확인한다.
  - Render 로그에서 sitequote와 billing의 `requestId`가 같은지 본다.

---

## Self-review notes (plan author)

- 스펙 "sitequote 쪽 변경"의 각 항목이 어느 Task에 있는지:
  - 공정 금액 → Task 1
  - 클라이언트 → Task 2
  - 직원 API · 감사 기록 · allowedActions → Task 3
  - 고객 링크 → Task 4
  - 데모 초기화 → Task 5
  - 화면 → Task 6
  - 문서 · 스크린샷 · 수동 확인 → Task 7
- 스펙과 다르게 정한 것:
  1. **`allowedActions` 위치**: 견적 응답의 `VersionAction`에 넣지 않고 billing 응답 안에 둔다. 회차별 동작이 있고, 견적 응답이 billing을 기다리지 않게 하려는 것이다.
  2. **입금 확인 재전송**: 10a 결정에 따라 이미 입금 확인된 청구에 다시 보내면 200이다.
  3. **꺼진 기능의 응답**: 청구 기능이 꺼져 있으면 404를 준다. 9단계 결제가 꺼졌을 때와 같다.
