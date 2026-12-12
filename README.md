# sitequote

여러 시공사가 함께 쓰는 건설 견적 · 공정 관리 B2B SaaS입니다. 견적 요청 → 내부 승인 → 고객 링크 승인 → 계약 → 공정 관리 흐름을 서버(NestJS)가 강제합니다. 설계: [`docs/superpowers/specs/2026-12-13-sitequote-design.md`](docs/superpowers/specs/2026-12-13-sitequote-design.md)

## 로컬 실행

Docker Desktop을 먼저 켜 두세요(자동으로 켜지지 않습니다).

```bash
cp .env.example .env
npm install
npm run infra:up      # Postgres 17 · Redis 7 · S3 호환 저장소(SeaweedFS)
npm run dev:api       # http://localhost:4000 (문서: /docs)
npm run dev:web       # http://localhost:3000
```
