# 9단계: 계약금 결제 설계

상위 설계: [2026-12-13-sitequote-design.md](2026-12-13-sitequote-design.md). 고객 링크: 4단계, 실시간 알림: 5단계, 배포 · 데모: [2026-12-17-stage8-deploy-demo-design.md](2026-12-17-stage8-deploy-demo-design.md).

## 의도

고객이 링크에서 견적을 승인(= 계약 확정)한 바로 그 화면에서 **계약금을 Toss 테스트 결제로 낸다.** 대표 · 팀장은 견적서 화면에서 결제 상태를 보고, 필요하면 사유를 적어 전액 또는 일부를 환불한다. 원래 별도 프로젝트로 잡았던 "B: 결제 주문/예약"을 sitequote 안의 단계로 넣는다. 사용자의 원칙("관련 없는 새 프로젝트 대신 실제 서비스를 키운다")에 따른 결정이다(2026-12-19, 사용자 선택).

목적은 포트폴리오에서 **결제 승인 · 웹훅 · 멱등성 · 환불을 실제 배포된 서비스에서 끝까지 다뤘다**는 것을 보여 주는 것이다. 실제 돈은 오가지 않는다(Toss 테스트 키).

## 목표

- 승인된 견적의 고객 링크에서 계약금을 결제할 수 있고, 결제가 끝나면 고객 화면과 직원 화면 모두에 "결제 완료"가 보인다.
- 결제 금액은 서버가 정하고, 브라우저가 바꾼 금액으로는 절대 승인되지 않는다.
- 같은 결제가 두 번 승인 · 기록되지 않는다(새로고침, 뒤로 가기, 승인 요청과 웹훅이 동시에 와도).
- 승인 요청이 시간 초과 등으로 결과를 모르게 끝나도, 웹훅이나 주기 점검이 Toss에 조회해 결국 맞는 상태로 맞춘다.
- 대표 · 팀장이 전액 · 부분 환불을 할 수 있고, 두 번 눌러도 한 번만 환불된다. 누가 언제 왜 얼마를 환불했는지 이력에 남는다.
- 결제가 끝나면 담당자에게 실시간 알림이 간다.

## 하지 않는 것

- 실제 결제(라이브 키), 정산, 세금계산서 · 현금영수증.
- 잔금 · 중도금 등 여러 번 나눠 받기. 판(version)마다 계약금 한 번뿐이다.
- 계약 취소 상태. 환불은 결제 기록만 바꾸고 견적 상태(`accepted`)와 공정은 그대로 둔다.
- 고객이 직접 하는 환불 요청, 환불 메일.
- 가상계좌 · 계좌이체 등 카드 외 결제수단(가상계좌 환불에는 고객 계좌가 필요해 범위가 커진다).
- 회사별 계약금 비율 설정 화면.

## 실패로 보는 것

- 브라우저에서 바꾼 금액이 승인됨, 또는 다른 견적의 주문 번호로 이 견적이 "결제 완료"가 됨.
- 한 판에 결제 완료가 두 건 생기거나, 환불 합계가 결제 금액을 넘음.
- Toss에서는 결제됐는데 sitequote는 영영 "대기"로 남음(또는 그 반대).
- Toss 비밀 키가 브라우저 · 로그 · 저장소에 남음.
- 웹훅 본문만 믿고 상태를 바꿈(위조된 요청으로 "결제 완료"가 됨).
- 데모 방문자가 다른 방문자의 결제를 보거나, 매일 초기화가 결제 때문에 실패함.

## 검토한 방식

| | 방식 | 장점 | 단점 | 결정 |
| --- | --- | --- | --- | --- |
| 무엇의 결제 | A. sitequote 계약금 | 이미 있는 계약 확정 · 상태 전이 · 알림 위에 얹혀 한 서비스가 깊어짐 | 상태 · 금액 규칙이 더 많음 | **채택** (사용자) |
| | B. jayeon 방문 예약금 | 단순, 소비자 결제 | 작은 Express API를 늘리는 정도라 보여 줄 게 적음 | |
| | C. 별도 결제 서비스 | 구조를 보여 주기 좋음 | 서버가 하나 더 늘고 무료 Render 잠듦이 겹침 | |
| 결제 화면 | A. Toss 결제창(API 개별 연동, 카드) | 키만 있으면 됨, 화면 설정 불필요 | 결제수단 UI를 Toss 창에 맡김 | **채택** (설계자) |
| | B. 결제위젯 | Toss 권장, 여러 수단 | 개발자센터에서 위젯 설정(variant)이 필요, 이 단계엔 카드만 씀 | |
| 상태 확인 | A. 승인 응답 + 웹훅 + 주기 점검, 모두 Toss 조회로 확정 | 어느 하나가 빠져도 결국 맞춰짐 | 경로가 셋 | **채택** |
| | B. 승인 응답만 | 단순 | 시간 초과 · 창 닫힘이면 영영 모름 | |

## 전체 흐름

```
고객 /q/[token] (승인된 판)
  └─ "계약금 결제하기" ─▶ 웹 ─▶ API POST /public/links/:token/payment
                                 └─ 주문 만들기(orderId, 금액은 서버 계산) 또는 열린 주문 재사용
  └─ Toss 결제창(카드, 테스트) ─성공─▶ /q/[token]/payment/success?paymentKey&orderId&amount
                               ─실패/닫힘─▶ /q/[token]/payment/fail?code&message&orderId (승인 호출 없음)
웹 서버 ─▶ API POST /public/links/:token/payment/confirm {paymentKey, orderId, amount}
              ├─ 이 링크의 판 · 저장된 금액과 대조, ready → confirming (조건부 갱신)
              ├─ Toss POST /v1/payments/confirm (Idempotency-Key = orderId)
              └─ done 저장 + 감사 + 알림, 한 트랜잭션 → 고객 화면 "결제 완료"
Toss ─웹훅 PAYMENT_STATUS_CHANGED─▶ API POST /v1/webhooks/toss
              └─ 본문의 paymentKey로 Toss 조회 → 그 결과로 상태 맞춤 → 200
주기 점검(API 스케줄러) ─▶ confirming이 오래된 주문을 GET /v1/payments/orders/{orderId}로 맞춤
직원 견적서 화면 ─환불(금액 · 사유)─▶ API ─▶ Toss POST /v1/payments/{paymentKey}/cancel (Idempotency-Key)
```

## 금액

- 계약금 = 승인된 판의 `total`(부가세 포함, 원 단위 정수)의 **10%, 원 단위 내림**. 비율은 코드 상수(`DEPOSIT_RATE`)다.
- 금액은 주문을 만들 때 서버가 계산해 주문 행에 저장하고, 승인 요청 때는 **저장된 금액**과 성공 주소의 `amount`가 같은지 본 뒤 저장된 금액으로 Toss에 승인을 요청한다. 다르면 승인을 부르지 않고 400.
- 승인된 판은 바뀌지 않으므로(`QuoteSnapshot`) 주문 뒤 금액이 바뀌는 경우는 없다. 그래도 주문 금액은 주문 행 값을 기준으로 한다.
- 계약금이 0원이 되는 판(총액 10원 미만)은 결제 버튼을 보이지 않는다.

## 데이터

### `payments` (주문 겸 결제, 판마다 여러 시도 가능)

- id, tenant_id, version_id, `order_id`(유일, Toss 규칙 6~64자 `[A-Za-z0-9_=-]`, 예: `sq-` + 무작위), `order_name`(예: "Q-2026-0012 계약금"), `amount`(BigInt), `status`, `payment_key`(유일, 승인 뒤), `method`, `approved_at`, `refunded_amount`(BigInt, 기본 0), `receipt_url`, `last_error`(Toss 오류 코드), 만든 시각 · 바뀐 시각, `confirming_since`(점검용).
- `status`: `ready`(주문만 있음) → `confirming`(승인 요청 중) → `done` | `aborted`(승인 실패) | `expired`(30분 넘게 결제 안 함, 점검이 표시). `done` → `partial_refunded` → `refunded`.
- 판마다 `done` · `partial_refunded` · `refunded` 중 하나인 행은 **하나만**: 부분 유일 인덱스. 열린 주문(`ready` · `confirming`)도 판마다 하나만: 부분 유일 인덱스. 새 시도는 열린 `ready` 주문을 재사용한다.
- 고객이 결제창을 닫으면 그 주문은 `ready`로 남아 다음 시도에 재사용된다(같은 orderId로 다시 결제창을 여는 것은 Toss가 허용; 빌더가 확인하고 안 되면 기존 행을 `aborted`로 닫고 새 주문을 만든다).

### `payment_refunds`

- id, tenant_id, payment_id, `source`(`staff` | `external`), `idempotency_key`(유일, 직원 화면이 환불 창을 열 때 만든 UUID; `external`이면 없음), `amount`, `reason`(1~200자; `external`이면 Toss의 `cancelReason`), `actor_id`(`external`이면 없음), `status`(`requested` → `done` | `failed`), `toss_transaction_key`(유일, 완료 뒤), `last_error`, 시각들.
- 결제마다 `requested` 환불은 **한 번에 하나만**(부분 유일 인덱스). 처리 중에 또 요청하면 409 "다른 환불을 처리하고 있습니다". 그래서 결과를 모르는 환불이 둘 겹쳐 어느 기록인지 못 가리는 일이 없다.
- 결제의 `refunded_amount`는 항상 `done` 환불 행 합계와 같다(같은 트랜잭션에서 함께 바꾼다).
- **sitequote 밖의 취소**(Toss 개발자센터에서 직접 취소 등): 웹훅이나 점검이 Toss 결제의 `cancels`에서 우리 환불 행에 없는 `transactionKey`를 찾으면 `source = external`, `done` 환불 행으로 기록하고 감사(`payment.reconciled`) · 알림(`payment_refunded`, 행위자 없음)을 남긴다. 직원 화면 이력에는 "Toss에서 직접 취소"로 보인다. (설계자 결정)

### 그 밖

- `NotificationKind`에 `payment_completed`, `payment_refunded` 추가. `payment_completed`는 견적 작성자와 승인자에게(고객 승인 알림과 같은 대상), `payment_refunded`는 작성자와 승인자 중 환불한 사람을 뺀 사람에게.
- 감사 기록: `payment.completed`, `payment.refund_requested`, `payment.refunded`, `payment.refund_failed`, `payment.reconciled`(점검 · 웹훅이 상태를 바꿨을 때).
- 금액 칸은 모두 BigInt 원 단위, Toss에는 number로 보낸다(계약금은 2^53보다 훨씬 작음).

## API

### 고객(로그인 없음, 고객 링크 토큰)

- `GET /public/links/:token`의 응답에 `payment` 추가: `{ amount, status: 'unpaid' | 'processing' | 'paid' | 'partially_refunded' | 'refunded', paidAt, receiptUrl, refundedAmount }`. `processing`은 주문이 `confirming`일 때이고, 이때 고객 화면은 결제 버튼 대신 "결제 확인 중"을 보여 준다. 판이 `accepted`가 아니거나 Toss 설정이 없으면 `null`.
- `POST /public/links/:token/payment`: 승인된 판이고 결제 완료 건이 없을 때만. 열린 `ready` 주문을 돌려주거나 새로 만든다: `{ orderId, orderName, amount, clientKey, customerKey? }`. 이미 결제됐으면 409, 주문이 `confirming`이면 409 "결제를 확인하고 있습니다"(같은 주문으로 결제창을 다시 열지 않는다).
- `POST /public/links/:token/payment/confirm` `{ paymentKey, orderId, amount }`:
  1. orderId가 이 링크의 판 주문인지(아니면 404), `amount`가 저장 금액과 같은지(아니면 400) 확인.
  2. 이미 `done`이고 같은 paymentKey면 그대로 성공을 돌려준다(새로고침 · 뒤로 가기).
  3. `ready → confirming` 조건부 갱신(실패하면 다른 요청이 처리 중: 그 결과를 짧게 기다리거나 "처리 중"을 돌려준다).
  4. Toss 승인 호출(시간 제한 약 30초, `Idempotency-Key: orderId`). 성공(`DONE`) → 한 트랜잭션에 `done` 저장 + 감사 + 알림, 커밋 뒤 실시간 알림. Toss가 분명히 거절(4xx) → `aborted` + `last_error`, 고객에게 사유. 시간 초과 · 5xx · 네트워크 → `confirming`으로 두고 "확인 중" 응답(점검 · 웹훅이 맞춤).
- 링크 규칙은 4단계와 같다: 회수된 링크 · 없는 토큰은 404, 만료는 판 상태를 따른다(승인된 판의 링크는 공정 화면으로 계속 열림).

### 웹훅: `POST /v1/webhooks/toss`

- 인증 없음(공개). 본문은 **힌트로만** 쓴다: `eventType`이 `PAYMENT_STATUS_CHANGED`이면 `data.orderId`로 우리 주문을 찾고, 없으면 200으로 무시. 있으면 `GET /v1/payments/{paymentKey}`로 Toss에 다시 물어 그 응답의 `orderId` · `totalAmount`가 우리 주문과 맞을 때만 그 `status`로 맞춘다(`DONE` → done, `CANCELED`/`PARTIAL_CANCELED` → 환불 합계 반영, `ABORTED`/`EXPIRED` → aborted/expired).
- 같은 웹훅이 여러 번 와도 결과는 같다(조건부 갱신, 이미 같은 상태면 아무것도 안 함).
- 우리 DB 오류면 500(Toss가 1 · 4 · 16 · 64분 … 간격으로 최대 7번 다시 보냄). 그 밖에는 200. Render가 잠들어 첫 요청이 늦어도 재전송으로 결국 받는다.
- 서명 헤더(`tosspayments-webhook-signature`)가 결제 웹훅에 오면 검증은 선택이다. 상태는 어차피 Toss 조회 결과로만 바뀐다.

### 직원(로그인, 기존 역할 가드)

- 견적서 판 응답(`GET /quotes/:id`)에 결제 요약과 환불 목록 추가. 모든 직원이 볼 수 있다.
- `POST /quotes/:id/versions/:no/payment/refunds` `{ amount, reason }` + 헤더 `Idempotency-Key`: 대표 · 팀장만(견적 승인 권한과 같음).
  1. 같은 키의 환불이 있으면 그 결과를 돌려준다.
  2. 결제 행을 잠그고(`for update`) `amount ≤ amount_paid - refunded_amount - 진행 중 환불 합계`인지 확인, `requested` 환불 행을 만들고 커밋.
  3. Toss 취소 호출(`cancelAmount`, `cancelReason`, `Idempotency-Key` = 환불 키). 성공 → 환불 `done`, 결제 `refunded_amount` 증가와 상태 변경, 감사 · 알림. Toss 거절 → 환불 `failed` + 사유. 결과 모름 → `requested`로 두고 점검이 Toss 조회의 `cancels`로 맞춘다.
- 데모 회사에서도 환불은 허용한다(테스트 결제라 돈이 오가지 않고, 시연의 핵심).

### 주기 점검(API 스케줄러, 기존 `expiry.scheduler`처럼)

- 5분마다 아래를 처리한다. (설계자 결정)
  - **`confirming`이 2분 넘은 주문:** `GET /v1/payments/orders/{orderId}`로 조회한다. `DONE`이면 `done`으로 저장하고(금액 대조 포함) 알림을 보낸다. 점검은 **승인 요청을 다시 보내지 않는다.** Toss는 인증 뒤 일정 시간 안에 승인되지 않은 결제를 만료시키므로, 승인 요청을 보낸 지 10분이 지나도 `DONE`이 아니면(404 · `IN_PROGRESS` · `ABORTED` · `EXPIRED`) `aborted`로 닫는다. 그러면 열린 주문 인덱스가 풀려 고객이 다시 결제할 수 있다. 닫은 뒤 늦게 `DONE` 웹훅이 오면 웹훅 규칙대로 `done`이 되고, 같은 판에 다른 결제가 이미 `done`이면 Toss 조회로 확인한 뒤 늦게 온 쪽을 자동 전액 환불한다(사유 "중복 결제 자동 환불", 감사 기록).
  - **`requested`가 2분 넘은 환불:** 같은 `Idempotency-Key`로 Toss 취소를 **다시 보낸다.** Toss는 같은 키에 대해 15일 동안 처음 응답을 그대로 돌려주므로 이중 환불이 나지 않는다. 그 응답(성공이면 `cancels`의 마지막 `transactionKey`)으로 환불 행을 짝지어 `done` 또는 `failed`로 맞춘다. 금액으로 짝짓지 않는다.
  - **`ready`가 30분 넘은 주문:** Toss 조회로 결제 흔적이 없으면 `expired`.
- 여러 인스턴스가 동시에 돌아도 안전해야 한다(advisory lock 또는 조건부 갱신, 데모 초기화와 같은 방식).

## 화면

### 고객 `/q/[token]`

```
┌ 견적서 Q-2026-0012 · 승인 완료 ─────────────┐
│ 총액 12,340,000원                           │
│ 계약금(10%)  1,234,000원                     │
│ [ 계약금 결제하기 ]   테스트 결제입니다.       │
│                     실제로 돈이 나가지 않습니다 │
└────────────────────────────────────────────┘
결제 후:  계약금 1,234,000원 · 결제 완료 12/19 14:02 · [영수증]
환불 후:  계약금 1,234,000원 · 500,000원 환불됨
```

- 성공 · 실패 주소는 같은 링크 아래 페이지다. 성공 페이지는 서버에서 승인을 요청한 뒤 결과를 보여 주고, 같은 주소를 새로고침해도 결과가 같다. "확인 중"이면 몇 초 뒤 다시 확인하는 안내를 보여 준다.
- 실패 페이지는 Toss가 준 `code`에 따라 짧은 안내("결제를 취소했습니다" 등)와 "다시 결제하기"를 보여 준다.

### 직원 견적서 `/quotes/[id]`

- 승인된 판에 "계약금" 칸: 금액, 상태(결제 대기 · 결제 완료 · 일부 환불 · 환불 완료), 결제 시각, 영수증 링크, 환불 이력(금액 · 사유 · 사람 · 시각 · 결과).
- 대표 · 팀장에게만 "환불" 버튼: 금액(기본값 = 남은 금액) · 사유 입력, 확인 뒤 요청. 버튼은 기존처럼 API의 `allowedActions`로 정한다.
- 결제 완료 알림은 기존 알림 목록 · 실시간 알림에 그대로 뜬다.

## 설정 · 배포

- 환경 값: API `TOSS_SECRET_KEY`(서버 전용), 웹 `NEXT_PUBLIC_TOSS_CLIENT_KEY`(또는 API가 응답으로 클라이언트 키를 줌). 둘 중 하나라도 없으면 결제 UI와 API가 꺼진다(7단계 연동처럼 선택 기능).
- 키는 **테스트 키만** 쓴다. API는 시작할 때 비밀 키가 `test_`로 시작하지 않으면 결제를 끈다(실수로 라이브 키를 넣어도 실제 결제가 되지 않게).
- 사용자가 할 일: Toss 개발자센터 가입 → 테스트 키 확인, Render · Vercel에 환경 값 입력, 개발자센터에 웹훅 주소(`https://sitequote-api.onrender.com/v1/webhooks/toss`, `PAYMENT_STATUS_CHANGED`) 등록.
- Toss가 부르는 웹훅은 웹 프록시를 거치지 않고 API에 직접 온다.

## 데모

- 데모 회사도 같은 테스트 키로 결제한다. 고객 화면 예시(`/demo/customer/[kind]`)의 승인된 판에서 방문자가 결제 · 환불을 해 볼 수 있다.
- 매일 04:00 초기화는 견적을 지울 때 결제 · 환불 행도 함께 지운다(판에 cascade). Toss 테스트 상점 쪽 기록은 남지만 실제 돈이 아니므로 둔다.
- 한 방문자가 결제하면 초기화 전까지 다른 방문자에게도 "결제 완료"로 보인다(데모 데이터는 원래 공유됨). 환불까지 해 보면 다시 결제할 수는 없다(판마다 결제 한 번).

## 테스트

- Toss 호출은 작은 클라이언트 모듈 하나로 모으고, 테스트에서는 가짜 Toss 서버(HTTP)를 쓴다. 단위: 금액 계산, 상태 전이, Toss 응답 → 상태 매핑. 통합(실제 Postgres): 금액 위조, 다른 판의 orderId, 승인 동시 2건, 승인과 웹훅 동시, 시간 초과 뒤 점검으로 맞춤, 위조 웹훅(조회 결과와 다름), 환불 초과 · 같은 키 두 번 · 동시 환불, 테넌트 격리, 데모 초기화가 결제 행을 지움.
- E2E는 Toss 창 대신 성공 주소로 바로 돌아오는 가짜를 쓴다(빌더 결정). 배포 뒤 실제 테스트 키로 결제 → 웹훅 → 환불을 한 번 손으로 확인하고 README에 잰 값을 적는다.

## 빌더에게 맡기는 것

- Toss SDK 버전과 로딩 방식(`@tosspayments/tosspayments-sdk`의 결제창), `customerKey` 사용 여부.
- 같은 orderId로 결제창을 다시 여는 것의 허용 여부 확인과 그에 따른 주문 재사용 방식.
- 점검 간격 · 시간 제한의 세부 값, 성공 페이지의 "확인 중" 재시도 방식.
- 화면 세부 디자인과 문구, API 경로 세부 이름, 테이블 · 칸 이름.
- 웹훅 서명 검증을 넣을지(상태 결정에는 쓰지 않음).
- Toss가 인증 뒤 승인되지 않은 결제를 만료시키는 시간을 문서로 확인하고, 점검이 `confirming`을 닫는 시간(10분)을 그보다 길게 맞추기.
