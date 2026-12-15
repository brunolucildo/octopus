import { MissingProviderKeyError, RunTimeoutError } from './errors.js';
import { redactKnownSecrets } from './guardrails/secret-patterns.js';

const MAX_ERROR_LENGTH = 300;

/**
 * Remove chaves e tokens de um texto antes de ele ser gravado ou devolvido. Mantém os marcadores `sk-***`,
 * `Bearer ***` e `***` (valores explícitos); os formatos e valores do servidor acrescentados pela spec 0014
 * saem como `[REDIGIDO]`.
 */
export function redactSecrets(text: string, secrets: Array<string | undefined> = []): string {
  let result = text
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***');

  for (const secret of secrets) {
    if (secret !== undefined && secret.length >= 8) result = result.split(secret).join('***');
  }
  return redactKnownSecrets(result);
}

/** O texto traz algum segredo (formato conhecido ou valor do servidor)? */
export function containsSecret(text: string): boolean {
  return redactSecrets(text) !== text;
}

/** Texto legível em pt-BR para um run que falhou: sem stack, sem chave, com tamanho limitado. */
export function describeRunFailure(error: unknown): string {
  if (error instanceof RunTimeoutError || error instanceof MissingProviderKeyError) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim() !== '') {
    const message = redactSecrets(error.message.trim());
    const clipped = message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH)}…` : message;
    return `Falha ao executar o agente: ${clipped}`;
  }
  return 'Falha inesperada ao executar o agente.';
}
