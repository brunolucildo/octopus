import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { z } from 'zod';
import { AppModule } from './../src/app.module.js';
import { withTestAuth } from './support/auth.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { MEMORIES_REPOSITORY } from './../src/modules/agents/application/ports/memories.repository.js';
import type { ReasoningDecision, ReasoningRequest } from './../src/modules/agents/application/ports/reasoning-model.js';
import { REASONING_MODEL_ORIGIN } from './../src/modules/agents/application/ports/reasoning-model.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { TOOL_REGISTRY, type ToolRegistry } from './../src/modules/agents/application/ports/tool-registry.js';
import { CACHE_CONFIG, REDIS_CONNECTION } from './../src/modules/cache/cache.module.js';
import { CACHE_L1, CACHE_L2 } from './../src/modules/cache/application/ports/cache-layer.js';
import { EPOCH_STORE } from './../src/modules/cache/application/ports/epoch-store.js';
import { loadCacheConfig } from './../src/modules/cache/domain/cache-config.js';
import { EMBEDDING_PROVIDER } from './../src/modules/rag/application/ports/embedding-provider.js';
import { VECTOR_STORE } from './../src/modules/rag/application/ports/vector-store.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryCacheLayer, InMemoryEpochStore } from './support/in-memory-cache-layer.js';
import { InMemoryMemoriesRepository } from './support/in-memory-memories.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { FakeEmbeddingProvider, InMemoryVectorStore } from './support/rag-fakes.js';
import { useTestWebSockets } from './support/websocket.js';

const SECRET_PROMPT = 'PROMPT-SIGILOSO-DO-CLIENTE';

/** Modelo do provedor simulado: pede a busca na primeira iteração e responde depois de ver o resultado. */
function searchingModel() {
  const calls: ReasoningRequest[] = [];
  return {
    calls,
    reason: async (req: ReasoningRequest): Promise<ReasoningDecision> => {
      calls.push(req);
      const observed = req.messages.some((message) => message.role === 'tool');
      if (observed) return { type: 'final_answer', text: 'A garantia é de doze meses.' };
      if (req.tools.some((tool) => tool.id === 'search_knowledge')) {
        return {
          type: 'tool_calls',
          thought: null,
          toolCalls: [{ id: 'call_1', toolId: 'search_knowledge', input: { query: 'garantia dos produtos' } }],
        };
      }
      return { type: 'final_answer', text: 'Resposta direta.' };
    },
  };
}

describe('Cache de duas camadas dos agentes (e2e)', () => {
  let app: INestApplication<App>;
  let provider: ReturnType<typeof searchingModel>;
  let embeddings: FakeEmbeddingProvider;
  let l1: InMemoryCacheLayer;
  let l2: InMemoryCacheLayer;
  let registry: ToolRegistry;
  let epochs: InMemoryEpochStore;

  beforeEach(async () => {
    provider = searchingModel();
    embeddings = new FakeEmbeddingProvider();
    const store = new InMemoryVectorStore();
    const now = () => Date.now();
    l1 = new InMemoryCacheLayer(now, false);
    l2 = new InMemoryCacheLayer(now, true, true);
    epochs = new InMemoryEpochStore();

    const moduleFixture: TestingModule = await withTestAuth(Test.createTestingModule({ imports: [AppModule] }))
      .overrideProvider(AGENTS_REPOSITORY)
      .useValue(new InMemoryAgentsRepository())
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .overrideProvider(MEMORIES_REPOSITORY)
      .useValue(new InMemoryMemoriesRepository())
      // O cache fica ligado (os testes unitários rodam com CACHE_ENABLED=false) e sem Redis nem Postgres.
      .overrideProvider(CACHE_CONFIG)
      .useValue(loadCacheConfig({ CACHE_ENABLED: 'true' }))
      .overrideProvider(REDIS_CONNECTION)
      .useValue(null)
      .overrideProvider(CACHE_L1)
      .useValue(l1)
      .overrideProvider(CACHE_L2)
      .useValue(l2)
      .overrideProvider(EPOCH_STORE)
      .useValue(epochs)
      // O provedor real fica de fora; o decorator de cache continua no caminho.
      .overrideProvider(REASONING_MODEL_ORIGIN)
      .useValue({ reason: (req: ReasoningRequest) => provider.reason(req) })
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue(embeddings)
      .overrideProvider(VECTOR_STORE)
      .useValue(store)
      .compile();

    app = moduleFixture.createNestApplication();

    useTestWebSockets(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
    registry = moduleFixture.get<ToolRegistry>(TOOL_REGISTRY);
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  async function createAgent(body: Record<string, unknown> = {}) {
    const res = await http()
      .post('/agents')
      .send({ name: `Agente ${Math.random()}`, instructions: 'Seja breve.', ...body })
      .expect(201);
    return res.body as { id: string };
  }

  const run = async (agentId: string, input: string) =>
    (await http().post(`/agents/${agentId}/runs`).send({ input }).expect(201)).body as {
      id: string;
      status: string;
      output: string | null;
      steps: { decisionSource: string }[];
    };

  it('o mesmo agente com o mesmo input não chama o provedor de novo', async () => {
    const agent = await createAgent();

    const first = await run(agent.id, 'Qual é a capital da França?');
    const second = await run(agent.id, 'Qual é a capital da França?');

    expect(first).toMatchObject({ status: 'completed', output: 'Resposta direta.' });
    expect(second).toMatchObject({ status: 'completed', output: 'Resposta direta.' });
    expect(provider.calls).toHaveLength(1);
    // O passo informa a origem da decisão, e o histórico devolve o mesmo valor.
    expect(first.steps.map((step) => step.decisionSource)).toEqual(['provider']);
    expect(second.steps.map((step) => step.decisionSource)).toEqual(['cache']);
    const stored = await http().get(`/agents/${agent.id}/runs/${second.id}`).expect(200);
    expect(stored.body.steps[0].decisionSource).toBe('cache');
  });

  it('input diferente, ou o mesmo input em outro agente, chama o provedor', async () => {
    const a = await createAgent();
    const b = await createAgent();
    await run(a.id, 'Pergunta 1');
    await run(a.id, 'Pergunta 2');
    await run(b.id, 'Pergunta 1');
    expect(provider.calls).toHaveLength(3);
  });

  it('mudar as instruções do agente muda a chave: não serve a resposta antiga', async () => {
    const agent = await createAgent();
    await run(agent.id, 'Oi');
    await http().patch(`/agents/${agent.id}`).send({ instructions: 'Seja detalhado.' }).expect(200);
    await run(agent.id, 'Oi');
    expect(provider.calls).toHaveLength(2);
  });

  it('só a resposta vai ao cache: o prompt do usuário não aparece em nenhuma camada', async () => {
    const agent = await createAgent();
    await run(agent.id, SECRET_PROMPT);
    await run(agent.id, SECRET_PROMPT);

    const dump = JSON.stringify([...l1.entries, ...l2.entries]);
    expect(dump).not.toContain(SECRET_PROMPT);
    expect(dump).not.toContain('Seja breve.');
    expect(l1.entries.size).toBe(1);
    expect(l2.entries.size).toBe(1);
  });

  it('com o Redis fora do ar o run funciona e o L2 segue valendo', async () => {
    const agent = await createAgent();
    await run(agent.id, 'Oi');

    l1.failWith = new Error('redis caiu');
    const again = await run(agent.id, 'Oi');

    expect(again).toMatchObject({ status: 'completed', output: 'Resposta direta.' });
    expect(provider.calls).toHaveLength(1);
  });

  it('com Redis e Postgres fora do ar o run funciona como sem cache', async () => {
    const agent = await createAgent();
    l1.failWith = new Error('redis caiu');
    l2.failWith = new Error('postgres caiu');

    expect(await run(agent.id, 'Oi')).toMatchObject({ status: 'completed' });
    expect(await run(agent.id, 'Oi')).toMatchObject({ status: 'completed' });
    expect(provider.calls).toHaveLength(2);
  });

  describe('busca na base de conhecimento', () => {
    const ingest = (text: string) => http().post('/rag/sources/text').send({ name: 'Política', text }).expect(201);

    it('a tool search_knowledge repete a mesma pergunta sem novo embedding nem consulta ao Pinecone', async () => {
      const agent = await createAgent({ allowedTools: ['search_knowledge'] });
      await ingest('A garantia dos produtos é de doze meses.');
      embeddings.calls.length = 0;

      const first = await run(agent.id, 'Qual a garantia?');
      expect(first).toMatchObject({ status: 'completed', output: 'A garantia é de doze meses.' });
      expect(embeddings.calls).toHaveLength(1);

      // Outro input no mesmo agente: a decisão do modelo é nova, mas a busca é a mesma pergunta.
      await run(agent.id, 'Quanto tempo de garantia?');
      expect(embeddings.calls).toHaveLength(1);
    });

    it('ingerir ou remover uma fonte invalida a busca: a mesma pergunta volta à base', async () => {
      const agent = await createAgent({ allowedTools: ['search_knowledge'] });
      await ingest('A garantia dos produtos é de doze meses.');
      embeddings.calls.length = 0;
      await run(agent.id, 'Qual a garantia?');
      expect(embeddings.calls).toHaveLength(1);

      const created = await ingest('O prazo de entrega é de cinco dias úteis.');
      embeddings.calls.length = 0;
      await run(agent.id, 'Outra pergunta sobre garantia');
      expect(embeddings.calls.filter((call) => call.length === 1)).toHaveLength(1);

      embeddings.calls.length = 0;
      await http().delete(`/rag/sources/${created.body.id as string}`).expect(204);
      await run(agent.id, 'Mais uma pergunta sobre garantia');
      expect(embeddings.calls).toHaveLength(1);
    });

    it('POST /rag/search não usa o cache: cada chamada gera embedding e consulta a base', async () => {
      await ingest('A garantia dos produtos é de doze meses.');
      embeddings.calls.length = 0;

      await http().post('/rag/search').send({ query: 'garantia', topK: 3 }).expect(200);
      await http().post('/rag/search').send({ query: 'garantia', topK: 3 }).expect(200);

      expect(embeddings.calls).toHaveLength(2);
    });
  });

  describe('DELETE /cache (limpeza pelo operador)', () => {
    it('namespace=llm: 204 e o mesmo input volta ao provedor, sem mexer no knowledge', async () => {
      const agent = await createAgent();
      await run(agent.id, 'Oi');
      await http().delete('/cache?namespace=llm').expect(204);
      await run(agent.id, 'Oi');
      expect(provider.calls).toHaveLength(2);
    });

    it('namespace=knowledge: 204 e a próxima busca vai de novo à base', async () => {
      const agent = await createAgent({ allowedTools: ['search_knowledge'] });
      await http().post('/rag/sources/text').send({ name: 'Política', text: 'A garantia é de doze meses.' }).expect(201);
      embeddings.calls.length = 0;
      await run(agent.id, 'Qual a garantia?');
      await run(agent.id, 'Quanto tempo de garantia?');
      expect(embeddings.calls).toHaveLength(1);

      await http().delete('/cache?namespace=knowledge').expect(204);
      await run(agent.id, 'Outra forma de perguntar a garantia');
      expect(embeddings.calls).toHaveLength(2);
    });

    it('sem namespace limpa os dois', async () => {
      const agent = await createAgent();
      await run(agent.id, 'Oi');
      await http().delete('/cache').expect(204);
      await run(agent.id, 'Oi');
      expect(provider.calls).toHaveLength(2);
      expect(epochs.epochs.get('llm')).toBe(1);
      expect(epochs.epochs.get('knowledge')).toBe(1);
    });

    it('namespace desconhecido: 400 em pt-BR e nada é limpo', async () => {
      const res = await http().delete('/cache?namespace=xyz').expect(400);
      expect(JSON.stringify(res.body)).toContain('Namespace desconhecido');
      expect(epochs.epochs.size).toBe(0);
    });

    it('nenhuma camada capaz de registrar a limpeza: 503 em pt-BR', async () => {
      epochs.failWith = new Error('postgres caiu');
      const res = await http().delete('/cache').expect(503);
      expect(res.body.message).toContain('Não foi possível limpar o cache');
    });
  });

  it('todas as tools do catálogo geram JSON Schema (entram na chave do cache)', () => {
    for (const tool of registry.list()) {
      expect(() => z.toJSONSchema(tool.inputSchema), tool.id).not.toThrow();
    }
  });
});
