import {
  CACHE_CIRCUIT_COOLDOWN_MS,
  CACHE_CIRCUIT_FAILURES,
  CACHE_ENTRY_MAX_BYTES,
  CACHE_L1_OP_TIMEOUT_MS,
  CACHE_L2_OP_TIMEOUT_MS,
  CACHE_PURGE_BATCH,
  CACHE_PURGE_INTERVAL_MS,
  type CacheNamespace,
} from '../domain/cache-constants.js';
import { isNamespaceActive, type CacheConfig, type NamespaceTtl } from '../domain/cache-config.js';
import { buildCacheKey } from '../domain/cache-key.js';
import { CircuitBreaker } from '../domain/circuit-breaker.js';
import { SingleFlight } from '../domain/single-flight.js';
import type { CacheLogger } from './cache-logger.js';
import { EpochRegistry } from './epoch-registry.js';
import { LayerGuard } from './layer-guard.js';
import type { CacheLayer, CacheLayerName } from './ports/cache-layer.js';
import type { EpochStore } from './ports/epoch-store.js';
import type {
  CacheClearer,
  CacheInvalidator,
  CacheRequest,
  CacheResult,
  TwoLayerCache,
} from './ports/two-layer-cache.js';

type Hit<T> = { value: T; layer: CacheLayerName };

export type TwoLayerCacheDeps = {
  config: CacheConfig;
  l1: CacheLayer;
  l2: CacheLayer;
  l1Guard: LayerGuard;
  l2Guard: LayerGuard;
  epochs: EpochRegistry;
  logger: CacheLogger;
  now: () => number;
};

/**
 * Leitura L1 → L2 (promovendo ao L1), miss no provedor e gravação nas duas camadas. Falha, lentidão ou abort
 * de uma camada nunca falha o run (spec 0012). Só a chave (hash) e a resposta são guardadas, nunca o prompt.
 */
export class TwoLayerCacheService implements TwoLayerCache, CacheInvalidator, CacheClearer {
  private readonly flights = new SingleFlight<unknown>();
  private lastPurgeAt: number | null = null;

  constructor(private readonly deps: TwoLayerCacheDeps) {}

  async getOrCompute<T>(request: CacheRequest<T>): Promise<CacheResult<T>> {
    const { namespace, signal } = request;
    const { config, epochs } = this.deps;
    if (!isNamespaceActive(config, namespace)) return this.fromOrigin(request);

    // A época é lida no início: um resultado calculado antes de uma invalidação é gravado na época antiga.
    const epoch = await epochs.current(namespace);
    if (epoch === null) return this.fromOrigin(request);

    const started = this.deps.now();
    const keyHash = buildCacheKey({ namespace, epoch, input: request.input });
    const ttl = config.ttl[namespace];

    const hit = await this.read(request, keyHash, ttl);
    if (hit) {
      this.deps.logger.log({
        event: 'cache.hit',
        namespace,
        layer: hit.layer,
        durationMs: this.deps.now() - started,
      });
      return { value: hit.value, source: hit.layer };
    }
    this.deps.logger.log({ event: 'cache.miss', namespace, durationMs: this.deps.now() - started });
    if (signal?.aborted) return this.fromOrigin(request);

    const holder: { value?: T } = {};
    const flight = await this.flights.run(`${namespace}:${keyHash}`, async () => {
      const value = await request.compute();
      holder.value = value;
      await this.write(request, keyHash, ttl, value);
      return value;
    });
    if (holder.value !== undefined) return { value: holder.value, source: 'origin' };

    const shared = request.validate(flight.value);
    return shared !== null ? { value: shared, source: 'shared' } : this.fromOrigin(request);
  }

  async invalidate(namespace: CacheNamespace): Promise<void> {
    await this.deps.epochs.invalidate(namespace);
  }

  async clear(namespace: CacheNamespace): Promise<boolean> {
    return (await this.deps.epochs.invalidate(namespace)) !== 'pending';
  }

  private async fromOrigin<T>(request: CacheRequest<T>): Promise<CacheResult<T>> {
    return { value: await request.compute(), source: 'origin' };
  }

  private async read<T>(request: CacheRequest<T>, keyHash: string, ttl: NamespaceTtl): Promise<Hit<T> | null> {
    const { namespace, signal } = request;

    if (ttl.l1Seconds > 0) {
      const stored = await this.deps.l1Guard.run('get', () => this.deps.l1.get(namespace, keyHash), signal);
      if (stored.ok && stored.value !== null) {
        const value = this.validated(request, stored.value.value);
        if (value !== null) return { value, layer: 'l1' };
      }
    }

    if (ttl.l2Seconds > 0) {
      const stored = await this.deps.l2Guard.run('get', () => this.deps.l2.get(namespace, keyHash), signal);
      if (stored.ok && stored.value !== null) {
        const value = this.validated(request, stored.value.value);
        if (value !== null) {
          this.promote(request, keyHash, ttl, value, stored.value.remainingSeconds);
          return { value, layer: 'l2' };
        }
      }
    }
    return null;
  }

  /** Valor lido que não passa na validação (corrompido, formato antigo) conta como miss. */
  private validated<T>(request: CacheRequest<T>, stored: unknown): T | null {
    try {
      return request.validate(stored);
    } catch {
      return null;
    }
  }

  /** Copia ao L1 uma entrada do L2, sem o L1 viver além do que resta no L2. Fora do caminho da resposta. */
  private promote<T>(
    request: CacheRequest<T>,
    keyHash: string,
    ttl: NamespaceTtl,
    value: T,
    remainingSeconds: number | null,
  ): void {
    if (ttl.l1Seconds <= 0) return;
    const l1Ttl = remainingSeconds === null ? ttl.l1Seconds : Math.min(ttl.l1Seconds, Math.floor(remainingSeconds));
    if (l1Ttl <= 0) return;
    void this.deps.l1Guard.run('set', () =>
      this.deps.l1.set(request.namespace, keyHash, value, l1Ttl, { ownerAgentId: request.ownerAgentId ?? null }),
    );
  }

  private async write<T>(request: CacheRequest<T>, keyHash: string, ttl: NamespaceTtl, value: T): Promise<void> {
    if (request.shouldStore?.(value) === false) return;
    const { namespace, signal } = request;
    // Abort do run (tempo limite) e entrada grande demais: nada é gravado.
    if (signal?.aborted) return;
    const size = Buffer.byteLength(JSON.stringify(value));
    if (size > CACHE_ENTRY_MAX_BYTES) {
      this.deps.logger.log({ event: 'cache.skipped', namespace, reason: 'too_large' });
      return;
    }

    const meta = { ownerAgentId: request.ownerAgentId ?? null };
    await Promise.all([
      ttl.l2Seconds > 0
        ? this.deps.l2Guard.run('set', () => this.deps.l2.set(namespace, keyHash, value, ttl.l2Seconds, meta))
        : null,
      ttl.l1Seconds > 0
        ? this.deps.l1Guard.run('set', () => this.deps.l1.set(namespace, keyHash, value, ttl.l1Seconds, meta))
        : null,
    ]);
    this.purgeIfDue();
  }

  /** Expurgo oportunista do L2, no máximo uma vez por intervalo, sem atrasar nem falhar a resposta. */
  private purgeIfDue(): void {
    const { l2, l2Guard, logger, now } = this.deps;
    if (!l2.purgeExpired) return;
    const current = now();
    if (this.lastPurgeAt !== null && current - this.lastPurgeAt < CACHE_PURGE_INTERVAL_MS) return;
    this.lastPurgeAt = current;
    const purge = l2.purgeExpired.bind(l2);
    void l2Guard.run('purge', () => purge(CACHE_PURGE_BATCH)).then((result) => {
      if (result.ok && result.value > 0) logger.log({ event: 'cache.purged', removed: result.value });
    });
  }
}

/** Cache desligado (`CACHE_ENABLED=false`): sempre calcula e não invalida nada. */
export class PassthroughCache implements TwoLayerCache, CacheInvalidator, CacheClearer {
  async getOrCompute<T>(request: CacheRequest<T>): Promise<CacheResult<T>> {
    return { value: await request.compute(), source: 'origin' };
  }

  async invalidate(): Promise<void> {}

  /** Nada é guardado com o cache desligado: não há o que limpar. */
  async clear(): Promise<boolean> {
    return true;
  }
}

export type CreateTwoLayerCacheParams = {
  config: CacheConfig;
  l1: CacheLayer;
  l2: CacheLayer;
  epochStore: EpochStore;
  logger: CacheLogger;
  now?: () => number;
};

/** Monta o cache com circuitos, tempos limite e registro de épocas; desligado vira passagem direta. */
export function createTwoLayerCache(params: CreateTwoLayerCacheParams): TwoLayerCacheService | PassthroughCache {
  const { config, l1, l2, epochStore, logger } = params;
  if (!config.enabled) return new PassthroughCache();

  const now = params.now ?? (() => Date.now());
  const breaker = () => new CircuitBreaker({ failureThreshold: CACHE_CIRCUIT_FAILURES, cooldownMs: CACHE_CIRCUIT_COOLDOWN_MS, now });
  const l1Guard = new LayerGuard('l1', { timeoutMs: CACHE_L1_OP_TIMEOUT_MS, breaker: breaker(), logger });
  const l2Guard = new LayerGuard('l2', { timeoutMs: CACHE_L2_OP_TIMEOUT_MS, breaker: breaker(), logger });
  const epochs = new EpochRegistry(epochStore, l2Guard, logger);
  return new TwoLayerCacheService({ config, l1, l2, l1Guard, l2Guard, epochs, logger, now });
}
