# sitequote

[![CI](https://github.com/xoxoworld/sitequote/actions/workflows/ci.yml/badge.svg)](https://github.com/xoxoworld/sitequote/actions/workflows/ci.yml)

여러 시공사가 함께 쓰는 건설 견적 · 공정 관리 B2B SaaS입니다. 견적 요청 → 내부 승인 → 고객 링크 승인 → 계약 → 공정 관리 흐름을 서버(NestJS)가 강제합니다. 설계: [`docs/superpowers/specs/2026-12-13-sitequote-design.md`](docs/superpowers/specs/2026-12-13-sitequote-design.md)

**데모: https://sitequote-web.vercel.app** — 가입 없이 버튼 하나로 들어갑니다([사용법](#데모)).

![직원 화면: 공사 진행 중인 견적서와 공정별 진행률 · 사진](docs/screenshots/demo-staff.png)

## 데모

1. [로그인 화면](https://sitequote-web.vercel.app/login) 아래 "데모로 둘러보기"에서 역할을 고릅니다. 세 역할은 같은 회사(자연건축)의 직원입니다.
2. 창을 두 개(하나는 시크릿 창) 열어 역할을 나누면 흐름이 잘 보입니다.
   - **견적담당:** 견적을 작성하고 승인을 요청합니다.
   - **팀장 · 대표:** 알림을 받고 승인한 뒤 고객 링크를 만듭니다. 승인하면 견적담당 화면에 새로고침 없이 알림이 뜹니다.
   - **고객:** 링크를 열어 승인합니다. 계약이 확정되고 PDF와 공정이 만들어집니다.
3. 고객 화면만 보려면 같은 곳의 "고객 화면 예시" 링크를 누릅니다(로그인 없음, 휴대폰에서도).

<p>
  <img src="docs/screenshots/demo-login.png" alt="로그인 화면: 이메일 로그인 아래에 역할별 데모 시작 버튼 3개와 고객 화면 예시 링크 2개" width="560">
  <img src="docs/screenshots/demo-customer.png" alt="고객 화면(휴대폰): 승인된 견적서, PDF 내려받기, 공정별 진행률과 사진" width="200">
</p>

- **첫 방문은 느릴 수 있습니다.** 무료 서버라 한동안 요청이 없으면 잠들고, 깨는 동안 "서버를 깨우는 중입니다" 안내가 나옵니다. 깨면 화면이 이어집니다. 17분 쉬게 한 뒤 한 번 재 보니 깨어나는 데 약 30초 걸렸습니다.
- **모두가 함께 쓰는 데모입니다.** 다른 방문자가 바꾼 내용이 보일 수 있습니다. 매일 04:00(한국 시간)에 처음 상태로 되돌리고, 그때 잠들어 있으면 다음에 깰 때 되돌립니다.
- **막아 둔 것:** 회사 가입, 직원 초대, 역할 변경. 메일은 실제로 보내지 않습니다. 하루 한도는 견적 요청 50건, 사진 100장, 공정 추가 50개입니다.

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

**데모 켜기:** 루트 `.env`와 `apps/web/.env.local` 양쪽에 `DEMO_ENABLED=true`를 넣고 다시 시작하면, 로그인 화면에 역할별 시작 버튼과 고객 화면 예시가 생깁니다. 데모 회사(자연건축)는 API가 시작할 때 만들고 매일 04:00(한국 시간)에 처음 상태로 되돌립니다. 직원 초대 · 역할 변경은 막혀 있고, 데모에서 생긴 메일은 보내지 않고 로그로만 남습니다.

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

발송 · 고객 승인(sent, accepted, changes_requested, declined, expired, withdrawn)은 4단계에서 같은 전이표에 더했습니다(아래 "고객 링크 · 발송").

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
- **로그인 방식:** 토큰은 브라우저 JavaScript가 읽을 수 없는 httpOnly 쿠키(`sq_access` 15분, `sq_refresh` 14일)에만 둡니다. 액세스 토큰이 1분 안에 만료되면 Next.js 프록시가 요청을 처리하기 전에 갱신합니다. 탭 여러 개가 동시에 갱신해도 한 번만 회전하고 30초 동안 같은 토큰 쌍을 나눠 받습니다. 웹 서버가 여러 대일 때는 API가 `WEB_PROXY_SECRET`을 확인하고 같은 일을 합니다.
- **동시 처리:** 다른 사람이 먼저 승인한 판을 승인하면 "다른 사람이 먼저 처리했습니다"를 보여 주고 화면을 현재 상태로 새로 고칩니다.
- **E2E 테스트:** `npm run test:e2e -w apps/web` (Playwright). 3000 · 4000 포트에 이미 떠 있는 서버를 쓰고, 없으면 빌드된 API와 웹을 직접 띄웁니다(먼저 `npm run build`). 실행할 때마다 API로 새 회사(대표 · 팀장 · 견적 담당)를 가입시키는데, 가입은 IP당 시간당 10번까지라 연달아 10번 넘게 돌리면 잠시 기다려야 합니다. 내려받은 Chromium이 막힌 PC에서는 `PW_CHANNEL=chrome`으로 설치된 Chrome을 씁니다.

## 고객 링크 · 발송 (4단계 a, API)

승인된 판을 고객에게 링크로 보내고, 고객은 로그인 없이 링크에서 승인 · 수정 요청 · 거절 중 하나를 합니다. 화면과 PDF는 아래 "고객 화면 · PDF (4단계 b)"에 있습니다.

| 경로 | 누가 | 하는 일 |
| --- | --- | --- |
| `POST /quotes/:id/versions/:no/send` | 대표 · 팀장 | 발송: 고객 링크 발급(`linkUrl`). 요청에 이메일이 있으면(또는 `customerEmail`로 지금 입력하면) 링크를 메일로 보냄 |
| `POST /quotes/:id/versions/:no/withdraw` | 대표 · 팀장 | 회수: 링크가 바로 막힘. 감사 기록에 남음 |
| `POST /quotes/:id/versions/:no/resend` | 대표 · 팀장 | 재발송: 같은 판에 새 링크(이전 링크는 무효). 유효기간이 지났으면 불가 → 새 판 |
| `GET /public/links/:token` | 고객(로그인 없음) | 견적서 보기. 회사 · 번호 · 항목 · 금액 · 상태와 안내(`newer_version` · `expired` · `declined`) |
| `POST /public/links/:token/accept` | 고객 | 승인 = 계약확정. 그 순간의 판 전체를 스냅샷으로 저장 |
| `POST /public/links/:token/request-changes` | 고객 | 수정 요청(사유 필수) |
| `POST /public/links/:token/decline` | 고객 | 거절(사유: `price` · `schedule` · `other_company` · `cancelled` · `other`+직접 입력) |

```
ready_to_send ──send──▶ sent ──accept──────────▶ accepted
                         │ ├──request_changes──▶ changes_requested ─(새 판)
                         │ ├──decline──────────▶ declined (견적서 종료)
                         │ ├──(유효기간 지남)──▶ expired ─(새 판)
                         │ └──withdraw─────────▶ withdrawn ──resend──▶ sent
```

- **링크 토큰:** 링크 id와 서버 비밀값(`LINK_SECRET`)으로 만든 43자 값이고, DB에는 SHA-256 해시만 저장합니다. 그래서 링크 주소는 발송 · 재발송 응답과 메일에서만 볼 수 있습니다. 모르는 토큰 · 형식이 틀린 토큰 · 회수된 토큰은 모두 같은 404입니다. 링크 경로는 IP당 1분에 30번까지입니다.
- **한 번만:** 고객이 승인을 두 번 눌러도(동시에 눌러도) 기록과 스냅샷은 하나이고 둘 다 같은 결과를 받습니다. 결정한 뒤 다른 결정을 보내면 409입니다. 결정마다 시각 · IP · 브라우저 정보가 이력에 남습니다.
- **만료:** 유효기간은 서울 날짜로 그날까지입니다. 10분마다 지난 판을 만료시키고, 서버가 잠들어 있던 사이에 지났더라도 링크를 여는 순간 먼저 만료시킵니다. 유효기간 3일 전에는 고객에게 안내 메일을 한 번 보냅니다.
- **메일 · 아웃박스:** 메일은 상태 변경과 같은 트랜잭션에 아웃박스 행으로 쓰고, 디스패처가 BullMQ 큐로 넘기면 같은 프로세스의 워커가 보냅니다. 실패하면 5번까지 다시 시도하고, 같은 작업이 두 번 돌아도 메일은 한 번만 갑니다(처리 표시 + Resend `Idempotency-Key`). 회수된 링크는 보내지 않습니다.
- **환경 변수:** `LINK_SECRET`(32자 이상), `PUBLIC_WEB_URL`(링크 앞부분, 끝에 `/` 없이), `MAIL_DRIVER`(`log` 개발 · `memory` 테스트 · `resend` 운영, `RESEND_API_KEY` · `MAIL_FROM` 필요), `WORKER_ENABLED`(워커를 API 프로세스에서 돌릴지).
- **직접 해 보기:** http://localhost:4000/docs 에서 승인된 판을 `send` → 응답의 `linkUrl` 끝 토큰으로 `GET /v1/public/links/{token}` → `accept`. 개발 환경에서는 메일 내용이 API 로그에 찍힙니다.

## 고객 화면 · PDF (4단계 b)

직원은 견적서 화면에서 발송 · 회수 · 재발송을 하고, 고객은 받은 링크를 휴대폰에서 열어 결정합니다. 고객이 승인하면 작업 큐가 승인 스냅샷으로 PDF를 만들고, 직원 화면과 고객 링크 양쪽에서 내려받을 수 있습니다.

<p>
  <img src="docs/screenshots/customer-link.png" alt="고객 링크 화면(휴대폰): 항목마다 금액이 보이고, 아래에 승인 · 수정 요청 · 거절 버튼" width="300">
</p>

![발송 직후의 직원 화면: 고객 링크와 복사 버튼, 회수 버튼](docs/screenshots/quote-sent.png)

| 경로 | 누가 | 하는 일 |
| --- | --- | --- |
| `/q/<토큰>` | 고객(로그인 없음) | 견적서 보기, 승인(한 번 더 확인) · 수정 요청(사유) · 거절(사유 선택). 새 버전 · 만료 · 거절 안내 |
| `/q/<토큰>/pdf` | 고객 | 승인한 견적서 PDF 내려받기 |
| `/quotes/:id` | 대표 · 팀장 | 고객에게 발송(이메일이 없으면 그 자리에서 입력하거나 링크만 발급) · 링크 복사 · 회수 · 재발송. 견적 담당에게는 버튼이 없습니다 |
| `/files/quotes/:id/:판` | 직원 | 계약확정된 판의 PDF 내려받기 |
| `GET /v1/quotes/:id/versions/:no/pdf` · `GET /v1/public/links/:token/pdf` | API | PDF 파일. 아직 만드는 중이면 409, 승인 전이면 404 |

- **PDF:** PDFKit으로 서버 메모리 안에서 만듭니다(브라우저를 띄우지 않아 무료 서버 512 MB에서도 동작). 한글은 Pretendard 글꼴(SIL OFL)을 넣되 쓰인 글자만 담아 한 장에 20 KB 안팎입니다. 항목이 많으면 표 머리를 페이지마다 다시 찍고 쪽 번호를 붙입니다. 테스트는 만든 PDF에서 글자를 다시 읽어 한글이 그대로 나오는지 확인합니다.
- **한 번만:** PDF 작업은 승인과 같은 트랜잭션에 아웃박스로 쓰고, 파일 위치가 판마다 정해져 있어 작업이 두 번 돌아도 파일은 하나입니다. 저장소가 잠시 꺼져 있어도 승인은 되고, 작업은 다시 시도됩니다(그동안 내려받기는 "만드는 중").
- **파일 저장소:** S3 호환 저장소에 둡니다(로컬 · CI는 SeaweedFS, 운영은 Cloudflare R2). 버킷은 공개하지 않고, 웹이 API에서 받아 그대로 전달합니다. 버킷 확인은 첫 저장 때 하므로 저장소가 꺼져 있어도 API는 시작됩니다.
- **링크 주소 보호:** `/q/*` 응답에는 `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`, `Cache-Control: no-store`를 붙여 링크가 다른 사이트로 새거나 검색에 잡히지 않게 합니다. 형식이 틀린 토큰은 API까지 가지 않습니다.
- **휴대폰:** 600px 이하에서는 항목을 한 줄씩(이름 · 금액, 아래에 규격 · 수량 × 단가) 보여 줘 금액이 화면 밖으로 밀리지 않습니다.
- **환경 변수:** `S3_ENDPOINT`(기본 `http://localhost:8333`), `S3_REGION`(기본 `auto`), `S3_BUCKET`(기본 `sitequote`), `S3_ACCESS_KEY_ID` · `S3_SECRET_ACCESS_KEY`(운영에서는 필수), `S3_TIMEOUT_MS`(요청 하나의 제한 시간, 기본 15초), `STORAGE_PREFIX`(테스트용 키 앞부분). 저장소가 응답 없이 멈춰도 제한 시간이 지나면 포기하고 다시 시도하며, 재시도를 다 쓴 작업도 30분 뒤 다시 큐에 넣습니다.

## 실시간 알림 (5단계)

견적이 누군가의 차례가 되면 그 사람에게 바로 알립니다. 직원 화면 상단의 종 아이콘에 안 읽은 개수가 뜨고, 누르면 최근 알림이 열립니다. 알림을 누르면 읽음 처리하고 그 견적서로 이동하며, 지금 보고 있는 견적서에 관한 알림이면 화면이 저절로 새로 고쳐집니다.

![알림 목록: 내부 승인, 고객의 수정 요청 · 승인 알림이 쌓여 있고 안 읽은 알림에 점이 표시됨](docs/screenshots/notifications.png)

| 사건 | 받는 사람 |
| --- | --- |
| 내부 승인 요청 | 대표 · 팀장 |
| 내부 승인 · 반려 | 작성자 |
| 고객 승인 · 수정 요청 · 거절 | 작성자 · 그 판을 승인한 사람 |
| 유효기간 3일 전 | 작성자 (고객 이메일이 없어도) |

자기가 한 일은 자기에게 알리지 않고, 한 사람이 여러 이유로 받아도 알림은 하나입니다.

| 경로 | 하는 일 |
| --- | --- |
| `GET /v1/notifications` | 내 알림, 최신순(커서 페이지) |
| `GET /v1/notifications/unread-count` | 안 읽은 개수 |
| `POST /v1/notifications/:id/read` · `POST /v1/notifications/read-all` | 읽음 표시(다른 사람 알림이면 404) |
| `POST /v1/realtime/tickets` | 소켓 접속용 1회용 입장권(30초) |

- **기록이 먼저:** 알림 행은 상태 변경과 같은 트랜잭션에 저장합니다. 동시에 두 명이 승인해 한 명이 409를 받으면 그쪽 알림도 남지 않습니다. 실시간 전송은 커밋 뒤에 하고, 전송이 실패해도 목록에는 남습니다.
- **토큰은 브라우저 밖에:** 로그인 토큰은 웹의 httpOnly 쿠키에만 있습니다. 웹 서버가 그 쿠키로 30초짜리 1회용 입장권을 받아 브라우저에 건네고, 브라우저는 입장권으로 API에 Socket.IO(WebSocket만)로 붙습니다. 서버에는 입장권의 해시만 Redis에 두고, 한 번 쓰면 지웁니다. 다시 접속할 때마다 새 입장권을 받습니다.
- **회사 격리:** 접속할 때 입장권의 사용자 · 회사를 DB로 다시 확인하고, 연결은 그 사람의 채널에만 들어갑니다. 웹 주소가 아닌 곳에서 온 연결은 거부합니다. 15분마다 연결을 닫아 다시 확인하므로, 회사에서 빠진 사람은 늦어도 그 안에 끊깁니다. 소켓에는 "이 견적서에 새 소식이 있다"만 실리고, 내용은 화면이 API로 다시 읽습니다.
- **Redis를 거치는 전송:** 알림을 만든 곳(요청 처리, 만료 처리 작업)은 Redis 채널에 알리고, 소켓을 가진 쪽이 받아 보냅니다. 작업 처리를 다른 프로세스로 떼어 내도 그대로 동작합니다. Redis가 꺼져 있어도 상태 변경과 알림 목록은 동작하고, 입장권만 503을 돌려줍니다.
- **무료 서버가 잠든 동안:** 실시간 전송은 멈추고, 깨어난 뒤 목록에서 보입니다. 브라우저는 다시 붙을 때 새 입장권을 받습니다.
- **잊힌 탭:** 탭이 5분 넘게 가려져 있으면 소켓을 닫고, 다시 보이면 이어서 개수를 맞춥니다. 열린 소켓이 무료 서버를 잠들지 못하게 하기 때문입니다.
- **환경 변수(웹):** `API_PUBLIC_URL` — 브라우저가 소켓으로 붙을 API 주소. 없으면 `API_URL`을 씁니다.

## 공정 관리 (6단계 a, API)

고객이 견적을 승인하면 그 판의 항목 공종명으로 공정이 만들어집니다. 같은 공종명(앞뒤 공백 무시)은 공정 하나로 묶이고, 항목 순서를 따릅니다. 직원은 공정마다 일정 · 상태 · 진행률 · 메모 · 사진을 기록하고, 고객은 같은 링크에서 진행 상황과 사진을 봅니다.

| 경로 | 누가 | 하는 일 |
| --- | --- | --- |
| `GET /v1/quotes/:id/progress` | 직원 | 승인된 판의 공정 · 전체 진행률(공정 진행률의 평균, 반올림) · 완료 시각 · 링크가 닫히는 날 |
| `POST /v1/quotes/:id/progress/steps` | 대표 · 팀장 | 공정 추가(맨 뒤) |
| `PUT /v1/quotes/:id/progress/order` | 대표 · 팀장 | 순서 변경. 그사이 공정이 바뀌었으면 409 |
| `PATCH /v1/progress/steps/:stepId` | 직원 | 일정(`YYYY-MM-DD`, 시작 ≤ 끝) · 상태 · 진행률 · 메모. 이름 변경은 대표 · 팀장만 |
| `DELETE /v1/progress/steps/:stepId` | 대표 · 팀장 | 공정 삭제(사진도 함께) |
| `POST /v1/progress/steps/:stepId/photos` | 직원 | 사진 올리기(`file`, JPEG · PNG · WebP, API 한도 10MB · 2,500만 화소, 공정당 30장) |
| `GET /v1/progress/photos/:photoId/:size` · `DELETE /v1/progress/photos/:photoId` | 직원 | 사진(`original` · `view` · `thumb`) · 삭제 |
| `GET /v1/public/links/:token/photos/:photoId/:size` | 고객 | 사진(`view` · `thumb`). 분당 300회 |

- **상태와 진행률:** `pending`이면 0, `done`이면 100으로 맞추고, 진행률은 `in_progress`일 때만 직접 넣습니다. 승인되지 않은 견적의 공정을 바꾸려 하면 409입니다.
- **사진:** 파일 이름이나 형식 표시는 믿지 않고 앞 바이트로 형식을 확인합니다(아니면 415, 10MB 초과는 413). 원본은 바로 저장하고, 큐가 똑바로 돌린 WebP(긴 변 1600px 보기용 · 400px 썸네일)를 만듭니다. 이때 위치 정보 같은 메타데이터는 모두 빠집니다. 읽을 수 없는 사진은 `failed`로 남고 다시 시도하지 않습니다. 사진을 지우면 행은 바로, 파일은 큐가 지웁니다.
- **고객에게 보이는 것:** 공정 이름 · 일정 · 상태 · 진행률 · 준비된 사진만. 메모는 고객 응답 어디에도 실리지 않습니다.
- **완료 메일:** 모든 공정이 처음 완료되는 순간, 고객 이메일이 있으면 한 번만 보냅니다(직원 둘이 동시에 마지막 공정을 끝내도 한 번). 다시 진행했다가 끝내도 또 보내지 않습니다.
- **링크 닫힘:** 마지막으로 모두 완료된 때로부터 90일이 지나면 고객 링크가 닫혀 404가 됩니다. 10분마다 도는 만료 점검이 닫고, 서버가 잠들어 있었다면 그 링크를 처음 여는 순간 닫습니다. 한 번 닫히면 공정을 다시 진행해도 열리지 않습니다. 직원 화면은 그대로 씁니다.

## 공정 관리 화면 (6단계 b)

계약확정된 견적서 화면 아래에 **공정** 영역이 생깁니다. 전체 진행률과 공정 카드가 보이고, 카드마다 일정 · 상태 · 진행률 · 메모를 기록하고 사진을 올립니다. 견적서 목록의 상태 칸에는 `계약확정 진행 45%`(모두 끝나면 `완료`)가 보입니다.

![직원 공정 화면: 전체 진행률, 공정별 상태 · 일정 · 진행률 · 사진, 열린 기록 폼](docs/screenshots/progress-staff.png)

<p>
  <img src="docs/screenshots/progress-customer.png" alt="고객 링크의 공사 진행(휴대폰): 전체 진행률과 공정별 상태 · 일정 · 진행률 · 사진" width="300">
</p>

- **누가 무엇을:** 일정 · 상태 · 진행률 · 메모 · 사진은 직원 누구나, 공정 추가 · 이름 변경 · 순서 변경 · 삭제는 대표 · 팀장만 합니다(버튼도 그 사람에게만 보이고, API도 같은 규칙으로 막습니다). 진행률은 진행 중일 때만 입력할 수 있고, 완료된 공정을 다시 진행 중으로 돌리면 폼의 진행률이 함께 저장됩니다.
- **사진 올리기:** Server Action은 요청 본문이 1MB로 제한되어, 브라우저가 `POST /files/progress/steps/:stepId/photos`(웹 서버의 경로)로 보내고 웹 서버가 그 본문을 그대로 흘려 API에 넘깁니다. 보내기 전에 브라우저가 사진을 똑바로 돌려 긴 변 2560px 이하 JPEG로 줄입니다(Vercel은 4.5MB가 넘는 본문을 받지 않습니다). 이때 위치 정보도 빠집니다. 줄여도 4MB가 넘으면 보내지 않고 알려 줍니다. 다른 사이트에서 온 요청(403)과 한도를 넘는 본문(413)은 API에 닿기 전에 막습니다. 거절 사유(형식 · 크기 · 30장)는 한국어로 보입니다.
- **사진 보기:** 직원은 `/files/progress/photos/:photoId/:size`, 고객은 `/q/:token/photos/:photoId/(view|thumb)`로 봅니다. 둘 다 PDF처럼 웹 서버가 API에서 받아 흘려 주므로 저장소는 공개되지 않습니다. 썸네일이 만들어지는 동안은 "처리 중", 읽을 수 없는 사진은 "처리 실패"로 보이고, 처리 중인 사진이 있으면 화면이 2초마다(최대 15번) 새로 고쳐집니다.
- **고객 화면:** 승인 안내 아래 "공사 진행"에 전체 진행률과 공정별 상태 · 일정 · 진행률 · 사진(누르면 큰 사진)이 보입니다. 메모는 보이지 않습니다. 모두 끝나면 "이 화면은 ○○까지 볼 수 있습니다"를 알리고, 닫힌 링크는 회수된 링크와 같은 안내("공사가 끝나고 열람 기간이 지났거나…")를 보여 줍니다.

## jayeon 연동 (7단계)

[jayeon-platform](https://github.com/xoxoworld/jayeon-platform)(건설사 홈페이지)에 남긴 견적문의가 이 서비스의 **견적 요청**으로 들어옵니다. 들어오면 그 회사 직원 모두에게 실시간 알림이 가고, 요청 목록과 상세에 `홈페이지 문의` 배지가 붙습니다. 거기서부터는 직원이 등록한 요청과 똑같이 견적서를 만들어 승인 · 발송합니다. 설계: [`docs/superpowers/specs/2026-12-18-stage7-jayeon-integration-design.md`](docs/superpowers/specs/2026-12-18-stage7-jayeon-integration-design.md)

```bash
curl -X POST https://<API>/v1/integrations/inquiries \
  -H "Authorization: Bearer sq_<연동 키>" \
  -H "Idempotency-Key: <jayeon 문의 id>" \
  -H "Content-Type: application/json" \
  -d '{"name":"홍길동","phone":"010-1234-5678","category":"주거","region":"경기 화성시","description":"30평 아파트 욕실 리모델링 상담"}'
```

| 응답 | 뜻 |
| --- | --- |
| 201 `{ id }` | 새로 만들었습니다. |
| 200 `{ id }` | 같은 `Idempotency-Key`로 이미 만든 요청입니다(본문은 비교하지 않음). 동시에 두 번 와도 하나만 생깁니다. |
| 400 | `Idempotency-Key`가 없거나 100자를 넘습니다. |
| 401 | 키가 없거나 틀렸거나 폐기되었습니다(셋을 구분하지 않음). |
| 413 | 본문이 10KB를 넘습니다. |
| 422 | 입력 규칙(이름 1~30자, 한국 전화번호, 공사 내용 10~2000자, 분야 · 지역 50자 이하)에 맞지 않습니다. |
| 429 | 키당 시간당 60회, 또는 데모 회사의 초기화 사이 100건을 넘었습니다(`Retry-After`는 다음 초기화까지). |

- **연동 키:** 대표가 **연동** 메뉴(`/settings/integrations`)에서 만들고 폐기합니다. 키는 만들 때 한 번만 보이고, DB에는 SHA-256 해시만 남습니다. 회사는 키로만 정해지고, 본문에 무엇이 있어도 바뀌지 않습니다. 공유 데모 계정은 키를 만들 수 없어서, 데모 회사의 키는 한 번 실행하는 스크립트로 만듭니다: `apps/api`에서 `npm run build` 뒤 `DATABASE_URL=<DB 주소> npm run integration-key -- --tenant <회사 id> --name "jayeon 홈페이지"`.
- **데모 회사는 받을 때 가립니다:** 이름은 `홍*동`, 전화번호는 `010****5678`(화면에는 `010-****-5678`), 이메일은 버리고, 공사 내용 안의 전화번호 · 이메일은 `[가림]`으로 바꾼 뒤 저장합니다. 원본이 어디에도 남지 않으므로 견적서 · PDF · 고객 화면으로 이어져도 실제 개인정보가 나가지 않고, 데모 방문자도 발송까지 해 볼 수 있습니다. 다른 회사는 받은 그대로 저장합니다.
- **보관:** 매일 04:00 초기화는 연동 요청과 그 견적을 지우지 않고, 만든 지 7일이 지난 것만 지웁니다. 남은 견적의 번호와 겹치지 않게 시드 견적 번호를 그 뒤로 매깁니다.
- **비어 온 분야 · 지역**은 `미지정`으로 저장합니다(jayeon 폼에서는 선택 항목).
- **jayeon 쪽(보내는 쪽):** 문의를 저장하고 방문자에게 먼저 답한 뒤(`after()`) 한 번 보냅니다. 실패하면 UptimeRobot이 5분마다 부르는 재시도 주소가 5분 · 15분 · 1시간 · 3시간 · 6시간 · 12시간 간격으로 다시 보내고(429는 `Retry-After`만큼, 400 · 401 · 403 · 413 · 422는 바로 실패), 관리자 문의 목록에 전달 상태가 보입니다. 자세한 내용은 [jayeon-platform README](https://github.com/xoxoworld/jayeon-platform#7단계-sitequote-연동).
- **실제 주소에서 잰 값(12-18):** 깨어 있을 때 0.7초 · 1.1초, 20분 쉬게 해 잠든 뒤에는 28.0초 만에 201. 두 경우 모두 방문자는 2초 안에 응답을 받았습니다.

## 배포 (8단계)

모두 무료 플랜입니다.

```mermaid
flowchart LR
  B[브라우저] -->|화면 · 버튼 · 사진| W["Vercel<br>Next.js (apps/web)"]
  W -->|서버 간 호출| A["Render<br>NestJS + 큐 워커 (apps/api)"]
  B -.->|알림 소켓, 1회용 입장권| A
  A --> P[(Neon Postgres)]
  A --> R[(Render Key Value<br>Redis)]
  A --> S[(Cloudflare R2<br>PDF · 사진)]
```

| 곳 | 설정 | 배포되는 때 |
| --- | --- | --- |
| Render | [`render.yaml`](render.yaml)(Blueprint). 빌드 마지막에 DB 마이그레이션 | `main`의 CI가 통과하면 |
| Vercel | 루트 폴더 `apps/web`, 환경 변수 `API_URL` · `API_PUBLIC_URL` · `WEB_PROXY_SECRET` · `DEMO_ENABLED` | `main`에 병합하면(PR은 미리보기) |

- **비밀값:** 저장소에 두지 않습니다. DB 주소 · R2 키 · `WEB_PROXY_SECRET`은 각 서비스 설정에 넣고, JWT · 링크 비밀은 Render가 만듭니다.
- **마이그레이션:** 무료 플랜에는 배포 직전에 실행하는 명령이 없어 빌드에서 돌립니다. 이전 코드가 아직 떠 있는 동안 적용되므로, 스키마는 이전 코드와도 맞게(추가 위주로) 바꿉니다.
- **데모 초기화:** 별도 예약 작업 없이 API가 켜질 때와 10분마다 확인해 스스로 합니다. 데이터 교체는 트랜잭션 하나라, 중간에 실패하면 이전 데이터가 그대로 남습니다.

### 배포하고 나서야 보인 문제

로컬과 CI를 모두 통과한 뒤, 실제 주소를 브라우저로 점검하다 찾은 것들입니다.

| 증상 | 원인 | 고친 방법 |
| --- | --- | --- |
| 데모 회사가 만들어지지 않고 로그에는 `UnknownError`뿐 | R2 키가 잘못 들어가 있었습니다. 그런데 파일을 올리기 전에 하던 버킷 확인(HEAD)은 응답 본문이 없어, 거절돼도 이유가 남지 않았습니다. | 바로 올리고, 거절됐을 때만 버킷을 확인합니다. 로그에 `Unauthorized`가 찍혀 키를 바꿨습니다. 버킷을 다룰 권한이 없는 토큰으로도 동작합니다. |
| 요청 제한이 걸리지 않음 | API 앞의 프록시를 1개로 보았는데 실제로는 3개라, 방문자가 아닌 프록시 주소로 세고 있었습니다. | `TRUST_PROXY_HOPS=3`. `X-Forwarded-For`를 매번 위조해도 정해진 횟수에서 429가 나오는 것을 확인했습니다. |
| 탭 두 개가 동시에 로그인을 갱신하면 로그아웃됨 | refresh 토큰은 한 번만 쓸 수 있어 동시 요청을 한 번으로 합치는데, 웹 서버 프로세스 안에서만 합쳤습니다. 서버가 여러 개면 두 번째 요청이 도난으로 처리됩니다. | 웹 서버가 보낸 갱신은 API가 합칩니다. 다른 곳에서 다시 쓰면 지금도 로그인을 끊습니다. 실제 주소에서 첫 시도에 로그아웃되던 것이, 고친 뒤에는 10번 중 10번 유지됐습니다. |
| 실시간 알림이 연결되지 않음 | 환경 변수에 붙여넣은 주소 앞의 공백 때문에 `wss://%20https/…`로 접속했습니다. | 주소의 앞뒤 공백을 지우고 읽습니다. |

**알고 있는 한계:** 동시 갱신을 합친 결과는 API 프로세스 메모리에 있습니다. API를 여러 대로 늘리면 Redis 같은 공유 저장소로 옮겨야 합니다.

## 계약금 결제 (9단계)

고객이 계약이 확정된 견적서의 **계약금(총액의 10%, 원 단위 내림)** 을 자기 링크에서 [Toss Payments](https://docs.tosspayments.com) 테스트 키로 결제합니다. 직원은 결제를 보고, 대표 · 팀장은 전액 또는 일부를 환불합니다. 설계: [`docs/superpowers/specs/2026-12-19-stage9-deposit-payment-design.md`](docs/superpowers/specs/2026-12-19-stage9-deposit-payment-design.md)

```mermaid
sequenceDiagram
  participant C as 고객 /q/토큰
  participant W as 웹
  participant A as API
  participant T as Toss
  C->>W: 계약금 결제하기
  W->>A: 주문 만들기 (금액은 서버가 계산)
  C->>T: 결제창에서 카드 인증
  T->>C: 성공 주소로 이동 (paymentKey, orderId, amount)
  C->>W: /payment/success
  W->>A: 승인 요청 (저장된 금액과 대조)
  A->>T: 결제 승인 (Idempotency-Key = orderId:paymentKey)
  A-->>C: 결제 완료 + 직원 알림
  T-->>A: 웹훅 (상태가 바뀌면)
```

| 상태 | 고객 화면 | 뜻 |
| --- | --- | --- |
| `unpaid` | 결제 대기 | 아직 결제 전(결제창을 닫아도 여기) |
| `processing` | 결제 확인 중 | 승인 요청을 보냈지만 결과를 아직 모릅니다. |
| `paid` | 결제 완료 | 승인됨. 영수증 링크가 보입니다. |
| `partially_refunded` | 일부 환불 | 환불한 금액이 계약금보다 적습니다. |
| `refunded` | 환불 완료 | 전액 환불. 같은 판은 다시 결제할 수 없습니다. |

- **결제가 확정되는 세 길.** 어느 길이든 결과는 같고, 몇 번 와도 한 번만 반영됩니다.
  1. **성공 주소:** 고객이 돌아오면 웹 서버가 승인을 요청합니다. 새로고침이나 두 번째 탭은 같은 결과를 보여 줍니다.
  2. **웹훅:** Toss가 `PAYMENT_STATUS_CHANGED`를 보냅니다. 본문은 힌트로만 쓰고, Toss에 다시 물어 본 결과로만 상태를 바꿉니다(위조된 웹훅은 아무것도 바꾸지 못합니다). Toss 조회가 실패하면(시간 초과, 5xx, 429, 우리 키 거절) 503으로 답해 Toss가 웹훅을 다시 보내게 하고, 위조되었거나 모르는 결제면 200으로 답합니다.
  3. **5분마다 점검:** 승인 결과를 못 받은 주문(`confirming` 2분 초과)을 Toss에 조회해 맞춥니다. 서버가 잠든 사이 웹훅을 놓쳐도 여기서 따라잡습니다.
- **환불 규칙.** 대표 · 팀장만 합니다(데모 회사 포함). 금액은 남은 금액 이하(넘으면 422 `REFUND_TOO_LARGE`), 사유는 1~200자입니다. 환불 창을 열 때 만든 `Idempotency-Key`를 함께 보내므로 두 번 눌러도 한 번만 환불됩니다. 한 결제에 처리 중인 환불은 하나뿐이라 동시에 요청하면 하나는 409 `REFUND_IN_PROGRESS`입니다. 같은 키로 금액이나 사유를 바꿔 보내면 422 `IDEMPOTENCY_KEY_MISMATCH`입니다. 결과를 모르는 환불은 점검이 같은 키로 다시 요청해 맞추고, 하루가 지나도 모르면 다시 보내지 않고 실패(`REFUND_UNRESOLVED`)로 둔 뒤 Toss에 실제로 취소된 금액을 기록합니다.
- **Toss에서 직접 취소한 것**도 점검과 웹훅이 찾아 환불 내역에 `Toss에서 직접 취소`로 기록합니다.
- **같은 판을 두 번 결제한 경우:** 늦게 확정된 쪽을 `중복 결제 자동 환불`로 전액 환불합니다.
- **테스트 키만:** 비밀 키와 클라이언트 키가 둘 다 있고 `test_`로 시작할 때만 결제가 켜집니다. 아니면 결제 화면과 API가 꺼집니다(경로는 404, 웹훅은 아무 일도 하지 않고 200). 실수로 라이브 키를 넣어도 실제 결제는 되지 않습니다.
- **키가 거절될 때:** Toss가 우리 시크릿 키를 거절하면(`UNAUTHORIZED_KEY`, `INVALID_API_KEY`, `INCORRECT_BASIC_AUTH_FORMAT`, `API_KEY_ACCESS_DENIED` — 마지막은 개발자센터의 키 허용 IP에 서버가 없을 때) 고객 결제가 거절된 것으로 보지 않습니다. 주문은 `결제 확인 중`으로 남아 고치기 전까지 고객이 새로 결제할 수 없고, 환불은 처리 중으로 남으며, 로그에 `Toss refused our secret key`가 error로 찍힙니다. 키나 허용 IP를 고치면 5분 점검이 Toss에 조회해 정리합니다. 승인되지 않은 주문은 닫혀 고객이 다시 결제할 수 있고, 처리 중인 환불은 같은 `Idempotency-Key`로 다시 요청됩니다. 하루 안에 못 고치면 환불은 위 규칙대로 `REFUND_UNRESOLVED`로 끝나므로 직원이 다시 환불해야 합니다.
- **알림:** 결제되면 견적 작성자와 승인자에게 `계약금이 결제되었습니다 · 고객 이름`, 환불되면 환불한 사람을 뺀 두 사람에게 `계약금이 환불되었습니다 · 고객 이름`이 갑니다.
- **테스트:** 단위 · 통합 테스트와 e2e는 [`apps/api/test/fake-toss.mjs`](apps/api/test/fake-toss.mjs)(Toss를 흉내 내는 작은 서버)로 돌립니다. Playwright가 이 서버를 같이 띄우고 `TOSS_API_URL`로 API를 연결하므로 키도 네트워크도 필요 없습니다.

### 켜는 방법 (직접 해야 하는 일)

1. [Toss 개발자센터](https://developers.tosspayments.com)에 가입해 **테스트** 클라이언트 키(`test_ck_…`)와 시크릿 키(`test_sk_…`)를 확인합니다.
2. 이 단계를 먼저 키 없이 배포합니다. 배포가 끝난 뒤 키를 넣는 것은 따로 합니다(배포가 겹치는 동안 옛 서버가 새 알림 종류를 읽지 않게 하려는 순서입니다).
3. Render의 `sitequote-api` 환경 변수에 `TOSS_CLIENT_KEY`, `TOSS_SECRET_KEY`를 넣습니다. 웹(Vercel)에는 새 값이 필요 없습니다(API가 클라이언트 키를 내려 줍니다).
4. 개발자센터 웹훅 설정에 주소 `https://sitequote-api.onrender.com/v1/webhooks/toss`, 이벤트 `PAYMENT_STATUS_CHANGED`를 등록합니다. 웹훅은 웹을 거치지 않고 API로 바로 옵니다.
5. 로컬에서 쓰려면 `.env`의 `TOSS_CLIENT_KEY` · `TOSS_SECRET_KEY` 주석을 풀고 테스트 키를 넣습니다. 웹훅은 로컬 주소로 올 수 없으니 성공 주소와 5분 점검이 그 몫을 합니다.

## 기성 청구 (10단계)

공사가 진행된 만큼 공사비를 회차별로 청구합니다(기성금). 청구 계산과 저장은 따로 만든 Spring Boot 서비스 [**sitequote-billing**](https://github.com/xoxoworld/sitequote-billing)이 맡고, sitequote API는 HMAC 서명으로 그 서비스를 부릅니다. sitequote는 청구를 따로 저장하지 않습니다(원본은 billing DB 하나). 설계: [`docs/superpowers/specs/2026-12-21-stage10-progress-billing-design.md`](docs/superpowers/specs/2026-12-21-stage10-progress-billing-design.md)

![직원 화면의 기성 청구: 계약 총액 · 누적 기성 · 입금 요약, 2회차의 공종별 내역과 입금 확인 · 취소 버튼, 입금 완료된 1회차](docs/screenshots/billing-staff.png)

```mermaid
sequenceDiagram
  participant W as 직원 화면
  participant A as sitequote API
  participant B as billing (Spring Boot)
  W->>A: 기성 청구 만들기 (Idempotency-Key)
  A->>A: 판 · 공정 금액 · 진행률 · 받은 계약금 읽기
  A->>B: POST /internal/v1/claims (HMAC 서명, 같은 키)
  B->>B: 판 잠금 → 회차 · 금액 계산 → 저장
  B-->>A: 회차
  A-->>W: 회차 (감사 기록)
```

- **금액 규칙.** 공정마다 승인할 때의 공종 금액을 저장하고(`progress_steps.contract_amount`), 이번 회차 공급가액 = Σ(공종 금액 × 진행률) − 앞선 회차 합입니다. 부가세 10%를 더하고, 받은 계약금은 회차 금액에 비례해 나눠 차감합니다. 모든 공정이 100%인 마지막 회차는 남은 부가세 · 계약금을 정확히 맞춥니다. 그래서 회차를 어떻게 나눠도 합계가 계약 총액과 같습니다.
- **금액이 있는 공정은 지울 수 없습니다**(409). 이름 바꾸기 · 순서 바꾸기는 됩니다. 직원이 나중에 추가한 공정은 0원이라 지울 수 있습니다.
- **역할.** 모든 직원이 보고, 대표 · 팀장만 만들기 · 입금 확인 · 취소를 합니다. 취소는 가장 최근 회차만, 사유 1~200자입니다. 버튼은 API가 허용한 동작(`allowedActions`)만 보입니다.
- **두 번 눌러도 한 회차.** 확인 창을 열 때 만든 `Idempotency-Key`를 billing까지 그대로 보냅니다.
- **billing이 잠들어 있을 때.** 무료 서버라 첫 요청이 늦습니다. 조회는 5초, 쓰기는 25초까지 기다리고, 넘으면 "청구 서비스를 깨우는 중입니다"를 보여 줍니다. 견적서 · 고객 링크의 나머지 화면은 그대로입니다.
- **고객 링크**에는 회차 · 청구액 · 입금 대기/완료와 공종 내역만 보입니다. 취소된 회차와 취소 사유는 보이지 않습니다.
- **데모 초기화**는 지운 판 목록을 billing에 보내 그 청구도 지웁니다. billing이 응답하지 않으면 목록을 남겨 두고 10분마다 다시 보냅니다.
- **요청 ID.** billing 호출마다 `X-Request-Id`를 만들어 보내고 sitequote 로그에도 남겨, 두 서비스 로그를 한 요청으로 이어 볼 수 있습니다.
- **테스트:** [`apps/api/test/fake-billing.mjs`](apps/api/test/fake-billing.mjs)가 billing의 서명 검사와 금액 규칙을 흉내 냅니다. 통합 테스트와 Playwright가 이 서버로 돕니다.

<p>
  <img src="docs/screenshots/billing-customer.png" alt="고객 링크의 기성 청구(휴대폰): 회차별 청구액과 입금 대기 · 입금 완료, 펼친 2회차의 공종 내역" width="300">
</p>

### 켜는 방법 (직접 해야 하는 일)

1. billing 서비스를 배포합니다(저장소 README 참고). 운영 주소: `https://sitequote-billing.onrender.com`
2. Render의 `sitequote-api` 환경 변수에 `BILLING_URL`(끝에 `/` 없이)과 `BILLING_HMAC_SECRET`(billing에 넣은 것과 같은 32자 이상 값)을 넣습니다. 둘 중 하나라도 없으면 청구 기능은 꺼집니다(경로 404, 화면에서 칸이 사라짐).
3. 로컬에서 쓰려면 billing을 띄우고 `.env`의 `BILLING_URL` · `BILLING_HMAC_SECRET` 주석을 풉니다.

## 계약 변경 (11단계)

공사 중에 설계가 바뀌거나 공사가 추가 · 축소되면, 승인된 계약 위에 **증감 내역서(변경 견적)** 를 쌓습니다. 견적서와 같은 순서(작성 → 내부 승인 → 고객 승인)를 거치고, 고객이 승인해야 계약 금액이 바뀝니다. 설계: [`docs/superpowers/specs/2026-12-22-stage11-contract-changes-design.md`](docs/superpowers/specs/2026-12-22-stage11-contract-changes-design.md)

![직원 화면의 변경 견적 작성: 공종마다 + 또는 − 금액을 적으면 공급가액 · 부가세 · 총액 증감과 변경 후 총액이 바로 계산됩니다](docs/screenshots/change-editor.png)

```mermaid
sequenceDiagram
  participant S as 직원 화면
  participant A as sitequote API
  participant C as 고객 링크
  participant B as billing (Spring Boot)
  S->>A: 변경 견적 저장 · 승인 요청 · 내부 승인
  S->>A: 고객에게 발송
  A->>B: 청구한 회차 조회 (이미 청구한 금액보다 줄지 않는지)
  A-->>C: 받은 견적서 링크에 변경 카드
  C->>A: 승인
  A->>A: 한 트랜잭션: 공정 금액 · 계약 총액 · 계약 차수 + 1
  S->>A: 다음 기성 청구 만들기
  A->>B: POST /internal/v1/claims (새 금액과 차수)
  B->>B: 차수가 더 높으면 계약 금액을 갱신하고 회차 계산
```

- **부가세는 다시 계산합니다.** 줄마다 부가세를 더하지 않고, 바뀐 계약 공급가액 전체의 10%(원 미만 버림)로 계산해 이전 값과의 차이를 증감으로 보여 줍니다. 작성 화면과 서버가 같은 함수(`changeTotals`)를 씁니다.
- **줄일 수 있는 한도.** 공종 금액은 이미 청구한 금액보다, 계약 총액은 받은 계약금보다 작아질 수 없습니다. 발송할 때 billing의 회차를 읽어 확인하므로 billing이 잠들어 있으면 발송은 잠시 뒤 다시 해야 합니다.
- **공종 누적 기성은 줄지 않습니다.** 금액이 줄어든 공종은 다음 회차에서 0원이고, 공사가 더 진행돼 이미 청구한 금액을 넘으면 다시 청구됩니다.
- **막다른 상태가 없습니다.** 보내기 전의 변경은 버릴 수 있고, 보낸 변경은 회수할 수 있습니다. 고객이 검토하는 동안에는 공정 이름을 바꿀 수 없습니다(변경의 줄은 이름으로 공정을 찾습니다).
- **차수로 두 서비스를 맞춥니다.** 변경이 승인될 때마다 계약 차수가 1 오르고, 다음 청구가 새 금액과 차수를 함께 보냅니다. billing은 더 높은 차수만 받아들여 늦게 도착한 옛 요청이 금액을 되돌리지 못합니다. 변경을 알리는 별도 호출은 없습니다.
- **고객이 검토하는 동안 새 청구를 막습니다.** 청구를 만드는 중이면 발송이, 고객이 검토 중이면 청구가 409로 거절됩니다.
- **두 번 눌러도 한 번만 반영합니다.** 발송 뒤 계약이 달라졌다면 승인은 409이고 아무것도 바뀌지 않습니다. 보고 있는 사이 회수된 변경을 승인하면, 반영하지 못했다고 알려 줍니다.
- **진행 중인 공정**의 금액이 바뀌면 직원 화면에 "금액이 바뀌었습니다. 진행률을 확인해 주세요"가 뜨고, 진행률을 저장하면 사라집니다.
- **고객 링크**에는 작성자 · 내부 승인 · 반려 사유가 보이지 않습니다.

<p>
  <img src="docs/screenshots/change-customer.png" alt="고객 링크의 변경 확인 카드(휴대폰): 바뀌는 공종과 증감, 변경 후 총액, 변경 승인 · 거절 버튼" width="300">
</p>

**배포 순서:** 차수를 아는 billing을 먼저 배포한 뒤 sitequote를 배포합니다.
