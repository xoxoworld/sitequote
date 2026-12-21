# 10a: 기성금 청구 서비스(sitequote-billing) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** sitequote가 서명해 부르는 Spring Boot 내부 서비스로, 기성 청구 회차를 계산 · 저장하고 조회 · 입금 확인 · 취소 · 데모 초기화를 제공한다.

**Architecture:** 새 저장소 `sitequote-billing`(로컬 `C:/Users/C/OneDrive/Desktop/full-stack/github/sitequote-billing`). 순수 계산 클래스 `ClaimCalculator`가 금액 규칙을 전부 갖고, `ClaimService`가 계약 행 잠금 · 멱등성 · 상태 전이를 한 트랜잭션에서 처리한다. 모든 `/internal/v1/**` 요청은 HMAC 필터를 통과해야 하고, `/actuator/health`만 공개다.

**Tech Stack:** Java 21, Spring Boot 4.2.1(start.spring.io 기본값, 2026-12-21 확인), Gradle Kotlin DSL, Spring Web MVC, Spring Data JPA, Flyway, PostgreSQL 17, Bean Validation, Actuator, JUnit 5, Testcontainers, GitHub Actions, Docker, Render.

**Spec:** `docs/superpowers/specs/2026-12-21-stage10-progress-billing-design.md` (sitequote 저장소). 이 계획은 그 문서의 "billing 데이터", "금액", "billing 내부 API", "서명", "billing 기술 · 배포"를 구현한다. sitequote 쪽은 10b.

## Global Constraints

- 금액은 모두 `long` 원 단위 정수, 입력은 `0 ≤ x ≤ 9007199254740991`(2^53 − 1). 나눗셈은 내림. 곱이 `long`을 넘을 수 있는 곳(`gross × depositHeld`)은 `BigInteger`.
- 부가세율 10%, 진행률 0~100 정수.
- 모든 조회 · 변경은 `tenant_id` 조건을 포함한다. 다른 회사의 청구 id로 오면 404.
- 비밀값 `BILLING_HMAC_SECRET`은 32바이트 이상, 없거나 짧으면 앱이 시작하지 않는다. 비밀값과 서명은 로그에 남기지 않는다.
- 서명: `hex(HMAC-SHA256(secret, ts + "\n" + METHOD + "\n" + path + "\n" + hex(sha256(body))))`, 헤더 `X-Billing-Timestamp`(유닉스 초) · `X-Billing-Signature`, 시각 차이 300초 초과면 401. `path`는 쿼리 없는 요청 경로(`/internal/v1/claims`).
- 오류 응답은 항상 `{"code": "...", "message": "..."}`(한국어 message).
- 커밋 메시지에 Claude 표기(Co-Authored-By 등)를 넣지 않는다.
- Windows에서 Testcontainers를 돌리려면 Docker Desktop을 먼저 켠다.

## Review Focus

1. 2^53 이상 · 음수 금액, 진행률 101, 중복 `stepId`, 빈 `trades` → 400 `invalid_request`(오버플로나 500이 아님). → Task 4 `rejectsOutOfRangeInput`.
2. 같은 `Idempotency-Key`에 다른 본문 → 422 `idempotency_conflict`, 헤더 없음 → 400. → Task 4 `sameKeyDifferentBodyIs422`, `missingKeyIs400`.
3. 진행률이 지난 회차보다 내려감 → 합계가 0 이하면 400 `nothing_to_claim`, 합계가 양수면 그 공정 줄만 음수로 허용. → Task 2 `lineMayBeNegativeWhenTotalPositive`, Task 4 `percentDropIsNothingToClaim`.
4. 다른 경로로 재전송한 서명, 바뀐 본문, 6분 지난 시각 → 401. → Task 3 테스트들.
5. 회차 사이에 계약금 환불로 `depositHeld`가 줄어 앞선 차감 합보다 작아짐 → 차감 0, `amountDue = gross`, 음수 없음. → Task 2 `depositShrunkBelowDeductedGivesZero`.

---

### Task 0: 사용자 준비 (사람이 함)

- [ ] JDK 21 설치(Eclipse Temurin 21 MSI, "Set JAVA_HOME" 선택) 뒤 새 PowerShell에서 `java -version`이 21을 보이는지 확인.
- [ ] Docker Desktop 켜기.
- [ ] (Task 6 전까지) GitHub에 빈 공개 저장소 `xoxoworld/sitequote-billing` 만들기.

### Task 1: 프로젝트 뼈대 · 스키마 · CI

**Files:**
- Create: 저장소 전체(start.spring.io 생성물), `src/main/resources/application.yml`(방금 생성된 `application.properties`를 이것으로 교체), `src/main/resources/db/migration/V1__billing.sql`, `src/main/java/com/xoxoworld/billing/config/BillingProperties.java`, `docker-compose.yml`, `.github/workflows/ci.yml`, `.gitattributes`(`gradlew text eol=lf`)
- Test: `src/test/java/com/xoxoworld/billing/IntegrationTest.java`, `src/test/java/com/xoxoworld/billing/SchemaTest.java`

**Interfaces:**
- Produces: `abstract class IntegrationTest` — `@SpringBootTest(webEnvironment = RANDOM_PORT)`, `@Testcontainers`, `static PostgreSQLContainer` (`postgres:17-alpine`) with `@Container @ServiceConnection`, `@TestPropertySource(properties = "billing.hmac-secret=" + TEST_SECRET)`, `public static final String TEST_SECRET = "test-secret-test-secret-test-secret-0123"`; `protected JdbcTemplate jdbc` 주입.
- Produces: `record BillingProperties(@NotBlank @Size(min = 32) String hmacSecret)` with `@ConfigurationProperties("billing") @Validated`.

- [ ] **Step 1: 생성**

```bash
cd "C:/Users/C/OneDrive/Desktop/full-stack/github"
curl -s https://start.spring.io/starter.zip -d type=gradle-project-kotlin -d language=java -d javaVersion=21 \
  -d groupId=com.xoxoworld -d artifactId=billing -d name=billing -d packageName=com.xoxoworld.billing \
  -d dependencies=web,data-jpa,flyway,postgresql,validation,actuator,testcontainers -o billing.zip
mkdir sitequote-billing && tar -xf billing.zip -C sitequote-billing && rm billing.zip
cd sitequote-billing && git init -b main
```

Expected: `sitequote-billing/gradlew`, `build.gradle.kts`가 있고 `build.gradle.kts`의 Spring Boot 플러그인 버전이 `4.2.1`.

- [ ] **Step 2: `application.yml`**

`spring.application.name=billing`, `server.port=${PORT:8080}`, `server.tomcat.threads.max=20`, `spring.jpa.open-in-view=false`, `spring.jpa.hibernate.ddl-auto=validate`, `spring.threads.virtual.enabled=false`, `management.endpoints.web.exposure.include=health`, `management.endpoint.health.show-details=never`, `logging.structured.format.console=logstash`, `billing.hmac-secret=${BILLING_HMAC_SECRET:}`. 데이터소스는 Spring 표준 환경 값(`SPRING_DATASOURCE_URL` · `_USERNAME` · `_PASSWORD`)으로 받는다(설계 문서의 `DATABASE_URL` 대신, 설계자 결정: Neon의 `postgres://` 주소는 JDBC 형식이 아니라서). 로컬 기본값: `jdbc:postgresql://localhost:5434/billing`, `billing`/`billing`.

- [ ] **Step 3: `docker-compose.yml`** — 서비스 `db`: `postgres:17-alpine`, 포트 `5434:5432`, `POSTGRES_DB/USER/PASSWORD=billing`.

- [ ] **Step 4: 실패하는 스키마 테스트 `SchemaTest`**

```java
@Test void claimAmountsMustAddUp() {
  insertContract(T, V, 1000, 100, 1100);
  assertThatThrownBy(() -> jdbc.update("""
    insert into claims(id, tenant_id, version_id, round, status, supply, vat, gross, deposit_deduction,
      amount_due, deposit_held_at_claim, final_round, idempotency_key, request_hash, created_by)
    values (gen_random_uuid(), ?, ?, 1, 'issued', 100, 10, 111, 0, 111, 0, false, 'k', 'h', ?)""", T, V, A))
    .isInstanceOf(DataIntegrityViolationException.class);   // gross ≠ supply + vat
}
@Test void roundIsUniquePerVersion() { /* 같은 (tenant, version, round) 두 번 → DataIntegrityViolationException */ }
@Test void idempotencyKeyIsUniquePerTenant() { /* 같은 (tenant, key) 두 번 → 예외, 다른 tenant는 성공 */ }
```

Run: `./gradlew test --tests '*SchemaTest'` → FAIL(테이블 없음).

- [ ] **Step 5: `V1__billing.sql`**

```sql
create table contracts (
  tenant_id uuid not null, version_id uuid not null,
  contract_supply bigint not null check (contract_supply >= 0),
  contract_vat bigint not null check (contract_vat >= 0),
  contract_total bigint not null check (contract_total = contract_supply + contract_vat),
  created_at timestamptz not null default now(),
  primary key (tenant_id, version_id)
);
create table claims (
  id uuid primary key,
  tenant_id uuid not null, version_id uuid not null,
  round int not null check (round >= 1),
  status text not null check (status in ('issued', 'paid', 'canceled')),
  supply bigint not null check (supply > 0),
  vat bigint not null check (vat >= 0),
  gross bigint not null check (gross = supply + vat),
  deposit_deduction bigint not null check (deposit_deduction >= 0),
  amount_due bigint not null check (amount_due = gross - deposit_deduction and amount_due >= 0),
  deposit_held_at_claim bigint not null check (deposit_held_at_claim >= 0),
  final_round boolean not null,
  idempotency_key text not null, request_hash text not null,
  created_by uuid not null, created_at timestamptz not null default now(),
  paid_at timestamptz, paid_by uuid,
  canceled_at timestamptz, canceled_by uuid, cancel_reason text,
  foreign key (tenant_id, version_id) references contracts on delete cascade,
  unique (tenant_id, version_id, round),
  unique (tenant_id, idempotency_key)
);
create table claim_lines (
  claim_id uuid not null references claims on delete cascade,
  position int not null,
  step_id uuid not null, trade_name text not null,
  trade_amount bigint not null check (trade_amount > 0),
  percent int not null check (percent between 0 and 100),
  cumulative_supply bigint not null check (cumulative_supply >= 0),
  this_supply bigint not null,
  primary key (claim_id, position)
);
```

- [ ] **Step 6: `BillingProperties` + `@ConfigurationPropertiesScan`**, `IntegrationTest` 작성. Run: `./gradlew test` → PASS(생성된 `BillingApplicationTests`는 `IntegrationTest`를 상속하도록 바꿈).

- [ ] **Step 7: 비밀값 검증 테스트** `BillingPropertiesTest.shortSecretFailsStartup`: `ApplicationContextRunner`로 `billing.hmac-secret=short`이면 컨텍스트 실패. PASS 확인.

- [ ] **Step 8: CI** `.github/workflows/ci.yml`: `push`(main) · `pull_request`, ubuntu-latest, `actions/setup-java@v4`(temurin 21, cache gradle), `./gradlew test`, 그다음 `docker build .`(Task 6에서 Dockerfile 추가 전까지는 이 줄을 넣지 않음).

- [ ] **Step 9: Commit** — `git add -A && git commit -m "chore: Scaffold billing service with schema and CI"`

### Task 2: 금액 계산 `ClaimCalculator`

**Files:**
- Create: `src/main/java/com/xoxoworld/billing/claims/ClaimCalculator.java`, `.../claims/ClaimMath.java`(아래 record들)
- Test: `src/test/java/com/xoxoworld/billing/claims/ClaimCalculatorTest.java`

**Interfaces:**
- Produces (`ClaimMath.java`, 모두 `public record`):
  - `ContractTerms(long supply, long vat, long total)`
  - `TradeInput(UUID stepId, String name, long amount, int percent)`
  - `PriorState(Map<UUID, Long> cumulativeByStep, long supply, long vat, long deduction)` — 유효 회차들의 합, 공정별 누적은 마지막 유효 회차의 `cumulative_supply`. `PriorState.NONE` = 빈 상태.
  - `LineAmounts(UUID stepId, String name, long tradeAmount, int percent, long cumulativeSupply, long thisSupply)`
  - `ClaimAmounts(long supply, long vat, long gross, long depositDeduction, long amountDue, boolean finalRound, List<LineAmounts> lines)`
- Produces: `static ClaimAmounts ClaimCalculator.calculate(ContractTerms c, long depositHeld, List<TradeInput> trades, PriorState prior)` — 금액이 0 이하면 `BillingException(NOTHING_TO_CLAIM)`(Task 3의 예외 타입이 아직 없으므로 이 Task에서 `web/BillingException.java`와 `ErrorCode` enum을 만든다: `INVALID_REQUEST(400)`, `NOTHING_TO_CLAIM(400)`, `TRADES_MISMATCH(400)`, `UNAUTHORIZED(401)`, `NOT_FOUND(404)`, `CONTRACT_MISMATCH(409)`, `INVALID_STATE(409)`, `NOT_LATEST(409)`, `IDEMPOTENCY_CONFLICT(422)`; 각 값은 `code()` = 소문자 snake 이름, `status()`, 한국어 기본 message).

계산 순서는 설계 문서 "금액" 1~7과 같다. 핵심만:
- `cumulative_i = amount_i × percent_i / 100`(100이면 amount). `thisSupply_i = cumulative_i − prior.cumulativeByStep.getOrDefault(stepId, 0)`.
- `supply = Σcumulative − prior.supply`. `final = 모든 percent == 100`.
- `vat = final ? c.vat − prior.vat : supply × 10 / 100`.
- `remainingDeposit = max(0, depositHeld − prior.deduction)`; `deduction = final ? remainingDeposit : min(remainingDeposit, gross × depositHeld / c.total)`(BigInteger, `c.total == 0`이면 0).

- [ ] **Step 1: 실패하는 테스트**

```java
@Test void weightsByTradeAmount() {   // 설계 문서 화면 예시 1회차
  var c = new ContractTerms(10_500_000, 1_050_000, 11_550_000);
  var r = calculate(c, 1_155_000, List.of(t(S1, "철거", 500_000, 100), t(S2, "골조", 10_000_000, 30)), PriorState.NONE);
  assertThat(r.supply()).isEqualTo(3_500_000); assertThat(r.vat()).isEqualTo(350_000);
  assertThat(r.depositDeduction()).isEqualTo(385_000); assertThat(r.amountDue()).isEqualTo(3_465_000);
  assertThat(r.finalRound()).isFalse();
}
@Test void secondRoundSubtractsPrior() { /* 골조 60%, prior = 1회차 → supply 3_000_000, vat 300_000, deduction 330_000, due 2_970_000, 철거 줄 thisSupply 0 */ }
@Test void finalRoundClosesExactly() {  /* 홀수 금액(예: 333_333, 666_667, vat 100_000)으로 33% → 67% → 100% 세 회차: Σsupply == c.supply, Σvat == c.vat, Σdeduction == depositHeld */ }
@Test void anySplitSumsExactly() {      /* new Random(42)로 200번: 공종 1~6개, 금액 1~2^40, 진행률 단조 증가 수열, 마지막은 전부 100 → 합계 세 가지 정확히 일치, 모든 amountDue ≥ 0 */ }
@Test void nothingLeftThrows() {        /* prior와 같은 진행률 → NOTHING_TO_CLAIM */ }
@Test void lineMayBeNegativeWhenTotalPositive() { /* 철거 100→80, 골조 30→60 → 철거 줄 thisSupply −100_000, supply > 0 */ }
@Test void depositShrunkBelowDeductedGivesZero() { /* prior.deduction 385_000, depositHeld 200_000 → deduction 0, amountDue == gross */ }
@Test void noDepositMeansNoDeduction() { /* depositHeld 0 → deduction 0 */ }
@Test void largeAmountsDoNotOverflow() { /* total ≈ 2^53−1, depositHeld ≈ total/10 → 예외 없이 계산, deduction ≤ remainingDeposit */ }
```

- [ ] **Step 2:** `./gradlew test --tests '*ClaimCalculatorTest'` → FAIL(클래스 없음)
- [ ] **Step 3:** `ClaimMath`, `ErrorCode`, `BillingException`, `ClaimCalculator.calculate` 구현
- [ ] **Step 4:** 같은 명령 → PASS
- [ ] **Step 5: Commit** — `feat: Add progress claim calculator`

### Task 3: 서명 필터 · 요청 ID · 오류 응답

**Files:**
- Create: `.../auth/Signature.java`, `.../auth/HmacAuthFilter.java`, `.../web/RequestIdFilter.java`, `.../web/ApiExceptionHandler.java`, `.../web/ApiError.java`
- Test: `.../auth/SignatureTest.java`, `.../auth/HmacAuthFilterTest.java`(IntegrationTest 상속), `src/test/java/com/xoxoworld/billing/SignedClient.java`

**Interfaces:**
- Produces: `static String Signature.sign(String secret, long ts, String method, String path, byte[] body)`; `static boolean Signature.matches(String expectedHex, String givenHex)`(상수 시간, `MessageDigest.isEqual`).
- Produces: `record ApiError(String code, String message)`; `ApiExceptionHandler`가 `BillingException` → 그 status, `MethodArgumentNotValidException` · `HttpMessageNotReadableException` · `MissingRequestHeaderException` → 400 `invalid_request`, 그 밖 → 500 `internal`(스택은 로그에만).
- Produces (테스트용): `SignedClient(int port, String secret)` — `ResponseEntity<String> post(String path, String json, Map<String,String> headers)`, `get(String path)`, `withClock(long ts)`, `withRawSignature(String)`; 기본은 현재 시각으로 서명. Java `HttpClient` 사용.
- `HmacAuthFilter`: `OncePerRequestFilter`, `/internal/**`에만 적용. 본문을 최대 64KB까지 읽어(넘으면 413 `invalid_request`) 재생 가능한 wrapper로 감싸 넘긴다. 실패 응답은 401 `unauthorized` JSON을 필터가 직접 쓴다.
- `RequestIdFilter`: 가장 먼저 실행(`@Order(HIGHEST_PRECEDENCE)`), `X-Request-Id`가 1~100자 `[A-Za-z0-9-]`이면 그대로, 아니면 새 UUID. MDC `requestId`, 응답 헤더에 같은 값, 요청이 끝나면 MDC 제거.

- [ ] **Step 1: 실패하는 테스트**

```java
// SignatureTest
@Test void knownVector() { assertThat(Signature.sign("k".repeat(32), 1700000000L, "POST", "/internal/v1/claims", "{}".getBytes()))
  .isEqualTo(/* 구현 뒤 openssl로 계산한 값을 고정: printf '1700000000\nPOST\n/internal/v1/claims\n%s' "$(printf '{}' | sha256sum | cut -d' ' -f1)" | openssl dgst -sha256 -hmac kkkk… */); }
// HmacAuthFilterTest (실제 엔드포인트가 아직 없으므로 테스트 전용 @RestController `/internal/v1/_echo`를 test 소스에 둠)
@Test void validSignaturePasses()     // 200
@Test void missingHeadersIs401()
@Test void tamperedBodyIs401()
@Test void otherPathIs401()           // /_echo용 서명으로 /internal/v1/claims 호출
@Test void staleTimestampIs401()      // now − 301초
@Test void healthNeedsNoSignature()   // GET /actuator/health → 200, 본문에 "UP"
@Test void echoesRequestId()          // X-Request-Id: abc-123 → 응답 헤더 abc-123; 잘못된 값 → UUID 형식
```

- [ ] **Step 2:** `./gradlew test --tests '*Signature*' --tests '*HmacAuthFilter*'` → FAIL
- [ ] **Step 3:** 구현
- [ ] **Step 4:** 같은 명령 → PASS
- [ ] **Step 5: Commit** — `feat: Require HMAC-signed internal requests`

### Task 4: 청구 만들기 `POST /internal/v1/claims`

**Files:**
- Create: `.../claims/ContractEntity.java`, `ClaimEntity.java`, `ClaimLineEntity.java`(`@ElementCollection` 또는 `@OneToMany(cascade = ALL, orphanRemoval = true)` — 빌더 선택), `ContractRepository.java`, `ClaimRepository.java`, `ClaimService.java`, `ClaimController.java`, `dto/CreateClaimRequest.java`, `dto/ClaimView.java`
- Test: `.../claims/CreateClaimTest.java`(IntegrationTest 상속)

**Interfaces:**
- Consumes: `ClaimCalculator.calculate`, `ClaimMath.*`, `BillingException`, `SignedClient`.
- Produces: `record CreateClaimRequest(@NotNull UUID tenantId, @NotNull UUID versionId, @NotNull UUID actorId, @NotNull @Valid ContractDto contract, @PositiveOrZero @Max(MAX) long depositHeld, @NotEmpty @Size(max = 200) List<@Valid TradeDto> trades)`; `ContractDto(long supply, long vat, long total)`, `TradeDto(@NotNull UUID stepId, @NotBlank @Size(max = 100) String name, @Positive @Max(MAX) long amount, @Min(0) @Max(100) int percent)`; `MAX = 9_007_199_254_740_991L`. 금액 필드 전부 `@PositiveOrZero @Max(MAX)`.
- Produces: `record ClaimView(UUID id, int round, String status, long supply, long vat, long gross, long depositDeduction, long amountDue, boolean finalRound, Instant createdAt, UUID createdBy, Instant paidAt, Instant canceledAt, String cancelReason, List<LineView> lines)`, `LineView(UUID stepId, String tradeName, long tradeAmount, int percent, long cumulativeSupply, long thisSupply)`.
- Produces: `CreateResult ClaimService.create(CreateClaimRequest req, String idempotencyKey)`, `record CreateResult(ClaimView claim, boolean replayed)`.

`create`의 순서(한 `@Transactional`):
1. 추가 검증 → 400 `invalid_request`: `supply + vat == total`, `depositHeld ≤ total`, `stepId` 중복 없음, `Idempotency-Key` 1~100자. `Σ trades.amount != supply` → 400 `trades_mismatch`.
2. `requestHash` = 요청 본문을 Jackson으로 다시 직렬화한 값의 sha256 hex(필드 순서 고정 record라 안정적).
3. `insert into contracts … on conflict do nothing`(네이티브) → `select … for update`(네이티브 또는 `@Lock(PESSIMISTIC_WRITE)`). 저장된 계약 금액이 요청과 다르면 409 `contract_mismatch`.
4. 잠금을 잡은 뒤 `(tenant, key)`로 기존 청구 조회: 있고 해시 같으면 `replayed = true`로 그대로 반환, 해시 다르면 422 `idempotency_conflict`.
5. 유효 회차들로 `PriorState` 구성, 다음 `round = max(round) + 1`(취소 포함), `calculate`, 저장.

- [ ] **Step 1: 실패하는 테스트**

```java
@Test void createsFirstRound()            // 201, round 1, 설계 문서 예시 금액 3_465_000, lines 2개
@Test void secondRoundUsesPrior()         // 골조 60% → 201, round 2, amountDue 2_970_000
@Test void sameKeySameBodyReplays()       // 같은 키 두 번 → 201 다음 200, 같은 id, 행 1개
@Test void sameKeyDifferentBodyIs422()
@Test void missingKeyIs400()
@Test void rejectsOutOfRangeInput()       // amount 9007199254740992 / percent 101 / 중복 stepId / trades [] → 각각 400 invalid_request
@Test void tradesMustSumToSupply()        // 400 trades_mismatch
@Test void contractChangeIs409()          // 같은 판에 다른 contract.total → 409 contract_mismatch
@Test void percentDropIsNothingToClaim()  // 400 nothing_to_claim
@Test void concurrentDifferentKeysOneWins() {
  // 10 스레드(CountDownLatch로 동시 출발), 같은 판 · 같은 진행률 · 서로 다른 키
  // → 201 정확히 1개, 나머지 400 nothing_to_claim, claims 행 1개
}
@Test void concurrentSameKeyOneRow()      // 10 스레드 같은 키 → 201 1개 + 200 9개, 모두 같은 id
@Test void tenantsAreIsolated()           // 다른 tenantId, 같은 versionId → 서로의 회차에 영향 없음(각자 round 1)
```

- [ ] **Step 2:** `./gradlew test --tests '*CreateClaimTest'` → FAIL
- [ ] **Step 3:** 엔티티 · 저장소 · 서비스 · 컨트롤러 구현(201/200은 `CreateResult.replayed`로 결정)
- [ ] **Step 4:** 같은 명령 → PASS, 이어서 `./gradlew test` 전체 PASS
- [ ] **Step 5: Commit** — `feat: Create progress claims with locking and idempotency`

### Task 5: 조회 · 입금 확인 · 취소 · 초기화

**Files:**
- Modify: `ClaimService.java`, `ClaimController.java`, `ClaimRepository.java`
- Create: `dto/ClaimListView.java`, `dto/ActorRequest.java`, `dto/CancelRequest.java`, `dto/ResetRequest.java`
- Test: `.../claims/ClaimLifecycleTest.java`

**Interfaces:**
- Produces:
  - `GET /internal/v1/tenants/{tenantId}/versions/{versionId}/claims` → `ClaimListView(Summary summary, List<ClaimView> claims)`; 회차 오름차순, 취소 포함. 계약 행이 없으면 `summary = null`, `claims = []`, 200. `Summary(long contractTotal, long claimedGross, long paidAmount, long remainingContract, long depositHeld, long remainingDeposit)` — `claimedGross` = 유효 회차 gross 합, `paidAmount` = `paid` 회차 amountDue 합, `remainingContract = contractTotal − claimedGross`, `depositHeld` = 마지막 유효 회차의 `deposit_held_at_claim`(없으면 0), `remainingDeposit = max(0, depositHeld − 유효 차감 합)`.
  - `POST /internal/v1/tenants/{tenantId}/claims/{id}/paid` 본문 `ActorRequest(@NotNull UUID actorId)` → 200 `ClaimView`. `issued`가 아니면 409 `invalid_state`. 이미 `paid`면 같은 결과 200(재전송 안전, 설계자 결정).
  - `POST /internal/v1/tenants/{tenantId}/claims/{id}/cancel` 본문 `CancelRequest(@NotNull UUID actorId, @NotBlank @Size(max = 200) String reason)` → 200 `ClaimView`. 가장 높은 round의 유효 회차가 아니면 409 `not_latest`, `issued`가 아니면 409 `invalid_state`, 이미 `canceled`면 200 그대로. 계약 행을 `for update`로 잠근 뒤 판단(동시 청구와 경합 방지).
  - `POST /internal/v1/tenants/{tenantId}/reset` 본문 `ResetRequest(@NotEmpty @Size(max = 500) List<UUID> versionIds)` → 204. 그 tenant의 해당 판 `contracts` 삭제(cascade로 청구 · 내역).
  - 모두 다른 tenant의 id면 404 `not_found`.

- [ ] **Step 1: 실패하는 테스트**

```java
@Test void listsWithSummary()               // 2회차 만든 뒤 → claimedGross 7_150_000, remainingContract 4_400_000, paidAmount 0
@Test void emptyVersionListsNothing()       // summary null, claims []
@Test void markPaid()                       // 200 status paid, paidAmount 반영; 다시 보내도 200
@Test void cancelLatestOnly()               // 1회차 취소 → 409 not_latest; 2회차 취소 → 200
@Test void cancelPaidIs409()                // paid 회차 취소 → 409 invalid_state
@Test void roundAfterCancelReusesAmount()   // 2회차 취소 뒤 같은 진행률로 다시 → round 3, 금액은 2회차와 같음
@Test void otherTenantIs404()               // paid · cancel에 다른 tenantId
@Test void resetDeletesOnlyListedVersions() // 판 V1 · V2 중 V1만 reset → V1 목록 비고 V2 그대로
```

- [ ] **Step 2:** `./gradlew test --tests '*ClaimLifecycleTest'` → FAIL
- [ ] **Step 3:** 구현
- [ ] **Step 4:** `./gradlew test` 전체 → PASS
- [ ] **Step 5: Commit** — `feat: List, pay, cancel and reset claims`

### Task 6: Docker 이미지 · README · 배포 준비

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `README.md`
- Modify: `.github/workflows/ci.yml`(마지막 단계 `docker build -t billing .`)

- [ ] **Step 1: `Dockerfile`** — 2단계: `eclipse-temurin:21-jdk`에서 `./gradlew bootJar -x test`, `eclipse-temurin:21-jre`에서 비루트 사용자로 실행. `ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=70 -XX:+UseSerialGC -Xss512k -XX:TieredStopAtLevel=1"`, `EXPOSE 8080`, `ENTRYPOINT ["java", "-jar", "/app/app.jar"]`.
- [ ] **Step 2: 로컬 확인** — `docker build -t billing .` 성공. `docker compose up -d db` 뒤 `docker run --rm -p 8080:8080 --add-host host.docker.internal:host-gateway -e SPRING_DATASOURCE_URL=jdbc:postgresql://host.docker.internal:5434/billing -e SPRING_DATASOURCE_USERNAME=billing -e SPRING_DATASOURCE_PASSWORD=billing -e BILLING_HMAC_SECRET=<임의 32자> -m 512m billing` → `curl localhost:8080/actuator/health`가 `{"status":"UP"}`. `docker stats`로 기동 뒤 메모리를 적어 둔다. 끝나면 `docker compose stop`.
- [ ] **Step 3: `README.md`** (한국어) — 무엇을 하는지(설계 문서 링크), 금액 규칙 요약, 내부 API 표, 서명 방법, 로컬 실행 · 테스트, 환경 값 표(`SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD`, `BILLING_HMAC_SECRET`, `PORT`), 측정한 메모리 값.
- [ ] **Step 4: Commit** — `chore: Add Docker image and README`
- [ ] **Step 5: (사용자 승인 뒤) push** — 사용자가 만든 저장소에 `git remote add origin https://github.com/xoxoworld/sitequote-billing.git`, `git push -u origin main`. CI 초록 확인.
- [ ] **Step 6: (사용자가 함) 배포** — 단계별 안내를 준다: Neon에 데이터베이스 `billing` 생성 → JDBC 주소(`jdbc:postgresql://<host>/billing?sslmode=require`)와 사용자 · 비밀번호 확인 → Render에서 New Web Service(Docker, 이 저장소, Free, Singapore), 환경 값 입력(`BILLING_HMAC_SECRET`은 `openssl rand -hex 32`로 만든 값, 10b에서 sitequote에도 같은 값) → 배포 뒤 `https://<서비스>.onrender.com/actuator/health`가 UP인지, Render Metrics의 메모리가 512 MB 안인지 확인 → UptimeRobot에 health 주소 5분 모니터 추가. 메모리가 넘치면 멈추고 사용자에게 알린다.
