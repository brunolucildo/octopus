import { ToolExecutionError } from '../../domain/errors.js';
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from '../../application/ports/web-search-provider.js';

const SEARCH_URL = 'https://api.tavily.com/search';

const NOT_CONFIGURED = 'Busca na web não configurada no servidor (TAVILY_API_KEY).';
const QUOTA_MESSAGE = 'O limite de uso da busca na web foi atingido. Tente mais tarde.';
const REJECTED_MESSAGE = 'A busca na web recusou a chave configurada no servidor.';
const GENERIC_MESSAGE = 'Não foi possível consultar a busca na web.';

type Env = Readonly<Record<string, string | undefined>>;

function toHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** Lê `results[]` da resposta; item sem título ou sem URL `http(s)` é descartado. */
export function parseTavilyResults(body: unknown, maxResults: number): WebSearchResult[] {
  const items = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(items)) return [];

  const results: WebSearchResult[] = [];
  for (const item of items as Array<Record<string, unknown> | null>) {
    if (results.length >= maxResults) break;
    const url = toHttpUrl(item?.url);
    const title = text(item?.title, 200);
    if (url === null || title === '') continue;
    results.push({ title, url, snippet: text(item?.content, 300) });
  }
  return results;
}

/**
 * Pesquisa pela Tavily Search API (`POST https://api.tavily.com/search`, plano gratuito de 1 000 créditos/mês).
 * A chave (`TAVILY_API_KEY`) vem só do servidor e vai no cabeçalho `Authorization`; corpo e erro do provedor
 * nunca entram em mensagem, log ou resposta. Sem retry.
 */
export class TavilySearchProvider implements WebSearchProvider {
  constructor(
    private readonly env: Env = process.env,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async search({ query, maxResults, signal }: WebSearchRequest): Promise<WebSearchResult[]> {
    const key = this.env.TAVILY_API_KEY?.trim();
    if (!key) throw new ToolExecutionError(NOT_CONFIGURED);

    let response: Response;
    try {
      response = await this.fetchFn(SEARCH_URL, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ query, max_results: maxResults, search_depth: 'basic' }),
      });
    } catch {
      throw new ToolExecutionError(GENERIC_MESSAGE);
    }

    // 429 = limite por minuto; 432/433 = limite do plano estourado.
    if (response.status === 429 || response.status === 432 || response.status === 433) {
      throw new ToolExecutionError(QUOTA_MESSAGE);
    }
    if (response.status === 401 || response.status === 403) throw new ToolExecutionError(REJECTED_MESSAGE);
    if (!response.ok) throw new ToolExecutionError(GENERIC_MESSAGE);

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ToolExecutionError(GENERIC_MESSAGE);
    }
    return parseTavilyResults(body, maxResults);
  }
}
