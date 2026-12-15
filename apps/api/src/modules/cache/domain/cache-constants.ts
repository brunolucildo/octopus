/** Partições lógicas do cache (spec 0012): cada uma tem TTL e invalidação próprios. */
export const CACHE_NAMESPACES = ['llm', 'knowledge'] as const;
export type CacheNamespace = (typeof CACHE_NAMESPACES)[number];

/** Tempo limite de uma operação no Redis (L1) e no Postgres (L2): o cache nunca atrasa o run além disso. */
export const CACHE_L1_OP_TIMEOUT_MS = 200;
export const CACHE_L2_OP_TIMEOUT_MS = 500;

/** Falhas ou timeouts consecutivos que "abrem" uma camada, e por quanto tempo ela fica ignorada. */
export const CACHE_CIRCUIT_FAILURES = 3;
export const CACHE_CIRCUIT_COOLDOWN_MS = 30_000;

/** Tamanho máximo do valor serializado; acima disso não se grava (não é erro). */
export const CACHE_ENTRY_MAX_BYTES = 65_536;

/** Expurgo oportunista de linhas expiradas do L2. */
export const CACHE_PURGE_INTERVAL_MS = 600_000;
export const CACHE_PURGE_BATCH = 500;

/** Versão do formato da chave: mudá-la invalida o cache inteiro. */
export const CACHE_KEY_FORMAT_VERSION = 1;

export function isCacheNamespace(value: string): value is CacheNamespace {
  return (CACHE_NAMESPACES as readonly string[]).includes(value);
}
