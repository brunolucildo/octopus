import type { CacheNamespace } from '../../domain/cache-constants.js';

export type CacheLayerName = 'l1' | 'l2';

export type CacheStored = {
  /** Valor como foi gravado (JSON), ainda não validado. */
  value: unknown;
  /** Tempo restante da entrada; `null` quando a camada não informa (o Redis do L1). */
  remainingSeconds: number | null;
};

export type CacheEntryMeta = {
  /** Agente dono da entrada (namespace `llm`): permite apagar o L2 dele junto com o agente. */
  ownerAgentId: string | null;
};

/** Uma camada do cache (L1 Redis ou L2 Postgres). Nunca devolve entrada expirada. */
export interface CacheLayer {
  get(namespace: CacheNamespace, keyHash: string): Promise<CacheStored | null>;
  set(
    namespace: CacheNamespace,
    keyHash: string,
    value: unknown,
    ttlSeconds: number,
    meta: CacheEntryMeta,
  ): Promise<void>;
  /** Remove até `limit` entradas expiradas; só o L2 precisa (o Redis expira sozinho). */
  purgeExpired?(limit: number): Promise<number>;
}

export const CACHE_L1 = Symbol('CACHE_L1');
export const CACHE_L2 = Symbol('CACHE_L2');
