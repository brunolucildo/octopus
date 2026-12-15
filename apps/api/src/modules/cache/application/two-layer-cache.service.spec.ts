import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryCacheLayer, InMemoryEpochStore } from '../../../../test/support/in-memory-cache-layer.js';
import { loadCacheConfig } from '../domain/cache-config.js';
import {
  CACHE_CIRCUIT_COOLDOWN_MS,
  CACHE_ENTRY_MAX_BYTES,
  CACHE_L1_OP_TIMEOUT_MS,
  CACHE_L2_OP_TIMEOUT_MS,
  CACHE_PURGE_BATCH,
  CACHE_PURGE_INTERVAL_MS,
} from '../domain/cache-constants.js';
import type { CacheRequest } from './ports/two-layer-cache.js';
import { createTwoLayerCache } from './two-layer-cache.service.js';

type Value = { text: string };
const isValue = (stored: unknown): Value | null =>
  typeof stored === 'object' && stored !== null && 'text' in stored && typeof stored.text === 'string'
    ? { text: stored.text }
    : null;

function setup(env: Record<string, string> = {}) {
  const clock = { time: 1_000_000 };
  const now = () => clock.time;
  const l1 = new InMemoryCacheLayer(now, false);
  const l2 = new InMemoryCacheLayer(now, true, true);
  const store = new InMemoryEpochStore();
  const events: Record<string, unknown>[] = [];
  const logger = { log: (e: Record<string, unknown>) => void events.push(e), warn: (e: Record<string, unknown>) => void events.push(e) };
  const cache = createTwoLayerCache({ config: loadCacheConfig(env), l1, l2, epochStore: store, logger, now });
  const compute = vi.fn(async (): Promise<Value> => ({ text: 'resposta' }));

  const call = (overrides: Partial<CacheRequest<Value>> = {}) =>
    cache.getOrCompute<Value>({ namespace: 'llm', input: { q: 'pergunta' }, validate: isValue, compute, ...overrides });
  const flush = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };
  return { clock, l1, l2, store, events, cache, compute, call, flush };
}

afterEach(() => vi.useRealTimers());

describe('TwoLayerCache: leitura, promoção e gravação', () => {
  it('em miss calcula, grava em L1 e L2 e na chamada seguinte acerta o L1 sem consultar o L2', async () => {
    const { call, compute, l1, l2 } = setup();

    expect(await call()).toEqual({ value: { text: 'resposta' }, source: 'origin' });
    expect(l1.entries.size).toBe(1);
    expect(l2.entries.size).toBe(1);

    const l2GetsBefore = l2.calls.get;
    expect(await call()).toEqual({ value: { text: 'resposta' }, source: 'l1' });
    expect(compute).toHaveBeenCalledTimes(1);
    expect(l2.calls.get).toBe(l2GetsBefore);
  });

  it('entrada só no L2 é devolvida, promovida ao L1 com TTL no máximo igual ao restante, e depois vem do L1', async () => {
    const { call, compute, l1, l2, clock, flush } = setup();
    await call();
    l1.entries.clear();
    // Restam 100 s no L2 (o TTL do L1 é 3 600 s).
    for (const entry of l2.entries.values()) entry.expiresAt = clock.time + 100_000;

    expect((await call()).source).toBe('l2');
    await flush();
    const [promoted] = [...l1.entries.values()];
    expect(promoted?.expiresAt).toBe(clock.time + 100_000);

    expect((await call()).source).toBe('l1');
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('usa os TTLs do namespace em cada camada', async () => {
    const { call, l1, l2, clock } = setup({ CACHE_LLM_L1_TTL_SECONDS: '5', CACHE_LLM_L2_TTL_SECONDS: '7' });
    await call();
    expect([...l1.entries.values()][0]?.expiresAt).toBe(clock.time + 5_000);
    expect([...l2.entries.values()][0]?.expiresAt).toBe(clock.time + 7_000);
  });

  it('nunca serve entrada com TTL vencido, em nenhuma camada', async () => {
    const { call, compute, clock } = setup();
    await call();
    clock.time += 86_400_000 + 1;
    expect((await call()).source).toBe('origin');
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('valor lido inválido conta como miss', async () => {
    const { call, compute, l1, l2 } = setup();
    await call();
    for (const entry of [...l1.entries.values(), ...l2.entries.values()]) entry.value = JSON.stringify({ outro: 1 });
    expect((await call()).source).toBe('origin');
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('só guarda a resposta e as datas, nunca a entrada (prompt) nem o texto da pergunta', async () => {
    const { call, l1, l2, events } = setup();
    const sentinel = 'PROMPT-SECRETO-123';
    await call({ input: { prompt: sentinel }, ownerAgentId: 'agente-1' });
    await call({ input: { prompt: sentinel } });

    for (const [key, entry] of [...l1.entries, ...l2.entries]) {
      expect(key).not.toContain(sentinel);
      expect(entry.value).toBe(JSON.stringify({ text: 'resposta' }));
    }
    expect(JSON.stringify(events)).not.toContain(sentinel);
    expect([...l2.entries.values()][0]?.ownerAgentId).toBe('agente-1');
  });

  it('com TTL 0 numa camada ela não é usada; com os dois em 0 só calcula', async () => {
    const onlyL2 = setup({ CACHE_LLM_L1_TTL_SECONDS: '0' });
    await onlyL2.call();
    await onlyL2.call();
    expect(onlyL2.l1.calls.get + onlyL2.l1.calls.set).toBe(0);
    expect(onlyL2.compute).toHaveBeenCalledTimes(1);

    const none = setup({ CACHE_LLM_L1_TTL_SECONDS: '0', CACHE_LLM_L2_TTL_SECONDS: '0' });
    await none.call();
    await none.call();
    expect(none.compute).toHaveBeenCalledTimes(2);
    expect(none.l1.calls.get + none.l2.calls.get).toBe(0);
  });

  it('com CACHE_ENABLED=false não consulta nem grava camada nenhuma', async () => {
    const { call, compute, l1, l2, store } = setup({ CACHE_ENABLED: 'false' });
    await call();
    await call();
    expect(compute).toHaveBeenCalledTimes(2);
    expect(l1.calls.get + l1.calls.set + l2.calls.get + l2.calls.set).toBe(0);
    expect(store.epochs.size).toBe(0);
  });
});

describe('TwoLayerCache: só resultado válido', () => {
  it('erro do provedor segue para quem chamou e nada é gravado', async () => {
    const { call, compute, l1, l2 } = setup();
    compute.mockRejectedValueOnce(new Error('falha do provedor'));
    await expect(call()).rejects.toThrow('falha do provedor');
    expect(l1.entries.size + l2.entries.size).toBe(0);
    expect((await call()).source).toBe('origin');
  });

  it('run abortado durante o cálculo não grava', async () => {
    const { call, l1, l2 } = setup();
    const controller = new AbortController();
    await call({
      signal: controller.signal,
      compute: async () => {
        controller.abort();
        return { text: 'tarde demais' };
      },
    });
    expect(l1.entries.size + l2.entries.size).toBe(0);
  });

  it('grava o valor de exatamente 65 536 bytes e recusa 65 537 (valor-limite)', async () => {
    const overhead = Buffer.byteLength(JSON.stringify({ text: '' }));
    const exact = setup();
    await exact.call({ compute: async () => ({ text: 'a'.repeat(CACHE_ENTRY_MAX_BYTES - overhead) }) });
    expect(exact.l1.entries.size).toBe(1);

    const over = setup();
    const result = await over.call({ compute: async () => ({ text: 'a'.repeat(CACHE_ENTRY_MAX_BYTES - overhead + 1) }) });
    expect(result.source).toBe('origin');
    expect(over.l1.entries.size + over.l2.entries.size).toBe(0);
    expect(over.events).toContainEqual({ event: 'cache.skipped', namespace: 'llm', reason: 'too_large' });
  });

  it('falha ao gravar numa camada não impede a outra nem o run', async () => {
    const { call, l1, l2, events } = setup();
    l1.failWith = new Error('redis caiu');
    expect((await call()).source).toBe('origin');
    expect(l2.entries.size).toBe(1);
    expect(events).toContainEqual(expect.objectContaining({ event: 'cache.degraded', layer: 'l1', op: 'set', reason: 'error' }));
  });
});

describe('TwoLayerCache: degradação', () => {
  it('Redis com erro: segue pelo L2 e pelo provedor com o mesmo resultado', async () => {
    const { call, compute, l1 } = setup();
    await call();
    l1.failWith = new Error('redis caiu');
    expect((await call()).source).toBe('l2');
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('as duas camadas fora: o run funciona como sem cache', async () => {
    const { call, compute, l1, l2 } = setup();
    l1.failWith = new Error('redis caiu');
    l2.failWith = new Error('postgres caiu');
    expect((await call()).value).toEqual({ text: 'resposta' });
    expect((await call()).value).toEqual({ text: 'resposta' });
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('camada lenta: passa do tempo limite de 200 ms e segue sem ela', async () => {
    vi.useFakeTimers();
    const { call, l1, l2, events } = setup();
    l1.hang = true;
    const pending = call();
    await vi.advanceTimersByTimeAsync(CACHE_L1_OP_TIMEOUT_MS - 1);
    expect(l2.calls.get).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(l2.calls.get).toBe(1);
    // A gravação no L1 também fica pendurada e também estoura o tempo limite.
    await vi.advanceTimersByTimeAsync(CACHE_L1_OP_TIMEOUT_MS);
    expect((await pending).source).toBe('origin');
    expect(l2.calls.get).toBe(1);
    expect(events).toContainEqual(expect.objectContaining({ event: 'cache.degraded', layer: 'l1', reason: 'timeout' }));
  });

  it('L2 lento: o tempo limite é de 500 ms (valor-limite) e o run segue pelo provedor', async () => {
    vi.useFakeTimers();
    const { call, compute, l1, l2 } = setup();
    l1.failWith = new Error('redis caiu');
    l2.hang = true;
    const pending = call();
    await vi.advanceTimersByTimeAsync(CACHE_L2_OP_TIMEOUT_MS - 1);
    expect(compute).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(CACHE_L2_OP_TIMEOUT_MS);
    expect((await pending).source).toBe('origin');
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it('abre o circuito após 3 falhas seguidas, não tenta por 30 s e volta a tentar depois', async () => {
    const { call, l1, clock, events } = setup({ CACHE_LLM_L2_TTL_SECONDS: '0' });
    l1.failWith = new Error('redis caiu');
    await call(); // get (falha 1) e set (falha 2)
    await call(); // get (falha 3): circuito aberto
    const attempts = l1.calls.get + l1.calls.set;
    expect(attempts).toBe(3);

    await call();
    await call();
    expect(l1.calls.get + l1.calls.set).toBe(attempts);
    expect(events.filter((e) => e.reason === 'circuit_open')).toHaveLength(1);

    clock.time += CACHE_CIRCUIT_COOLDOWN_MS;
    await call();
    expect(l1.calls.get + l1.calls.set).toBeGreaterThan(attempts);
  });

  it('abort do run durante a leitura abandona a operação sem erro de cache', async () => {
    const { call, l1, events } = setup();
    l1.hang = true;
    const controller = new AbortController();
    const pending = call({ signal: controller.signal });
    controller.abort();
    expect((await pending).source).toBe('origin');
    expect(events.some((e) => e.event === 'cache.degraded')).toBe(false);
  });
});

describe('TwoLayerCache: single-flight', () => {
  it('duas chamadas simultâneas com a mesma chave chamam o provedor uma vez', async () => {
    const { call, compute } = setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = vi.fn(async (): Promise<Value> => {
      await gate;
      return { text: 'lenta' };
    });
    compute.mockImplementation(slow);

    const first = call();
    const second = call();
    await new Promise((resolve) => setImmediate(resolve));
    release();
    const results = await Promise.all([first, second]);

    expect(slow).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.source).sort()).toEqual(['origin', 'shared']);
    expect(results.every((r) => r.value.text === 'lenta')).toBe(true);
  });

  it('chaves diferentes não se bloqueiam', async () => {
    const { call, compute } = setup();
    await Promise.all([call({ input: { q: 'a' } }), call({ input: { q: 'b' } })]);
    expect(compute).toHaveBeenCalledTimes(2);
  });
});

describe('TwoLayerCache: época e invalidação', () => {
  it('invalidar o namespace faz a mesma entrada voltar a ser miss', async () => {
    const { call, compute, cache } = setup();
    await call({ namespace: 'knowledge' });
    expect((await call({ namespace: 'knowledge' })).source).toBe('l1');

    await cache.invalidate('knowledge');
    expect((await call({ namespace: 'knowledge' })).source).toBe('origin');
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it('invalidar um namespace não mexe nos outros', async () => {
    const { call, cache } = setup();
    await call({ namespace: 'llm' });
    await cache.invalidate('knowledge');
    expect((await call({ namespace: 'llm' })).source).toBe('l1');
  });

  it('resultado calculado antes da invalidação não é lido por buscas posteriores', async () => {
    const { call, cache, compute } = setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    compute.mockImplementationOnce(async () => {
      await gate;
      return { text: 'antiga' };
    });

    const early = call({ namespace: 'knowledge' });
    await new Promise((resolve) => setImmediate(resolve));
    await cache.invalidate('knowledge');
    release();
    expect((await early).value.text).toBe('antiga');

    compute.mockImplementationOnce(async () => ({ text: 'atual' }));
    const later = await call({ namespace: 'knowledge' });
    expect(later).toEqual({ value: { text: 'atual' }, source: 'origin' });
  });

  it('Redis fora na invalidação e de volta depois: entradas antigas do L1 não são servidas', async () => {
    const { call, cache, l1 } = setup();
    await call({ namespace: 'knowledge' });
    l1.failWith = new Error('redis caiu');
    await cache.invalidate('knowledge');
    l1.failWith = null;
    expect((await call({ namespace: 'knowledge' })).source).toBe('origin');
  });

  it('Postgres sem gravar a época: a memória avança, loga a falha e as buscas do processo não leem o antigo', async () => {
    const { call, cache, store, events } = setup();
    await call({ namespace: 'knowledge' });
    store.failWith = new Error('postgres caiu');
    await cache.invalidate('knowledge');

    expect(events).toContainEqual({ event: 'cache.invalidate_failed', namespace: 'knowledge' });
    expect((await call({ namespace: 'knowledge' })).source).toBe('origin');
  });

  it('época ilegível na inicialização: o namespace opera sem cache até a leitura funcionar', async () => {
    const { call, compute, store, l1, l2, events } = setup();
    store.failWith = new Error('postgres caiu');
    await call();
    await call();
    expect(compute).toHaveBeenCalledTimes(2);
    expect(l1.calls.get + l2.calls.get).toBe(0);
    expect(events).toContainEqual(expect.objectContaining({ event: 'cache.degraded', layer: 'l2', op: 'epoch.load' }));

    store.failWith = null;
    await call();
    expect((await call()).source).toBe('l1');
  });

  it('invalidação perdida com época desconhecida é aplicada na primeira leitura bem-sucedida', async () => {
    const { call, cache, store } = setup();
    store.epochs.set('knowledge', 4);
    store.failWith = new Error('postgres caiu');
    await cache.invalidate('knowledge');
    store.failWith = null;

    await call({ namespace: 'knowledge' });
    expect(store.epochs.get('knowledge')).toBe(5);
  });
});

describe('TwoLayerCache: limpeza pelo operador (clear)', () => {
  it('registra a limpeza e as entradas anteriores deixam de ser servidas', async () => {
    const { call, cache } = setup();
    await call();
    expect(await (cache as { clear(namespace: 'llm'): Promise<boolean> }).clear('llm')).toBe(true);
    expect((await call()).source).toBe('origin');
  });

  it('Postgres fora com a época já conhecida: vale só na memória, mas conta como registrada', async () => {
    const { call, cache, store } = setup();
    await call();
    store.failWith = new Error('postgres caiu');
    expect(await (cache as { clear(namespace: 'llm'): Promise<boolean> }).clear('llm')).toBe(true);
    expect((await call()).source).toBe('origin');
  });

  it('Postgres fora com a época desconhecida: não foi registrada (false → 503)', async () => {
    const { cache, store } = setup();
    store.failWith = new Error('postgres caiu');
    expect(await (cache as { clear(namespace: 'llm'): Promise<boolean> }).clear('llm')).toBe(false);
  });
});

describe('TwoLayerCache: expurgo oportunista', () => {
  it('purga uma vez por intervalo, a partir de uma gravação, sem falhar o run se o expurgo falha', async () => {
    const { call, l2, clock, flush, events } = setup();
    await call({ input: { q: 1 } });
    await flush();
    expect(l2.calls.purge).toBe(1);

    clock.time += CACHE_PURGE_INTERVAL_MS - 1;
    await call({ input: { q: 2 } });
    await flush();
    expect(l2.calls.purge).toBe(1);

    clock.time += 1;
    l2.failWith = new Error('postgres caiu');
    await expect(call({ input: { q: 3 } })).resolves.toBeDefined();
    await flush();
    expect(l2.calls.purge).toBe(2);
    expect(events).toContainEqual(expect.objectContaining({ event: 'cache.degraded', layer: 'l2', op: 'purge' }));
  });

  it('pede o expurgo em lotes de 500 linhas', async () => {
    const { call, l2, flush } = setup();
    const purge = vi.spyOn(l2, 'purgeExpired');
    await call();
    await flush();
    expect(purge).toHaveBeenCalledWith(CACHE_PURGE_BATCH);
    expect(CACHE_PURGE_BATCH).toBe(500);
  });

  it('registra quantas linhas expiradas foram removidas', async () => {
    const { call, l2, clock, flush, events } = setup({ CACHE_LLM_L2_TTL_SECONDS: '1' });
    await call({ input: { q: 'velha' } });
    await flush();
    clock.time += CACHE_PURGE_INTERVAL_MS;
    await call({ input: { q: 'nova' } });
    await flush();
    expect(events).toContainEqual({ event: 'cache.purged', removed: 1 });
    expect(l2.entries.size).toBe(1);
  });
});

describe('TwoLayerCache: logs', () => {
  it('registra hit (com a camada) e miss só com namespace e duração', async () => {
    const { call, events } = setup();
    await call();
    await call();
    expect(events).toContainEqual({ event: 'cache.miss', namespace: 'llm', durationMs: 0 });
    expect(events).toContainEqual({ event: 'cache.hit', namespace: 'llm', layer: 'l1', durationMs: 0 });
  });
});
