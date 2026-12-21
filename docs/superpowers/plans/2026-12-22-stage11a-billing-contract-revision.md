# 11a: billing 계약 차수 · 공종 누적 최솟값 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** sitequote-billing이 청구 요청의 계약 차수(`contract.revision`)로 바뀐 계약 금액을 받아들이고, 공종 누적 기성이 줄어들지 않게 해 회차 줄이 음수가 되지 않게 한다.

**Architecture:** 저장소 `sitequote-billing`(로컬 `C:/Users/C/OneDrive/Desktop/full-stack/github/sitequote-billing`), 브랜치 `stage11-contract-revision`. 순수 계산 `ClaimCalculator`에 공종 누적 최솟값을 넣고, `ClaimService.create`가 계약 행을 잠근 뒤 차수를 비교해 계약을 바꾸거나 거절한다. 새 API는 없다.

**Tech Stack:** Java 21, Spring Boot 4.2.1, Spring Data JPA, Flyway, PostgreSQL 17, JUnit 5, Testcontainers.

**Spec:** `docs/superpowers/specs/2026-12-22-stage11-contract-changes-design.md`(sitequote 저장소)의 "청구와의 관계 (10단계 변경)" 중 billing 규칙. sitequote 쪽은 11b.

## Global Constraints

- 금액은 `long` 원 단위 정수, 입력 범위 `0 ≤ x ≤ 9007199254740991`. 차수는 `0 ≤ revision ≤ 1_000_000` 정수.
- `contract.revision`이 없으면 0으로 본다(10단계 sitequote가 보내는 본문이 그대로 통과해야 함). 다른 필드가 빠지면 지금처럼 400.
- 공종 누적 = `max(floor(금액 × 진행률 / 100), 직전 유효 회차의 그 공종 누적)`. 줄 금액은 0 이상.
- 차수 규칙(계약 행 잠금 뒤): 요청 > 저장 → 검사 통과 시 계약 금액 · 차수 갱신, 실패 시 409 `contract_below_claimed`. 요청 < 저장 → 409 `stale_contract`. 같고 금액 다름 → 409 `contract_mismatch`(기존).
- `contract_below_claimed` 조건: 새 공급가액 < 유효 회차 공급가액 합, 또는 어떤 공종 금액 < 그 공종의 직전 유효 회차 누적, 또는 직전 유효 회차에 누적이 있는 공종이 요청에서 빠짐.
- 같은 `Idempotency-Key`의 재전송은 차수 · 금액 비교보다 먼저 저장된 회차를 돌려준다(본문 해시가 같을 때).
- 오류 메시지(한국어): `stale_contract` "계약 금액이 더 최근에 바뀌었습니다.", `contract_below_claimed` "바뀐 계약 금액이 이미 청구한 금액보다 작습니다."
- 커밋 메시지에 Claude 표기를 넣지 않는다. JDK 21: `export JAVA_HOME="/c/Program Files/Eclipse Adoptium/jdk-21.0.13.10002-hotspot"`. Docker Desktop을 켠 뒤 테스트.

## Review Focus

1. 감액된 공종을 진행률 그대로 청구 → 그 줄 0원, 다른 공종이 진행됐으면 회차는 그만큼, 아니면 `nothing_to_claim`. → Task 1 `reducedTradeLineIsZero`, Task 2 `reducedTradeClaimsOnlyOtherProgress`.
2. 늦게 도착한 옛 차수 요청 → 409 `stale_contract`, 계약 · 회차 그대로. → Task 2 `olderRevisionIsStale`.
3. 차수를 올리면서 이미 청구한 것보다 작은 공종 금액 → 409, 계약 그대로. → Task 2 `revisionBelowClaimedIs409`.
4. 차수를 올린 뒤 같은 키로 옛 본문 재전송 → 저장된 회차 200(차수 오류 아님). → Task 2 `replayBeatsRevisionCheck`.
5. 증액 뒤 모든 공종 100% → 마지막 회차가 새 계약 총액에 정확히 맞음, 계약금 차감 합 = 받은 계약금. → Task 2 `finalRoundMatchesAmendedContract`.

---

### Task 1: 공종 누적 최솟값

**Files:**
- Modify: `src/main/java/com/xoxoworld/billing/claims/ClaimCalculator.java`
- Test: `src/test/java/com/xoxoworld/billing/claims/ClaimCalculatorTest.java`

**Interfaces:** `ClaimCalculator.calculate(ContractTerms, long, List<TradeInput>, PriorState)` 시그니처 그대로.

- [ ] **Step 1: 테스트 바꾸기.** 기존 `lineMayBeNegativeWhenTotalPositive`를 지우고(이 규칙이 바뀌었으므로) 다음 두 개를 넣는다.

```java
@Test
void lineNeverNegativeWhenPercentDrops() {
	ClaimAmounts r = calculate(DEMO, 1_155_000, List.of(t(S1, "철거", 500_000, 80), t(S2, "골조", 10_000_000, 60)),
			after(PriorState.NONE, first()));
	assertThat(r.lines().get(0).thisSupply()).isZero();
	assertThat(r.lines().get(0).cumulativeSupply()).isEqualTo(500_000);
	assertThat(r.supply()).isEqualTo(3_000_000);
}

@Test
void reducedTradeLineIsZero() {
	// 골조 10,000,000 at 60% claimed 6,000,000; amended to 8,000,000 (supply 8,500,000).
	PriorState p = new PriorState(Map.of(S1, 500_000L, S2, 6_000_000L), 6_500_000, 650_000, 0);
	ContractTerms amended = new ContractTerms(8_500_000, 850_000, 9_350_000);
	assertThatThrownBy(() -> calculate(amended, 0, List.of(t(S1, "철거", 500_000, 100), t(S2, "골조", 8_000_000, 60)), p))
		.isInstanceOfSatisfying(BillingException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.NOTHING_TO_CLAIM));
	ClaimAmounts r = calculate(amended, 0, List.of(t(S1, "철거", 500_000, 100), t(S2, "골조", 8_000_000, 90)), p);
	assertThat(r.lines().get(1).cumulativeSupply()).isEqualTo(7_200_000);
	assertThat(r.supply()).isEqualTo(1_200_000);
}
```

- [ ] **Step 2: 실패 확인.** Run: `./gradlew test --tests '*ClaimCalculatorTest'` → Expected: FAIL (`lineNeverNegativeWhenPercentDrops`: thisSupply −100,000).
- [ ] **Step 3: 구현.** 루프에서 `cum = Math.max(t.amount() * t.percent() / 100, before)`. 클래스 주석에 "공종 누적은 줄지 않는다" 한 줄.
- [ ] **Step 4: 통과 확인.** Run: `./gradlew test --tests '*ClaimCalculatorTest'` → Expected: PASS(`anySplitSumsExactly` 포함).
- [ ] **Step 5: 커밋.** `git commit -m "feat: Never let a trade's cumulative claim go down"`

### Task 2: 계약 차수

**Files:**
- Create: `src/main/resources/db/migration/V2__contract_revision.sql`
- Modify: `claims/ContractEntity.java`, `claims/ContractRepository.java`, `claims/dto/CreateClaimRequest.java`, `claims/ClaimService.java`, `web/ErrorCode.java`
- Test: `src/test/java/com/xoxoworld/billing/claims/CreateClaimTest.java`, `ClaimFixtures.java`, `SchemaTest.java`

**Interfaces:**
- Produces(11b가 씀): 요청 `contract: {supply, vat, total, revision?}`. 오류 코드 `stale_contract`(409), `contract_below_claimed`(409).

- [ ] **Step 1: 테스트 쓰기.** `ClaimFixtures`에 `body(tenant, version, supply, vat, total, depositHeld, revision, trades)` 오버로드 추가(`"revision":%d`를 `contract`에 넣음; 기존 오버로드는 revision 없이 그대로). `CreateClaimTest`에:
  - `revisionMissingIsZero`: 기존 본문(차수 없음)으로 201, 이어 `revision:0` 같은 금액 → 201(2회차).
  - `higherRevisionAmendsContract`: 1회차(철거 100 · 골조 30), 다음 `revision:1` · 골조 12,000,000(공급 12,500,000 · 부가세 1,250,000 · 총 13,750,000) · 골조 30 → 201, `contracts`의 금액 · `revision`이 새 값.
  - `olderRevisionIsStale`: 위에 이어 `revision:0` 원래 금액 → 409 `stale_contract`, 회차 수 그대로.
  - `revisionBelowClaimedIs409`: 1회차(골조 60 → 누적 6,000,000), `revision:1` 골조 5,000,000(공급 5,500,000) → 409 `contract_below_claimed`, `contracts` 금액 · 차수 그대로.
  - `reducedTradeClaimsOnlyOtherProgress`: 1회차(철거 50 · 골조 60), `revision:1` 골조 8,000,000(공급 8,500,000 · 부가세 850,000 · 총 9,350,000) · 철거 100 · 골조 60 → 201, 골조 줄 `thisSupply` 0, 회차 공급가액 250,000.
  - `replayBeatsRevisionCheck`: 키 K로 `revision:0` 1회차, 다른 키로 `revision:1` 2회차, 다시 K로 1회차와 같은 본문 → 200, 1회차.
  - `finalRoundMatchesAmendedContract`: 계약금 1,155,000, 1회차 골조 30, `revision:1` 골조 12,000,000로 철거 · 골조 100 → `final_round` true, 모든 유효 회차 `gross` 합 = 13,750,000, 차감 합 = 1,155,000.
  - `SchemaTest`에 `revisionMustBeNonNegative`(음수 revision insert → `DataIntegrityViolationException`).
- [ ] **Step 2: 실패 확인.** Run: `./gradlew test --tests '*CreateClaimTest' --tests '*SchemaTest'` → Expected: FAIL(`revision` 필드를 모름 → 400, 칸 없음).
- [ ] **Step 3: 마이그레이션.** `alter table contracts add column contract_revision int not null default 0 check (contract_revision >= 0);`
- [ ] **Step 4: 구현.**
  - `ContractDto`에 `@PositiveOrZero @Max(1_000_000) Integer revision`(nullable), 접근자 `int revisionOrZero()`.
  - `ContractEntity`에 `revision` 칸과 `amend(long supply, long vat, long total, int revision)`. `insertIfAbsent`에 `contract_revision` 인자 추가.
  - `ClaimService.create`: `validate` → `insertIfAbsent(..., revision)` → `lock` → **같은 키 재전송 확인을 차수 비교 앞으로 옮김** → 회차 목록 · `prior` 계산 → 차수 비교(Global Constraints 규칙) → 계산 · 저장. `contract_below_claimed` 판정은 `prior`와 요청 `trades`로.
  - `ErrorCode`에 두 코드.
- [ ] **Step 5: 통과 확인.** Run: `./gradlew test` → Expected: PASS(기존 `contractChangeIs409`, `sameKeyDifferentBodyIs422`, 동시성 테스트 포함).
- [ ] **Step 6: 커밋.** `git commit -m "feat: Accept a newer contract revision on the next claim"`

### Task 3: 문서 · PR

**Files:** Modify: `README.md`

- [ ] **Step 1:** README API 절에 `contract.revision`(선택, 기본 0), 차수 규칙 세 줄, 새 오류 코드 두 개, 공종 누적 최솟값 한 줄.
- [ ] **Step 2:** Run: `./gradlew test` → Expected: PASS. 커밋 `docs: Document contract revisions`.
- [ ] **Step 3:** 사용자에게 push · PR을 물은 뒤 PR(본문 끝에 Claude 표기 없음). 머지되면 Render 자동 배포를 확인(`/actuator/health` UP)하고, 10단계 sitequote가 보내는 본문(차수 없음)으로 데모 청구가 계속 되는지 확인한 뒤 11b를 배포한다.
