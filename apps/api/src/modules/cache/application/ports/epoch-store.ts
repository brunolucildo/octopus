import type { CacheNamespace } from '../../domain/cache-constants.js';

/** Fonte durável da época de cada namespace (Postgres). */
export interface EpochStore {
  /** Época gravada, ou `null` se o namespace nunca foi invalidado. */
  load(namespace: CacheNamespace): Promise<number | null>;
  /** Incrementa de forma atômica e devolve a nova época, que nunca é menor que `atLeast`. */
  increment(namespace: CacheNamespace, atLeast: number): Promise<number>;
}

export const EPOCH_STORE = Symbol('EPOCH_STORE');
