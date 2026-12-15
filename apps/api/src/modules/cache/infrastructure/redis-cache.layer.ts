import type { CacheNamespace } from '../domain/cache-constants.js';
import type { CacheLayer, CacheStored } from '../application/ports/cache-layer.js';

/** O mínimo que o L1 usa do cliente de Redis: a biblioteca real fica isolada na fábrica da conexão. */
export interface RedisClientLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
}

/** L1: Redis. Chave `cache:<namespace>:<hash>`; só o valor (resposta) em JSON e o TTL. */
export class RedisCacheLayer implements CacheLayer {
  constructor(private readonly client: RedisClientLike) {}

  async get(namespace: CacheNamespace, keyHash: string): Promise<CacheStored | null> {
    const raw = await this.client.get(this.keyOf(namespace, keyHash));
    if (raw === null) return null;
    try {
      return { value: JSON.parse(raw) as unknown, remainingSeconds: null };
    } catch {
      // Valor corrompido no Redis: conta como miss e será regravado.
      return null;
    }
  }

  async set(namespace: CacheNamespace, keyHash: string, value: unknown, ttlSeconds: number): Promise<void> {
    await this.client.set(this.keyOf(namespace, keyHash), JSON.stringify(value), 'EX', ttlSeconds);
  }

  private keyOf(namespace: CacheNamespace, keyHash: string): string {
    return `cache:${namespace}:${keyHash}`;
  }
}

/** L1 inerte, usado com o cache desligado (nenhuma conexão é aberta). */
export class NullCacheLayer implements CacheLayer {
  async get(): Promise<CacheStored | null> {
    return null;
  }

  async set(): Promise<void> {}
}
