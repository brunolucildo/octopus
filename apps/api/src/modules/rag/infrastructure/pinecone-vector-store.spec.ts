import { createFakePinecone } from '../../../../test/support/fake-pinecone.js';
import { VectorStoreFailedError, VectorStoreUnavailableError } from '../domain/errors.js';
import { buildVectorRecords } from '../domain/source.js';
import { PineconeVectorStore } from './pinecone-vector-store.js';
import { loadRagConfig, type RagConfig } from './rag-config.js';

const config = { ...loadRagConfig({}), dimension: 3 };
const noSleep = async () => undefined;

function recordsFor(sourceId: string, name: string, total: number, createdAt = new Date('2026-12-14T10:00:00Z')) {
  const chunks = Array.from({ length: total }, (_, index) => ({ index, text: `${name} trecho ${index}` }));
  return buildVectorRecords({
    sourceId,
    name,
    type: 'txt',
    characters: 100,
    createdAt,
    chunks,
    embeddings: chunks.map((_, index) => [index + 1, 0, 0]),
  });
}

function setup(options?: Parameters<typeof createFakePinecone>[0], overrides: RagConfig = config) {
  const pinecone = createFakePinecone(options);
  const store = new PineconeVectorStore(overrides, pinecone.fetch, noSleep);
  return { pinecone, store };
}

describe('PineconeVectorStore', () => {
  it('cria o índice sob demanda (dimensão do modelo, cosine) e o reaproveita', async () => {
    const { pinecone, store } = setup();
    await store.upsert(recordsFor('a', 'A', 2));
    await store.upsert(recordsFor('b', 'B', 1));

    expect(pinecone.indexes.get('multi-agents-rag')?.dimension).toBe(3);
    const creates = pinecone.requests.filter((request) => request.method === 'POST' && request.url.endsWith('/indexes'));
    expect(creates).toHaveLength(1);
    expect(creates[0]!.body).toMatchObject({ name: 'multi-agents-rag', dimension: 3, metric: 'cosine' });
    expect(pinecone.vectors.size).toBe(3);
  });

  it('operações concorrentes sobre um índice inexistente criam o índice uma única vez', async () => {
    const { pinecone, store } = setup();
    await Promise.all([store.upsert(recordsFor('a', 'A', 1)), store.listSources(), store.query([1, 0, 0], 3)]);
    expect(pinecone.requests.filter((r) => r.method === 'POST' && r.url.endsWith('/indexes'))).toHaveLength(1);
  });

  it('tolera 409 de outro processo que criou o índice antes', async () => {
    const { pinecone, store } = setup();
    pinecone.indexes.set('multi-agents-rag', { dimension: 3, ready: true });
    await expect(store.upsert(recordsFor('a', 'A', 1))).resolves.toBeUndefined();
  });

  it('espera o índice ficar pronto', async () => {
    const { store } = setup({ indexReadyAfterPolls: 3 });
    await expect(store.upsert(recordsFor('a', 'A', 1))).resolves.toBeUndefined();
  });

  it('manda a chave e a versão da API e usa o host do índice (com esquema)', async () => {
    const { pinecone, store } = setup();
    await store.upsert(recordsFor('a', 'A', 1));
    const upsert = pinecone.requests.find((request) => request.url.endsWith('/vectors/upsert'))!;
    expect(upsert.url).toBe('http://localhost:5081/vectors/upsert');
    expect(upsert.headers.get('api-key')).toBe('pclocal');
    expect(upsert.headers.get('x-pinecone-api-version')).toBeTruthy();
  });

  it('recusa índice existente com dimensão diferente da do modelo, sem gravar', async () => {
    const { pinecone, store } = setup();
    pinecone.indexes.set('multi-agents-rag', { dimension: 1536, ready: true });
    await expect(store.upsert(recordsFor('a', 'A', 1))).rejects.toThrow(/dimensão 1536/);
    expect(pinecone.vectors.size).toBe(0);
  });

  it('modelo desconhecido (sem dimensão) é erro de configuração', async () => {
    const { store } = setup(undefined, { ...config, dimension: undefined });
    await expect(store.upsert(recordsFor('a', 'A', 1))).rejects.toThrow(VectorStoreUnavailableError);
  });

  it('grava em lotes de 100', async () => {
    const { pinecone, store } = setup();
    await store.upsert(recordsFor('a', 'A', 250));
    const upserts = pinecone.requests.filter((request) => request.url.endsWith('/vectors/upsert'));
    expect(upserts.map((request) => (request.body as { vectors: unknown[] }).vectors.length)).toEqual([100, 100, 50]);
  });

  it('lista as fontes pelo trecho #0, da mais recente para a mais antiga, com paginação', async () => {
    const { store } = setup();
    await store.upsert(recordsFor('a', 'Antiga', 130, new Date('2026-12-14T09:00:00Z')));
    await store.upsert(recordsFor('b', 'Nova', 2, new Date('2026-12-14T11:00:00Z')));

    const sources = await store.listSources();
    expect(sources.map((source) => source.name)).toEqual(['Nova', 'Antiga']);
    expect(sources[1]).toMatchObject({ id: 'a', type: 'txt', chunkCount: 130, characters: 100 });
  });

  it('vetores sem o #0 (resíduo) não aparecem na lista', async () => {
    const { store } = setup();
    await store.upsert(recordsFor('a', 'A', 3).filter((record) => record.metadata.chunkIndex !== 0));
    expect(await store.listSources()).toEqual([]);
  });

  it('remove todos os vetores da fonte por prefixo, mesmo sem o #0, e devolve a contagem', async () => {
    const { pinecone, store } = setup();
    await store.upsert(recordsFor('a', 'A', 150));
    await store.upsert(recordsFor('b', 'B', 2));
    await store.upsert(recordsFor('c', 'C', 3).filter((record) => record.metadata.chunkIndex !== 0));

    expect(await store.deleteSource('a')).toBe(150);
    expect(await store.deleteSource('c')).toBe(2);
    expect(await store.deleteSource('inexistente')).toBe(0);
    expect([...pinecone.vectors.keys()].every((id) => id.startsWith('b#'))).toBe(true);
  });

  it('busca devolve os trechos com score e metadados, ignorando vetores sem metadados válidos', async () => {
    const { pinecone, store } = setup();
    await store.upsert(recordsFor('a', 'Manual', 3));
    pinecone.vectors.set('lixo#0', { id: 'lixo#0', values: [9, 9, 9], metadata: { qualquer: 'coisa' } });

    const hits = await store.query([1, 0, 0], 3);
    expect(hits).toHaveLength(2);
    expect(hits[0]).toMatchObject({ sourceId: 'a', sourceName: 'Manual', text: 'Manual trecho 2' });
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
  });

  it('container parado (erro de rede) e 5xx viram VectorStoreUnavailableError, sem expor detalhe', async () => {
    const { pinecone, store } = setup();
    await store.upsert(recordsFor('a', 'A', 1));

    pinecone.down = true;
    await expect(store.listSources()).rejects.toThrow(VectorStoreUnavailableError);

    pinecone.down = false;
    pinecone.dataStatus = 503;
    const error = await store.listSources().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(VectorStoreUnavailableError);
    expect((error as Error).message).toContain('docker compose up -d');
  });

  it('se o Pinecone foi recriado, esquece o host em cache e recria o índice na próxima chamada', async () => {
    const { pinecone, store } = setup();
    await store.upsert(recordsFor('a', 'A', 1));

    pinecone.down = true;
    await expect(store.listSources()).rejects.toThrow(VectorStoreUnavailableError);
    pinecone.down = false;
    pinecone.indexes.clear();
    pinecone.vectors.clear();

    expect(await store.listSources()).toEqual([]);
    expect(pinecone.indexes.has('multi-agents-rag')).toBe(true);
  });

  it('4xx inesperado ou resposta fora do formato viram VectorStoreFailedError', async () => {
    const { pinecone, store } = setup();
    await store.upsert(recordsFor('a', 'A', 1));
    pinecone.dataStatus = 400;
    await expect(store.listSources()).rejects.toThrow(VectorStoreFailedError);
  });
});
