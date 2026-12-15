import { describe, expect, it } from 'vitest';
import { buildCacheKey, canonicalize, normalizeQuery } from './cache-key.js';

const base = { namespace: 'llm' as const, epoch: 0, input: { agentId: 'a', messages: [{ role: 'user', content: 'oi' }] } };

describe('buildCacheKey', () => {
  it('gera SHA-256 hex determinístico', () => {
    expect(buildCacheKey(base)).toMatch(/^[0-9a-f]{64}$/);
    expect(buildCacheKey(base)).toBe(buildCacheKey({ ...base }));
  });

  it('não depende da ordem das propriedades', () => {
    const a = buildCacheKey({ ...base, input: { x: 1, y: { b: 2, a: 1 } } });
    const b = buildCacheKey({ ...base, input: { y: { a: 1, b: 2 }, x: 1 } });
    expect(a).toBe(b);
  });

  it('muda com 1 caractere de diferença no conteúdo, na época ou no namespace', () => {
    const key = buildCacheKey(base);
    expect(buildCacheKey({ ...base, input: { agentId: 'a', messages: [{ role: 'user', content: 'oi!' }] } })).not.toBe(key);
    expect(buildCacheKey({ ...base, epoch: 1 })).not.toBe(key);
    expect(buildCacheKey({ ...base, namespace: 'knowledge' })).not.toBe(key);
  });

  it('respeita a ordem dos itens de uma lista', () => {
    expect(buildCacheKey({ ...base, input: [1, 2] })).not.toBe(buildCacheKey({ ...base, input: [2, 1] }));
  });

  it('ignora propriedades indefinidas, mas distingue null', () => {
    expect(buildCacheKey({ ...base, input: { a: 1, b: undefined } })).toBe(buildCacheKey({ ...base, input: { a: 1 } }));
    expect(buildCacheKey({ ...base, input: { a: 1, b: null } })).not.toBe(buildCacheKey({ ...base, input: { a: 1 } }));
  });
});

describe('canonicalize', () => {
  it('ordena as chaves em todos os níveis', () => {
    expect(canonicalize({ b: [{ d: 1, c: 2 }], a: 'x' })).toBe('{"a":"x","b":[{"c":2,"d":1}]}');
  });
});

describe('normalizeQuery', () => {
  it('apara as pontas e reduz espaços e quebras repetidos, sem mexer em maiúsculas', () => {
    expect(normalizeQuery('  Prazo   de \n\t garantia  ')).toBe('Prazo de garantia');
    expect(normalizeQuery('Prazo')).not.toBe(normalizeQuery('prazo'));
  });
});
