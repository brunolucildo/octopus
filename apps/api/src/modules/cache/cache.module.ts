import { Logger, Module } from '@nestjs/common';
import { CACHE_L1, CACHE_L2, type CacheLayer } from './application/ports/cache-layer.js';
import { EPOCH_STORE, type EpochStore } from './application/ports/epoch-store.js';
import { CACHE_CLEARER, CACHE_INVALIDATOR, TWO_LAYER_CACHE } from './application/ports/two-layer-cache.js';
import { createTwoLayerCache } from './application/two-layer-cache.service.js';
import { ClearCacheUseCase } from './application/use-cases/clear-cache.use-case.js';
import { CacheController } from './interface/http/cache.controller.js';
import { loadCacheConfig, type CacheConfig } from './domain/cache-config.js';
import { DrizzleCacheLayer } from './infrastructure/drizzle-cache.layer.js';
import { DrizzleEpochStore } from './infrastructure/drizzle-epoch.store.js';
import { NullCacheLayer, RedisCacheLayer } from './infrastructure/redis-cache.layer.js';
import { RedisConnection } from './infrastructure/redis-connection.js';

export const CACHE_CONFIG = Symbol('CACHE_CONFIG');
export const REDIS_CONNECTION = Symbol('REDIS_CONNECTION');

/**
 * Cache de duas camadas do harness dos agentes (spec 0012). A configuração é validada na subida (valor inválido
 * impede a API de iniciar); o Redis conecta em segundo plano, então a API sobe sem ele.
 */
@Module({
  providers: [
    { provide: CACHE_CONFIG, useFactory: () => loadCacheConfig(process.env) },
    {
      provide: REDIS_CONNECTION,
      useFactory: (config: CacheConfig) => (config.enabled ? new RedisConnection(config.redisUrl) : null),
      inject: [CACHE_CONFIG],
    },
    {
      provide: CACHE_L1,
      useFactory: (connection: RedisConnection | null) =>
        connection ? new RedisCacheLayer(connection.client) : new NullCacheLayer(),
      inject: [REDIS_CONNECTION],
    },
    { provide: CACHE_L2, useClass: DrizzleCacheLayer },
    { provide: EPOCH_STORE, useClass: DrizzleEpochStore },
    {
      provide: TWO_LAYER_CACHE,
      useFactory: (config: CacheConfig, l1: CacheLayer, l2: CacheLayer, epochStore: EpochStore) =>
        createTwoLayerCache({ config, l1, l2, epochStore, logger: new Logger('Cache') }),
      inject: [CACHE_CONFIG, CACHE_L1, CACHE_L2, EPOCH_STORE],
    },
    { provide: CACHE_INVALIDATOR, useExisting: TWO_LAYER_CACHE },
    { provide: CACHE_CLEARER, useExisting: TWO_LAYER_CACHE },
    ClearCacheUseCase,
  ],
  controllers: [CacheController],
  exports: [TWO_LAYER_CACHE, CACHE_INVALIDATOR],
})
export class CacheModule {}
