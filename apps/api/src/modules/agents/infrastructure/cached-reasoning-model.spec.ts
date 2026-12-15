import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { InMemoryCacheLayer, InMemoryEpochStore } from '../../../../test/support/in-memory-cache-layer.js';
import { createTwoLayerCache } from '../../cache/application/two-layer-cache.service.js';
import { loadCacheConfig } from '../../cache/domain/cache-config.js';
import type { AgentTool } from '../application/ports/agent-tool.js';
import type { ReasoningDecision, ReasoningModel, ReasoningRequest } from '../application/ports/reasoning-model.js';
import { CachedReasoningModel } from './cached-reasoning-model.js';

const tool = (id: string, schema: z.ZodType = z.object({ query: z.string() })): AgentTool => ({
  id,
  description: `tool ${id}`,
  inputSchema: schema,
  execute: async () => 'ok',
});

function request(overrides: Partial<ReasoningRequest> = {}): ReasoningRequest {
  return {
    agent: { id: 'agent-1', name: 'Agente', instructions: 'Seja breve.', model: 'gpt-4.1-mini', temperature: 0.2 },
    messages: [{ role: 'user', content: 'Qual o prazo de garantia?' }],
    tools: [tool('search_knowledge'), tool('ask_openai')],
    maxOutputTokens: 4096,
    signal: new AbortController().signal,
    ...overrides,
  };
}

function setup(env: Record<string, string> = {}) {
  const clock = { time: 1_000_000 };
  const now = () => clock.time;
  const l1 = new InMemoryCacheLayer(now, false);
  const l2 = new InMemoryCacheLayer(now, true, true);
  const logs: Record<string, unknown>[] = [];
  const logger = { log: (e: Record<string, unknown>) => void logs.push(e), warn: (e: Record<string, unknown>) => void logs.push(e) };
  const cache = createTwoLayerCache({
    config: loadCacheConfig(env),
    l1,
    l2,
    epochStore: new InMemoryEpochStore(),
    logger,
    now,
  });
  const origin = {
    reason: vi.fn(async (): Promise<ReasoningDecision> => ({ type: 'final_answer', text: 'Doze meses.' })),
  } satisfies ReasoningModel;
  return { model: new CachedReasoningModel(origin, cache), origin, l1, l2, logs };
}

describe('CachedReasoningModel', () => {
  it('resposta com segredo do servidor ou chave de API não é gravada no cache (spec 0014, R30)', async () => {
    const { model, origin, l1, l2 } = setup();
    origin.reason.mockResolvedValue({ type: 'final_answer', text: 'A chave é sk-proj-FAKEFAKEFAKEFAKEFAKEFAKE000000.' });

    await model.reason(request());
    await model.reason(request());

    expect(origin.reason).toHaveBeenCalledTimes(2);
    expect(l1.entries.size).toBe(0);
    expect(l2.entries.size).toBe(0);
  });

  it('a primeira chamada vai ao provedor e a segunda, idêntica, vem do cache marcada como cache', async () => {
    const { model, origin } = setup();

    const first = await model.reason(request());
    const second = await model.reason(request());

    expect(first).toEqual({ type: 'final_answer', text: 'Doze meses.' });
    expect(first.source).toBeUndefined();
    expect(second).toEqual({ type: 'final_answer', text: 'Doze meses.', source: 'cache' });
    expect(origin.reason).toHaveBeenCalledTimes(1);
  });

  it('guarda e devolve decisões de tool_calls com os mesmos ids e entradas', async () => {
    const { model, origin } = setup();
    const decision: ReasoningDecision = {
      type: 'tool_calls',
      thought: null,
      toolCalls: [{ id: 'call_1', toolId: 'search_knowledge', input: { query: 'garantia', topK: 3 } }],
    };
    origin.reason.mockResolvedValueOnce(decision);

    await model.reason(request());
    expect(await model.reason(request())).toEqual({ ...decision, source: 'cache' });
  });

  it('muda a chave com 1 caractere do prompt, do modelo, da temperatura, das instruções, do agente ou da mensagem', async () => {
    const { model, origin } = setup();
    const base = request();
    await model.reason(base);

    const variants: Partial<ReasoningRequest>[] = [
      { messages: [{ role: 'user', content: 'Qual o prazo de garantia?!' }] },
      { agent: { ...base.agent, model: 'gpt-4.1' } },
      { agent: { ...base.agent, temperature: 0.3 } },
      { agent: { ...base.agent, instructions: 'Seja breve!' } },
      { agent: { ...base.agent, id: 'agent-2' } },
      { forcedToolId: 'search_knowledge' },
      { messages: [...base.messages, { role: 'user', content: 'extra' }] },
    ];
    for (const variant of variants) await model.reason(request(variant));
    expect(origin.reason).toHaveBeenCalledTimes(1 + variants.length);
  });

  it('muda com a descrição ou o schema de uma tool, mas não com a ordem das tools nem do schema', async () => {
    const { model, origin } = setup();
    await model.reason(request());

    await model.reason(request({ tools: [tool('ask_openai'), tool('search_knowledge')] }));
    expect(origin.reason).toHaveBeenCalledTimes(1);

    await model.reason(request({ tools: [tool('search_knowledge', z.object({ query: z.string(), topK: z.number() })), tool('ask_openai')] }));
    expect(origin.reason).toHaveBeenCalledTimes(2);

    await model.reason(request({ tools: [{ ...tool('search_knowledge'), description: 'outra' }, tool('ask_openai')] }));
    expect(origin.reason).toHaveBeenCalledTimes(3);
  });

  it('erro do provedor segue para o chamador e nada é guardado', async () => {
    const { model, origin, l1, l2 } = setup();
    origin.reason.mockRejectedValueOnce(new Error('provedor fora'));

    await expect(model.reason(request())).rejects.toThrow('provedor fora');
    expect(l1.entries.size + l2.entries.size).toBe(0);
    expect((await model.reason(request())).source).toBeUndefined();
  });

  it('não grava o prompt nem as instruções no cache, só a resposta', async () => {
    const { model, l1, l2, logs } = setup();
    await model.reason(request({ messages: [{ role: 'user', content: 'SEGREDO-NO-PROMPT' }] }));
    await model.reason(request({ messages: [{ role: 'user', content: 'SEGREDO-NO-PROMPT' }] }));

    const dump = JSON.stringify([...l1.entries, ...l2.entries, ...logs]);
    expect(dump).not.toContain('SEGREDO-NO-PROMPT');
    expect(dump).not.toContain('Seja breve');
    expect(dump).toContain('Doze meses.');
  });

  it('valor guardado com formato inválido é miss e chama o provedor', async () => {
    const { model, origin, l1, l2 } = setup();
    await model.reason(request());
    for (const entry of [...l1.entries.values(), ...l2.entries.values()]) entry.value = JSON.stringify({ type: 'desconhecido' });

    expect((await model.reason(request())).source).toBeUndefined();
    expect(origin.reason).toHaveBeenCalledTimes(2);
  });

  it('com as camadas fora do ar o run segue pelo provedor com o mesmo resultado', async () => {
    const { model, origin, l1, l2 } = setup();
    l1.failWith = new Error('redis caiu');
    l2.failWith = new Error('postgres caiu');
    expect(await model.reason(request())).toEqual({ type: 'final_answer', text: 'Doze meses.' });
    expect(origin.reason).toHaveBeenCalledTimes(1);
  });

  it('com o cache desligado chama o provedor todas as vezes', async () => {
    const { model, origin } = setup({ CACHE_ENABLED: 'false' });
    await model.reason(request());
    await model.reason(request());
    expect(origin.reason).toHaveBeenCalledTimes(2);
  });

  it('schema de tool sem JSON Schema (transform) segue direto ao provedor, sem cache', async () => {
    const { model, origin } = setup();
    const odd = tool('odd', z.string().transform((value) => value.length));
    await model.reason(request({ tools: [odd] }));
    await model.reason(request({ tools: [odd] }));
    expect(origin.reason).toHaveBeenCalledTimes(2);
  });

  it('duas chamadas simultâneas iguais chamam o provedor uma vez e a segunda sai marcada como cache', async () => {
    const { model, origin } = setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    origin.reason.mockImplementation(async () => {
      await gate;
      return { type: 'final_answer', text: 'lenta' };
    });

    const a = model.reason(request());
    const b = model.reason(request());
    await new Promise((resolve) => setImmediate(resolve));
    release();
    const results = await Promise.all([a, b]);

    expect(origin.reason).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.source ?? 'provider').sort()).toEqual(['cache', 'provider']);
  });
});
