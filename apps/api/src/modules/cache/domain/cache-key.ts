import { createHash } from 'node:crypto';
import { CACHE_KEY_FORMAT_VERSION, type CacheNamespace } from './cache-constants.js';

/** Reduz um valor a JSON puro com as chaves dos objetos em ordem: mesma entrada lógica, mesma representação. */
function toCanonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => (item === undefined ? null : toCanonical(item)));
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries.map(([key, item]) => [key, toCanonical(item)]));
  }
  return value;
}

export function canonicalize(value: unknown): string {
  return JSON.stringify(toCanonical(value));
}

/**
 * Chave do cache: SHA-256 (hex) da representação canônica do namespace, da época, da versão do formato e da
 * entrada. Só o hash é guardado; o conteúdo da entrada (prompt, pergunta) nunca vai para o cache.
 */
export function buildCacheKey(params: { namespace: CacheNamespace; epoch: number; input: unknown }): string {
  const payload = canonicalize({
    v: CACHE_KEY_FORMAT_VERSION,
    namespace: params.namespace,
    epoch: params.epoch,
    input: params.input,
  });
  return createHash('sha256').update(payload).digest('hex');
}

/** Pergunta da busca: espaços e quebras repetidos viram um espaço e as pontas são aparadas (sensível a maiúsculas). */
export function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, ' ');
}
