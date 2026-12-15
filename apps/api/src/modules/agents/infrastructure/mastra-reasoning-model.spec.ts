import { z } from 'zod';
import type { AgentTool } from '../application/ports/agent-tool.js';
import type { LoopMessage, ReasoningRequest } from '../application/ports/reasoning-model.js';
import { MissingProviderKeyError } from '../domain/errors.js';
import { MastraReasoningModel, type MastraModel } from './mastra-reasoning-model.js';

type Content =
  | { type: 'text'; text: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: string };

/** Modelo de linguagem falso (interface v2 do AI SDK, a que a Mastra usa) que responde com o que o teste mandar. */
function fakeLanguageModel(replies: Array<Content[] | Error>) {
  const prompts: unknown[][] = [];
  const toolChoices: unknown[] = [];
  const model = {
    specificationVersion: 'v2',
    provider: 'fake',
    modelId: 'fake-1',
    supportedUrls: {},
    async doGenerate(options: { prompt: unknown[]; toolChoice?: unknown }) {
      prompts.push(options.prompt);
      toolChoices.push(options.toolChoice);
      const reply = replies[Math.min(prompts.length - 1, replies.length - 1)];
      if (reply instanceof Error) throw reply;
      const hasToolCall = reply.some((part) => part.type === 'tool-call');
      return {
        content: reply,
        finishReason: hasToolCall ? 'tool-calls' : 'stop',
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        warnings: [],
      };
    },
    async doStream() {
      throw new Error('doStream não esperado');
    },
  };
  return { model, prompts, toolChoices };
}

class FakeBackedReasoningModel extends MastraReasoningModel {
  readonly built: Array<{ modelId: string; apiKey: string }> = [];

  constructor(private readonly fake: unknown) {
    super();
  }

  protected override buildModel(modelId: string, apiKey: string): MastraModel {
    this.built.push({ modelId, apiKey });
    return this.fake as MastraModel;
  }
}

const agent: ReasoningRequest['agent'] = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Clima',
  instructions: 'Responda sobre o clima.',
  model: 'gpt-4.1-mini',
  temperature: 0.5,
};

function temperatureTool() {
  const execute = vi.fn(async () => ({ temperature: 21 }));
  const tool: AgentTool = {
    id: 'get_temperature',
    description: 'Temperatura atual',
    inputSchema: z.object({ latitude: z.number(), longitude: z.number() }),
    execute,
  };
  return { tool, execute };
}

const request = (messages: LoopMessage[], tools: AgentTool[] = []): ReasoningRequest => ({
  agent,
  messages,
  tools,
  maxOutputTokens: 4096,
  signal: new AbortController().signal,
});

describe('MastraReasoningModel', () => {
  const originalKey = process.env.OPENAI_API_KEY;

  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'sk-test-chave-de-teste-123456';
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
  });

  it('devolve o pedido de tool sem a Mastra executá-la, com uma única chamada ao modelo', async () => {
    const { model, prompts } = fakeLanguageModel([
      [{ type: 'tool-call', toolCallId: 'call_1', toolName: 'get_temperature', input: '{"latitude":-23.5,"longitude":-46.6}' }],
    ]);
    const { tool, execute } = temperatureTool();

    const decision = await new FakeBackedReasoningModel(model).reason(
      request([{ role: 'user', content: 'Quanto faz em São Paulo?' }], [tool]),
    );

    expect(decision).toEqual({
      type: 'tool_calls',
      thought: null,
      toolCalls: [{ id: 'call_1', toolId: 'get_temperature', input: { latitude: -23.5, longitude: -46.6 } }],
      usage: { inputTokens: 1, outputTokens: 1 },
    });
    expect(execute).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(1);
  });

  it('envia o teto de tokens de saída ao provedor e devolve o uso reportado', async () => {
    const { model, maxOutputTokens } = (() => {
      const calls: Array<number | undefined> = [];
      const base = fakeLanguageModel([[{ type: 'text', text: 'Oi.' }]]);
      const original = base.model.doGenerate.bind(base.model);
      base.model.doGenerate = async (options: { prompt: unknown[]; toolChoice?: unknown; maxOutputTokens?: number }) => {
        calls.push(options.maxOutputTokens);
        return original(options);
      };
      return { model: base.model, maxOutputTokens: calls };
    })();

    const decision = await new FakeBackedReasoningModel(model).reason({
      ...request([{ role: 'user', content: 'Oi' }]),
      maxOutputTokens: 777,
    });

    expect(maxOutputTokens).toEqual([777]);
    expect(decision.usage).toEqual({ inputTokens: 1, outputTokens: 1 });
  });

  it('forcedToolId obriga o modelo a pedir a tool; sem ele a escolha é automática', async () => {
    const { tool } = temperatureTool();
    const forced = fakeLanguageModel([
      [{ type: 'tool-call', toolCallId: 'c1', toolName: 'get_temperature', input: '{"latitude":1,"longitude":2}' }],
    ]);
    await new FakeBackedReasoningModel(forced.model).reason({
      ...request([{ role: 'user', content: 'oi' }], [tool]),
      forcedToolId: 'get_temperature',
    });
    expect(forced.toolChoices[0]).toEqual({ type: 'tool', toolName: 'get_temperature' });

    const free = fakeLanguageModel([[{ type: 'text', text: 'ok' }]]);
    await new FakeBackedReasoningModel(free.model).reason(request([{ role: 'user', content: 'oi' }], [tool]));
    expect(free.toolChoices[0]).toEqual({ type: 'auto' });
  });

  it('devolve a resposta final quando o modelo responde só com texto', async () => {
    const { model } = fakeLanguageModel([[{ type: 'text', text: 'Faz 21 °C.' }]]);

    const decision = await new FakeBackedReasoningModel(model).reason(request([{ role: 'user', content: 'Oi' }]));

    expect(decision).toEqual({
      type: 'final_answer',
      text: 'Faz 21 °C.',
      usage: { inputTokens: 1, outputTokens: 1 },
    });
  });

  it('guarda o texto que acompanha o pedido de tool como thought', async () => {
    const { model } = fakeLanguageModel([
      [
        { type: 'text', text: 'Vou consultar.' },
        { type: 'tool-call', toolCallId: 'call_1', toolName: 'get_temperature', input: '{"latitude":1,"longitude":2}' },
      ],
    ]);
    const { tool } = temperatureTool();

    const decision = await new FakeBackedReasoningModel(model).reason(request([{ role: 'user', content: 'Oi' }], [tool]));

    expect(decision).toMatchObject({ type: 'tool_calls', thought: 'Vou consultar.' });
  });

  it('entrega ao modelo o objetivo, o pedido anterior e a observação da tool (histórico do loop)', async () => {
    const { model, prompts } = fakeLanguageModel([[{ type: 'text', text: 'Faz 21 °C.' }]]);
    const { tool } = temperatureTool();

    await new FakeBackedReasoningModel(model).reason(
      request(
        [
          { role: 'user', content: 'Quanto faz?' },
          { role: 'assistant', text: null, toolCalls: [{ id: 'call_1', toolId: 'get_temperature', input: { latitude: 1, longitude: 2 } }] },
          { role: 'tool', results: [{ toolCallId: 'call_1', toolId: 'get_temperature', content: '{"temperature":21}' }] },
        ],
        [tool],
      ),
    );

    const roles = (prompts[0] as Array<{ role: string; content: unknown }>).map((message) => {
      const kinds = Array.isArray(message.content) ? (message.content as Array<{ type: string }>).map((part) => part.type) : ['text'];
      return `${message.role}:${kinds.join(',')}`;
    });
    expect(roles).toEqual(['system:text', 'user:text', 'assistant:tool-call', 'tool:tool-result']);
  });

  it('usa o modelo e a chave do servidor para o provedor OpenAI', async () => {
    const { model } = fakeLanguageModel([[{ type: 'text', text: 'ok' }]]);
    const reasoning = new FakeBackedReasoningModel(model);

    await reasoning.reason(request([{ role: 'user', content: 'Oi' }]));

    expect(reasoning.built).toEqual([{ modelId: 'gpt-4.1-mini', apiKey: 'sk-test-chave-de-teste-123456' }]);
  });

  it('sem OPENAI_API_KEY lança MissingProviderKeyError sem chamar o modelo', async () => {
    delete process.env.OPENAI_API_KEY;
    const { model, prompts } = fakeLanguageModel([[{ type: 'text', text: 'ok' }]]);

    await expect(new FakeBackedReasoningModel(model).reason(request([{ role: 'user', content: 'Oi' }]))).rejects.toBeInstanceOf(
      MissingProviderKeyError,
    );
    expect(prompts).toHaveLength(0);
  });

  it('remove a chave de qualquer erro do provedor', async () => {
    const { model } = fakeLanguageModel([new Error('Incorrect API key provided: sk-test-chave-de-teste-123456')]);

    const result = new FakeBackedReasoningModel(model).reason(request([{ role: 'user', content: 'Oi' }]));

    await expect(result).rejects.toThrow('sk-***');
    await expect(result).rejects.not.toThrow(/chave-de-teste/);
  });
});
