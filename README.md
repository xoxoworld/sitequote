# sitequote

여러 시공사가 함께 쓰는 건설 견적 · 공정 관리 B2B SaaS입니다. 견적 요청 → 내부 승인 → 고객 링크 승인 → 계약 → 공정 관리 흐름을 서버(NestJS)가 강제합니다. 설계: [`docs/superpowers/specs/2026-12-13-sitequote-design.md`](docs/superpowers/specs/2026-12-13-sitequote-design.md)

## 로컬 실행

Docker Desktop을 먼저 켜 두세요(자동으로 켜지지 않습니다).

```bash
cp .env.example .env  # JWT_SECRET은 32자 이상 임의 값으로 바꾸세요
npm install
npm run infra:up      # Postgres 17 · Redis 7 · S3 호환 저장소(SeaweedFS)
npm run db:migrate -w apps/api   # 개발 DB에 마이그레이션 적용
npm run dev:api       # http://localhost:4000 (문서: /docs)
npm run dev:web       # http://localhost:3000
```

테스트: `npm run test:unit`, `npm run test:int`(실제 Postgres · Redis, 테스트 전용 DB `sitequote_test`에 자동으로 마이그레이션).

> 웹 화면은 `apps/web/.env.local`에 `API_URL=http://localhost:4000`을 넣고 `npm run dev:web`으로 띄웁니다(서버에서만 읽는 값, 예시는 `apps/web/.env.example`).

## 인증 · 회사 · 역할 (2단계)

모든 경로는 `/v1` 아래에 있고, 표시한 공개 경로 말고는 로그인이 필요합니다.

| 경로 | 누가 | 하는 일 |
| --- | --- | --- |
| `POST /auth/sign-up` | 공개 | 회사와 대표 계정 생성. `SIGNUP_ENABLED=true`일 때만(운영 기본값은 꺼짐) |
| `POST /auth/token` | 공개 | 로그인 → access(15분) · refresh 토큰. 같은 이메일로 15분에 5번까지 |
| `POST /auth/token/refresh` | 공개 | refresh 회전. 이미 쓴 토큰이 다시 오면 그 로그인 계열 전체 폐기 |
| `POST /auth/token/revoke` | 공개 | 이 기기 로그아웃 |
| `GET /me` | 직원 | 내 정보와 회사 |
| `POST /invitations` · `GET` · `DELETE /:id` | 대표 | 직원 초대(1회용 토큰, 7일) · 대기 목록 · 취소 |
| `POST /invitations/accept` | 공개 | 초대 토큰으로 가입 |
| `GET /members` | 직원 | 우리 회사 직원 목록 |
| `PATCH /members/:id/role` | 대표 | 역할 변경(자기 역할은 불가). 다음 요청부터 바로 적용 |

- **회사 격리:** 회사 데이터는 모두 회사 범위가 강제되는 한 계층(`TenantDb`)을 거치고, `(tenant_id, id)` 복합 키로 DB에서도 다른 회사 행을 가리킬 수 없습니다. 다른 회사의 ID로 요청하면 404입니다(`apps/api/test/tenant-isolation.int.test.ts`).
- **비밀값:** 비밀번호는 강한 해시로, refresh · 초대 토큰은 SHA-256으로만 저장합니다.
- **감사 기록:** 초대 · 초대 취소 · 역할 변경.
- **직접 해 보기:** `npm run dev:api` 후 http://localhost:4000/docs 에서 가입 → Authorize에 access 토큰 입력 → 초대 → 초대 수락.
- 초대 메일 발송은 4단계(아웃박스 · 큐)에서 붙입니다. 지금은 초대 응답의 토큰을 직접 전달합니다.

## 견적 (3단계)

| 경로 | 누가 | 하는 일 |
| --- | --- | --- |
| `POST /quote-requests` · `GET` · `GET /:id` | 직원 | 고객 문의 등록 · 목록(최신순, `cursor`로 다음 쪽) · 상세. 전화번호는 숫자만 저장 |
| `POST /quote-requests/:id/quote` | 직원 | 문의로 견적 생성. 번호 `Q-2027-0012`(회사 · 연도별, 서울 기준 연도), 1판이 작성자의 초안으로 열림. 문의당 견적 하나 |
| `GET /quotes` · `GET /quotes/:id` | 직원 | 견적 목록(현재 판의 상태 · 합계 포함) · 상세(모든 판) |
| `GET /quotes/:id/versions/:no` | 직원 | 판 하나: 항목 · 금액 · 상태 이력 |
| `PUT /quotes/:id/versions/:no/content` | 작성자 | 초안의 항목 전체와 유효기한 저장. 금액은 서버가 계산 |
| `POST /quotes/:id/versions/:no/submit` | 작성자 | 내부 승인 요청(항목이 하나 이상 있어야 함) |
| `POST /quotes/:id/versions/:no/approve` | 대표 · 매니저 | 승인 → 발송 준비 |
| `POST /quotes/:id/versions/:no/reject` | 대표 · 매니저 | 반려(사유 필수) → 다시 초안 |
| `POST /quotes/:id/versions` | 직원 | 승인된 판에서 새 판 시작. 항목을 복사하고 이전 판은 대체됨 |

```
draft ──submit──▶ in_review ──approve──▶ ready_to_send ──(새 판)──▶ superseded
  ▲                   │
  └──────reject───────┘
```

발송 · 고객 승인(sent, accepted, changes_requested, declined, expired, withdrawn)은 4단계에서 같은 전이표에 더합니다.

- **금액:** 원 단위 정수. 수량은 소수 셋째 자리까지, 항목 금액은 반올림, 부가세는 공급가의 10% 내림. 항목은 200개, 합계는 1조 원까지.
- **승인:** 작성자는 자기 판을 승인 · 반려할 수 없습니다. 승인할 사람이 대표 한 명뿐인 회사만 대표가 자기 판을 승인할 수 있고, 이력에 `selfApproved`로 남습니다.
- **동시 처리:** 상태 변경은 "지금 상태가 X일 때만" 바꾸는 한 번의 조건부 갱신이라, 두 사람이 동시에 승인하면 한 명만 성공하고 다른 한 명은 409 `Already handled`를 받습니다. 견적마다 살아 있는 판(draft · in_review · ready_to_send · sent)은 DB의 부분 유일 인덱스로 하나만 허용합니다.
- **직접 해 보기:** http://localhost:4000/docs 에서 문의 등록 → 견적 생성 → 항목 저장 → (견적 담당) 승인 요청 → (매니저) 승인 → 새 판.

## 직원 화면 (3단계)

견적 요청을 등록하고, 견적서를 작성해 내부 승인까지 받는 웹 화면입니다.

![견적 요청 목록](docs/screenshots/requests.png)

![견적서 작성: 항목을 입력하면 공급가액 · 부가세 · 합계가 바로 계산됩니다](docs/screenshots/quote-editor.png)

- **실행:** `apps/web/.env.local`에 `API_URL=http://localhost:4000`을 넣고 `npm run dev:api`와 `npm run dev:web`을 띄운 뒤 http://localhost:3000 에서 로그인합니다.
- **화면:** 견적 요청 목록 · 등록 · 상세, 견적서 목록, 견적서(판 탭, 진행 상태선, 항목 편집 또는 읽기 전용 표, 승인 요청 · 승인 · 반려 · 새 버전 만들기, 이력). 버튼은 API가 그 사람에게 허용한 동작(`allowedActions`)만 보입니다.
- **로그인 방식:** 토큰은 브라우저 JavaScript가 읽을 수 없는 httpOnly 쿠키(`sq_access` 15분, `sq_refresh` 14일)에만 둡니다. 액세스 토큰이 1분 안에 만료되면 Next.js 프록시가 요청을 처리하기 전에 갱신합니다.
- **동시 처리:** 다른 사람이 먼저 승인한 판을 승인하면 "다른 사람이 먼저 처리했습니다"를 보여 주고 화면을 현재 상태로 새로 고칩니다.
- **E2E 테스트:** `npm run test:e2e -w apps/web` (Playwright). 3000 · 4000 포트에 이미 떠 있는 서버를 쓰고, 없으면 빌드된 API와 웹을 직접 띄웁니다(먼저 `npm run build`). 실행할 때마다 API로 새 회사(대표 · 팀장 · 견적 담당)를 가입시키는데, 가입은 IP당 시간당 10번까지라 연달아 10번 넘게 돌리면 잠시 기다려야 합니다. 내려받은 Chromium이 막힌 PC에서는 `PW_CHANNEL=chrome`으로 설치된 Chrome을 씁니다.
