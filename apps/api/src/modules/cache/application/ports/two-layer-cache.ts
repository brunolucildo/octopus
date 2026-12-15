import type { CacheNamespace } from '../../domain/cache-constants.js';

/** De onde veio o valor: L1, L2, do provedor (calculado agora) ou de uma chamada simultânea compartilhada. */
export type CacheSource = 'l1' | 'l2' | 'origin' | 'shared';

export type CacheRequest<T> = {
  namespace: CacheNamespace;
  /** Tudo o que influencia o resultado; vira a chave (hash) e nunca é gravado. */
  input: unknown;
  /** Agente dono da entrada (namespace `llm`). */
  ownerAgentId?: string;
  signal?: AbortSignal;
  /** Confere o formato do valor lido; `null` = inválido (conta como miss). */
  validate: (stored: unknown) => T | null;
  /** Calcula o valor no provedor (só roda em miss). */
  compute: () => Promise<T>;
  /** Quando devolve `false`, o valor calculado é entregue mas não é gravado em nenhuma camada (ex.: traz segredo). */
  shouldStore?: (value: T) => boolean;
};

export type CacheResult<T> = { value: T; source: CacheSource };

/**
 * Cache de duas camadas (L1 Redis, L2 Postgres). Nunca lança por falha de cache: o erro de `compute`
 * segue para quem chamou, sem ser gravado.
 */
export interface TwoLayerCache {
  getOrCompute<T>(request: CacheRequest<T>): Promise<CacheResult<T>>;
}

/** Invalidar um namespace torna inalcançáveis as entradas anteriores (incrementa a época). Nunca lança. */
export interface CacheInvalidator {
  invalidate(namespace: CacheNamespace): Promise<void>;
}

/** Limpeza pedida pelo operador (R18): mesmo mecanismo da invalidação, mas informa se foi registrada. */
export interface CacheClearer {
  /** `false` quando nenhuma camada pôde registrar a limpeza (Postgres fora e época ainda desconhecida). */
  clear(namespace: CacheNamespace): Promise<boolean>;
}

export const TWO_LAYER_CACHE = Symbol('TWO_LAYER_CACHE');
export const CACHE_INVALIDATOR = Symbol('CACHE_INVALIDATOR');
export const CACHE_CLEARER = Symbol('CACHE_CLEARER');
