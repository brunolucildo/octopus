import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { protectDocs } from './modules/auth/interface/http/docs-auth.middleware.js';
import { captureGithubWebhookBody, GITHUB_WEBHOOK_PATH } from './modules/agents/interface/http/github-webhook-raw-body.js';
import { RAG_TEXT_BODY_MAX_BYTES } from './modules/rag/domain/limits.js';

/**
 * Configuração da aplicação compartilhada por `main.ts` e pelos testes e2e: validação e limite do corpo JSON.
 * O limite padrão do Express (100 kB) recusaria texto colado legítimo em `POST /rag/sources/text`
 * (até `RAG_TEXT_MAX_CHARS` caracteres); o Nest só permite ajustá-lo para a aplicação inteira.
 */
export function configureApp(app: NestExpressApplication): void {
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  // O webhook do GitHub precisa do corpo bruto para conferir a assinatura: vem antes do parser JSON.
  app.use(GITHUB_WEBHOOK_PATH, captureGithubWebhookBody);
  app.useBodyParser('json', { limit: RAG_TEXT_BODY_MAX_BYTES });
  // WebSocket da telemetria dos runs (spec 0018) na mesma porta do HTTP, com `ws` (ADR 0022).
  app.useWebSocketAdapter(new WsAdapter(app));
}

/** Swagger em `/docs`, atrás da mesma sessão das demais rotas (spec 0014, R4). */
export function configureDocs(app: NestExpressApplication): void {
  protectDocs(app);
  const config = new DocumentBuilder()
    .setTitle('Octopus API')
    .setDescription('API para gerenciamento de agentes')
    .setVersion('1.0.0')
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
}
