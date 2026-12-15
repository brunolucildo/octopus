import type { CacheNamespace } from '../domain/cache-constants.js';
import type { CacheLogger } from './cache-logger.js';
import type { LayerGuard } from './layer-guard.js';
import type { EpochStore } from './ports/epoch-store.js';

export type InvalidationOutcome = 'persisted' | 'memory_only' | 'pending';

/**
 * Época de cada namespace: fonte durável no Postgres, espelhada na memória do processo (instância única).
 * A leitura nunca passa pelo Redis. Sem a época (Postgres fora na inicialização) o namespace opera sem cache.
 */
export class EpochRegistry {
  private readonly epochs = new Map<CacheNamespace, number>();
  /** Invalidação que não pôde ser gravada enquanto a época ainda era desconhecida. */
  private readonly pending = new Set<CacheNamespace>();
  private readonly loading = new Map<CacheNamespace, Promise<number | null>>();

  constructor(
    private readonly store: EpochStore,
    private readonly guard: LayerGuard,
    private readonly logger: CacheLogger,
  ) {}

  /** Época atual, ou `null` se ainda não dá para saber (o chamador segue sem cache). */
  async current(namespace: CacheNamespace): Promise<number | null> {
    const known = this.epochs.get(namespace);
    if (known !== undefined) return known;

    const inFlight = this.loading.get(namespace);
    if (inFlight) return inFlight;

    const task = this.load(namespace).finally(() => this.loading.delete(namespace));
    this.loading.set(namespace, task);
    return task;
  }

  /**
   * Incrementa a época. Se o Postgres falha, avança só a memória e deixa o resíduo limitado pelo TTL.
   * Devolve onde ficou registrado; `pending` = época ainda desconhecida e Postgres fora (só vale na próxima leitura).
   */
  async invalidate(namespace: CacheNamespace): Promise<InvalidationOutcome> {
    const minimum = (this.epochs.get(namespace) ?? 0) + 1;
    const result = await this.guard.run('epoch.increment', () => this.store.increment(namespace, minimum));
    if (result.ok) {
      this.epochs.set(namespace, result.value);
      this.pending.delete(namespace);
      this.logger.log({ event: 'cache.invalidated', namespace });
      return 'persisted';
    }

    this.logger.warn({ event: 'cache.invalidate_failed', namespace });
    if (this.epochs.has(namespace)) {
      this.epochs.set(namespace, minimum);
      return 'memory_only';
    }
    this.pending.add(namespace);
    return 'pending';
  }

  private async load(namespace: CacheNamespace): Promise<number | null> {
    const loaded = await this.guard.run('epoch.load', () => this.store.load(namespace));
    if (!loaded.ok) return null;

    let epoch = loaded.value ?? 0;
    if (this.pending.has(namespace)) {
      const bumped = await this.guard.run('epoch.increment', () => this.store.increment(namespace, epoch + 1));
      if (!bumped.ok) return null;
      epoch = bumped.value;
      this.pending.delete(namespace);
    }
    this.epochs.set(namespace, epoch);
    return epoch;
  }
}
