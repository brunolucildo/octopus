import type { Server } from 'node:http';
import { loadRunLimits } from './modules/agents/domain/run-limits.js';

/** Folga entre o tempo ativo do run e o tempo que a requisição HTTP pode ficar aberta (spec 0014, R24). */
export const REQUEST_TIMEOUT_MARGIN_MS = 60_000;
export const HEADERS_TIMEOUT_MS = 30_000;

/**
 * Define os timeouts do servidor Node de forma explícita, sem depender do padrão da versão. Um run manual
 * mantém a requisição aberta até terminar (tempo ativo + até dois juízes de 20 s + gravação), então `requestTimeout` fica
 * acima de `RUN_TIMEOUT_MS`; qualquer proxy na frente da API deve ter timeout ainda maior (documentado).
 */
export function applyServerTimeouts(server: Server, env: Readonly<Record<string, string | undefined>> = process.env): void {
  const { timeoutMs } = loadRunLimits(env);
  server.requestTimeout = timeoutMs + REQUEST_TIMEOUT_MARGIN_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
}
