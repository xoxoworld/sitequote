import { API_PREFIX } from '@sitequote/shared';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './config/env.js';
import { RealtimeIoAdapter } from './realtime/realtime-adapter.js';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/** Shared by main.ts and tests, so tests run the same app as production. */
export function configureApp(app: INestApplication): void {
  const hops = app
    .get(ConfigService<Env, true>)
    .get('TRUST_PROXY_HOPS', { infer: true });
  // Exactly this many hops, never `true`: otherwise X-Forwarded-For could be spoofed.
  if (hops > 0) app.getHttpAdapter().getInstance().set('trust proxy', hops);
  app.setGlobalPrefix(API_PREFIX.slice(1));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
  // Notification sockets: WebSocket only, from the web app's origin only.
  const webOrigin = new URL(
    app.get(ConfigService<Env, true>).get('PUBLIC_WEB_URL', { infer: true }),
  ).origin;
  app.useWebSocketAdapter(new RealtimeIoAdapter(app, webOrigin));

  // Docs live outside the v1 prefix: /docs (UI) and /docs-json (OpenAPI document).
  const config = new DocumentBuilder()
    .setTitle('sitequote API')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup(
    'docs',
    app,
    () => SwaggerModule.createDocument(app, config),
    {
      jsonDocumentUrl: 'docs-json',
    },
  );
}
