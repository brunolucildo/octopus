export type WebSearchResult = {
  title: string;
  /** URL absoluta `http(s)` do resultado. */
  url: string;
  snippet: string;
};

export type WebSearchRequest = {
  query: string;
  maxResults: number;
  signal: AbortSignal;
};

/** Pesquisa na web. Falha, bloqueio ou página ilegível viram `ToolExecutionError`; "sem resultado" é `[]`. */
export interface WebSearchProvider {
  search(request: WebSearchRequest): Promise<WebSearchResult[]>;
}
