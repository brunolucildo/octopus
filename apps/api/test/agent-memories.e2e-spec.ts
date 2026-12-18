import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { withTestAuth } from './support/auth.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { MEMORIES_REPOSITORY } from './../src/modules/agents/application/ports/memories.repository.js';
import { REASONING_MODEL } from './../src/modules/agents/application/ports/reasoning-model.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import type { ReasoningDecision } from './../src/modules/agents/application/ports/reasoning-model.js';
import { scriptedModel } from './support/fake-reasoning-model.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryMemoriesRepository } from './support/in-memory-memories.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { useTestWebSockets } from './support/websocket.js';

const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff';

const rememberCall = (key: string, content: string): ReasoningDecision => ({
  type: 'tool_calls',
  thought: null,
  toolCalls: [{ id: 'c1', toolId: 'remember', input: { key, content } }],
});

describe('Memória dos agentes (e2e)', () => {
  let app: INestApplication<App>;
  let memories: InMemoryMemoriesRepository;
  let model: ReturnType<typeof scriptedModel>;

  async function boot(steps: Parameters<typeof scriptedModel>[0]) {
    memories = new InMemoryMemoriesRepository();
    model = scriptedModel(steps);

    const moduleFixture: TestingModule = await withTestAuth(Test.createTestingModule({ imports: [AppModule] }))
      .overrideProvider(AGENTS_REPOSITORY)
      .useValue(new InMemoryAgentsRepository())
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .overrideProvider(MEMORIES_REPOSITORY)
      .useValue(memories)
      .overrideProvider(REASONING_MODEL)
      .useValue(model)
      .compile();

    app = moduleFixture.createNestApplication();

    useTestWebSockets(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
  }

  afterEach(async () => {
    await app.close();
  });

  async function createAgent(body: Record<string, unknown> = {}) {
    const res = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: `Agente ${Math.random()}`, instructions: 'Lembre-se.', ...body })
      .expect(201);
    return res.body as { id: string };
  }

  async function seed(agentId: string, key: string, content: string) {
    return memories.upsert({ agentId, key, content, sourceRunId: null });
  }

  it('fluxo completo: o agente grava com remember em um run, o operador lista, e o run seguinte recebe a memória', async () => {
    await boot([rememberCall('idioma', 'pt-BR'), { type: 'final_answer', text: 'Anotado.' }, { type: 'final_answer', text: 'Olá!' }]);
    const agent = await createAgent({ allowedTools: ['remember'] });

    const first = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'Guarde o idioma' }).expect(201);
    const list = await request(app.getHttpServer()).get(`/agents/${agent.id}/memories`).expect(200);

    expect(list.body).toEqual([
      {
        id: expect.any(String),
        agentId: agent.id,
        key: 'idioma',
        content: 'pt-BR',
        sourceRunId: first.body.id,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    ]);

    await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'Oi' }).expect(201);
    expect(JSON.stringify(model.requests[2].messages)).toContain('- idioma: pt-BR');
  });

  it('GET /agents/:id/memories devolve [] sem memórias, ordena por atualização e isola por agente', async () => {
    await boot([{ type: 'final_answer', text: 'ok' }]);
    const a = await createAgent();
    const b = await createAgent();

    expect((await request(app.getHttpServer()).get(`/agents/${a.id}/memories`).expect(200)).body).toEqual([]);

    await seed(a.id, 'primeira', '1');
    await seed(a.id, 'segunda', '2');
    await seed(b.id, 'do-outro', 'x');
    await seed(a.id, 'primeira', 'atualizada');

    const res = await request(app.getHttpServer()).get(`/agents/${a.id}/memories`).expect(200);

    expect(res.body.map((memory: { key: string }) => memory.key)).toEqual(['primeira', 'segunda']);
    expect(res.body[0].content).toBe('atualizada');
  });

  it('GET também funciona para agente inativo', async () => {
    await boot([{ type: 'final_answer', text: 'ok' }]);
    const agent = await createAgent({ status: 'inactive' });
    await seed(agent.id, 'idioma', 'pt-BR');

    const res = await request(app.getHttpServer()).get(`/agents/${agent.id}/memories`).expect(200);

    expect(res.body).toHaveLength(1);
  });

  it('GET responde 404 para agente inexistente e 400 para id inválido', async () => {
    await boot([{ type: 'final_answer', text: 'ok' }]);

    await request(app.getHttpServer()).get(`/agents/${UNKNOWN_ID}/memories`).expect(404);
    await request(app.getHttpServer()).get('/agents/nao-e-uuid/memories').expect(400);
  });

  it('DELETE /agents/:id/memories/:memoryId remove a memória (204) e ela deixa de ser injetada', async () => {
    await boot([{ type: 'final_answer', text: 'ok' }]);
    const agent = await createAgent();
    const memory = await seed(agent.id, 'idioma', 'pt-BR');

    await request(app.getHttpServer()).delete(`/agents/${agent.id}/memories/${memory.id}`).expect(204);

    expect((await request(app.getHttpServer()).get(`/agents/${agent.id}/memories`).expect(200)).body).toEqual([]);
    await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'Oi' }).expect(201);
    expect(model.requests[0].messages).toEqual([{ role: 'user', content: 'Oi' }]);
  });

  it('DELETE por id responde 404 para memória inexistente ou de outro agente e 400 para ids inválidos', async () => {
    await boot([{ type: 'final_answer', text: 'ok' }]);
    const a = await createAgent();
    const b = await createAgent();
    const memoryOfB = await seed(b.id, 'idioma', 'pt-BR');

    await request(app.getHttpServer()).delete(`/agents/${a.id}/memories/${UNKNOWN_ID}`).expect(404);
    await request(app.getHttpServer()).delete(`/agents/${a.id}/memories/${memoryOfB.id}`).expect(404);
    await request(app.getHttpServer()).delete(`/agents/${UNKNOWN_ID}/memories/${memoryOfB.id}`).expect(404);
    await request(app.getHttpServer()).delete(`/agents/${a.id}/memories/nao-e-uuid`).expect(400);
    await request(app.getHttpServer()).delete('/agents/nao-e-uuid/memories/' + memoryOfB.id).expect(400);
    expect(await memories.count(b.id)).toBe(1);
  });

  it('DELETE /agents/:id/memories remove todas (204), é idempotente e não toca em outro agente', async () => {
    await boot([{ type: 'final_answer', text: 'ok' }]);
    const a = await createAgent();
    const b = await createAgent();
    await seed(a.id, 'um', '1');
    await seed(a.id, 'dois', '2');
    await seed(b.id, 'tres', '3');

    await request(app.getHttpServer()).delete(`/agents/${a.id}/memories`).expect(204);
    await request(app.getHttpServer()).delete(`/agents/${a.id}/memories`).expect(204);

    expect((await request(app.getHttpServer()).get(`/agents/${a.id}/memories`).expect(200)).body).toEqual([]);
    expect(await memories.count(b.id)).toBe(1);
    await request(app.getHttpServer()).delete(`/agents/${UNKNOWN_ID}/memories`).expect(404);
    await request(app.getHttpServer()).delete('/agents/nao-e-uuid/memories').expect(400);
  });

  it('POST /agents/:id/runs devolve 500 genérico, sem gravar run, quando a leitura da memória falha', async () => {
    await boot([{ type: 'final_answer', text: 'ok' }]);
    const agent = await createAgent();
    memories.failReadsWith = new Error('connection refused postgres://u:senha@host/db');

    const res = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'Oi' }).expect(500);

    expect(JSON.stringify(res.body)).not.toContain('senha');
    expect(JSON.stringify(res.body)).not.toContain('postgres://');
    expect(model.requests).toHaveLength(0);
  });
});
