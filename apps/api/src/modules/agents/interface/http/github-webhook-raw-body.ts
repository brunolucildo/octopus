import type { IncomingMessage, ServerResponse } from 'node:http';
import { WEBHOOK_MAX_BODY_BYTES } from '../../domain/github/webhook.js';

export const GITHUB_WEBHOOK_PATH = '/webhooks/github';

export type RawBodyRequest = IncomingMessage & { rawBody?: Buffer; body?: unknown; method?: string };

/**
 * Lê o corpo **inteiro e bruto** do webhook do GitHub antes do parser JSON do Nest. A assinatura HMAC cobre os
 * bytes exatos enviados, então o corpo já interpretado não serve. O parser JSON (body-parser) pula requisições cujo
 * fluxo já foi consumido, e as demais rotas seguem como antes, sem guardar uma segunda cópia do corpo.
 * Acima de 1 MiB responde `413` sem ler o resto (spec 0015, R14).
 */
export function captureGithubWebhookBody(request: RawBodyRequest, response: ServerResponse, next: (error?: unknown) => void): void {
  if (request.method !== 'POST') {
    next();
    return;
  }

  const chunks: Buffer[] = [];
  let size = 0;
  let rejected = false;

  request.on('data', (chunk: Buffer) => {
    if (rejected) return;
    size += chunk.length;
    if (size > WEBHOOK_MAX_BODY_BYTES) {
      rejected = true;
      chunks.length = 0;
      response.statusCode = 413;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.setHeader('Connection', 'close');
      response.end(JSON.stringify({ statusCode: 413, message: 'Corpo grande demais.' }));
      response.once('finish', () => request.destroy());
      return;
    }
    chunks.push(chunk);
  });
  request.on('end', () => {
    if (rejected) return;
    request.rawBody = Buffer.concat(chunks);
    request.body = {};
    next();
  });
  request.on('error', (error) => {
    if (!rejected) next(error);
  });
}
