import type { CacheEntryMeta, CacheLayer, CacheStored } from '../../src/modules/cache/application/ports/cache-layer.js';
import type { EpochStore } from '../../src/modules/cache/application/ports/epoch-store.js';
import type { CacheNamespace } from '../../src/modules/cache/domain/cache-constants.js';

type Entry = { value: string; expiresAt: number; ownerAgentId: string | null };

/** Camada de cache em memória (L1 ou L2 nos testes): respeita TTL pelo relógio injetado e simula falhas. */
export class InMemoryCacheLayer implements CacheLayer {
  readonly entries = new Map<string, Entry>();
  readonly calls = { get: 0, set: 0, purge: 0 };
  /** Faz toda operação lançar este erro (camada fora do ar). */
  failWith: Error | null = null;
  /** Faz toda operação nunca terminar (camada lenta, até o tempo limite). */
  hang = false;
  /** Como o Redis, não informa o tempo restante; o L2 informa. */
  constructor(
    private readonly now: () => number,
    private readonly reportsRemaining: boolean,
    private readonly supportsPurge = false,
  ) {
    if (supportsPurge) this.purgeExpired = (limit: number) => this.purge(limit);
  }

  purgeExpired?: (limit: number) => Promise<number>;

  private keyOf(namespace: CacheNamespace, keyHash: string): string {
    return `${namespace}:${keyHash}`;
  }

  private async gate(): Promise<void> {
    if (this.hang) await new Promise<never>(() => undefined);
    if (this.failWith) throw this.failWith;
  }

  async get(namespace: CacheNamespace, keyHash: string): Promise<CacheStored | null> {
    this.calls.get += 1;
    await this.gate();
    const entry = this.entries.get(this.keyOf(namespace, keyHash));
    if (!entry || entry.expiresAt <= this.now()) return null;
    return {
      value: JSON.parse(entry.value) as unknown,
      remainingSeconds: this.reportsRemaining ? (entry.expiresAt - this.now()) / 1000 : null,
    };
  }

  async set(namespace: CacheNamespace, keyHash: string, value: unknown, ttlSeconds: number, meta: CacheEntryMeta) {
    this.calls.set += 1;
    await this.gate();
    this.entries.set(this.keyOf(namespace, keyHash), {
      value: JSON.stringify(value),
      expiresAt: this.now() + ttlSeconds * 1000,
      ownerAgentId: meta.ownerAgentId,
    });
  }

  private async purge(limit: number): Promise<number> {
    this.calls.purge += 1;
    await this.gate();
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (removed >= limit) break;
      if (entry.expiresAt <= this.now()) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /** Apaga as entradas de um agente, como a cascata do Postgres faz ao remover o agente. */
  removeAgent(agentId: string): void {
    for (const [key, entry] of this.entries) if (entry.ownerAgentId === agentId) this.entries.delete(key);
  }
}

/** Época em memória no lugar da tabela `cache_epochs`. */
export class InMemoryEpochStore implements EpochStore {
  readonly epochs = new Map<CacheNamespace, number>();
  failWith: Error | null = null;

  async load(namespace: CacheNamespace): Promise<number | null> {
    if (this.failWith) throw this.failWith;
    return this.epochs.get(namespace) ?? null;
  }

  async increment(namespace: CacheNamespace, atLeast: number): Promise<number> {
    if (this.failWith) throw this.failWith;
    const next = Math.max((this.epochs.get(namespace) ?? 0) + 1, atLeast);
    this.epochs.set(namespace, next);
    return next;
  }
}
