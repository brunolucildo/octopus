import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { withTestAuth } from './support/auth.js';
import { REASONING_MODEL } from './../src/modules/agents/application/ports/reasoning-model.js';
import type { ReasoningModel } from './../src/modules/agents/application/ports/reasoning-model.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { MEMORIES_REPOSITORY } from './../src/modules/agents/application/ports/memories.repository.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { RunAgentUseCase } from './../src/modules/agents/application/use-cases/run-agent.use-case.js';
import { MissingProviderKeyError } from './../src/modules/agents/domain/errors.js';
import { finalAnswerModel, scriptedModel, type FakeRun } from './support/fake-reasoning-model.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryMemoriesRepository } from './support/in-memory-memories.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { useTestWebSockets } from './support/websocket.js';

describe('Agent runs (e2e)', () => {
  let app: INestApplication<App>;
  let runs: InMemoryRunsRepository;
  let runner: { calls: FakeRun[]; behavior: (request: FakeRun) => Promise<string> };
  /** Quando definido, substitui o modelo de resposta direta (roteiros com tools). */
  let scripted: ReasoningModel | null;

  beforeEach(async () => {
    runs = new InMemoryRunsRepository();
    runner = { calls: [], behavior: async () => 'Resposta simulada.' };
    scripted = null;
    const direct = finalAnswerModel(async (req) => {
      runner.calls.push(req);
      return runner.behavior(req);
    });
    const fakeModel: ReasoningModel = { reason: (req) => (scripted ?? direct).reason(req) };

    const moduleFixture: TestingModule = await withTestAuth(Test.createTestingModule({ imports: [AppModule] }))
      .overrideProvider(AGENTS_REPOSITORY)
      .useValue(new InMemoryAgentsRepository())
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(runs)
      .overrideProvider(MEMORIES_REPOSITORY)
      .useValue(new InMemoryMemoriesRepository())
      .overrideProvider(REASONING_MODEL)
      .useValue(fakeModel)
      .compile();

    app = moduleFixture.createNestApplication();

    useTestWebSockets(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  async function createAgent(body: Record<string, unknown> = {}) {
    const res = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: `Agente ${Math.random()}`, instructions: 'Seja breve.', ...body })
      .expect(201);
    return res.body as { id: string };
  }

  it('POST /agents/:id/runs entrega ao executor só as tools que o agente pode usar', async () => {
    const agent = await createAgent({ allowedTools: ['get_temperature'] });

    await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'Quanto está fazendo em São Paulo?' }).expect(201);

    expect(runner.calls[0]?.tools.map((tool) => tool.id)).toEqual(['get_temperature']);
  });

  it('POST /agents/:id/runs não entrega tools a um agente sem tools permitidas', async () => {
    const agent = await createAgent();

    await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'Oi' }).expect(201);

    expect(runner.calls[0]?.tools).toEqual([]);
  });

  it('POST /agents/:id/runs executa com a configuração do agente e devolve o run completed', async () => {
    const agent = await createAgent({ model: 'gpt-4o', temperature: 0.4 });

    const res = await request(app.getHttpServer())
      .post(`/agents/${agent.id}/runs`)
      .send({ input: '  Qual é a capital da França?  ' })
      .expect(201);

    expect(res.body).toMatchObject({
      agentId: agent.id,
      origin: 'manual',
      status: 'completed',
      input: 'Qual é a capital da França?',
      output: 'Resposta simulada.',
      error: null,
      model: 'gpt-4o',
      temperature: 0.4,
    });
    expect(res.body.durationMs).toBeGreaterThanOrEqual(0);
    expect(new Date(res.body.startedAt).toString()).not.toBe('Invalid Date');
    expect(runner.calls).toHaveLength(1);
    expect(runner.calls[0]?.agent).toMatchObject({ instructions: 'Seja breve.', model: 'gpt-4o', temperature: 0.4 });
  });

  it('POST devolve 201 com run failed quando o provedor falha, sem vazar a chave', async () => {
    const agent = await createAgent();
    runner.behavior = async () => {
      throw new Error('Incorrect API key provided: sk-proj-abcdefgh1234');
    };

    const res = await request(app.getHttpServer())
      .post(`/agents/${agent.id}/runs`)
      .send({ input: 'oi' })
      .expect(201);

    expect(res.body).toMatchObject({ status: 'failed', output: null });
    expect(res.body.error).toContain('Falha ao executar o agente');
    expect(JSON.stringify(res.body)).not.toContain('abcdefgh1234');
  });

  it('POST devolve 201 com run failed quando a chave da OpenAI não está configurada', async () => {
    const agent = await createAgent();
    runner.behavior = async () => {
      throw new MissingProviderKeyError();
    };

    const res = await request(app.getHttpServer())
      .post(`/agents/${agent.id}/runs`)
      .send({ input: 'oi' })
      .expect(201);

    expect(res.body.status).toBe('failed');
    expect(res.body.error).toBe('Chave da OpenAI não configurada no servidor (OPENAI_API_KEY).');
  });

  it('POST responde 409 para agente inativo e não chama o provedor nem grava', async () => {
    const agent = await createAgent({ status: 'inactive' });

    const res = await request(app.getHttpServer())
      .post(`/agents/${agent.id}/runs`)
      .send({ input: 'oi' })
      .expect(409);

    expect(res.body.message).toBe('Ative o agente para executá-lo.');
    expect(runner.calls).toHaveLength(0);
    expect(runs.items).toHaveLength(0);
  });

  it('POST responde 404 para agente inexistente e 400 para id inválido', async () => {
    await request(app.getHttpServer())
      .post('/agents/00000000-0000-4000-8000-0000000000ff/runs')
      .send({ input: 'oi' })
      .expect(404);
    await request(app.getHttpServer()).post('/agents/nao-e-uuid/runs').send({ input: 'oi' }).expect(400);
  });

  it.each([
    ['ausente', {}],
    ['vazia', { input: '' }],
    ['só espaços', { input: '   ' }],
    ['não-texto', { input: 123 }],
    ['grande demais', { input: 'a'.repeat(10_001) }],
    ['com campo extra', { input: 'oi', origin: 'cron' }],
  ])('POST rejeita entrada %s com 400 sem chamar o provedor', async (_label, body) => {
    const agent = await createAgent();

    await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send(body).expect(400);

    expect(runner.calls).toHaveLength(0);
    expect(runs.items).toHaveLength(0);
  });

  it('agente cron roda sem entrada, com o prompt padrão, e o histórico mostra esse texto', async () => {
    const agent = await createAgent({
      trigger: { type: 'cron', config: { schedule: '0 9 * * 1-5' } },
      defaultPrompt: 'Resuma as vendas de ontem.',
    });

    const res = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({}).expect(201);

    expect(res.body).toMatchObject({ status: 'completed', origin: 'manual', input: 'Resuma as vendas de ontem.' });
    expect(runner.calls[0]?.input).toBe('Resuma as vendas de ontem.');

    const list = await request(app.getHttpServer()).get(`/agents/${agent.id}/runs`).expect(200);
    expect(list.body[0].input).toBe('Resuma as vendas de ontem.');
  });

  it('agente cron recusa entrada no run (400) e não chama o provedor', async () => {
    const agent = await createAgent({
      trigger: { type: 'cron', config: { schedule: '0 9 * * 1-5' } },
      defaultPrompt: 'Resuma.',
    });

    const res = await request(app.getHttpServer())
      .post(`/agents/${agent.id}/runs`)
      .send({ input: 'outra pergunta' })
      .expect(400);

    expect(JSON.stringify(res.body.message)).toContain('prompt padrão');
    expect(runner.calls).toHaveLength(0);
  });

  it('agente sem cron exige a entrada mesmo tendo prompt padrão (400)', async () => {
    const agent = await createAgent({ defaultPrompt: 'ignorado' });

    await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({}).expect(400);

    expect(runner.calls).toHaveLength(0);
  });

  it('GET lista os runs do agente do mais recente ao mais antigo e isola por agente', async () => {
    const a = await createAgent();
    const b = await createAgent();
    await request(app.getHttpServer()).post(`/agents/${a.id}/runs`).send({ input: 'primeiro' }).expect(201);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await request(app.getHttpServer()).post(`/agents/${a.id}/runs`).send({ input: 'segundo' }).expect(201);
    await request(app.getHttpServer()).post(`/agents/${b.id}/runs`).send({ input: 'do outro' }).expect(201);

    const list = await request(app.getHttpServer()).get(`/agents/${a.id}/runs`).expect(200);

    expect(list.body.map((run: { input: string }) => run.input)).toEqual(['segundo', 'primeiro']);
  });

  it('GET devolve [] sem runs, 404 para agente inexistente e 400 para id inválido', async () => {
    const agent = await createAgent();

    const empty = await request(app.getHttpServer()).get(`/agents/${agent.id}/runs`).expect(200);
    expect(empty.body).toEqual([]);

    await request(app.getHttpServer()).get('/agents/00000000-0000-4000-8000-0000000000ff/runs').expect(404);
    await request(app.getHttpServer()).get('/agents/nao-e-uuid/runs').expect(400);
  });

  describe('loop do agente (spec 0008)', () => {
    it('POST devolve objetivo, iterações, motivo de parada e o passo da resposta direta', async () => {
      const agent = await createAgent();

      const res = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: '  Oi  ' }).expect(201);

      expect(res.body).toMatchObject({ status: 'completed', goal: 'Oi', iterations: 1, stopReason: 'goal_achieved' });
      expect(res.body.steps).toHaveLength(1);
      expect(res.body.steps[0]).toMatchObject({
        iteration: 1,
        decision: 'final_answer',
        toolCalls: [],
        observations: [],
        transitions: [
          { from: 'idle', to: 'perceiving' },
          { from: 'perceiving', to: 'reasoning' },
          { from: 'reasoning', to: 'completed' },
        ],
      });
    });

    it('run com tool: duas iterações, observação de erro de validação voltando ao modelo e run completed', async () => {
      const agent = await createAgent({ allowedTools: ['get_temperature'] });
      const model = scriptedModel([
        {
          type: 'tool_calls',
          thought: 'Vou consultar.',
          toolCalls: [{ id: 'c1', toolId: 'get_temperature', input: { latitude: 200, longitude: 0 } }],
        },
        { type: 'final_answer', text: 'Não consegui a temperatura.' },
      ]);
      scripted = model;

      const res = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'Quanto faz?' }).expect(201);

      expect(res.body).toMatchObject({ status: 'completed', output: 'Não consegui a temperatura.', iterations: 2 });
      expect(res.body.steps[0]).toMatchObject({
        decision: 'tool_calls',
        thought: 'Vou consultar.',
        toolCalls: [{ id: 'c1', toolId: 'get_temperature' }],
        observations: [{ toolCallId: 'c1', ok: false }],
      });
      expect(res.body.steps[0].observations[0].content).toContain('Entrada inválida');
      expect(model.requests[1].messages.at(-1)).toMatchObject({ role: 'tool' });
    });

    it('modelo que nunca converge: 201 com run failed, max_iterations e 5 passos', async () => {
      const agent = await createAgent({ allowedTools: ['get_temperature'] });
      scripted = scriptedModel([
        { type: 'tool_calls', thought: null, toolCalls: [{ id: 'c', toolId: 'get_temperature', input: { latitude: 200, longitude: 0 } }] },
      ]);

      const res = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'oi' }).expect(201);

      expect(res.body).toMatchObject({
        status: 'failed',
        output: null,
        error: 'O agente não alcançou o objetivo em 5 iterações.',
        iterations: 5,
        stopReason: 'max_iterations',
      });
      expect(res.body.steps).toHaveLength(5);
    });

    it('a lista traz goal, iterations e stopReason mas não os passos', async () => {
      const agent = await createAgent();
      await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'oi' }).expect(201);

      const list = await request(app.getHttpServer()).get(`/agents/${agent.id}/runs`).expect(200);

      expect(list.body[0]).toMatchObject({ goal: 'oi', iterations: 1, stopReason: 'goal_achieved' });
      expect(list.body[0]).not.toHaveProperty('steps');
    });

    it('GET /agents/:id/runs/:runId devolve o run com os passos ordenados', async () => {
      const agent = await createAgent({ allowedTools: ['get_temperature'] });
      scripted = scriptedModel([
        { type: 'tool_calls', thought: null, toolCalls: [{ id: 'c', toolId: 'get_temperature', input: { latitude: 200, longitude: 0 } }] },
        { type: 'final_answer', text: 'ok' },
      ]);
      const created = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'oi' }).expect(201);

      const detail = await request(app.getHttpServer()).get(`/agents/${agent.id}/runs/${created.body.id}`).expect(200);

      expect(detail.body).toEqual(created.body);
      expect(detail.body.steps.map((step: { iteration: number }) => step.iteration)).toEqual([1, 2]);
    });

    it('detalhe: 404 para run inexistente, de outro agente ou agente inexistente; 400 para ids inválidos', async () => {
      const a = await createAgent();
      const b = await createAgent();
      const created = await request(app.getHttpServer()).post(`/agents/${a.id}/runs`).send({ input: 'oi' }).expect(201);

      await request(app.getHttpServer()).get(`/agents/${a.id}/runs/00000000-0000-4000-8000-0000000000ff`).expect(404);
      await request(app.getHttpServer()).get(`/agents/${b.id}/runs/${created.body.id}`).expect(404);
      await request(app.getHttpServer()).get(`/agents/00000000-0000-4000-8000-0000000000ff/runs/${created.body.id}`).expect(404);
      await request(app.getHttpServer()).get(`/agents/${a.id}/runs/nao-e-uuid`).expect(400);
      await request(app.getHttpServer()).get(`/agents/nao-e-uuid/runs/${created.body.id}`).expect(400);
    });

    it('nenhum campo devolvido contém a chave do provedor quando o modelo falha', async () => {
      const agent = await createAgent();
      scripted = scriptedModel([
        async () => {
          throw new Error('Incorrect API key provided: sk-proj-abcdefgh1234');
        },
      ]);

      const res = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'oi' }).expect(201);

      expect(res.body).toMatchObject({ status: 'failed', stopReason: 'error', iterations: 1 });
      expect(JSON.stringify(res.body)).not.toContain('abcdefgh1234');
    });
  });

  describe('encadeamento por trigger agent', () => {
    const chain = (agentId: string) => ({ type: 'agent', config: { agentId } });

    it('rodar A dispara B em segundo plano e o histórico de B mostra origin agent e triggeredByRunId', async () => {
      const b = await createAgent({ name: 'Destino' });
      const a = await createAgent({ name: 'Origem', trigger: chain(b.id) });
      runner.behavior = async (req) => `saída de ${req.agent.name}`;

      const first = await request(app.getHttpServer()).post(`/agents/${a.id}/runs`).send({ input: 'Oi' }).expect(201);
      await app.get(RunAgentUseCase).waitForChains();

      expect(first.body).toMatchObject({ origin: 'manual', triggeredByRunId: null, output: 'saída de Origem' });
      const list = await request(app.getHttpServer()).get(`/agents/${b.id}/runs`).expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({
        agentId: b.id,
        origin: 'agent',
        triggeredByRunId: first.body.id,
        status: 'completed',
        input: 'saída de Origem',
        output: 'saída de Destino',
      });
    });

    it('A que falha não dispara B', async () => {
      const b = await createAgent({ name: 'Destino' });
      const a = await createAgent({ name: 'Origem', trigger: chain(b.id) });
      runner.behavior = async () => {
        throw new Error('falhou');
      };

      await request(app.getHttpServer()).post(`/agents/${a.id}/runs`).send({ input: 'Oi' }).expect(201);
      await app.get(RunAgentUseCase).waitForChains();

      const list = await request(app.getHttpServer()).get(`/agents/${b.id}/runs`).expect(200);
      expect(list.body).toEqual([]);
    });

    it('B desativado depois do cadastro: grava um run failed em B com o motivo e A segue completed', async () => {
      const b = await createAgent({ name: 'Destino' });
      const a = await createAgent({ name: 'Origem', trigger: chain(b.id) });
      await request(app.getHttpServer()).patch(`/agents/${b.id}`).send({ status: 'inactive' }).expect(200);

      const first = await request(app.getHttpServer()).post(`/agents/${a.id}/runs`).send({ input: 'Oi' }).expect(201);
      await app.get(RunAgentUseCase).waitForChains();

      expect(first.body.status).toBe('completed');
      const list = await request(app.getHttpServer()).get(`/agents/${b.id}/runs`).expect(200);
      expect(list.body[0]).toMatchObject({
        origin: 'agent',
        status: 'failed',
        error: 'Encadeamento ignorado: agente de destino inativo.',
      });
      expect(runner.calls).toHaveLength(1);
    });

    it('B removido depois do cadastro: nenhum run é criado e A segue completed', async () => {
      const b = await createAgent({ name: 'Destino' });
      const a = await createAgent({ name: 'Origem', trigger: chain(b.id) });
      await request(app.getHttpServer()).delete(`/agents/${b.id}`).expect(204);

      const first = await request(app.getHttpServer()).post(`/agents/${a.id}/runs`).send({ input: 'Oi' }).expect(201);
      await app.get(RunAgentUseCase).waitForChains();

      expect(first.body.status).toBe('completed');
      expect(runs.items).toHaveLength(1);
    });
  });

  describe('aprovação (spec 0013)', () => {
    const noteCall = (id: string, key = 'k') => ({
      id,
      toolId: 'note',
      input: { key, content: 'conteúdo' },
    });
    const asksForNote = (id = 'c1') =>
      ({ type: 'tool_calls', thought: null, toolCalls: [noteCall(id)] }) as const;

    async function pausedRun(extra: Record<string, unknown> = {}) {
      const agent = await createAgent({ allowedTools: ['note'], requiresApproval: true, ...extra });
      const res = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'Anote isto' }).expect(201);
      return { agent, run: res.body as { id: string; status: string } };
    }

    it('POST devolve 201 com o run awaiting_approval, sem executar a tool e com a proposta no passo', async () => {
      scripted = scriptedModel([asksForNote(), { type: 'final_answer', text: 'Anotado.' }]);

      const { run, agent } = await pausedRun();

      expect(run.status).toBe('awaiting_approval');
      const detail = await request(app.getHttpServer()).get(`/agents/${agent.id}/runs/${run.id}`).expect(200);
      expect(detail.body).toMatchObject({
        status: 'awaiting_approval',
        stopReason: null,
        output: null,
        error: null,
        requiresApproval: true,
        iterations: 1,
      });
      expect(detail.body.steps[0]).toMatchObject({
        decision: 'tool_calls',
        observations: [],
        approval: { status: 'pending', decidedAt: null, reason: null },
        toolCalls: [{ id: 'c1', toolId: 'note', input: '{"key":"k","content":"conteúdo"}' }],
      });
    });

    it('approve responde 200 com o run completed, executando a tool uma vez', async () => {
      const model = scriptedModel([asksForNote(), { type: 'final_answer', text: 'Anotado.' }]);
      scripted = model;
      const { run, agent } = await pausedRun();

      const res = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs/${run.id}/approve`).expect(200);

      expect(res.body).toMatchObject({ id: run.id, status: 'completed', output: 'Anotado.', stopReason: 'goal_achieved' });
      expect(res.body.steps[0]).toMatchObject({
        approval: { status: 'approved' },
        observations: [{ toolCallId: 'c1', toolId: 'note', ok: true }],
      });
      expect(model.requests).toHaveLength(2);
      const again = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs/${run.id}/approve`).expect(409);
      expect(again.body.message).toBe('Este run não está aguardando aprovação.');
    });

    it('reject sem corpo e com motivo responde 200 com failed/rejected', async () => {
      // Cada run pede a tool na primeira iteração; decide pelo histórico, não pela ordem global das chamadas.
      scripted = scriptedModel([
        async (req) => (req.messages.some((m) => m.role === 'tool') ? { type: 'final_answer', text: 'x' } : asksForNote()),
      ]);
      const sem = await pausedRun();
      const semMotivo = await request(app.getHttpServer())
        .post(`/agents/${sem.agent.id}/runs/${sem.run.id}/reject`)
        .expect(200);
      expect(semMotivo.body).toMatchObject({
        status: 'failed',
        stopReason: 'rejected',
        error: 'Run rejeitado pelo operador.',
      });

      const com = await pausedRun({ name: 'Outro agente' });
      const comMotivo = await request(app.getHttpServer())
        .post(`/agents/${com.agent.id}/runs/${com.run.id}/reject`)
        .send({ reason: '  Escopo errado  ' })
        .expect(200);
      expect(comMotivo.body.error).toBe('Run rejeitado pelo operador: Escopo errado');
      expect(comMotivo.body.steps[0].approval).toMatchObject({ status: 'rejected', reason: 'Escopo errado' });
      expect(comMotivo.body.steps[0].observations).toEqual([]);
    });

    it('reject: 400 para motivo longo demais ou campo desconhecido, e o run segue pendente', async () => {
      scripted = scriptedModel([asksForNote()]);
      const { run, agent } = await pausedRun();
      const url = `/agents/${agent.id}/runs/${run.id}/reject`;

      await request(app.getHttpServer()).post(url).send({ reason: 'a'.repeat(501) }).expect(400);
      await request(app.getHttpServer()).post(url).send({ extra: 1 }).expect(400);
      await request(app.getHttpServer()).post(url).send({ reason: 'a'.repeat(500) }).expect(200);
    });

    it('404 para agente ou run inexistente e para run de outro agente; 400 para ids inválidos', async () => {
      scripted = scriptedModel([asksForNote()]);
      const { run, agent } = await pausedRun();
      const outro = await createAgent({ name: 'Outro' });
      const unknown = '00000000-0000-4000-8000-0000000000ff';

      for (const action of ['approve', 'reject']) {
        await request(app.getHttpServer()).post(`/agents/${unknown}/runs/${run.id}/${action}`).expect(404);
        await request(app.getHttpServer()).post(`/agents/${agent.id}/runs/${unknown}/${action}`).expect(404);
        await request(app.getHttpServer()).post(`/agents/${outro.id}/runs/${run.id}/${action}`).expect(404);
        await request(app.getHttpServer()).post(`/agents/nao-uuid/runs/${run.id}/${action}`).expect(400);
        await request(app.getHttpServer()).post(`/agents/${agent.id}/runs/nao-uuid/${action}`).expect(400);
      }
    });

    it('agente inativo: approve 409 "Ative o agente…" sem executar; reject funciona', async () => {
      const model = scriptedModel([asksForNote(), { type: 'final_answer', text: 'ok' }]);
      scripted = model;
      const { run, agent } = await pausedRun();
      await request(app.getHttpServer()).patch(`/agents/${agent.id}`).send({ status: 'inactive' }).expect(200);

      const res = await request(app.getHttpServer()).post(`/agents/${agent.id}/runs/${run.id}/approve`).expect(409);
      expect(res.body.message).toBe('Ative o agente para aprovar o run.');
      expect(model.requests).toHaveLength(1);

      await request(app.getHttpServer()).post(`/agents/${agent.id}/runs/${run.id}/reject`).expect(200);
    });

    it('desligar o toggle depois da pausa não faz o run executar sozinho: segue pendente até a decisão', async () => {
      scripted = scriptedModel([asksForNote(), { type: 'final_answer', text: 'ok' }]);
      const { run, agent } = await pausedRun();

      await request(app.getHttpServer()).patch(`/agents/${agent.id}`).send({ requiresApproval: false }).expect(200);

      const detail = await request(app.getHttpServer()).get(`/agents/${agent.id}/runs/${run.id}`).expect(200);
      expect(detail.body.status).toBe('awaiting_approval');
    });

    it('duas aprovações simultâneas: 200 e 409, e o modelo é consultado só uma vez a mais', async () => {
      const model = scriptedModel([asksForNote(), { type: 'final_answer', text: 'ok' }]);
      scripted = model;
      const { run, agent } = await pausedRun();
      const url = `/agents/${agent.id}/runs/${run.id}/approve`;

      const [a, b] = await Promise.all([request(app.getHttpServer()).post(url), request(app.getHttpServer()).post(url)]);

      expect([a.status, b.status].sort((left, right) => left - right)).toEqual([200, 409]);
      expect(model.requests).toHaveLength(2);
    });

    it('agente removido com run pendente: os runs somem e approve vira 404', async () => {
      scripted = scriptedModel([asksForNote()]);
      const { run, agent } = await pausedRun();

      await request(app.getHttpServer()).delete(`/agents/${agent.id}`).expect(204);

      await request(app.getHttpServer()).post(`/agents/${agent.id}/runs/${run.id}/approve`).expect(404);
    });

    it('encadeamento: B com aprovação só encadeia C depois de aprovado', async () => {
      const chain = (agentId: string) => ({ type: 'agent', config: { agentId } });
      const c = await createAgent({ name: 'C final' });
      const b = await createAgent({ name: 'B revisado', allowedTools: ['note'], requiresApproval: true, trigger: chain(c.id) });
      const a = await createAgent({ name: 'A origem', trigger: chain(b.id) });
      // A responde direto; B pede a tool, espera, e responde; C responde direto.
      scripted = scriptedModel([
        { type: 'final_answer', text: 'saída de A' },
        asksForNote(),
        { type: 'final_answer', text: 'saída de B' },
        { type: 'final_answer', text: 'saída de C' },
      ]);

      await request(app.getHttpServer()).post(`/agents/${a.id}/runs`).send({ input: 'oi' }).expect(201);
      await app.get(RunAgentUseCase).waitForChains();
      const bRuns = await request(app.getHttpServer()).get(`/agents/${b.id}/runs`).expect(200);
      expect(bRuns.body[0]).toMatchObject({ status: 'awaiting_approval', origin: 'agent' });
      expect((await request(app.getHttpServer()).get(`/agents/${c.id}/runs`).expect(200)).body).toEqual([]);

      await request(app.getHttpServer()).post(`/agents/${b.id}/runs/${bRuns.body[0].id}/approve`).expect(200);
      await app.get(RunAgentUseCase).waitForChains();

      const cRuns = await request(app.getHttpServer()).get(`/agents/${c.id}/runs`).expect(200);
      expect(cRuns.body[0]).toMatchObject({ origin: 'agent', triggeredByRunId: bRuns.body[0].id, status: 'completed' });
    });
  });

  it('o run guarda o snapshot: mudar o agente depois não altera o run antigo', async () => {
    const agent = await createAgent({ temperature: 0.2 });
    await request(app.getHttpServer()).post(`/agents/${agent.id}/runs`).send({ input: 'oi' }).expect(201);

    await request(app.getHttpServer()).patch(`/agents/${agent.id}`).send({ temperature: 1.9, model: 'gpt-4o' }).expect(200);

    const list = await request(app.getHttpServer()).get(`/agents/${agent.id}/runs`).expect(200);
    expect(list.body[0]).toMatchObject({ temperature: 0.2, model: 'gpt-4.1-mini' });
  });
});
