import type { CircuitBreaker } from '../domain/circuit-breaker.js';
import { errorNameOf, type CacheLogger } from './cache-logger.js';
import type { CacheLayerName } from './ports/cache-layer.js';

export type GuardResult<T> = { ok: true; value: T } | { ok: false };

type Settled<T> = { kind: 'value'; value: T } | { kind: 'error'; error: unknown };

/**
 * Executa operações de uma camada com tempo limite, circuito e log. Nunca lança: falha, lentidão, circuito
 * aberto ou abort do run viram `{ ok: false }` e o chamador segue sem a camada (spec 0012, R6).
 */
export class LayerGuard {
  private openLogged = false;

  constructor(
    private readonly layer: CacheLayerName,
    private readonly options: { timeoutMs: number; breaker: CircuitBreaker; logger: CacheLogger },
  ) {}

  async run<T>(op: string, task: () => Promise<T>, signal?: AbortSignal): Promise<GuardResult<T>> {
    if (signal?.aborted) return { ok: false };
    if (this.options.breaker.isOpen) {
      // Uma vez por abertura do circuito: sem inundar o log enquanto a camada está fora.
      if (!this.openLogged) {
        this.openLogged = true;
        this.options.logger.warn({ event: 'cache.degraded', layer: this.layer, op, reason: 'circuit_open' });
      }
      return { ok: false };
    }
    this.openLogged = false;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const interruption = new Promise<'timeout' | 'aborted'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), this.options.timeoutMs);
      if (signal) {
        onAbort = () => resolve('aborted');
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    const work: Promise<Settled<T>> = (async () => task())().then(
      (value): Settled<T> => ({ kind: 'value', value }),
      (error: unknown): Settled<T> => ({ kind: 'error', error }),
    );

    try {
      const outcome = await Promise.race([work, interruption]);
      if (outcome === 'aborted') return { ok: false };
      if (outcome === 'timeout') {
        this.fail(op, 'timeout');
        return { ok: false };
      }
      if (outcome.kind === 'error') {
        this.fail(op, 'error', errorNameOf(outcome.error));
        return { ok: false };
      }
      this.options.breaker.recordSuccess();
      return { ok: true, value: outcome.value };
    } finally {
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  private fail(op: string, reason: 'timeout' | 'error', errorName?: string): void {
    this.options.breaker.recordFailure();
    this.options.logger.warn({
      event: 'cache.degraded',
      layer: this.layer,
      op,
      reason,
      ...(errorName !== undefined ? { errorName } : {}),
    });
  }
}
