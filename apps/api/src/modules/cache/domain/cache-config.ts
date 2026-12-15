import type { CacheNamespace } from './cache-constants.js';

export type NamespaceTtl = { l1Seconds: number; l2Seconds: number };

export type CacheConfig = {
  enabled: boolean;
  redisUrl: string;
  ttl: Record<CacheNamespace, NamespaceTtl>;
};

/** Configuração inválida: a API não sobe. A mensagem nomeia a variável e nunca traz o valor (a URL pode ter senha). */
export class CacheConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CacheConfigError';
  }
}

export const DEFAULT_REDIS_URL = 'redis://localhost:6379';

export const DEFAULT_CACHE_TTL: Record<CacheNamespace, NamespaceTtl> = {
  llm: { l1Seconds: 3_600, l2Seconds: 86_400 },
  knowledge: { l1Seconds: 600, l2Seconds: 3_600 },
};

type Env = Record<string, string | undefined>;

function readTtl(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined) return fallback;
  const text = raw.trim();
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) {
    throw new CacheConfigError(`${name} inválida: use um número inteiro maior ou igual a zero.`);
  }
  return Number(text);
}

function readEnabled(env: Env): boolean {
  const raw = env.CACHE_ENABLED?.trim().toLowerCase();
  if (raw === undefined || raw === 'true') return true;
  if (raw === 'false') return false;
  throw new CacheConfigError('CACHE_ENABLED inválida: use "true" ou "false".');
}

function readRedisUrl(env: Env): string {
  const raw = env.REDIS_URL;
  if (raw === undefined) return DEFAULT_REDIS_URL;
  try {
    const { protocol } = new URL(raw.trim());
    if (protocol === 'redis:' || protocol === 'rediss:') return raw.trim();
  } catch {
    // cai na mensagem abaixo, sem o valor
  }
  throw new CacheConfigError('REDIS_URL inválida: use o formato redis://host:porta.');
}

/** Lê e valida a configuração. Com o cache desligado as demais variáveis não são validadas nem usadas. */
export function loadCacheConfig(env: Env): CacheConfig {
  if (!readEnabled(env)) return { enabled: false, redisUrl: DEFAULT_REDIS_URL, ttl: DEFAULT_CACHE_TTL };

  return {
    enabled: true,
    redisUrl: readRedisUrl(env),
    ttl: {
      llm: {
        l1Seconds: readTtl(env, 'CACHE_LLM_L1_TTL_SECONDS', DEFAULT_CACHE_TTL.llm.l1Seconds),
        l2Seconds: readTtl(env, 'CACHE_LLM_L2_TTL_SECONDS', DEFAULT_CACHE_TTL.llm.l2Seconds),
      },
      knowledge: {
        l1Seconds: readTtl(env, 'CACHE_KNOWLEDGE_L1_TTL_SECONDS', DEFAULT_CACHE_TTL.knowledge.l1Seconds),
        l2Seconds: readTtl(env, 'CACHE_KNOWLEDGE_L2_TTL_SECONDS', DEFAULT_CACHE_TTL.knowledge.l2Seconds),
      },
    },
  };
}

/** Namespace em uso: cache ligado e ao menos uma camada com TTL maior que zero. */
export function isNamespaceActive(config: CacheConfig, namespace: CacheNamespace): boolean {
  const { l1Seconds, l2Seconds } = config.ttl[namespace];
  return config.enabled && (l1Seconds > 0 || l2Seconds > 0);
}
