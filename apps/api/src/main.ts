import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureApp, configureDocs } from './app.config.js';
import { AppModule, ObserveInstrument } from './app.module.js';
import { parseCorsOrigins } from './modules/shared/cors-origins.js';
import { applyServerTimeouts } from './server-timeouts.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
  });

  configureApp(app);

  // Origens liberadas para o browser (apps/app em dev), com credenciais: a sessão vai em cookie `HttpOnly`.
  app.enableCors({ origin: parseCorsOrigins(process.env), credentials: true });
  configureDocs(app);

  const server = await app.listen(process.env.PORT ?? 3002);
  applyServerTimeouts(server);
}
await bootstrap();
