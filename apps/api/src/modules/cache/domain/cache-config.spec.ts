import { describe, expect, it } from 'vitest';
import { CacheConfigError, DEFAULT_CACHE_TTL, DEFAULT_REDIS_URL, isNamespaceActive, loadCacheConfig } from './cache-config.js';

describe('loadCacheConfig', () => {
  it('usa os defaults quando nenhuma variável está definida', () => {
    expect(loadCacheConfig({})).toEqual({ enabled: true, redisUrl: DEFAULT_REDIS_URL, ttl: DEFAULT_CACHE_TTL });
    expect(DEFAULT_REDIS_URL).toBe('redis://localhost:6379');
    expect(DEFAULT_CACHE_TTL).toEqual({
      llm: { l1Seconds: 3_600, l2Seconds: 86_400 },
      knowledge: { l1Seconds: 600, l2Seconds: 3_600 },
    });
  });

  it('lê TTLs e URL das variáveis de ambiente', () => {
    const config = loadCacheConfig({
      REDIS_URL: 'rediss://cache.local:6380',
      CACHE_LLM_L1_TTL_SECONDS: '10',
      CACHE_LLM_L2_TTL_SECONDS: ' 20 ',
      CACHE_KNOWLEDGE_L1_TTL_SECONDS: '30',
      CACHE_KNOWLEDGE_L2_TTL_SECONDS: '40',
    });
    expect(config.redisUrl).toBe('rediss://cache.local:6380');
    expect(config.ttl).toEqual({
      llm: { l1Seconds: 10, l2Seconds: 20 },
      knowledge: { l1Seconds: 30, l2Seconds: 40 },
    });
  });

  it('aceita TTL 0 (desliga a camada) e recusa abaixo de zero', () => {
    expect(loadCacheConfig({ CACHE_LLM_L1_TTL_SECONDS: '0' }).ttl.llm.l1Seconds).toBe(0);
    expect(() => loadCacheConfig({ CACHE_LLM_L1_TTL_SECONDS: '-1' })).toThrow(CacheConfigError);
  });

  it.each(['abc', '-1', '1.5', '', '1e3'])('recusa o TTL "%s" nomeando a variável', (value) => {
    expect(() => loadCacheConfig({ CACHE_KNOWLEDGE_L2_TTL_SECONDS: value })).toThrow(/CACHE_KNOWLEDGE_L2_TTL_SECONDS/);
  });

  it('recusa REDIS_URL inválida sem exibir a URL', () => {
    const secret = 'redis-url-com-senha-secreta';
    let message = '';
    try {
      loadCacheConfig({ REDIS_URL: secret });
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }
    expect(message).toMatch(/REDIS_URL/);
    expect(message).not.toContain(secret);

    expect(() => loadCacheConfig({ REDIS_URL: 'http://localhost:6379' })).toThrow(CacheConfigError);
  });

  it('com CACHE_ENABLED=false não valida as demais variáveis', () => {
    const config = loadCacheConfig({ CACHE_ENABLED: 'false', REDIS_URL: '%%%', CACHE_LLM_L1_TTL_SECONDS: 'abc' });
    expect(config.enabled).toBe(false);
  });

  it('recusa CACHE_ENABLED fora de true/false', () => {
    expect(() => loadCacheConfig({ CACHE_ENABLED: 'talvez' })).toThrow(/CACHE_ENABLED/);
  });
});

describe('isNamespaceActive', () => {
  it('fica ativo com ao menos uma camada com TTL e inativo com os dois em 0 ou cache desligado', () => {
    expect(isNamespaceActive(loadCacheConfig({}), 'llm')).toBe(true);
    expect(isNamespaceActive(loadCacheConfig({ CACHE_LLM_L1_TTL_SECONDS: '0' }), 'llm')).toBe(true);
    expect(
      isNamespaceActive(loadCacheConfig({ CACHE_LLM_L1_TTL_SECONDS: '0', CACHE_LLM_L2_TTL_SECONDS: '0' }), 'llm'),
    ).toBe(false);
    expect(isNamespaceActive(loadCacheConfig({ CACHE_ENABLED: 'false' }), 'knowledge')).toBe(false);
  });
});
