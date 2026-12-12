import { type INestApplication, ValidationPipe } from '@nestjs/common';

/** Shared by main.ts and tests, so tests run the same app as production. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
}
