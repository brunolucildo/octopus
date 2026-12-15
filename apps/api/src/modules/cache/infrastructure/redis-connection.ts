import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { errorNameOf } from '../application/cache-logger.js';
import type { RedisClientLike } from './redis-cache.layer.js';

const RECONNECT_MAX_DELAY_MS = 5_000;

/**
 * Conexão com o Redis (L1). Conecta em segundo plano, sem bloquear a subida da API, e reconecta sozinha; enquanto
 * está fora, os comandos falham na hora (sem fila offline) e o cache degrada para o L2. A URL (pode ter senha)
 * nunca é logada. Fecha ao encerrar a aplicação.
 */
export class RedisConnection implements OnModuleDestroy {
  private readonly logger = new Logger('CacheRedis');
  private readonly redis: Redis;
  private errorLogged = false;

  constructor(url: string) {
    this.redis = new Redis(url, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: (attempt) => Math.min(attempt * 200, RECONNECT_MAX_DELAY_MS),
    });
    // Sem listener, um evento `error` derrubaria o processo; loga uma vez por queda, sem a mensagem do erro.
    this.redis.on('error', (error: unknown) => {
      if (this.errorLogged) return;
      this.errorLogged = true;
      this.logger.warn({
        event: 'cache.degraded',
        layer: 'l1',
        op: 'connect',
        reason: 'error',
        errorName: errorNameOf(error),
      });
    });
    this.redis.on('ready', () => {
      this.errorLogged = false;
    });
    void this.redis.connect().catch(() => undefined);
  }

  get client(): RedisClientLike {
    return this.redis;
  }

  onModuleDestroy(): void {
    this.redis.disconnect();
  }
}
