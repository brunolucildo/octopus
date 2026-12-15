import { DEFAULT_AGENT_MODEL } from '../../domain/agent.js';
import { ToolExecutionError } from '../../domain/errors.js';
import type { ModelClient } from '../../application/ports/model-client.js';
import { AskOpenAiTool } from './ask-openai.tool.js';
import { MODEL_TOOL_MAX_OUTPUT_TOKENS, OpenAiModelClient, type GenerateText } from './openai-model.client.js';

const context = () => ({ signal: new AbortController().signal });

function setupTool(ask: ModelClient['ask']) {
  const askMock = vi.fn(ask);
  return { tool: new AskOpenAiTool({ ask: askMock }), askMock };
}

describe('AskOpenAiTool', () => {
  it('expõe id, descrição e não é sensível', () => {
    const { tool } = setupTool(async () => ({ text: 'ok', model: 'm' }));

    expect(tool.id).toBe('ask_openai');
    expect(tool.description).not.toBe('');
    expect('sensitive' in tool).toBe(false);
  });

  it('repassa prompt e system ao cliente e devolve texto e modelo', async () => {
    const { tool, askMock } = setupTool(async () => ({ text: 'Resposta', model: 'gpt-x' }));

    const result = await tool.execute({ prompt: 'Resuma isto', system: 'Seja breve' }, context());

    expect(result).toEqual({ text: 'Resposta', model: 'gpt-x' });
    expect(askMock).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'Resuma isto', system: 'Seja breve' }));
  });

  it('o sinal repassado ao cliente aborta junto com o run', async () => {
    const controller = new AbortController();
    const { tool, askMock } = setupTool(async () => ({ text: 'ok', model: 'm' }));

    await tool.execute({ prompt: 'oi' }, { signal: controller.signal });
    const signal = askMock.mock.calls[0]?.[0].signal;
    expect(signal?.aborted).toBe(false);

    controller.abort();
    expect(signal?.aborted).toBe(true);
  });

  it.each([
    ['prompt vazio', { prompt: '' }],
    ['prompt só com espaços', { prompt: '   ' }],
    ['prompt acima do limite', { prompt: 'a'.repeat(10_001) }],
    ['prompt ausente', {}],
    ['prompt em número', { prompt: 1 }],
    ['system vazio', { prompt: 'oi', system: '' }],
    ['campo desconhecido', { prompt: 'oi', model: 'outro' }],
  ])('o schema recusa %s', (_caso, input) => {
    const { tool } = setupTool(async () => ({ text: 'ok', model: 'm' }));

    expect(tool.inputSchema.safeParse(input).success).toBe(false);
  });

  it('mantém a mensagem de um ToolExecutionError do cliente', async () => {
    const { tool } = setupTool(async () => {
      throw new ToolExecutionError('A OpenAI devolveu uma resposta sem texto.');
    });

    await expect(tool.execute({ prompt: 'oi' }, context())).rejects.toThrow(
      new ToolExecutionError('A OpenAI devolveu uma resposta sem texto.'),
    );
  });

  it('troca qualquer outro erro por uma mensagem genérica, sem vazar detalhe nem chave', async () => {
    const { tool } = setupTool(async () => {
      throw new Error('401 Incorrect API key provided: sk-proj-abcdefgh1234');
    });

    const error = await tool.execute({ prompt: 'oi' }, context()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ToolExecutionError);
    expect((error as Error).message).toBe('Não foi possível consultar a OpenAI.');
  });
});

describe('OpenAiModelClient', () => {
  const key = 'sk-proj-chave-de-teste-123';

  function setupClient(env: Record<string, string | undefined>, generate: GenerateText = async () => ' Olá! ') {
    const generateMock = vi.fn(generate);
    return { client: new OpenAiModelClient(env, generateMock), generateMock };
  }
  const signal = () => new AbortController().signal;

  it('usa OPENAI_API_KEY, o modelo padrão dos agentes, o limite de tokens, o system, o prompt e o sinal, e devolve o texto', async () => {
    const { client, generateMock } = setupClient({ OPENAI_API_KEY: key });
    const abort = signal();

    const result = await client.ask({ prompt: 'Oi', system: 'Seja breve', signal: abort });

    expect(generateMock).toHaveBeenCalledWith({
      apiKey: key,
      model: DEFAULT_AGENT_MODEL,
      system: 'Seja breve',
      prompt: 'Oi',
      maxOutputTokens: MODEL_TOOL_MAX_OUTPUT_TOKENS,
      signal: abort,
    });
    expect(result).toEqual({ text: 'Olá!', model: DEFAULT_AGENT_MODEL });
  });

  it('usa o modelo de OPENAI_TOOL_MODEL quando definido e uma instrução padrão sem system', async () => {
    const { client, generateMock } = setupClient({ OPENAI_API_KEY: key, OPENAI_TOOL_MODEL: 'gpt-teste' });

    const result = await client.ask({ prompt: 'Oi', signal: signal() });

    expect(generateMock.mock.calls[0]?.[0]).toMatchObject({ model: 'gpt-teste' });
    expect(generateMock.mock.calls[0]?.[0].system).not.toBe('');
    expect(result.model).toBe('gpt-teste');
  });

  it('falha sem chamar o modelo quando a chave não está configurada', async () => {
    const { client, generateMock } = setupClient({ OPENAI_API_KEY: '  ' });

    await expect(client.ask({ prompt: 'Oi', signal: signal() })).rejects.toThrow(
      new ToolExecutionError('Chave da OpenAI não configurada no servidor (OPENAI_API_KEY).'),
    );
    expect(generateMock).not.toHaveBeenCalled();
  });

  it.each([
    ['vazia', ''],
    ['só com espaços', '  \n '],
  ])('falha quando a resposta vem %s', async (_caso, text) => {
    const { client } = setupClient({ OPENAI_API_KEY: key }, async () => text);

    await expect(client.ask({ prompt: 'Oi', signal: signal() })).rejects.toThrow(
      new ToolExecutionError('A OpenAI devolveu uma resposta sem texto.'),
    );
  });

  it('não vaza a chave nem o erro original quando a chamada falha', async () => {
    const { client } = setupClient({ OPENAI_API_KEY: key }, async () => {
      throw new Error(`boom ${key}`);
    });

    const error = await client.ask({ prompt: 'Oi', signal: signal() }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ToolExecutionError);
    expect((error as Error).message).toBe('Não foi possível consultar a OpenAI.');
    expect((error as Error).message).not.toContain(key);
  });

  it('avisa que não respondeu a tempo quando o sinal já abortou', async () => {
    const controller = new AbortController();
    const { client } = setupClient({ OPENAI_API_KEY: key }, async () => {
      controller.abort();
      throw new Error('aborted');
    });

    await expect(client.ask({ prompt: 'Oi', signal: controller.signal })).rejects.toThrow(
      new ToolExecutionError('A OpenAI não respondeu a tempo.'),
    );
  });
});
