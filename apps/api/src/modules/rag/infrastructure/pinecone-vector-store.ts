import { z } from 'zod';
import type { VectorStore } from '../application/ports/vector-store.js';
import { VectorStoreFailedError, VectorStoreUnavailableError } from '../domain/errors.js';
import {
  isSourceRecordId,
  SOURCE_TYPES,
  sourcePrefix,
  toSource,
  type ChunkMetadata,
  type SearchHit,
  type Source,
  type VectorRecord,
} from '../domain/source.js';
import type { RagConfig } from './rag-config.js';

export const PINECONE_API_VERSION = '2025-01';
export const PINECONE_TIMEOUT_MS = 15_000;
const UPSERT_BATCH = 100;
const FETCH_BATCH = 100;
const DELETE_BATCH = 1_000;
const LIST_PAGE = 100;
const READY_ATTEMPTS = 20;
const READY_DELAY_MS = 500;

const metadataSchema = z.object({
  sourceId: z.string(),
  sourceName: z.string(),
  sourceType: z.enum(SOURCE_TYPES),
  chunkIndex: z.number().int(),
  chunkCount: z.number().int(),
  characters: z.number().int(),
  createdAt: z.string(),
  text: z.string(),
});

const indexModelSchema = z.object({
  dimension: z.number().int(),
  host: z.string().min(1),
  status: z.object({ ready: z.boolean() }).partial().optional(),
});
const queryResponseSchema = z.object({
  matches: z.array(z.object({ score: z.number(), metadata: z.unknown().optional() })).default([]),
});
const listResponseSchema = z.object({
  vectors: z.array(z.object({ id: z.string() })).default([]),
  pagination: z.object({ next: z.string().optional() }).nullish(),
});
const fetchResponseSchema = z.object({
  vectors: z.record(z.string(), z.object({ metadata: z.unknown().optional() })).default({}),
});

type Method = 'GET' | 'POST';
type Sleep = (ms: number) => Promise<void>;

const defaultSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseMetadata(value: unknown): ChunkMetadata | null {
  const result = metadataSchema.safeParse(value);
  return result.success ? result.data : null;
}

function withScheme(host: string): string {
  return /^https?:\/\//.test(host) ? host.replace(/\/+$/, '') : `http://${host.replace(/\/+$/, '')}`;
}

/**
 * Índice único do Pinecone Local pela API REST (controle em `controllerUrl`, dados no host do índice).
 * O índice é criado sob demanda e de forma idempotente; a conexão é preguiçosa, então a API sobe sem o
 * Docker. Rede fora do ar ou 5xx viram `VectorStoreUnavailableError`; corpo e erro do Pinecone nunca
 * entram em mensagem ou log.
 */
export class PineconeVectorStore implements VectorStore {
  private host: Promise<string> | null = null;

  constructor(
    private readonly config: RagConfig,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly sleep: Sleep = defaultSleep,
  ) {}

  async upsert(records: readonly VectorRecord[]): Promise<void> {
    for (let start = 0; start < records.length; start += UPSERT_BATCH) {
      const vectors = records.slice(start, start + UPSERT_BATCH).map(({ id, values, metadata }) => ({
        id,
        values,
        metadata,
      }));
      await this.data('POST', '/vectors/upsert', { vectors });
    }
  }

  async query(vector: readonly number[], topK: number): Promise<SearchHit[]> {
    const response = queryResponseSchema.safeParse(
      await this.data('POST', '/query', { vector, topK, includeMetadata: true, includeValues: false }),
    );
    if (!response.success) throw new VectorStoreFailedError();

    const hits: SearchHit[] = [];
    for (const match of response.data.matches) {
      const metadata = parseMetadata(match.metadata);
      if (metadata === null) continue;
      hits.push({
        sourceId: metadata.sourceId,
        sourceName: metadata.sourceName,
        chunkIndex: metadata.chunkIndex,
        score: match.score,
        text: metadata.text,
      });
    }
    return hits;
  }

  async listSources(): Promise<Source[]> {
    const ids = (await this.listIds()).filter(isSourceRecordId);
    const sources: Source[] = [];
    for (let start = 0; start < ids.length; start += FETCH_BATCH) {
      const query = ids
        .slice(start, start + FETCH_BATCH)
        .map((id) => `ids=${encodeURIComponent(id)}`)
        .join('&');
      const response = fetchResponseSchema.safeParse(await this.data('GET', `/vectors/fetch?${query}`));
      if (!response.success) throw new VectorStoreFailedError();
      for (const vector of Object.values(response.data.vectors)) {
        const metadata = parseMetadata(vector.metadata);
        if (metadata !== null) sources.push(toSource(metadata));
      }
    }
    return sources.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async deleteSource(sourceId: string): Promise<number> {
    const ids = await this.listIds(sourcePrefix(sourceId));
    for (let start = 0; start < ids.length; start += DELETE_BATCH) {
      await this.data('POST', '/vectors/delete', { ids: ids.slice(start, start + DELETE_BATCH) });
    }
    return ids.length;
  }

  private async listIds(prefix?: string): Promise<string[]> {
    const ids: string[] = [];
    let token: string | undefined;
    do {
      const params = new URLSearchParams({ limit: String(LIST_PAGE) });
      if (prefix !== undefined) params.set('prefix', prefix);
      if (token !== undefined) params.set('paginationToken', token);
      const response = listResponseSchema.safeParse(await this.data('GET', `/vectors/list?${params.toString()}`));
      if (!response.success) throw new VectorStoreFailedError();
      ids.push(...response.data.vectors.map((vector) => vector.id));
      token = response.data.pagination?.next;
    } while (token !== undefined && token !== '');
    return ids;
  }

  /** Chamada ao plano de dados do índice; se o Pinecone caiu ou foi recriado, esquece o host em cache. */
  protected async data(method: Method, path: string, body?: unknown): Promise<unknown> {
    const host = await this.resolveHost();
    try {
      return await this.send(method, `${host}${path}`, body);
    } catch (error) {
      if (error instanceof VectorStoreUnavailableError) this.host = null;
      throw error;
    }
  }

  private resolveHost(): Promise<string> {
    this.host ??= this.ensureIndex().catch((error: unknown) => {
      this.host = null;
      throw error;
    });
    return this.host;
  }

  private async ensureIndex(): Promise<string> {
    const { dimension, indexName, controllerUrl } = this.config;
    if (dimension === undefined) {
      throw new VectorStoreUnavailableError(
        'Modelo de embeddings desconhecido. Configure RAG_EMBEDDING_MODEL com um modelo suportado.',
      );
    }

    let created = false;
    for (let attempt = 0; attempt < READY_ATTEMPTS; attempt += 1) {
      const response = await this.request('GET', `${controllerUrl}/indexes/${encodeURIComponent(indexName)}`);
      if (response.status === 404 && !created) {
        await this.createIndex(dimension);
        created = true;
        continue;
      }
      this.assertSuccess(response);

      const parsed = indexModelSchema.safeParse(await this.readJson(response));
      if (!parsed.success) throw new VectorStoreFailedError();
      if (parsed.data.dimension !== dimension) {
        throw new VectorStoreUnavailableError(
          `O índice "${indexName}" tem dimensão ${parsed.data.dimension}, mas o modelo de embeddings configurado gera ${dimension}. ` +
            'Use outro PINECONE_INDEX_NAME ou recrie o índice.',
        );
      }
      if (parsed.data.status?.ready !== false) return withScheme(parsed.data.host);
      await this.sleep(READY_DELAY_MS);
    }
    throw new VectorStoreUnavailableError('O índice da base vetorial não ficou pronto a tempo. Tente novamente.');
  }

  private async createIndex(dimension: number): Promise<void> {
    const response = await this.request('POST', `${this.config.controllerUrl}/indexes`, {
      name: this.config.indexName,
      dimension,
      metric: 'cosine',
      spec: { serverless: { cloud: 'aws', region: 'us-east-1' } },
    });
    // 409: outra chamada concorrente criou o índice primeiro; segue para o describe.
    if (response.status === 409) return;
    this.assertSuccess(response);
  }

  private async send(method: Method, url: string, body?: unknown): Promise<unknown> {
    const response = await this.request(method, url, body);
    this.assertSuccess(response);
    return this.readJson(response);
  }

  private async request(method: Method, url: string, body?: unknown): Promise<Response> {
    try {
      const response = await this.fetchFn(url, {
        method,
        signal: AbortSignal.timeout(PINECONE_TIMEOUT_MS),
        headers: {
          'api-key': this.config.apiKey,
          'x-pinecone-api-version': PINECONE_API_VERSION,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.status >= 500) throw new VectorStoreUnavailableError();
      return response;
    } catch (error) {
      if (error instanceof VectorStoreUnavailableError) throw error;
      throw new VectorStoreUnavailableError();
    }
  }

  private assertSuccess(response: Response): void {
    if (!response.ok) throw new VectorStoreFailedError();
  }

  private async readJson(response: Response): Promise<unknown> {
    const text = await response.text();
    if (text === '') return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new VectorStoreFailedError();
    }
  }
}
