import type { LanguageModel } from 'ai';
import { convertArrayToReadableStream, MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';
import type { AgentTool } from '../application/ports/agent-tool.js';
import type { ReasoningRequest } from '../application/ports/reasoning-model.js';
import { MissingProviderKeyError } from '../domain/errors.js';
import { AiSdkReasoningModel } from './ai-sdk-reasoning-model.js';

/** Parte do stream do modelo (interface v4 do provedor), derivada do próprio mock para não depender de `@ai-sdk/provider`. */
type StreamPart =
  Awaited<ReturnType<MockLanguageModelV4['doStream']>>['stream'] extends ReadableStream<infer Part> ? Part : never;

const USAGE = {
  inputTokens: { total: 12, noCache: 12, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

function streamOf(parts: StreamPart[]) {
  return { stream: convertArrayToReadableStream<StreamPart>(parts) };
}

function textReply(chunks: string[]): StreamPart[] {
  return [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 't1' },
    ...chunks.map((delta) => ({ type: 'text-delta' as const, id: 't1', delta })),
    { type: 'text-end', id: 't1' },
    { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: USAGE },
  ];
}

class FakeBackedModel extends AiSdkReasoningModel {
  readonly built: Array<{ modelId: string; apiKey: string }> = [];

  constructor(private readonly fake: MockLanguageModelV4) {
    super();
  }

  protected override buildModel(modelId: string, apiKey: string): LanguageModel {
    this.built.push({ modelId, apiKey });
    return this.fake;
  }
}

const weatherTool: AgentTool<{ city: string }> = {
  id: 'get_temperature',
  description: 'Temperatura atual de uma cidade.',
  inputSchema: z.object({ city: z.string() }),
  execute: async () => ({}),
};

function request(overrides: Partial<ReasoningRequest> = {}): ReasoningRequest {
  return {
    agent: { id: 'a1', name: 'Agente', instructions: 'Seja breve.', model: 'gpt-4.1-mini', temperature: 0.2 },
    messages: [{ role: 'user', content: 'Oi' }],
    tools: [],
    maxOutputTokens: 500,
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe('AiSdkReasoningModel', () => {
  const originalKey = process.env.OPENAI_API_KEY;
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'sk-teste-inventada-123';
  });
  afterEach(() => {
    process.env.OPENAI_API_KEY = originalKey;
  });

  it('entrega cada trecho gerado em ordem e devolve a resposta final completa com o uso reportado', async () => {
    const fake = new MockLanguageModelV4({ doStream: streamOf(textReply(['Olá', ', tudo', ' bem?'])) });
    const model = new FakeBackedModel(fake);
    const parts: string[] = [];

    const decision = await model.reason(request(), (part) => parts.push(part));

    expect(parts).toEqual(['Olá', ', tudo', ' bem?']);
    expect(decision).toEqual({
      type: 'final_answer',
      text: 'Olá, tudo bem?',
      usage: { inputTokens: 12, outputTokens: 5 },
    });
    expect(model.built).toEqual([{ modelId: 'gpt-4.1-mini', apiKey: 'sk-teste-inventada-123' }]);
  });

  it('passa instruções, temperatura e teto de saída do agente ao provedor', async () => {
    const fake = new MockLanguageModelV4({ doStream: streamOf(textReply(['ok'])) });

    await new FakeBackedModel(fake).reason(request());

    const call = fake.doStreamCalls[0];
    expect(call?.temperature).toBe(0.2);
    expect(call?.maxOutputTokens).toBe(500);
    expect(JSON.stringify(call?.prompt)).toContain('Seja breve.');
  });

  it('devolve os pedidos de tool sem executá-los e força a tool pedida', async () => {
    const fake = new MockLanguageModelV4({
      doStream: streamOf([
        { type: 'stream-start', warnings: [] },
        { type: 'tool-call', toolCallId: 'c1', toolName: 'get_temperature', input: '{"city":"São Paulo"}' },
        { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage: USAGE },
      ]),
    });
    let executed = false;
    const tool: AgentTool<{ city: string }> = { ...weatherTool, execute: async () => ((executed = true), {}) };

    const decision = await new FakeBackedModel(fake).reason(
      request({ tools: [tool as AgentTool], forcedToolId: 'get_temperature' }),
    );

    expect(decision).toMatchObject({
      type: 'tool_calls',
      thought: null,
      toolCalls: [{ id: 'c1', toolId: 'get_temperature', input: { city: 'São Paulo' } }],
    });
    expect(executed).toBe(false);
    expect(fake.doStreamCalls[0]?.toolChoice).toEqual({ type: 'tool', toolName: 'get_temperature' });
  });

  it('envia o histórico do loop (pedidos de tool e resultados) no formato do AI SDK', async () => {
    const fake = new MockLanguageModelV4({ doStream: streamOf(textReply(['22 °C'])) });

    await new FakeBackedModel(fake).reason(
      request({
        tools: [weatherTool as AgentTool],
        messages: [
          { role: 'user', content: 'Quanto faz?' },
          { role: 'assistant', text: null, toolCalls: [{ id: 'c1', toolId: 'get_temperature', input: { city: 'SP' } }] },
          { role: 'tool', results: [{ toolCallId: 'c1', toolId: 'get_temperature', content: '22' }] },
        ],
      }),
    );

    const prompt = JSON.stringify(fake.doStreamCalls[0]?.prompt);
    expect(prompt).toContain('"toolCallId":"c1"');
    expect(prompt).toContain('22');
  });

  it('falha com MissingProviderKeyError sem OPENAI_API_KEY, sem chamar o provedor', async () => {
    delete process.env.OPENAI_API_KEY;
    const fake = new MockLanguageModelV4({ doStream: streamOf(textReply(['x'])) });

    await expect(new FakeBackedModel(fake).reason(request())).rejects.toBeInstanceOf(MissingProviderKeyError);
    expect(fake.doStreamCalls).toHaveLength(0);
  });

  it('propaga erro do provedor sem vazar a chave', async () => {
    const fake = new MockLanguageModelV4({
      doStream: async () => {
        throw new Error('Incorrect API key provided: sk-teste-inventada-123');
      },
    });

    const failure = await new FakeBackedModel(fake).reason(request()).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).not.toContain('sk-teste-inventada-123');
  });
});
