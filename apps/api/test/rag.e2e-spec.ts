import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { configureApp } from './../src/app.config.js';
import { AppModule } from './../src/app.module.js';
import { withTestAuth } from './support/auth.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { MEMORIES_REPOSITORY } from './../src/modules/agents/application/ports/memories.repository.js';
import { REASONING_MODEL } from './../src/modules/agents/application/ports/reasoning-model.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { EMBEDDING_PROVIDER } from './../src/modules/rag/application/ports/embedding-provider.js';
import { VECTOR_STORE } from './../src/modules/rag/application/ports/vector-store.js';
import {
  EmbeddingsFailedError,
  EmbeddingsNotConfiguredError,
  VectorStoreUnavailableError,
} from './../src/modules/rag/domain/errors.js';
import {
  RAG_FILE_MAX_BYTES,
  RAG_SOURCE_NAME_MAX_LENGTH,
  RAG_TEXT_MAX_CHARS,
} from './../src/modules/rag/domain/limits.js';
import { scriptedModel } from './support/fake-reasoning-model.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryMemoriesRepository } from './support/in-memory-memories.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { FakeEmbeddingProvider, InMemoryVectorStore } from './support/rag-fakes.js';
import { makeBrokenDoc, makeDocx, makePdf } from './support/rag-fixtures.js';

const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff';

describe('Base de conhecimento /rag (e2e)', () => {
  let app: NestExpressApplication;
  let embeddings: FakeEmbeddingProvider;
  let store: InMemoryVectorStore;
  let model: ReturnType<typeof scriptedModel>;

  beforeEach(async () => {
    embeddings = new FakeEmbeddingProvider();
    store = new InMemoryVectorStore();
    model = scriptedModel([{ type: 'final_answer', text: 'ok' }]);
    const moduleFixture: TestingModule = await withTestAuth(Test.createTestingModule({ imports: [AppModule] }))
      .overrideProvider(AGENTS_REPOSITORY)
      .useValue(new InMemoryAgentsRepository())
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .overrideProvider(MEMORIES_REPOSITORY)
      .useValue(new InMemoryMemoriesRepository())
      .overrideProvider(REASONING_MODEL)
      .useValue({ reason: (request: Parameters<typeof model.reason>[0]) => model.reason(request) })
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue(embeddings)
      .overrideProvider(VECTOR_STORE)
      .useValue(store)
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  async function ingest(name: string, text: string) {
    const res = await http().post('/rag/sources/text').send({ name, text }).expect(201);
    return res.body as { id: string };
  }

  describe('POST /rag/sources/text', () => {
    it('201 com a Source e os vetores gravados', async () => {
      const res = await http()
        .post('/rag/sources/text')
        .send({ name: 'Política', text: 'A garantia dos produtos é de doze meses.' })
        .expect(201);

      expect(res.body).toMatchObject({ name: 'Política', type: 'text', chunkCount: 1, characters: 40 });
      expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(new Date(res.body.createdAt).toString()).not.toBe('Invalid Date');
      expect([...store.records.keys()]).toEqual([`${res.body.id}#0`]);
    });

    it('sem nome, usa "Texto colado em …"', async () => {
      const res = await http().post('/rag/sources/text').send({ text: 'algum texto' }).expect(201);
      expect(res.body.name).toMatch(/^Texto colado em /);
    });

    it('aceita o texto de exatamente RAG_TEXT_MAX_CHARS caracteres (corpo acima de 100 kB) e recusa com +1', async () => {
      await http().post('/rag/sources/text').send({ text: 'a'.repeat(RAG_TEXT_MAX_CHARS) }).expect(201);
      await http().post('/rag/sources/text').send({ text: 'a'.repeat(RAG_TEXT_MAX_CHARS + 1) }).expect(400);
    });

    it('aceita texto de máximo tamanho só com caracteres de 4 bytes e com muitas quebras de linha', async () => {
      await http().post('/rag/sources/text').send({ text: '😀'.repeat(RAG_TEXT_MAX_CHARS / 2) }).expect(201);
      await http().post('/rag/sources/text').send({ text: 'a\n'.repeat(RAG_TEXT_MAX_CHARS / 2) }).expect(201);
    });

    it('413 para corpo acima do limite do JSON', async () => {
      const huge = JSON.stringify({ text: 'a'.repeat(2 * 1024 * 1024 + 10) });
      await http().post('/rag/sources/text').set('content-type', 'application/json').send(huge).expect(413);
    });

    it('400 para texto vazio, nome vazio ou longo demais e campos desconhecidos', async () => {
      await http().post('/rag/sources/text').send({ text: '   ' }).expect(400);
      await http().post('/rag/sources/text').send({ name: ' ', text: 'x' }).expect(400);
      await http()
        .post('/rag/sources/text')
        .send({ name: 'n'.repeat(RAG_SOURCE_NAME_MAX_LENGTH + 1), text: 'x' })
        .expect(400);
      await http().post('/rag/sources/text').send({ text: 'x', extra: true }).expect(400);
      expect(store.records.size).toBe(0);
    });

    it('503 sem OPENAI_API_KEY, 502 se a OpenAI falha e 503 com o Pinecone fora do ar (nada gravado)', async () => {
      embeddings.failWith = new EmbeddingsNotConfiguredError();
      const missing = await http().post('/rag/sources/text').send({ text: 'x' }).expect(503);
      expect(missing.body.message).toMatch(/embeddings não configurado/);

      embeddings.failWith = new EmbeddingsFailedError();
      await http().post('/rag/sources/text').send({ text: 'x' }).expect(502);

      embeddings.failWith = null;
      store.failWith = new VectorStoreUnavailableError();
      const down = await http().post('/rag/sources/text').send({ text: 'x' }).expect(503);
      expect(down.body.message).toContain('docker compose up -d');
      expect(store.records.size).toBe(0);
    });
  });

  describe('POST /rag/sources/file', () => {
    it('201 para .txt, .md, .pdf e .docx, com o tipo e o nome do arquivo', async () => {
      const files = [
        { name: 'notas.txt', content: Buffer.from('anotações de texto simples'), type: 'txt' },
        { name: 'leia.md', content: Buffer.from('# Título\n\nmarkdown'), type: 'md' },
        { name: 'manual.pdf', content: makePdf('Manual de instrucoes do produto'), type: 'pdf' },
        { name: 'proposta.docx', content: makeDocx(['Proposta comercial 2026']), type: 'docx' },
      ];
      for (const file of files) {
        const res = await http().post('/rag/sources/file').attach('file', file.content, file.name).expect(201);
        expect(res.body).toMatchObject({ name: file.name, type: file.type });
        expect(res.body.chunkCount).toBeGreaterThanOrEqual(1);
      }
    });

    it('usa o campo name e preserva acentos no nome do arquivo', async () => {
      const named = await http()
        .post('/rag/sources/file')
        .field('name', 'Nome escolhido')
        .attach('file', Buffer.from('conteúdo'), 'a.txt')
        .expect(201);
      expect(named.body.name).toBe('Nome escolhido');

      const accented = await http().post('/rag/sources/file').attach('file', Buffer.from('conteúdo'), 'relatório final.txt').expect(201);
      expect(accented.body.name).toBe('relatório final.txt');
    });

    it('400 sem arquivo e com name inválido', async () => {
      await http().post('/rag/sources/file').field('name', 'x').expect(400);
      await http()
        .post('/rag/sources/file')
        .field('name', 'n'.repeat(RAG_SOURCE_NAME_MAX_LENGTH + 1))
        .attach('file', Buffer.from('oi'), 'a.txt')
        .expect(400);
    });

    it('415 para extensão fora da lista e para conteúdo que não bate com a extensão', async () => {
      await http().post('/rag/sources/file').attach('file', Buffer.from('MZ'), 'virus.exe').expect(415);
      await http().post('/rag/sources/file').attach('file', Buffer.from('só texto'), 'falso.pdf').expect(415);
      await http().post('/rag/sources/file').attach('file', Buffer.from('só texto'), 'falso.docx').expect(415);
      await http().post('/rag/sources/file').attach('file', Buffer.from('só texto'), 'falso.doc').expect(415);
      expect(store.records.size).toBe(0);
    });

    it('413 acima de 10 MiB sem processar e aceita exatamente 10 MiB', async () => {
      await http()
        .post('/rag/sources/file')
        .attach('file', Buffer.alloc(RAG_FILE_MAX_BYTES + 1, 97), 'grande.txt')
        .expect(413);
      expect(embeddings.calls).toHaveLength(0);

      // 10 MiB de texto gera mais de 500 trechos: passa do limite de tamanho do arquivo, mas é recusado depois (422).
      await http()
        .post('/rag/sources/file')
        .attach('file', Buffer.alloc(RAG_FILE_MAX_BYTES, 97), 'limite.txt')
        .expect(422);
    });

    it('422 para texto não UTF-8, PDF sem texto, PDF/docx/doc ilegíveis e arquivo vazio', async () => {
      await http().post('/rag/sources/file').attach('file', Buffer.from([0xff, 0xfe, 0x41]), 'ruim.txt').expect(422);
      const scanned = await http().post('/rag/sources/file').attach('file', makePdf('', false), 'escaneado.pdf').expect(422);
      expect(scanned.body.message).toMatch(/PDF escaneado/);
      await http().post('/rag/sources/file').attach('file', Buffer.from('%PDF-1.4 quebrado'), 'quebrado.pdf').expect(422);
      await http()
        .post('/rag/sources/file')
        .attach('file', Buffer.from([0x50, 0x4b, 0x03, 0x04, 9, 9]), 'quebrado.docx')
        .expect(422);
      await http().post('/rag/sources/file').attach('file', makeBrokenDoc(), 'quebrado.doc').expect(422);
      await http().post('/rag/sources/file').attach('file', makeBrokenDoc(), 'protegido.docx').expect(422);
      await http().post('/rag/sources/file').attach('file', Buffer.alloc(0), 'vazio.txt').expect(422);
      expect(store.records.size).toBe(0);
    });
  });

  describe('GET /rag/sources e DELETE /rag/sources/:id', () => {
    it('lista vazia, depois as fontes da mais recente para a mais antiga', async () => {
      expect((await http().get('/rag/sources').expect(200)).body).toEqual([]);

      const first = await ingest('Antiga', 'primeiro texto');
      await new Promise((resolve) => setTimeout(resolve, 5));
      const second = await ingest('Nova', 'segundo texto');

      const list = (await http().get('/rag/sources').expect(200)).body as Array<{ id: string; name: string }>;
      expect(list.map((source) => source.id)).toEqual([second.id, first.id]);
      expect(list[0]).toEqual(expect.objectContaining({ name: 'Nova', type: 'text', chunkCount: 1 }));
    });

    it('503 quando o Pinecone está fora do ar', async () => {
      store.failWith = new VectorStoreUnavailableError();
      await http().get('/rag/sources').expect(503);
    });

    it('204 remove a fonte (e só ela); 404 sem trechos; 400 para id inválido', async () => {
      const keep = await ingest('Fica', 'texto que fica');
      const drop = await ingest('Sai', 'texto que sai');

      await http().delete(`/rag/sources/${drop.id}`).expect(204);
      const list = (await http().get('/rag/sources').expect(200)).body as Array<{ id: string }>;
      expect(list.map((source) => source.id)).toEqual([keep.id]);

      await http().delete(`/rag/sources/${drop.id}`).expect(404);
      await http().delete(`/rag/sources/${UNKNOWN_ID}`).expect(404);
      await http().delete('/rag/sources/nao-e-uuid').expect(400);
    });

    it('remove também os resíduos de uma ingestão que falhou (sem o trecho #0), pelo sourceId', async () => {
      store.records.set(`${UNKNOWN_ID}#3`, {
        id: `${UNKNOWN_ID}#3`,
        values: [1],
        metadata: {} as never,
      });
      await http().delete(`/rag/sources/${UNKNOWN_ID}`).expect(204);
      expect(store.records.size).toBe(0);
    });
  });

  describe('POST /rag/search', () => {
    it('200 com os trechos ordenados por score, no máximo topK', async () => {
      await ingest('Garantia', 'A garantia dos produtos é de doze meses.');
      await ingest('Entrega', 'O prazo de entrega é de cinco dias úteis.');

      const res = await http().post('/rag/search').send({ query: 'garantia dos produtos', topK: 1 }).expect(200);
      expect(res.body.results).toHaveLength(1);
      expect(res.body.results[0]).toMatchObject({ sourceName: 'Garantia', chunkIndex: 0 });

      const all = await http().post('/rag/search').send({ query: 'garantia' }).expect(200);
      const scores = (all.body.results as Array<{ score: number }>).map((item) => item.score);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    });

    it('base vazia devolve results []', async () => {
      expect((await http().post('/rag/search').send({ query: 'qualquer' }).expect(200)).body).toEqual({ results: [] });
    });

    it('400 para pergunta vazia ou com 501 caracteres e topK fora de 1..10', async () => {
      await http().post('/rag/search').send({ query: '' }).expect(400);
      await http().post('/rag/search').send({ query: 'q'.repeat(501) }).expect(400);
      await http().post('/rag/search').send({ query: 'q', topK: 0 }).expect(400);
      await http().post('/rag/search').send({ query: 'q', topK: 11 }).expect(400);
      await http().post('/rag/search').send({ query: 'q', topK: 10 }).expect(200);
    });

    it('503/502 conforme a dependência que falhou', async () => {
      embeddings.failWith = new EmbeddingsNotConfiguredError();
      await http().post('/rag/search').send({ query: 'q' }).expect(503);
      embeddings.failWith = new EmbeddingsFailedError();
      await http().post('/rag/search').send({ query: 'q' }).expect(502);
    });
  });

  describe('uso pelos agentes', () => {
    it('run completo: o agente chama search_knowledge e o modelo recebe os trechos como observação', async () => {
      await ingest('Garantia', 'A garantia dos produtos é de doze meses.');
      await ingest('Entrega', 'O prazo de entrega é de cinco dias úteis.');
      model = scriptedModel([
        {
          type: 'tool_calls',
          thought: null,
          toolCalls: [{ id: 'c1', toolId: 'search_knowledge', input: { query: 'garantia dos produtos', topK: 1 } }],
        },
        { type: 'final_answer', text: 'Doze meses.' },
      ]);
      const agent = (
        await http()
          .post('/agents')
          .send({ name: 'Consultor', instructions: 'Consulte a base.', allowedTools: ['search_knowledge'] })
          .expect(201)
      ).body as { id: string };

      const run = await http().post(`/agents/${agent.id}/runs`).send({ input: 'Qual a garantia?' }).expect(201);
      expect(run.body).toMatchObject({ status: 'completed', output: 'Doze meses.' });

      // search_knowledge é prioritária: forçada na 1ª iteração e livre depois.
      expect(model.requests.map((request) => request.forcedToolId)).toEqual(['search_knowledge', undefined]);

      const secondCall = JSON.stringify(model.requests[1]!.messages);
      expect(secondCall).toContain('garantia dos produtos é de doze meses');
      expect(secondCall).toContain('Garantia');
      expect(secondCall).not.toContain('cinco dias');
    });

    it('agente sem a tool liberada não a recebe', async () => {
      const agent = (await http().post('/agents').send({ name: 'Sem tool', instructions: 'x' }).expect(201)).body as { id: string };
      await http().post(`/agents/${agent.id}/runs`).send({ input: 'Oi' }).expect(201);
      expect(model.requests[0]!.tools.map((tool) => tool.id)).not.toContain('search_knowledge');
      expect(model.requests[0]!.forcedToolId).toBeUndefined();
    });

    it('Pinecone fora do ar: a observação é ok:false genérica e o run continua', async () => {
      store.failWith = new VectorStoreUnavailableError();
      model = scriptedModel([
        { type: 'tool_calls', thought: null, toolCalls: [{ id: 'c1', toolId: 'search_knowledge', input: { query: 'x' } }] },
        { type: 'final_answer', text: 'Sem base.' },
      ]);
      const agent = (
        await http().post('/agents').send({ name: 'Consultor', instructions: 'x', allowedTools: ['search_knowledge'] }).expect(201)
      ).body as { id: string };

      const run = await http().post(`/agents/${agent.id}/runs`).send({ input: 'Oi' }).expect(201);
      expect(run.body.status).toBe('completed');
      const observed = JSON.stringify(model.requests[1]!.messages);
      expect(observed).toContain('Base de conhecimento indisponível no momento.');
      expect(observed).not.toContain('docker');
    });
  });

  describe('catálogo de tools', () => {
    it('GET /tools lista search_knowledge (não sensível) e POST /agents aceita o id em allowedTools', async () => {
      const tools = (await http().get('/tools').expect(200)).body as Array<{ id: string; sensitive: boolean; description: string }>;
      const tool = tools.find((item) => item.id === 'search_knowledge');
      expect(tool).toMatchObject({ sensitive: false });
      expect(tool?.description).toBeTruthy();

      await http()
        .post('/agents')
        .send({ name: 'Consultor', instructions: 'Consulte a base.', allowedTools: ['search_knowledge'] })
        .expect(201);
    });
  });
});
