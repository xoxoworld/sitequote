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
- **로그인 방식:** 토큰은 브라우저 JavaScript가 읽을 수 없는 httpOnly 쿠키(`sq_access` 15분, `sq_refresh` 14일)에만 둡니다. 액세스 토큰이 1분 안에 만료되면 Next.js 프록시가 요청을 처리하기 전에 갱신합니다.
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
| `POST /v1/progress/steps/:stepId/photos` | 직원 | 사진 올리기(`file`, JPEG · PNG · WebP, 10MB까지, 공정당 30장) |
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
- **사진 올리기:** Server Action은 요청 본문이 1MB로 제한되어, 브라우저가 `POST /files/progress/steps/:stepId/photos`(웹 서버의 경로)로 보내고 웹 서버가 그 본문을 그대로 흘려 API에 넘깁니다. 다른 사이트에서 온 요청(403)과 10MB를 넘는 본문(413)은 API에 닿기 전에 막습니다. `proxy.ts`가 요청 본문을 기본 10MB까지만 받아 두기 때문에 `experimental.proxyClientMaxBodySize`를 `11mb`로 올렸습니다. 거절 사유(형식 · 크기 · 30장)는 한국어로 보입니다.
- **사진 보기:** 직원은 `/files/progress/photos/:photoId/:size`, 고객은 `/q/:token/photos/:photoId/(view|thumb)`로 봅니다. 둘 다 PDF처럼 웹 서버가 API에서 받아 흘려 주므로 저장소는 공개되지 않습니다. 썸네일이 만들어지는 동안은 "처리 중", 읽을 수 없는 사진은 "처리 실패"로 보이고, 처리 중인 사진이 있으면 화면이 2초마다(최대 15번) 새로 고쳐집니다.
- **고객 화면:** 승인 안내 아래 "공사 진행"에 전체 진행률과 공정별 상태 · 일정 · 진행률 · 사진(누르면 큰 사진)이 보입니다. 메모는 보이지 않습니다. 모두 끝나면 "이 화면은 ○○까지 볼 수 있습니다"를 알리고, 닫힌 링크는 회수된 링크와 같은 안내("공사가 끝나고 열람 기간이 지났거나…")를 보여 줍니다.
