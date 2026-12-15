import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { RAG_TEXT_BODY_MAX_BYTES } from './modules/rag/domain/limits.js';

/**
 * Configuração da aplicação compartilhada por `main.ts` e pelos testes e2e: validação e limite do corpo JSON.
 * O limite padrão do Express (100 kB) recusaria texto colado legítimo em `POST /rag/sources/text`
 * (até `RAG_TEXT_MAX_CHARS` caracteres); o Nest só permite ajustá-lo para a aplicação inteira.
 */
export function configureApp(app: NestExpressApplication): void {
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useBodyParser('json', { limit: RAG_TEXT_BODY_MAX_BYTES });
}
