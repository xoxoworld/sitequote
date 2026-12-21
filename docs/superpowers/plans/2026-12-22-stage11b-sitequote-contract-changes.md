# 11b: sitequote 계약 변경(설계 변경 · 추가 공사) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 승인된 판 위에 증감 내역서(변경 견적)를 만들고 내부 승인 → 고객 링크 승인으로 계약 금액 · 공정 금액 · 계약 차수를 한 트랜잭션에서 바꾸며, 기성 청구가 새 차수를 billing에 보낸다.

**Architecture:** sitequote 저장소, 브랜치 `stage11-contract-changes`(설계 · 계획 커밋이 이미 있음). 새 API 모듈 `apps/api/src/changes/`(서비스 · 컨트롤러 · DTO · 상태 전이 표 · 순수 금액 함수). 금액 공식은 `@sitequote/shared`에 두어 API와 웹 편집 화면이 같은 계산을 쓴다. 고객 결정은 기존 `public-links` 모듈에 경로를 더한다. 11a(billing 차수)가 먼저 배포되어 있어야 한다.

**Tech Stack:** NestJS 12, Prisma 7, PostgreSQL 17, Next.js 16(App Router, Server Actions), Vitest(unit · integration), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-stage11-contract-changes-design.md`. billing 쪽은 `docs/superpowers/plans/2026-12-22-stage11a-billing-contract-revision.md`.

## Global Constraints

- 금액은 `bigint` 원 단위 정수(응답은 `number`, 기존 `won()` 변환). 부가세 = `floor(공급가액 / 10)`, 계약 전체로 다시 계산한다.
- 변경 줄: 공종 이름 앞뒤 공백 제거 후 1~100자, 설명 0~200자, 금액 0이 아닌 정수 `|amount| ≤ 1_000_000_000_000`, 한 변경에 1~50줄, 같은 공종 이름은 한 줄만. 제목 1~100자. 거절 사유 0~200자.
- 상태: `draft → in_review → ready_to_send → sent → accepted | declined`, `in_review → draft`(반려, 사유 1~200자), `sent → withdrawn`. 진행 중(`draft`·`in_review`·`ready_to_send`·`sent`) 변경은 판마다 하나(부분 유일 인덱스).
- 역할: 만들기 · 저장 · 제출은 작성자(견적 담당 이상), 승인 · 반려 · 발송 · 회수는 대표 · 매니저(견적서 `checkActor` 규칙 재사용, 대표 혼자면 자기 승인). 모두 회사 범위(`tenantDb.for`), 다른 회사 id는 404.
- 승인된 판(`accepted`)이 아니면 변경 경로는 404.
- 검사 문구(400): "공종 금액이 0보다 작아집니다", "계약 총액이 받은 계약금보다 작아집니다", "같은 이름의 금액 있는 공정이 둘 이상입니다". 409: "진행 중인 변경 견적이 있습니다", "변경 후 공종 금액이 이미 청구한 금액보다 작습니다", "청구를 만드는 중입니다. 잠시 뒤 다시 보내 주세요.", "고객이 검토 중인 변경 견적이 있습니다", "계약이 그사이 바뀌었습니다. 새 변경 견적을 만들어 주세요." 503: 기존 "청구 서비스를 깨우는 중입니다. 잠시 뒤 다시 시도해 주세요."
- `claim_started_at`이 30초 안이면 "청구 중"으로 본다.
- 고객 응답에는 작성자 · 내부 승인 · 반려 사유 · 직원 메모를 넣지 않는다.
- 커밋 메시지 · PR에 Claude 표기를 넣지 않는다. 공유 타입을 바꾸면 `npm run build -w @sitequote/shared`. Prisma: `npx prisma generate` 뒤 `npx prisma migrate deploy`. 통합 테스트 전 `docker compose up -d`. E2E는 `PW_CHANNEL=chrome`.

## Review Focus

1. 고객 승인 더블클릭 · 재시도 → 공정 금액 · 계약 · 차수가 한 번만 바뀜, 두 번째는 같은 화면. → Task 4 `accept twice applies once`.
2. 발송과 고객 승인 사이에 다른 변경이 반영돼 차수가 다름(진행 중 하나 규칙이 깨진 상황 흉내: DB에서 차수 올림) → 409, 아무것도 안 바뀜. → Task 4 `a stale base revision is 409`.
3. 감액된 공종을 진행률 그대로 청구 → billing이 그 줄 0원, 다른 진행이 없으면 400 "청구할 금액이 없습니다". → Task 3 `after a cut, the cut trade claims nothing`.
4. 청구가 진행 중(30초 안)일 때 발송 → 409, 30초 지나면 발송됨. → Task 3 `send waits for a claim in flight`.
5. 같은 이름의 0원 공정(직원 추가)이 있는 공종을 증액 → 그 공정에 금액이 들어가고 새 공정은 안 생김; 금액 있는 같은 이름 공정이 둘이면 저장 400. → Task 2 `a trade name matches the priced step, then a zero-won step`.

---

### Task 1: 데이터 · 금액 공식

**Files:**
- Create: `apps/api/prisma/migrations/20261222010000_stage11_contract_changes/migration.sql`
- Modify: `apps/api/prisma/schema.prisma`, `packages/shared/src/money.ts`, `packages/shared/src/api-types.ts`, `apps/api/src/payments/payments.service.ts`, `apps/api/src/payments/payment-views.ts`
- Test: `packages/shared/src/money.test.ts`, `apps/api/test/changes-schema.int.test.ts`, 기존 결제 테스트

**Interfaces:**
- Produces: `changeTotals(contract: { supply: bigint; vat: bigint; total: bigint }, lines: { amount: bigint }[]): { supplyDelta; vatDelta; totalDelta; supplyAfter; vatAfter; totalAfter }`(모두 `bigint`).
- Prisma: `QuoteVersion.contractRevision Int`, `contractSupply/contractVat/contractTotal BigInt`, `claimStartedAt DateTime?`; `ProgressStep.amountChangedAt DateTime?`; 모델 `ContractChange`(`id, tenantId, versionId, changeNo, status ChangeStatus, title, authorId, baseRevision, supplyDelta, vatDelta, totalDelta, declineReason?, decidedAt?, createdAt, updatedAt`), `ContractChangeLine`(`id, tenantId, changeId, position, name, description?, amount BigInt`), `ContractChangeEvent`(`id, tenantId, changeId, actorId?, action, fromStatus, toStatus, reason?, clientIp?, userAgent?, createdAt`); enum `ChangeStatus`; `OutboxKind`에 `contract_change_email`; `NotificationKind`에 `change_submitted, change_approved, change_rejected, change_accepted, change_declined`.

- [ ] **Step 1: 실패하는 테스트.** `money.test.ts`:

```ts
describe("changeTotals", () => {
  const c = { supply: 10_500_000n, vat: 1_050_000n, total: 11_550_000n };
  it("recomputes VAT on the whole contract", () => {
    expect(changeTotals(c, [{ amount: 2_000_000n }, { amount: 1_000_000n }])).toEqual({
      supplyDelta: 3_000_000n, vatDelta: 300_000n, totalDelta: 3_300_000n,
      supplyAfter: 13_500_000n, vatAfter: 1_350_000n, totalAfter: 14_850_000n,
    });
  });
  it("rounds VAT down on the new supply, not per change", () => {
    const r = changeTotals(c, [{ amount: 9n }]);
    expect(r.vatAfter).toBe(1_050_000n);
    expect(r.vatDelta).toBe(0n);
  });
  it("handles a cut", () => {
    expect(changeTotals(c, [{ amount: -500_000n }]).totalAfter).toBe(11_000_000n);
  });
});
```

`changes-schema.int.test.ts`: 마이그레이션 뒤 기존 판의 `contract_*` = `subtotal/vat/total`, `contract_revision` 0; 같은 판에 진행 중 변경 두 개 insert → 유일 위반; `accepted` 변경 둘은 허용; `contract_supply + contract_vat <> contract_total` → CHECK 위반. 결제: 기존 결제 테스트 하나를 `contract_total`을 바꾼 판에서 돌려 계약금이 새 총액의 10%인지(`payments-public.int.test.ts`에 `the deposit follows the current contract total`).

- [ ] **Step 2:** Run: `npx vitest run --project unit packages/shared` → FAIL(`changeTotals` 없음). Run: `cd apps/api && npx vitest run --project integration test/changes-schema.int.test.ts` → FAIL(칸 없음).
- [ ] **Step 3: 구현.** 마이그레이션(칸 추가 · 백필 `UPDATE quote_versions SET contract_supply = subtotal, …` · CHECK · 테이블 · 부분 유일 인덱스 `WHERE status IN ('draft','in_review','ready_to_send','sent')` · 복합 FK `(tenant_id, …)` 기존 방식), `changeTotals`, `depositAmount(version.contractTotal)` 두 곳, 공유 타입(Task 2~4가 쓰는 뷰 타입: `ContractView`, `ContractChangeView`, `ChangeAction`, `PublicContractView`).
- [ ] **Step 4:** 위 두 Run → PASS, `npm run test:unit`, 결제 통합 테스트 PASS.
- [ ] **Step 5:** 커밋 `feat: Add contract change tables and the change totals rule`

### Task 2: 변경 견적 API (작성 · 내부 승인)

**Files:**
- Create: `apps/api/src/changes/{changes.module.ts, changes.controller.ts, changes.service.ts, changes.dto.ts, change-state.ts, change-state.test.ts, change-rules.ts, change-rules.test.ts, change-views.ts}`
- Modify: `app.module.ts`, `notifications/notifications.service.ts`, `notifications/recipients.ts`, `apps/web/src/lib/notification-text.ts`(+ test)
- Test: `apps/api/test/changes.int.test.ts`

**Interfaces:**
- Consumes: Task 1 모델 · `changeTotals`; `checkActor`(`quotes/quote-state.ts`).
- Produces: `GET/POST /v1/quotes/:id/versions/:no/changes`, `PUT /:changeNo`, `POST /:changeNo/{submit,approve,reject}`; `ChangesService.applyChangeTransition(tx, actor, change, action, extra)`(조건부 갱신 + 이벤트 행 + 알림, 받은 사람 id 반환); `matchSteps(steps, lines): { stepId: string | null; name: string; amountAfter: bigint }[]`(change-rules, 순수, 이름 맞추기 규칙: 금액 있는 공정 → 0원 공정 → 새 공정, 금액 있는 같은 이름 둘이면 throw); `checkAmounts(...)`(0 미만 · 계약금 검사).

- [ ] **Step 1: 실패하는 테스트.**
  - `change-state.test.ts`: 전이 표 각 행, `sent`에서 `submit` 불가, `withdraw`는 `sent`에서만.
  - `change-rules.test.ts`: `a trade name matches the priced step, then a zero-won step`(금액 있는 "타일" → 그 공정; 0원 "도배"만 있음 → 그 공정; 없음 → `stepId: null`; 앞뒤 공백 무시; 금액 있는 "타일" 둘 → throw), `a cut below zero is refused`.
  - `changes.int.test.ts`(승인된 판 픽스처 재사용): 견적 담당이 만들기 → `draft`, `changeNo` 1; 저장 응답의 증감(공급 3,000,000 · 부가세 300,000 · 총 3,300,000, 변경 후 14,850,000 — 픽스처 계약에 맞춰 값 조정); 진행 중 하나 더 만들기 409; 제출 → 대표 · 매니저에게 `change_submitted` 알림; 매니저 반려(사유) → `draft`, 작성자에게 `change_rejected`; 승인 → `ready_to_send`; 견적 담당의 승인 403; 승인 안 된 판 404; 다른 회사 404; 계약금(결제 픽스처) 보다 작아지는 감액 400; 줄 검증(빈 이름 · 0원 · 중복 이름 · 51줄) 400.
- [ ] **Step 2:** Run: `npx vitest run --project unit src/changes` 와 `npx vitest run --project integration test/changes.int.test.ts` → FAIL(모듈 없음).
- [ ] **Step 3: 구현.** 모든 쓰기는 판 행 잠금(`SELECT … FOR UPDATE`, 공정 모듈의 `lockAccepted` 방식) 안에서. 저장마다 `changeTotals`로 증감 칸 다시 계산, `baseRevision` = 현재 `contract_revision`. 응답 `ContractChangeView`(줄 · 증감 · 변경 후 금액 · 상태 · `allowedActions` · 이력). `GET`은 `{ contract: { revision, supply, vat, total, originalTotal }, changes }`. 알림 종류와 웹 문구(예: "김민지 님이 Q-2026-0001 계약 변경을 요청했습니다.").
- [ ] **Step 4:** Step 2 두 Run → PASS, `npm run typecheck`.
- [ ] **Step 5:** 커밋 `feat: Draft and approve contract changes`

### Task 3: 발송 · 회수 · 청구와 맞물림

**Files:**
- Modify: `apps/api/src/changes/*`, `apps/api/src/billing/{billing.service.ts, billing-views.ts, billing.client.ts}`, `apps/api/src/outbox/outbox.worker.ts`, `apps/api/src/mail/templates.ts`(+ test), `apps/api/test/fake-billing.mjs`(+ `.d.mts`)
- Test: `apps/api/test/changes-send.int.test.ts`, `apps/api/test/billing.int.test.ts`

**Interfaces:**
- Consumes: 11a 요청 `contract.revision`, 오류 `stale_contract` · `contract_below_claimed`; `BillingClient.listClaims`.
- Produces: `POST /:changeNo/send`, `POST /:changeNo/withdraw`; `changeEmail(input & { changeNo, title })` 템플릿; 청구 생성이 `contract_*`와 `revision`을 보냄.

- [ ] **Step 1: 가짜 billing 먼저.** `fake-billing.mjs`에 11a 규칙(차수 비교, `contract_below_claimed`, `stale_contract`, 공종 누적 최솟값, 같은 키 재전송 우선)을 넣고, `billing-client.int.test.ts`에 가짜 서버 규칙 테스트 3개(`higher revision amends`, `older revision is stale`, `cut trade line is zero`). Run → FAIL 확인 뒤 구현 → PASS.
- [ ] **Step 2: 실패하는 테스트** `changes-send.int.test.ts`:
  - 발송 → `sent`, 고객 이메일 있으면 `contract_change_email` 아웃박스 행(데모 회사는 없음).
  - `send waits for a claim in flight`: `claim_started_at = now()`로 둔 판 → 409 "청구를 만드는 중…", `now() − 31s` → 발송됨.
  - 청구 누적 검사: 골조 60% 청구 뒤 골조를 누적 아래로 감액 → 발송 409 "…이미 청구한 금액보다 작습니다"; billing `failNext(503)` → 503; billing 꺼진 앱 → 검사 없이 발송.
  - 회수 → `withdrawn`, 새 변경 만들기 가능.
  - `billing.int.test.ts`: `sent` 변경이 있으면 청구 409 "고객이 검토 중인…", GET의 `allowedActions`에 `create_claim` 없음; 청구 요청 본문에 `contract.revision`(가짜 서버 `calls`로 확인); 청구 중 `claim_started_at`이 써지고 끝나면 비워짐(성공 · 실패 모두); 요약의 `contractTotal`은 billing 값이 아닌 `contract_total`; `after a cut, the cut trade claims nothing`(변경 승인을 DB로 흉내: 차수 1 · 금액 변경 → 같은 진행률 청구 400 "청구할 금액이 없습니다"); `stale_contract` → 409 "계약 금액이 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.", `contract_below_claimed` → 409 "변경 후 공종 금액이 이미 청구한 금액보다 작습니다."
- [ ] **Step 3:** Run: `npx vitest run --project integration test/changes-send.int.test.ts test/billing.int.test.ts` → FAIL.
- [ ] **Step 4: 구현.** 발송: 판 잠금 → `claim_started_at` 확인 → (billing 켜짐) `listClaims`로 최신 유효 회차의 공종별 누적을 읽어 `matchSteps` 결과와 비교 → 전이 · 아웃박스. 청구 생성: 판 잠금 짧은 트랜잭션에서 `sent` 변경 확인 · `claim_started_at = now()` 쓰기 → billing 호출 → `finally`에서 비우기. `summaryOf`가 `contract_total`을 받음. 메일 문구는 "계약 변경 n건을 확인해 주세요" 성격.
- [ ] **Step 5:** Run → PASS, `cd apps/api && npm run test` 전체 PASS.
- [ ] **Step 6:** 커밋 `feat: Send contract changes and pause claims while the customer decides`

### Task 4: 고객 결정

**Files:**
- Modify: `apps/api/src/links/{public-links.controller.ts, public-links.service.ts}`, `apps/api/src/changes/changes.service.ts`, `apps/api/src/progress/{steps.service.ts, progress-views.ts}`, `packages/shared/src/api-types.ts`
- Test: `apps/api/test/public-changes.int.test.ts`

**Interfaces:**
- Produces: `PublicQuoteView.contract: PublicContractView | null`(`originalTotal`, `changes: {changeNo, title, decidedAt, totalDelta}[]`, `currentTotal`, `pending: {changeNo, title, lines: {name, description, amount}[], supplyDelta, vatDelta, totalDelta, totalAfter} | null`); `POST /v1/public/links/:token/changes/:changeNo/{accept,decline}`; `StepView.amountChanged: boolean`; `ChangesService.accept(tx, change, meta)`.

- [ ] **Step 1: 실패하는 테스트** `public-changes.int.test.ts`:
  - 승인: 공정 금액(기존 공종 증감, 새 공종은 맨 뒤 새 공정 · 대기 · 0%), 판 `contract_*` · `contract_revision` 1, 변경 `accepted` · `decided_at`, 감사 `contract_change.accepted`, 작성자 · 대표 · 매니저 `change_accepted` 알림, **공정 금액 합 = `contract_supply`**.
  - `accept twice applies once`: 두 번 → 둘 다 200, 차수 1, 공정 수 그대로.
  - `a stale base revision is 409`: 발송 뒤 DB로 `contract_revision` 올림 → 409, 아무것도 안 바뀜.
  - 거절(사유) → `declined`, 계약 그대로, `change_declined` 알림; 거절 뒤 승인 409.
  - 진행 중(0<%<100) 공정 중 금액이 바뀐 것만 `amountChanged` true, 그 공정 진행률 저장 → false.
  - 모든 공정 완료였던 판에 새 공종 추가 승인 → 완료 표시 해제(`syncCompletion`), 완료 메일은 다시 안 감.
  - 고객 GET: `contract`와 `pending`이 보이고 작성자 · 반려 사유 · 메모 없음(응답 JSON에 키가 없음을 확인); 회수된 · `draft` 변경은 `pending` 아님; 승인 안 된 판의 링크는 `contract: null`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: 구현.** `decide`와 같은 모양: 판 잠금 → 이미 같은 결정이면 현재 화면 → `sent`와 `base_revision` 확인 → `matchSteps`로 공정 갱신 · 생성(`amount_changed_at` 설정) → 판 계약 칸 · 차수 → 전이 · 이벤트(`clientIp` · `userAgent`) · 감사 · 알림 → 커밋 뒤 `bus.publish`. 공정 `patch`가 진행률을 저장하면 `amount_changed_at = null`.
- [ ] **Step 4:** Run → PASS, `cd apps/api && npm run test` PASS.
- [ ] **Step 5:** 커밋 `feat: Let the customer accept or decline a contract change`

### Task 5: 직원 화면

**Files:**
- Create: `apps/web/src/components/changes/{ContractChanges.tsx, ChangeEditor.tsx, ChangeActions.tsx, ChangeLines.tsx, changes.module.css}`, `apps/web/src/app/(staff)/quotes/[id]/change-actions.ts`, `apps/web/src/lib/change-format.ts`(+ test)
- Modify: `apps/web/src/app/(staff)/quotes/[id]/page.tsx`(공정 칸 위, `Suspense` 없이 — sitequote API만 읽음), 공정 칸의 공정 행(금액 바뀜 표시)
- Test: `apps/web/src/lib/change-format.test.ts`, `apps/web/e2e/changes.spec.ts`

- [ ] **Step 1: 실패하는 테스트.** `change-format.test.ts`: `signedWon(3_300_000) === "+3,300,000원"`, `signedWon(-500_000) === "−500,000원"`(마이너스 기호 U+2212), `changeStatusLabel` 7개. `changes.spec.ts`(staff): 견적 담당이 "변경 견적 만들기" → 제목 · 줄 두 개(기존 공종 선택 +, 새 공종 입력 +) → 입력하는 동안 "변경 후 총액" 표시가 서버 저장 뒤 값과 같음 → 제출 → 매니저로 승인 → 발송 → 링크 표시.
- [ ] **Step 2:** Run: `npx vitest run --project unit src/lib/change-format.test.ts` → FAIL; E2E는 화면이 없어 FAIL.
- [ ] **Step 3: 구현.** 편집 화면은 `changeTotals`(shared)로 바로 계산. 공종 입력은 `<input list>` + `<datalist>`(기존 공정 이름). 버튼은 `allowedActions`만. 공정 행에 "금액이 바뀌었습니다. 진행률을 확인해 주세요"(`amountChanged`). 폼이 열리면 첫 입력에 포커스, 버튼 접근 이름에 변경 번호.
- [ ] **Step 4:** 웹 빌드 뒤 Run: `PW_CHANNEL=chrome npx playwright test e2e/changes.spec.ts` → PASS, 단위 PASS.
- [ ] **Step 5:** 커밋 `feat: Add the contract changes screen for staff`

### Task 6: 고객 화면

**Files:**
- Create: `apps/web/src/components/CustomerContract.tsx`(+ css), `apps/web/src/app/q/[token]/change-actions.ts`
- Modify: `apps/web/src/app/q/[token]/page.tsx`(견적 표 아래, 공정 위)
- Test: `apps/web/e2e/changes.spec.ts`(고객 테스트 추가)

- [ ] **Step 1: 실패하는 테스트.** 고객: "계약 변경" 칸에 원래 → 현재 총액, 보낸 변경 카드의 줄 · 증감 · 변경 후 총액 → **승인**(한 번 더 확인) → 카드가 사라지고 "변경 1 승인" 줄 · 새 총액 → 직원 화면 새로 고침 시 공정 금액 · 계약 총액 · 기성 청구 요약 총액이 새 값. 두 번째 테스트: 거절(사유) → 직원 화면 "거절됨" · 사유. 휴대폰 크기(390px)에서 가로 넘침 없음(`scrollWidth <= clientWidth`).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3: 구현.** 견적서 고객 결정(`CustomerDecision`)의 확인 · 오류 처리 방식을 그대로 따른다. 표는 휴대폰에서 줄 단위.
- [ ] **Step 4:** Run: `PW_CHANNEL=chrome npx playwright test` 전체 → PASS.
- [ ] **Step 5:** 커밋 `feat: Let the customer review contract changes on the link`

### Task 7: 데모 · 문서 · 마무리

**Files:**
- Modify: `apps/api/src/demo/demo-seed.ts`, `apps/api/test/demo-reset.int.test.ts`, `README.md`, `docs/screenshots/`(새 2장)

- [ ] **Step 1: 실패하는 테스트.** 데모 초기화 뒤 공사 중 계약(`progressVersionId`)에 `accepted` 변경 1건(증액 줄 하나 · 감액 줄 하나, 감액은 그 공종의 진행 누적보다 높게), `contract_revision` 1, 공정 금액 합 = `contract_supply`.
- [ ] **Step 2:** Run → FAIL → 시드 구현 → PASS.
- [ ] **Step 3:** README "계약 변경 (11단계)" 절: 흐름 그림(mermaid), 금액 규칙(부가세 재계산, 감액 하한, 공종 누적 최솟값), 차수로 billing과 맞추는 이유, 청구 막기, 스크린샷(직원 변경 편집 · 고객 승인 카드, 휴대폰).
- [ ] **Step 4:** Run: `npm run typecheck && npm run lint && npm run test:unit && npm run test:int`, 웹 빌드 뒤 E2E 전체 → 모두 PASS.
- [ ] **Step 5:** 커밋 `docs: Document stage 11 contract changes`. 배포 순서: 11a 머지 · 배포 확인 → 11b PR(사용자에게 push · PR 확인).
