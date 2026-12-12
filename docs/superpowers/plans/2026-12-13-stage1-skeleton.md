# sitequote 1단계: 뼈대 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 모노레포 · Docker Compose · NestJS API(설정 검증, Postgres/Redis 상태 확인, OpenAPI) · Next.js 화면(API 상태 표시) · CI까지, 이후 단계가 기능만 얹으면 되는 뼈대를 만든다.

**Architecture:** npm workspaces 모노레포(`apps/api`, `apps/web`, `packages/shared`). API는 NestJS 12 ESM 프로젝트이고, 앱 설정(접두사 · 검증 파이프 · OpenAPI)을 `configureApp()` 한 곳에 모아 `main.ts`와 테스트가 같은 앱을 쓴다. 개발 · 테스트 인프라(Postgres · Redis · MinIO)는 Docker Compose로 띄운다.

**Tech Stack:** Node 24, npm workspaces, NestJS 12 (ESM, Vitest), @nestjs/config, @nestjs/swagger, @nestjs/terminus, Prisma 7 (`prisma-client` 생성기 + `@prisma/adapter-pg`), ioredis, zod, Next.js 16, Docker Compose, GitHub Actions

**Spec:** `docs/superpowers/specs/2026-12-13-sitequote-design.md` (이 계획은 8장 "단계"의 1단계)

## Global Constraints

- 커밋 메시지 · PR 본문에 Claude 표기(Co-Authored-By, Generated with) 금지
- Node 24, 패키지 매니저 npm(workspaces). pnpm · yarn 쓰지 않음
- API 포트 4000, 화면 포트 3000. 모든 API 경로는 `/v1` 아래(`/v1/health/live`), 문서는 `/docs`(UI) · `/docs-json`(OpenAPI JSON)
- 개발 DB: Postgres 17, `localhost:5432`, DB `sitequote` / 테스트 DB `sitequote_test`, 사용자 `sitequote` / 비밀번호 `sitequote`
- Redis 7: `localhost:6379`. MinIO: API `localhost:9000`, 콘솔 `9001`, 계정 `sitequote` / `sitequote-dev-secret`
- 비밀값은 `.env`(git 제외)에만. 저장소에는 `.env.example`만
- jayeon-platform의 로컬 Supabase 컨테이너(54321~54324)와 포트가 겹치지 않아야 함
- TypeScript · 테스트 러너 버전은 `nest new` · `create-next-app`이 생성한 값을 유지(직접 올리지 않음)

## Review Focus

1. Redis나 Postgres가 꺼진 채 API를 띄울 때 → 프로세스는 뜨고 `/v1/health/live`는 200, `/v1/health/ready`는 503과 어느 쪽이 죽었는지 (Task 3 테스트)
2. 필수 환경 변수가 없거나 형식이 틀릴 때 → 시작 시 변수 이름을 담은 오류로 즉시 종료, 기본값으로 조용히 뜨지 않음 (Task 2 테스트)
3. 없는 경로 요청 → HTML이 아닌 JSON 404 (Task 4 테스트)
4. 화면에서 API가 꺼져 있을 때 → 페이지가 깨지지 않고 "API에 연결할 수 없음" 표시 (Task 5 테스트)
5. DB가 응답하지 않고 매달릴 때 → ready 확인이 1초 안에 down으로 끝남, 요청이 무한 대기하지 않음 (Task 3 테스트)

---

### Task 1: 모노레포 루트 + Docker Compose

**Files:**
- Create: `package.json`, `.gitignore`, `.nvmrc`, `.env.example`, `docker-compose.yml`, `docker/postgres/init.sql`, `README.md`

**Interfaces:**
- Produces: 루트 스크립트 `infra:up`(`docker compose up -d --wait`), `infra:down`, `dev:api`, `dev:web`, `lint`, `typecheck`, `test:unit`, `test:int`, `build` (각각 `--workspaces --if-present`로 하위 패키지의 같은 이름 스크립트 실행; `dev:*`는 `-w`로 한 앱만)
- Produces: `.env.example` 키 — `DATABASE_URL=postgresql://sitequote:sitequote@localhost:5432/sitequote`, `DATABASE_URL_TEST=postgresql://sitequote:sitequote@localhost:5432/sitequote_test`, `REDIS_URL=redis://localhost:6379`, `PORT=4000`, `NEXT_PUBLIC_API_URL=http://localhost:4000`

- [ ] **Step 1: 루트 `package.json`** — `"private": true`, `"workspaces": ["apps/*", "packages/*"]`, `"engines": { "node": ">=24" }`, 위 스크립트. `.nvmrc`는 `24`.
- [ ] **Step 2: `.gitignore`** — `node_modules`, `dist`, `.next`, `.env`, `.env.*` (단 `!.env.example`), `coverage`, `*.tsbuildinfo`, `apps/api/src/generated`, `test-results`, `playwright-report`
- [ ] **Step 3: `docker-compose.yml`** — 서비스 `postgres`(`postgres:17-alpine`), `redis`(`redis:7-alpine`), `minio`(`minio/minio`, `server /data --console-address :9001`). Global Constraints의 포트 · 계정. 각 서비스에 healthcheck(`pg_isready -U sitequote`, `redis-cli ping`, `mc ready local` 또는 `curl -f http://localhost:9000/minio/health/live`). 이름 붙은 볼륨으로 데이터 유지. `docker/postgres/init.sql`을 `/docker-entrypoint-initdb.d/`에 마운트.
- [ ] **Step 4: `docker/postgres/init.sql`** — `CREATE DATABASE sitequote_test OWNER sitequote;`
- [ ] **Step 5: 확인**

Run: `npm run infra:up && docker compose ps`
Expected: 세 서비스 모두 `healthy`. `docker compose exec postgres psql -U sitequote -lqt` 출력에 `sitequote_test` 포함.

- [ ] **Step 6: `README.md`** — 한 단락 소개(설계 문서 링크), 로컬 실행 순서(`cp .env.example .env` → `npm install` → `npm run infra:up` → `npm run dev:api` / `dev:web`). Docker Desktop을 먼저 켜야 한다는 한 줄.
- [ ] **Step 7: 커밋** — `chore: Add the monorepo root and local infrastructure`

### Task 2: API 프로젝트 + 환경 변수 검증

**Files:**
- Create: `apps/api/` (`npx @nestjs/cli@12 new api --directory apps/api --package-manager npm --skip-git`로 생성, ESM 선택)
- Create: `apps/api/src/config/env.ts`
- Test: `apps/api/src/config/env.test.ts`

**Interfaces:**
- Produces: `parseEnv(raw: Record<string, string | undefined>): Env` — `Env = { NODE_ENV: 'development' | 'test' | 'production'; PORT: number; DATABASE_URL: string; REDIS_URL: string }`
- Produces: `ConfigModule.forRoot({ isGlobal: true, validate: parseEnv })`가 `AppModule`에 등록됨. 다른 모듈은 `ConfigService<Env, true>`로 읽는다.

- [ ] **Step 1: 생성** — 위 명령으로 생성. 생성된 `package.json`의 이름을 `@sitequote/api`로, 스크립트에 `typecheck`(`tsc --noEmit`), `test:unit`, `test:int`를 맞춘다(Vitest 프로젝트 또는 파일 패턴: 단위 `src/**/*.test.ts`, 통합 `test/**/*.int.test.ts`). 생성된 예제 컨트롤러 · 서비스 · 테스트는 지운다. 생성기가 만든 `.git`이 있으면 지운다.
- [ ] **Step 2: 실패하는 테스트** — `env.test.ts`

```ts
it('parses a valid env and coerces PORT', () => {
  expect(parseEnv({ DATABASE_URL: 'postgresql://u:p@h:5432/d', REDIS_URL: 'redis://h:6379', PORT: '4000' }))
    .toEqual({ NODE_ENV: 'development', PORT: 4000, DATABASE_URL: 'postgresql://u:p@h:5432/d', REDIS_URL: 'redis://h:6379' });
});
it('defaults PORT to 4000', () => { expect(parseEnv(valid({ PORT: undefined })).PORT).toBe(4000); });
it('names the missing variable', () => {
  expect(() => parseEnv(valid({ DATABASE_URL: undefined }))).toThrow(/DATABASE_URL/);
});
it('rejects a non-postgres DATABASE_URL', () => {
  expect(() => parseEnv(valid({ DATABASE_URL: 'mysql://x' }))).toThrow(/DATABASE_URL/);
});
it('rejects a non-redis REDIS_URL', () => {
  expect(() => parseEnv(valid({ REDIS_URL: 'http://x' }))).toThrow(/REDIS_URL/);
});
```
(`valid(overrides)`는 테스트 안의 헬퍼: 올바른 값에 덮어쓰기)

- [ ] **Step 3: 실패 확인** — Run: `npm run test:unit -w apps/api` → FAIL (`parseEnv` 없음)
- [ ] **Step 4: `parseEnv` 구현** — zod 스키마. 실패 시 모든 문제 필드 이름을 담은 `Error`를 던진다. `@nestjs/config`, `zod` 설치. `AppModule`에 `ConfigModule.forRoot` 등록(`envFilePath`는 저장소 루트의 `.env`).
- [ ] **Step 5: 통과 확인** — 같은 명령 → PASS. `npm run typecheck -w apps/api` → 오류 없음
- [ ] **Step 6: 커밋** — `feat(api): Scaffold the NestJS app and validate env on boot`

### Task 3: DB · Redis 연결 + 상태 확인

**Files:**
- Create: `apps/api/prisma.config.ts`, `apps/api/prisma/schema.prisma`, `apps/api/src/prisma/prisma.service.ts`, `apps/api/src/prisma/prisma.module.ts`, `apps/api/src/redis/redis.module.ts`, `apps/api/src/health/health.controller.ts`, `apps/api/src/health/redis.health.ts`, `apps/api/src/health/health.module.ts`, `apps/api/src/app.setup.ts`
- Test: `apps/api/test/health.int.test.ts`

**Interfaces:**
- Consumes: `Env` (Task 2)
- Produces: `PrismaService extends PrismaClient` (전역 모듈, `onModuleInit`에서 연결하지 않는다 — 첫 쿼리 때 연결해 DB가 꺼져 있어도 앱이 뜨게)
- Produces: 주입 토큰 `REDIS = Symbol('REDIS')` → ioredis 인스턴스(`lazyConnect: true`, `maxRetriesPerRequest: 1`, 연결 실패로 프로세스가 죽지 않게 `error` 이벤트 처리)
- Produces: `configureApp(app: INestApplication): void` — `setGlobalPrefix('v1')`, 전역 `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`, `enableShutdownHooks()`. (Task 4에서 OpenAPI를 여기에 추가)
- Produces: `GET /v1/health/live` → 200 `{ status: 'ok', ... }`; `GET /v1/health/ready` → 둘 다 up이면 200, 아니면 503이고 `details`에 `database` · `redis` 각각 `up`/`down`. 각 확인은 1초 제한.

- [ ] **Step 1: Prisma 설정** — `prisma@7`, `@prisma/client@7`, `@prisma/adapter-pg@7`, `pg`, `dotenv` 설치. `schema.prisma`: `datasource db { provider = "postgresql" }`, 생성기 `provider = "prisma-client"`, `output = "../src/generated/prisma"`, `moduleFormat = "esm"`, `importFileExtension = "js"`(Nest ESM의 `tsc` 빌드와 맞추려고). 모델은 아직 없음. `prisma.config.ts`는 `schema` · `migrations.path`(`prisma/migrations`) · `datasource.url = env('DATABASE_URL')`, 루트 `.env`를 읽는다. `package.json`에 `postinstall: prisma generate`, `db:migrate: prisma migrate dev`.
- [ ] **Step 2: 실패하는 테스트** — `health.int.test.ts` (실제 Compose의 Postgres · Redis 사용; 앱은 `Test.createTestingModule({ imports: [AppModule] })` + `configureApp` + supertest)

```ts
it('live is 200 even when dependencies are down', ...)          // REDIS_URL=redis://localhost:6390 로 앱 생성
it('ready is 200 with database and redis up', async () => {
  const res = await request(app.getHttpServer()).get('/v1/health/ready').expect(200);
  expect(res.body.details).toMatchObject({ database: { status: 'up' }, redis: { status: 'up' } });
});
it('ready is 503 and names redis when redis is unreachable', async () => {
  // REDIS_URL=redis://localhost:6390 (닫힌 포트)
  const res = await request(app.getHttpServer()).get('/v1/health/ready').expect(503);
  expect(res.body.details.redis.status).toBe('down');
  expect(res.body.details.database.status).toBe('up');
});
it('ready is 503 within 1.5s when the database does not answer', async () => {
  // DATABASE_URL 의 호스트를 응답 없는 주소(10.255.255.1)로
  const started = Date.now();
  const res = await request(app.getHttpServer()).get('/v1/health/ready').expect(503);
  expect(res.body.details.database.status).toBe('down');
  expect(Date.now() - started).toBeLessThan(1500);
});
```

- [ ] **Step 3: 실패 확인** — Run: `npm run test:int -w apps/api` → FAIL (404)
- [ ] **Step 4: 구현** — `PrismaService`(어댑터 `new PrismaPg({ connectionString })`), `RedisModule`(전역, `REDIS` 제공, 종료 시 `quit`), `RedisHealthIndicator.isHealthy(key)`(`HealthIndicatorService.check(key)` + `PING`), `HealthController`(`@nestjs/terminus`의 `PrismaHealthIndicator.pingCheck('database', prisma)`와 Redis 확인. 각각 1초 제한 — terminus 옵션이 없으면 `HealthIndicatorService`의 `withTimeout('1s')`나 Promise 경쟁으로), `configureApp`. `main.ts`는 `configureApp(app)` 후 `ConfigService`의 `PORT`로 listen.
- [ ] **Step 5: 통과 확인** — `npm run infra:up` 상태에서 같은 명령 → PASS. 수동: `npm run dev:api` 후 `curl -i localhost:4000/v1/health/ready` → 200
- [ ] **Step 6: 커밋** — `feat(api): Add Postgres and Redis connections with health checks`

### Task 4: OpenAPI 문서 + JSON 오류 응답

**Files:**
- Modify: `apps/api/src/app.setup.ts`
- Test: `apps/api/test/openapi.int.test.ts`

**Interfaces:**
- Consumes: `configureApp` (Task 3)
- Produces: `GET /docs`(Swagger UI), `GET /docs-json`(OpenAPI JSON, 제목 `sitequote API`, 버전 `0.1.0`). 이후 단계의 DTO는 `@nestjs/swagger` CLI 플러그인으로 자동 문서화되므로 `nest-cli.json`에 플러그인을 켠다.

- [ ] **Step 1: 실패하는 테스트**

```ts
it('serves an OpenAPI 3 document listing the health routes', async () => {
  const res = await request(app.getHttpServer()).get('/docs-json').expect(200);
  expect(res.body.openapi).toMatch(/^3\./);
  expect(res.body.info).toMatchObject({ title: 'sitequote API', version: '0.1.0' });
  expect(Object.keys(res.body.paths)).toEqual(expect.arrayContaining(['/v1/health/live', '/v1/health/ready']));
});
it('answers unknown routes with JSON 404', async () => {
  const res = await request(app.getHttpServer()).get('/v1/nope').expect(404);
  expect(res.headers['content-type']).toMatch(/application\/json/);
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm run test:int -w apps/api` → 첫 테스트 FAIL (404)
- [ ] **Step 3: 구현** — `configureApp`에 `DocumentBuilder().setTitle('sitequote API').setVersion('0.1.0').addBearerAuth().build()`, `SwaggerModule.setup('docs', app, factory, { jsonDocumentUrl: 'docs-json' })`. 문서 경로는 `v1` 접두사 밖이다(`useGlobalPrefix` 쓰지 않음). `nest-cli.json`의 `compilerOptions.plugins`에 `@nestjs/swagger`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(api): Serve OpenAPI docs at /docs`

### Task 5: 공용 패키지 + 화면(API 상태)

**Files:**
- Create: `packages/shared/package.json`, `packages/shared/src/index.ts`, `packages/shared/src/health.ts`, `packages/shared/tsconfig.json`
- Create: `apps/web/` (`npx create-next-app@16 apps/web --ts --eslint --app --src-dir --no-tailwind --import-alias "@/*" --use-npm --skip-install`)
- Create: `apps/web/src/lib/apiHealth.ts`, `apps/web/src/app/page.tsx`
- Test: `apps/web/src/lib/apiHealth.test.ts`

**Interfaces:**
- Produces (`@sitequote/shared`): `type DependencyStatus = 'up' | 'down'`; `type ApiReadiness = { ok: boolean; database: DependencyStatus | 'unknown'; redis: DependencyStatus | 'unknown' }`; `const API_PREFIX = '/v1'`. 패키지는 빌드 없이 TS 소스를 내보낸다(`exports` → `./src/index.ts`). 화면은 Next의 `transpilePackages`로, API는 TS 경로로 소비.
- Produces (web): `fetchApiReadiness(baseUrl: string, fetchImpl?: typeof fetch): Promise<ApiReadiness>` — `${baseUrl}${API_PREFIX}/health/ready`를 2초 제한으로 호출. 200/503 모두 본문의 `details`로 채우고, 네트워크 오류 · 시간 초과 · JSON 아님이면 `{ ok: false, database: 'unknown', redis: 'unknown' }`.

- [ ] **Step 1: 공용 패키지** — 이름 `@sitequote/shared`, 위 타입 · 상수.
- [ ] **Step 2: 화면 생성** — 위 명령. 이름 `@sitequote/web`, `next.config.ts`에 `transpilePackages: ['@sitequote/shared']`, 의존성 `"@sitequote/shared": "*"`. Vitest 추가(`test:unit`), `typecheck` 스크립트.
- [ ] **Step 3: 실패하는 테스트**

```ts
it('reads up/down from a 200 response', async () => {
  const f = fakeFetch(200, { details: { database: { status: 'up' }, redis: { status: 'up' } } });
  expect(await fetchApiReadiness('http://api', f)).toEqual({ ok: true, database: 'up', redis: 'up' });
});
it('reads which dependency is down from a 503', async () => {
  const f = fakeFetch(503, { details: { database: { status: 'up' }, redis: { status: 'down' } } });
  expect(await fetchApiReadiness('http://api', f)).toEqual({ ok: false, database: 'up', redis: 'down' });
});
it('returns unknown when the API is unreachable', async () => {
  const f = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
  expect(await fetchApiReadiness('http://api', f)).toEqual({ ok: false, database: 'unknown', redis: 'unknown' });
});
it('calls the v1 ready route', async () => { /* f 가 받은 URL === 'http://api/v1/health/ready' */ });
```

- [ ] **Step 4: 실패 확인** — Run: `npm run test:unit -w apps/web` → FAIL
- [ ] **Step 5: 구현** — `fetchApiReadiness`; `page.tsx`는 동적 렌더링 서버 컴포넌트로 `NEXT_PUBLIC_API_URL`에 대해 호출해 "sitequote" 제목과 API · DB · Redis 상태 세 줄을 보여준다. `ok: false`이고 모두 `unknown`이면 "API에 연결할 수 없습니다"를 보여준다. 생성된 예제 스타일 · 이미지는 지운다.
- [ ] **Step 6: 통과 확인** — 같은 명령 → PASS. `npm run build -w apps/web` 성공. 수동: API를 끈 채 `npm run dev:web` → 페이지에 "API에 연결할 수 없습니다", API를 켜면 세 줄 모두 up
- [ ] **Step 7: 커밋** — `feat: Add the shared package and a web page that shows API status`

### Task 6: CI

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: 루트 스크립트(Task 1), 각 앱의 `lint` · `typecheck` · `test:unit` · `test:int` · `build`

- [ ] **Step 1: 워크플로** — `push`(main) · `pull_request`. 잡 `check`: `actions/setup-node`(Node 24, npm 캐시) → `npm ci` → `npm run lint` → `npm run typecheck` → `npm run test:unit` → `npm run build`. 잡 `integration`: 서비스 컨테이너 `postgres:17-alpine`(Global Constraints 계정, DB `sitequote`) · `redis:7-alpine`, 헬스체크 옵션 포함 → `npm ci` → `npm run test:int`. `.env` 대신 잡 `env`에 `DATABASE_URL` · `REDIS_URL`.
- [ ] **Step 2: 로컬에서 같은 순서 확인** — Run: `npm ci && npm run lint && npm run typecheck && npm run test:unit && npm run build && npm run test:int` → 모두 성공
- [ ] **Step 3: 커밋** — `ci: Run lint, typecheck, unit, integration and build`
- [ ] **Step 4: 원격 확인** — GitHub 저장소를 만들고 push하는 것은 사용자 확인 후. push 뒤 Actions에서 두 잡이 모두 통과하는지 확인한다.
