/** Mini Pinecone Local em memória, só o que o adapter usa, atrás de um `fetch` falso. */

type Vector = { id: string; values: number[]; metadata: unknown };

export type FakePinecone = {
  fetch: typeof fetch;
  requests: Array<{ method: string; url: string; headers: Headers; body: unknown }>;
  indexes: Map<string, { dimension: number; ready: boolean }>;
  vectors: Map<string, Vector>;
  /** Faz as próximas chamadas falharem com erro de rede (container parado). */
  down: boolean;
  /** Status HTTP forçado para as chamadas do plano de dados. */
  dataStatus: number | null;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function createFakePinecone(options: { indexReadyAfterPolls?: number } = {}): FakePinecone {
  let polls = 0;
  const state: FakePinecone = {
    requests: [],
    indexes: new Map(),
    vectors: new Map(),
    down: false,
    dataStatus: null,
    fetch: undefined as unknown as typeof fetch,
  };

  state.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    if (state.down) throw new TypeError('fetch failed');
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    state.requests.push({ method, url: url.toString(), headers: new Headers(init.headers), body });

    if (url.port === '5080') {
      const match = url.pathname.match(/^\/indexes\/(.+)$/);
      if (method === 'GET' && match) {
        const index = state.indexes.get(decodeURIComponent(match[1]!));
        if (!index) return json({ error: 'not found' }, 404);
        polls += 1;
        const ready = index.ready || polls > (options.indexReadyAfterPolls ?? 0);
        return json({ dimension: index.dimension, host: 'localhost:5081', status: { ready } });
      }
      if (method === 'POST' && url.pathname === '/indexes') {
        const name = String(body?.name);
        if (state.indexes.has(name)) return json({ error: 'exists' }, 409);
        state.indexes.set(name, { dimension: Number(body?.dimension), ready: true });
        return json({ name }, 201);
      }
      return json({}, 404);
    }

    if (state.dataStatus !== null) return json({ error: 'forçado' }, state.dataStatus);

    if (method === 'POST' && url.pathname === '/vectors/upsert') {
      const vectors = (body?.vectors as Vector[] | undefined) ?? [];
      for (const vector of vectors) state.vectors.set(vector.id, vector);
      return json({ upsertedCount: vectors.length });
    }
    if (method === 'POST' && url.pathname === '/vectors/delete') {
      for (const id of (body?.ids as string[]) ?? []) state.vectors.delete(id);
      return json({});
    }
    if (method === 'GET' && url.pathname === '/vectors/list') {
      const prefix = url.searchParams.get('prefix') ?? '';
      const limit = Number(url.searchParams.get('limit') ?? 100);
      const offset = Number(url.searchParams.get('paginationToken') ?? 0);
      const ids = [...state.vectors.keys()].filter((id) => id.startsWith(prefix)).sort();
      const page = ids.slice(offset, offset + limit);
      const next = offset + limit < ids.length ? String(offset + limit) : undefined;
      return json({ vectors: page.map((id) => ({ id })), pagination: next ? { next } : undefined });
    }
    if (method === 'GET' && url.pathname === '/vectors/fetch') {
      const vectors: Record<string, Vector> = {};
      for (const id of url.searchParams.getAll('ids')) {
        const found = state.vectors.get(id);
        if (found) vectors[id] = found;
      }
      return json({ vectors });
    }
    if (method === 'POST' && url.pathname === '/query') {
      const query = body?.vector as number[];
      const matches = [...state.vectors.values()]
        .map((vector) => ({
          id: vector.id,
          metadata: vector.metadata,
          score: vector.values.reduce((sum, value, index) => sum + value * (query[index] ?? 0), 0),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, Number(body?.topK));
      return json({ matches });
    }
    return json({}, 404);
  }) as typeof fetch;

  return state;
}
