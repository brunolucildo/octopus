import { ToolExecutionError } from '../../domain/errors.js';
import type { WebSearchProvider, WebSearchResult } from '../../application/ports/web-search-provider.js';
import { TavilySearchProvider, parseTavilyResults } from './tavily-search.provider.js';
import { WebSearchTool } from './web-search.tool.js';

const context = () => ({ signal: new AbortController().signal });
const result = (n: number): WebSearchResult => ({ title: `Título ${n}`, url: `https://exemplo.com/${n}`, snippet: `Trecho ${n}` });

function setupTool(search: WebSearchProvider['search']) {
  const searchMock = vi.fn(search);
  return { tool: new WebSearchTool({ search: searchMock }), searchMock };
}

describe('WebSearchTool', () => {
  it('expõe id e descrição', () => {
    const { tool } = setupTool(async () => []);

    expect(tool.id).toBe('web_search');
    expect(tool.description).not.toBe('');
  });

  it('pesquisa com 5 resultados por padrão e devolve a consulta e os resultados', async () => {
    const { tool, searchMock } = setupTool(async () => [result(1), result(2)]);

    const output = await tool.execute({ query: 'nestjs' }, context());

    expect(output).toEqual({ query: 'nestjs', results: [result(1), result(2)] });
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({ query: 'nestjs', maxResults: 5 }));
  });

  it('respeita maxResults e corta resultados a mais do provedor', async () => {
    const { tool, searchMock } = setupTool(async () => [result(1), result(2), result(3)]);

    const output = await tool.execute({ query: 'nestjs', maxResults: 2 }, context());

    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({ maxResults: 2 }));
    expect(output.results).toHaveLength(2);
  });

  it('devolve results vazio quando não há resultado', async () => {
    const { tool } = setupTool(async () => []);

    await expect(tool.execute({ query: 'xyzzy' }, context())).resolves.toEqual({ query: 'xyzzy', results: [] });
  });

  it('o sinal repassado ao provedor aborta junto com o run', async () => {
    const controller = new AbortController();
    const { tool, searchMock } = setupTool(async () => []);

    await tool.execute({ query: 'x' }, { signal: controller.signal });
    const signal = searchMock.mock.calls[0]?.[0].signal;
    expect(signal?.aborted).toBe(false);

    controller.abort();
    expect(signal?.aborted).toBe(true);
  });

  it.each([
    ['pesquisa vazia', { query: '' }],
    ['pesquisa só com espaços', { query: '   ' }],
    ['pesquisa acima de 200 caracteres', { query: 'a'.repeat(201) }],
    ['pesquisa ausente', {}],
    ['maxResults 0', { query: 'x', maxResults: 0 }],
    ['maxResults 11', { query: 'x', maxResults: 11 }],
    ['maxResults fracionário', { query: 'x', maxResults: 2.5 }],
    ['maxResults em texto', { query: 'x', maxResults: '3' }],
    ['campo desconhecido', { query: 'x', site: 'a.com' }],
  ])('o schema recusa %s', (_caso, input) => {
    const { tool } = setupTool(async () => []);

    expect(tool.inputSchema.safeParse(input).success).toBe(false);
  });

  it('mantém a mensagem de um ToolExecutionError do provedor', async () => {
    const { tool } = setupTool(async () => {
      throw new ToolExecutionError('O limite de uso da busca na web foi atingido. Tente mais tarde.');
    });

    await expect(tool.execute({ query: 'x' }, context())).rejects.toThrow(
      new ToolExecutionError('O limite de uso da busca na web foi atingido. Tente mais tarde.'),
    );
  });

  it('troca qualquer outro erro por mensagem genérica', async () => {
    const { tool } = setupTool(async () => {
      throw new Error('ECONNRESET 10.0.0.1');
    });

    const error = await tool.execute({ query: 'x' }, context()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ToolExecutionError);
    expect((error as Error).message).toBe('Não foi possível consultar a busca na web.');
  });
});

const apiBody = {
  results: [
    { title: 'NestJS   framework', url: 'https://nestjs.com/', content: 'Framework\nprogressivo para Node.', score: 0.9 },
    { title: 'Documentação', url: 'https://docs.nestjs.com/intro', content: 'Guia de início.', score: 0.8 },
    { title: 'Link perigoso', url: 'javascript:alert(1)', content: 'x' },
    { title: ' ', url: 'https://exemplo.com/vazio', content: 'sem título' },
    { title: 'Sem url', content: 'x' },
  ],
};

describe('parseTavilyResults', () => {
  it('extrai título, URL e trecho, normaliza espaços e descarta item sem título ou sem URL http(s)', () => {
    expect(parseTavilyResults(apiBody, 10)).toEqual([
      { title: 'NestJS framework', url: 'https://nestjs.com/', snippet: 'Framework progressivo para Node.' },
      { title: 'Documentação', url: 'https://docs.nestjs.com/intro', snippet: 'Guia de início.' },
    ]);
  });

  it('respeita o máximo de resultados e corta o trecho em 300 caracteres', () => {
    expect(parseTavilyResults(apiBody, 1)).toHaveLength(1);
    const long = parseTavilyResults({ results: [{ title: 't', url: 'https://a.com', content: 'a'.repeat(500) }] }, 1);
    expect(long[0]?.snippet).toHaveLength(300);
  });

  it.each([[{}], [{ results: 'x' }], [null], ['texto']])('devolve lista vazia para corpo sem results válidos (%j)', (body) => {
    expect(parseTavilyResults(body, 5)).toEqual([]);
  });
});

describe('TavilySearchProvider', () => {
  const key = 'tvly-chave-de-teste-123';
  const env = { TAVILY_API_KEY: key };
  const base = { query: 'nestjs framework', maxResults: 3, signal: new AbortController().signal };
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  function setupProvider(fetchFn: typeof fetch, environment: Record<string, string | undefined> = env) {
    const fetchMock = vi.fn(fetchFn);
    return { provider: new TavilySearchProvider(environment, fetchMock), fetchMock };
  }

  it('faz POST em api.tavily.com/search com a chave no cabeçalho, query e max_results no corpo, e devolve os resultados', async () => {
    const { provider, fetchMock } = setupProvider(async () => jsonResponse(apiBody));

    const results = await provider.search({ ...base, query: 'nest & js' });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.tavily.com/search');
    expect(init.method).toBe('POST');
    expect(init.signal).toBe(base.signal);
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${key}`);
    expect(String(url)).not.toContain(key);
    expect(JSON.parse(init.body as string)).toEqual({ query: 'nest & js', max_results: 3, search_depth: 'basic' });
    expect(results).toHaveLength(2);
  });

  it('devolve [] quando a API não traz resultados', async () => {
    const { provider } = setupProvider(async () => jsonResponse({ results: [] }));

    await expect(provider.search(base)).resolves.toEqual([]);
  });

  it.each([
    ['sem chave', {}],
    ['com chave em branco', { TAVILY_API_KEY: '  ' }],
  ])('falha sem chamar a API quando o servidor está %s', async (_caso, environment) => {
    const { provider, fetchMock } = setupProvider(async () => jsonResponse(apiBody), environment);

    await expect(provider.search(base)).rejects.toThrow(
      new ToolExecutionError('Busca na web não configurada no servidor (TAVILY_API_KEY).'),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['429', () => jsonResponse({}, 429), 'O limite de uso da busca na web foi atingido. Tente mais tarde.'],
    ['432 (limite do plano)', () => jsonResponse({}, 432), 'O limite de uso da busca na web foi atingido. Tente mais tarde.'],
    ['433 (limite do plano)', () => jsonResponse({}, 433), 'O limite de uso da busca na web foi atingido. Tente mais tarde.'],
    ['401 (chave inválida)', () => jsonResponse({ detail: { error: `Unauthorized: invalid API key ${key}` } }, 401), 'A busca na web recusou a chave configurada no servidor.'],
    ['403', () => jsonResponse({}, 403), 'A busca na web recusou a chave configurada no servidor.'],
    ['400', () => jsonResponse({ detail: { error: 'Query is invalid' } }, 400), 'Não foi possível consultar a busca na web.'],
    ['500', () => new Response('x', { status: 500 }), 'Não foi possível consultar a busca na web.'],
    ['corpo que não é JSON', () => new Response('<html>', { status: 200 }), 'Não foi possível consultar a busca na web.'],
  ])('falha com mensagem segura quando recebe %s', async (_caso, makeResponse, message) => {
    const { provider } = setupProvider(async () => makeResponse());

    const error = await provider.search(base).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ToolExecutionError);
    expect((error as Error).message).toBe(message);
    expect((error as Error).message).not.toContain(key);
  });

  it('falha sem vazar o erro original quando a rede falha', async () => {
    const { provider } = setupProvider(async () => {
      throw new TypeError(`fetch failed: Authorization Bearer ${key}`);
    });

    const error = await provider.search(base).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ToolExecutionError);
    expect((error as Error).message).toBe('Não foi possível consultar a busca na web.');
  });

  it('não repete a chamada quando a API recusa', async () => {
    const { provider, fetchMock } = setupProvider(async () => jsonResponse({}, 429));

    await provider.search(base).catch(() => undefined);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
