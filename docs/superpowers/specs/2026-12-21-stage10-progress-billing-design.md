# 10단계: 기성금 청구 서비스 설계

상위 설계: [2026-12-13-sitequote-design.md](2026-12-13-sitequote-design.md). 공정 관리: [6단계](2026-12-17-stage6-construction-progress-design.md), 계약금: [9단계](2026-12-19-stage9-deposit-payment-design.md), 배포 · 데모: [8단계](2026-12-17-stage8-deploy-demo-design.md), 서비스 간 연동의 선례: [7단계](2026-12-18-stage7-jayeon-integration-design.md).

## 의도

공사가 진행되면 시공사는 **진행한 만큼의 공사비(기성금)를 회차별로 청구**한다. 대표 · 매니저가 sitequote 견적서 화면에서 지금 공정 진행률로 청구 회차를 만들면, 금액은 공종 금액 가중으로 계산되고 계약금은 회차마다 나눠 차감된다. 고객은 같은 고객 링크에서 청구서를 본다.

계산 · 저장은 **Spring Boot로 만든 별도 서비스 `sitequote-billing`** 이 맡는다. 목적은 포트폴리오에 "Spring Boot로 실제 서비스를 만들어 배포 · 운영했다"를 넣는 것(국내 백엔드 채용에서 Spring이 기본이라서, 설계자 해석이며 사용자가 정정하지 않음)이고, 사용자 원칙("관련 없는 새 프로젝트 대신 실제 서비스를 키운다")에 따라 sitequote 흐름에 붙인다(2026-12-21, 사용자 선택).

## 목표

- 승인된 판에서 대표 · 매니저가 "기성 청구"를 만들면, 그 순간의 공종별 진행률로 이번 회차 금액이 계산되고 청구서(회차 · 공종별 내역 · 공급가액 · 부가세 · 계약금 차감 · 청구액)가 직원 화면과 고객 링크에 보인다.
- 금액은 원 단위 정수이고, 모든 회차를 합하면 **공사가 100% 끝났을 때 계약 총액과 정확히 같다**(내림 오차가 마지막 회차에서 정리된다). 계약금 차감 합계도 마지막에 받은 계약금과 정확히 같다.
- 같은 청구가 두 번 만들어지지 않는다(더블클릭, 재시도, 두 사람이 동시에 만들어도).
- 직원이 청구를 취소하거나 입금을 기록할 수 있고, 누가 언제 했는지 남는다.
- billing 서비스가 잠들었거나 꺼져 있어도 sitequote의 다른 화면은 그대로 동작한다.

## 하지 않는 것

- 기성금을 Toss로 결제받기. 입금은 직원이 "입금 확인"으로 기록만 한다(계좌 이체를 가정).
- 세금계산서 발행, 유보금(하자 보수 보증금), 설계 변경 · 추가 공사로 계약 금액이 바뀌는 경우.
- 청구 메일 · 실시간 알림(필요하면 다음 단계).
- 고객이 청구에 이의를 제기하는 흐름. 고객은 보기만 한다.
- 청구 PDF.
- billing을 브라우저나 외부에서 직접 부르는 것.

## 실패로 보는 것

- 단순 평균 진행률로 계산해 실제 한 공사보다 많이 청구됨.
- 회차 합계가 계약 총액과 다르게 끝나거나, 계약금 차감 합계가 받은 계약금을 넘음.
- 한 판에 같은 회차 번호가 둘, 또는 동시 요청으로 청구 두 건.
- 다른 회사의 청구가 보이거나 바뀜.
- 서명 없는 요청이나 위조 요청을 billing이 받아들임.
- billing이 응답하지 않아 견적서 화면 전체가 오류가 남.
- 무료 Render(512 MB)에서 메모리 부족으로 billing이 계속 재시작됨.

## 검토한 방식

| | 방식 | 장점 | 단점 | 결정 |
| --- | --- | --- | --- | --- |
| 무엇을 | A. 기성금 청구 | 6 · 9단계를 이어받는 실제 업무, 겹치지 않음 | 금액 규칙이 많음 | **채택** (사용자) |
| | B. 자재 발주 | 무난 | 견적 승인 흐름과 비슷함 | |
| | C. visit-booking-api를 Spring으로 | 빠름 | 새로 보여 줄 것이 적음 | |
| 금액 계산 | A. 공종 금액 × 공종 진행률 가중 | 실제 기성 방식, 과다 청구 없음 | 화면의 전체 진행률(단순 평균)과 비율이 다름 → 청구서에 공종 내역 표시 | **채택** (사용자) |
| | B. 지금의 단순 평균 | 쉬움 | 금액이 틀어짐 | |
| 계약금 | A. 회차마다 같은 비율로 차감 | 끝나면 정확히 0 | 계산 한 줄 더 | **채택** (사용자) |
| | B. 첫 회차에 전액 차감 / C. 차감 안 함 | 단순 | 실제 관행과 다름 / 이중 청구 | |
| 연결 구조 | A. sitequote API → billing (서명한 내부 호출) | 로그인 · 회사 격리 · 권한을 sitequote가 그대로 맡음, billing은 계산 · 트랜잭션에 집중. 7단계(파트너 → sitequote, 연동 키 + `Idempotency-Key`)의 반대 방향이며, 인증은 키 대신 HMAC 서명(본문 변조 · 재전송 방지) | 한 단계 더 거침 | **채택** (사용자) |
| | B. 웹 → billing 직접 (토큰 검증) | 한 단계 적음 | sitequote 토큰을 공개키 방식으로 바꿔야 하고 권한 · 격리를 두 번 만듦 | |
| | C. billing이 sitequote DB를 읽음 | 데이터 가져오기 쉬움 | 스키마에 묶임, 서비스를 나눈 의미가 없음 | |

## 전체 흐름

```
직원 /quotes/[id] (승인된 판) ─"기성 청구 만들기"─▶ 웹 ─▶ sitequote API
  POST /quotes/:id/versions/:no/billing/claims  (Idempotency-Key, 대표 · 매니저)
    └─ 판 · 공정 · 품목 · 계약금 결제를 읽어 "계약 스냅샷" 생성
    └─ billing POST /internal/v1/claims  (HMAC 서명, Idempotency-Key 그대로 전달)
         └─ 계약 행 잠금 → 회차 번호 · 금액 계산 → 청구 + 공종 내역 저장 (한 트랜잭션)
    └─ 결과를 그대로 화면에 돌려줌 (sitequote는 청구를 저장하지 않음)
직원 / 고객 화면 조회 ─▶ sitequote API ─▶ billing GET /internal/v1/tenants/{t}/versions/{v}/claims
취소 · 입금 확인 ─▶ sitequote API (권한 확인) ─▶ billing POST .../claims/{id}/cancel | /paid
데모 초기화 ─▶ sitequote가 billing POST /internal/v1/tenants/{t}/reset
```

- **청구의 원본은 billing DB 하나다.** sitequote는 청구를 따로 저장하지 않는다(두 곳에 저장하면 어긋난다).
- billing은 회사 · 사용자를 모른다. sitequote가 보낸 `tenantId` · `versionId` · `actorId`(UUID)를 그대로 기록하고, 모든 조회 · 변경을 `tenantId` 조건으로만 한다.

## 금액

용어: **공종 금액** = 공정 행에 승인 순간 저장한 금액(`progress_steps.contract_amount`, 아래 "sitequote 쪽 변경"): 그 공정을 만든 공종명의 견적 항목 `amount`(공급가액, 원 단위) 합. 이름이 아니라 **공정 id로** 짝짓기 때문에 직원이 공정 이름을 바꿔도 금액과 이전 회차 내역이 이어진다. 직원이 나중에 추가한 공정은 0원이다. **계약 공급가액** = 판의 `subtotal`, **계약 총액** = `total`(부가세 포함). **받은 계약금** = 그 판의 결제 `amount − refunded_amount`(결제 완료 · 일부 환불 상태일 때, 아니면 0).

회차 n을 만들 때 (모두 BigInt / `long` 원 단위, 나눗셈은 내림):

1. 공종별 누적 기성 공급가액 = `공종 금액 × 진행률 / 100`. 진행률이 100이면 정확히 공종 금액.
2. 누적 공급가액 = 공종별 누적 합. **모든 공종이 100%이면 계약 공급가액 그대로**(공종 금액 합 = subtotal이므로 같다; 다르면 billing이 400으로 거절).
3. 이번 공급가액 = 누적 공급가액 − 앞선 유효(취소 안 된) 회차의 공급가액 합. **0 이하이면 400 "청구할 금액이 없습니다"** (진행률이 내려가 음수가 되는 경우 포함).
4. 이번 부가세 = 마지막 회차(모든 공종 100%)이면 `계약 부가세 − 앞선 부가세 합`, 아니면 `이번 공급가액 × 10 / 100`.
5. 이번 기성 총액 = 공급가액 + 부가세.
6. 계약금 차감 = 마지막 회차이면 `받은 계약금 − 앞선 차감 합`, 아니면 `이번 기성 총액 × 받은 계약금 / 계약 총액`. 어느 쪽이든 `받은 계약금 − 앞선 차감 합`을 넘지 않고 0보다 작지 않다.
7. 이번 청구액 = 기성 총액 − 계약금 차감.

- 계약 스냅샷(공종 금액 · 진행률 · 받은 계약금)은 청구마다 함께 저장해 나중에 진행률이나 환불이 바뀌어도 그 회차의 계산 근거가 남는다.
- 받은 계약금이 회차 사이에 바뀌면(환불) 다음 회차부터 새 값으로 계산한다. 이미 차감한 합이 새 값보다 크면 이후 차감은 0(설계자 결정, 과거 회차는 고치지 않음).
- 단위 테스트에 "회차를 어떻게 나눠도 합계가 계약 총액 · 받은 계약금과 정확히 같다"는 속성 테스트를 둔다.

## billing 데이터 (별도 Postgres, Flyway 마이그레이션)

### `contracts` — 판마다 한 행, 동시성 잠금의 기준

- `tenant_id`, `version_id`(둘이 기본 키), `contract_supply`, `contract_vat`, `contract_total`, `created_at`.
- 처음 청구할 때 만든다. 이후 요청의 계약 금액이 저장값과 다르면 409(승인된 판은 바뀌지 않으므로 오면 버그).
- 청구를 만들 때 이 행을 `SELECT … FOR UPDATE`로 잠가 같은 판의 동시 청구를 줄 세운다.

### `claims`

- `id`, `tenant_id`, `version_id`, `round`(1부터), `status`(`issued` | `paid` | `canceled`), `supply`, `vat`, `gross`, `deposit_deduction`, `amount_due`, `deposit_held_at_claim`, `final_round`(bool), `idempotency_key`, `created_by`, `created_at`, `paid_at` · `paid_by`, `canceled_at` · `canceled_by` · `cancel_reason`.
- 유일: `(tenant_id, version_id, round)`, `(tenant_id, idempotency_key)`.
- 회차 번호는 취소된 회차도 포함해 이어 붙인다(번호 재사용 없음). 금액 누적은 `canceled`를 뺀다.
- 상태: `issued → paid`, `issued → canceled`. `paid`는 되돌리지 않는다. 바꾸기는 "지금 상태가 issued일 때만" 조건부 갱신.
- **취소는 가장 최근 유효 회차만** 가능하다(중간 회차를 취소하면 뒤 회차의 계산 근거가 틀어짐, 설계자 결정).
- CHECK: 금액 ≥ 0, `amount_due = gross − deposit_deduction`, `gross = supply + vat`.

### `claim_lines` — 회차의 공종별 내역

- `claim_id`, `position`, `step_id`(sitequote 공정 id), `trade_name`(그 순간의 이름), `trade_amount`, `percent`, `cumulative_supply`, `this_supply`. 금액이 0인 공정은 보내지 않는다.

### `processed_requests`가 따로 필요 없게

- 멱등성은 `claims`의 `(tenant_id, idempotency_key)` 유일 제약으로 한다. 같은 키가 다시 오면 저장된 청구를 그대로 돌려준다(본문이 다르면 422). 취소 · 입금 확인은 상태 조건부 갱신이라 다시 와도 결과가 같다.

## billing 내부 API

모두 `/internal/v1` 아래. 응답은 JSON, 금액은 문자열이 아닌 정수(원 단위, 2^53 미만 검증).

- `POST /claims` — 본문: `tenantId`, `versionId`, `actorId`, `contract { supply, vat, total }`, `depositHeld`, `trades [{ stepId, name, amount, percent }]`(sitequote 공정 순서, 금액 > 0인 공정만). 헤더 `Idempotency-Key`. 성공 201(재전송이면 200), 검증 실패 400, 금액 없음 400, 계약 불일치 409.
- `GET /tenants/{tenantId}/versions/{versionId}/claims` — 회차 목록(내역 포함)과 요약: 누적 청구 · 입금 · 남은 계약 금액 · 남은 계약금.
- `POST /tenants/{tenantId}/claims/{id}/paid` 본문 `actorId` — `issued`일 때만, 아니면 409.
- `POST /tenants/{tenantId}/claims/{id}/cancel` 본문 `actorId`, `reason`(1~200자) — 최근 유효 회차이고 `issued`일 때만.
- `POST /tenants/{tenantId}/reset` 본문 `versionIds[]` — 그 판들의 청구 · 계약 행 삭제. sitequote 데모 초기화가 **지우는 판 목록**을 보낸다(7단계 파트너 요청처럼 남겨 두는 견적의 청구는 지우지 않음). 데모 회사에만 부른다.
- `GET /actuator/health` — 공개, DB까지 확인. UptimeRobot이 5분마다 부른다(깨워 두기).

### 서명 (서비스 간 인증)

- sitequote와 billing만 아는 비밀값 `BILLING_HMAC_SECRET`(32바이트 이상, 두 서비스 환경 값).
- 요청마다 헤더 `X-Billing-Timestamp`(유닉스 초), `X-Billing-Signature` = `HMAC-SHA256(secret, timestamp + "\n" + method + "\n" + path + "\n" + sha256(body))`의 hex.
- billing은 시각 차이 5분 초과, 서명 불일치(상수 시간 비교)면 401. `/actuator/health` 외 모든 경로에 적용하는 필터 하나로 둔다.
- 비밀값이 없으면 billing은 시작하지 않는다. sitequote는 `BILLING_URL` · 비밀값 중 하나라도 없으면 청구 기능을 끈다(7 · 9단계처럼 선택 기능).

## sitequote 쪽 변경

- **공정 금액 저장 (마이그레이션)**: `progress_steps`에 `contract_amount BigInt default 0` 추가. 승인 트랜잭션(`createForAcceptance`)이 공정을 만들 때 그 공종명 품목 금액 합을 넣는다. 이미 승인된 판은 마이그레이션에서 같은 규칙(trim한 공종명 일치)으로 채운다. 금액이 0보다 큰 공정은 **삭제할 수 없다**(409, billing 조회 없이 sitequote 안에서만 판단). 그래서 공정 금액 합은 항상 `subtotal`과 같다. 새로 추가하는 공정은 0원.
- **billing 클라이언트 모듈 하나**: 서명, 시간 제한(조회 5초, 만들기 30초 — 잠든 billing이 깨는 시간), 오류를 `unavailable` | `rejected(code)`로 나눔.
- **직원 API** (기존 역할 가드, 회사 범위):
  - `GET /quotes/:id/versions/:no/billing` — 모든 직원. billing이 응답 없으면 `{ available: false }`로 200(화면은 "청구 서비스 준비 중").
  - `POST /quotes/:id/versions/:no/billing/claims` + `Idempotency-Key` — 대표 · 매니저. 판이 `accepted`이고 공정이 있을 때만. sitequote가 공정의 `contract_amount` · 진행률과 받은 계약금을 보낸다.
  - `POST .../billing/claims/:claimId/paid`, `.../cancel` — 대표 · 매니저.
  - 감사 기록: `billing.claim_created`, `billing.claim_paid`, `billing.claim_canceled`(sitequote의 기존 audit 사용).
  - 응답의 `allowedActions`에 `create_claim`, `mark_paid`, `cancel_claim`.
- **고객 링크** `GET /public/links/:token` 응답에 `billing`(회차 목록 · 요약, `canceled` 제외) 추가. billing이 응답 없으면 `null`이고 나머지 화면은 그대로.
- **데모 초기화**: `resetIfDue`가 지울 판 id를 모아 둔 뒤, 초기화 트랜잭션 안에서 `DemoState`에 `billing_reset_pending`(지운 판 id 목록, JSON)을 함께 저장한다. 커밋 뒤 billing `reset`을 부르고 성공하면 비운다. 실패하면 로그만 남기고 초기화는 끝난 것으로 둔다. 10분마다 도는 데모 확인이 `resetIfDue`와 별개로 비어 있지 않은 목록을 다시 보낸다(현재 `resetIfDue`는 하루 한 번만 참이라 거기에 기대지 않음). 데모 시드에 청구 예시는 넣지 않는다(방문자가 직접 만들어 봄, 초기화가 billing 쓰기에 기대지 않게). (설계자 결정)

## 화면

### 직원 `/quotes/[id]` 승인된 판, "기성 청구" 칸

```
기성 청구                                   [ 기성 청구 만들기 ]
계약 총액 11,550,000 · 누적 기성 7,150,000 (62%) · 입금 3,465,000
───────────────────────────────────────────────────────────
2회차  12/21  청구액 2,970,000  발행됨   [입금 확인] [취소]
  공종        공종 금액     진행률   누적 기성    이번 기성
  철거          500,000     100%     500,000      0
  골조       10,000,000      60%   6,000,000  3,000,000
  공급가액 3,000,000 · 부가세 300,000 · 계약금 차감 −330,000 → 2,970,000
1회차  12/10  청구액 3,465,000  입금 완료 12/15   (철거 100% · 골조 30%)
```

- "만들기"는 미리보기 없이 확인 창(이번 청구 예상액은 billing이 계산하므로 확인 창에는 "현재 진행률로 청구합니다"만) → 결과 표시. (설계자 결정: 미리보기 API는 범위 밖)
- billing 응답이 없으면 칸에 "청구 서비스를 깨우는 중입니다. 잠시 뒤 새로 고침해 주세요."

### 고객 `/q/[token]`

- 공사 진행 아래 "기성 청구" 목록: 회차, 날짜, 청구액, 상태(입금 대기 · 입금 완료), 펼치면 공종 내역. 직원 메모 · 취소된 회차는 보이지 않는다.

## billing 기술 · 배포

- Java 21, Spring Boot 3(빌더가 최신 안정판 확인), Spring Web MVC, Spring Data JPA, Flyway, Bean Validation, PostgreSQL 드라이버, Actuator. 빌드는 Gradle(Kotlin DSL). 금액은 `long`.
- 테스트: JUnit 5, Testcontainers(PostgreSQL 17), 계산 규칙 단위 · 속성 테스트, 동시 청구 통합 테스트(스레드 10개 → 1개만 성공), 서명 필터 테스트(시각 초과 · 본문 변조 · 서명 없음).
- 저장소: 새 GitHub 저장소 `xoxoworld/sitequote-billing`(사용자가 만듦). CI: GitHub Actions에서 테스트 + Docker 이미지 빌드.
- 배포: Render 무료 웹 서비스(Docker), DB는 Neon의 별도 데이터베이스. JVM은 `-XX:MaxRAMPercentage=70 -XX:+UseSerialGC -Xss512k`, Tomcat 스레드 수를 줄인다. 배포 뒤 실제 메모리를 재서 README에 적는다(512 MB 안에 들지 않으면 사용자에게 알리고 다른 무료 배포처를 찾는다).
- 로그: JSON 한 줄. sitequote billing 클라이언트가 호출마다 `X-Request-Id`(UUID)를 만들어 보내고 자기 오류 로그에도 남기며, billing은 받은 값(없으면 새로 만든 값)을 로그와 응답 헤더에 쓴다. sitequote에는 아직 요청 ID 체계가 없으므로 이 호출에만 적용한다(visit-booking-api의 방식을 본뜸).
- 로컬 개발: `docker compose`에 billing용 Postgres 추가. sitequote 통합 · E2E 테스트는 billing 대신 서명을 검증하는 가짜 서버를 쓴다(9단계의 가짜 Toss와 같은 방식). 두 서비스를 함께 띄우는 확인은 배포 뒤 실제 주소에서 한 번 손으로 한다.
- **사용자가 할 일**: JDK 21 설치, GitHub 저장소 생성, Neon 데이터베이스 생성, Render 서비스 생성과 환경 값(`DATABASE_URL`, `BILLING_HMAC_SECRET`) 입력, sitequote Render에 `BILLING_URL` · `BILLING_HMAC_SECRET` 입력, UptimeRobot 모니터 추가.

## 나눠 만들기

- **10a — billing 서비스**: Spring Boot 프로젝트, 계산 규칙, 데이터, 내부 API, 서명, 테스트, CI, Render 배포.
- **10b — sitequote 연결**: 클라이언트 모듈, 직원 · 고객 API, 화면, 데모 초기화, E2E, 문서 · 스크린샷.

## 빌더에게 맡기는 것

- Spring Boot · Gradle · Testcontainers의 정확한 버전, 패키지 구조, 테이블 · 칸 · 경로의 세부 이름.
- JPA 비관적 잠금(`@Lock(PESSIMISTIC_WRITE)`)으로 할지 네이티브 `FOR UPDATE`로 할지.
- 시간 제한 세부 값, JVM · Tomcat 세부 설정.
- 화면 세부 디자인과 문구.
