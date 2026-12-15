/**
 * Formatos de segredo reconhecidos (spec 0014, R25/R30). Os dois primeiros (`sk-…` e `Bearer …`) ficam em
 * `redactSecrets` com os marcadores antigos; os demais são redigidos como `[REDIGIDO]`.
 */
export const REDACTED_MARKER = '[REDIGIDO]';

const SHAPES: readonly RegExp[] = [
  // Chave de API da Tavily.
  /\btvly-[A-Za-z0-9_-]{8,}/g,
  // JWT (três partes base64url, a primeira começando por `eyJ`).
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  // Chave privada PEM, inteira ou cortada no fim do texto.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  // Connection string com usuário e senha (`postgres://u:senha@host/db`).
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@[^\s]+/gi,
  // Chaves de nuvem e de serviços comuns.
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
  /\bpcsk_[A-Za-z0-9_-]{16,}/g,
];

/** Variáveis do servidor cujos valores nunca podem aparecer numa resposta (R30). */
export const SENSITIVE_ENV_VARIABLES = [
  'OPENAI_API_KEY',
  'TAVILY_API_KEY',
  'REDIS_URL',
  'DATABASE_URL',
  'PINECONE_API_KEY',
  'OBSERVE_APP_SECRET',
] as const;

const MIN_SECRET_LENGTH = 8;

/**
 * Valores reais das variáveis sensíveis do processo. Lê `process.env` a cada chamada de propósito: a chave pode
 * mudar entre testes e o detector precisa enxergar o valor vigente, sem copiá-lo para outro lugar.
 */
export function serverSecretValues(env: Readonly<Record<string, string | undefined>> = process.env): string[] {
  return SENSITIVE_ENV_VARIABLES.flatMap((name) => {
    const value = env[name]?.trim();
    return value !== undefined && value.length >= MIN_SECRET_LENGTH ? [value] : [];
  });
}

/** Troca por `[REDIGIDO]` os valores do servidor e os formatos de segredo acima. */
export function redactKnownSecrets(text: string): string {
  let result = text;
  for (const value of serverSecretValues()) result = result.split(value).join(REDACTED_MARKER);
  for (const shape of SHAPES) result = result.replace(shape, REDACTED_MARKER);
  return result;
}
