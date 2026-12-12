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
