import type { AddressInfo } from 'node:net';
import { Test, TestingModule } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { WebSocket } from 'ws';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.config.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { MEMORIES_REPOSITORY } from './../src/modules/agents/application/ports/memories.repository.js';
import { REASONING_MODEL, type ReasoningModel } from './../src/modules/agents/application/ports/reasoning-model.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { RunTelemetryHub } from './../src/modules/agents/application/run-telemetry-hub.js';
import {
  TELEMETRY_PATH,
  WS_CLOSE_FORBIDDEN_ORIGIN,
  WS_CLOSE_UNAUTHORIZED,
} from './../src/modules/agents/interface/ws/telemetry.gateway.js';
import {
  SESSION_AUTHENTICATOR,
  type SessionAuthenticator,
} from './../src/modules/auth/application/ports/session-authenticator.js';
import { TEST_USER } from './support/auth.js';
import { scriptedModel } from './support/fake-reasoning-model.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryMemoriesRepository } from './support/in-memory-memories.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';

const VALID = 'sessao-valida';
const APP_ORIGIN = 'http://localhost:5173';
const SECRET = 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789';

type Envelope = { agentId: string; type: string; occurredAt: string; runId?: string; payload: Record<string, unknown> };

describe('Visualização 3D (e2e, spec 0018)', () => {
  let app: NestExpressApplication;
  let baseUrl: string;
  let wsUrl: string;
  let sessionValid: boolean;
  let model: ReasoningModel;

  beforeEach(async () => {
    sessionValid = true;
    model = scriptedModel([
      { type: 'tool_calls', thought: `Vou consultar com ${SECRET}.`, toolCalls: [{ id: 'c1', toolId: 'get_temperature', input: {} }] },
      { type: 'final_answer', text: 'Resposta final.' },
    ]);
    const authenticator: SessionAuthenticator = {
      authenticate: async (token) => (token === VALID && sessionValid ? TEST_USER : null),
    };
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SESSION_AUTHENTICATOR)
      .useValue(authenticator)
      .overrideProvider(AGENTS_REPOSITORY)
      .useValue(new InMemoryAgentsRepository())
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .overrideProvider(MEMORIES_REPOSITORY)
      .useValue(new InMemoryMemoriesRepository())
      .overrideProvider(REASONING_MODEL)
      .useValue({ reason: (req: Parameters<ReasoningModel['reason']>[0]) => model.reason(req) })
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}${TELEMETRY_PATH}`;
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(baseUrl);
  const auth = { Cookie: `session=${VALID}` };

  async function createAgent(body: Record<string, unknown> = {}) {
    const res = await http()
      .post('/agents')
      .set(auth)
      .send({ name: `Agente ${Math.random()}`, instructions: 'Seja breve.', allowedTools: ['get_temperature'], ...body })
      .expect(201);
    return res.body as { id: string };
  }

  function connect(headers: Record<string, string>) {
    const socket = new WebSocket(wsUrl, { headers });
    const received: Envelope[] = [];
    socket.on('message', (data: Buffer) => received.push(JSON.parse(data.toString('utf8')) as Envelope));
    const closed = new Promise<number>((resolve) => socket.on('close', (code) => resolve(code)));
    const opened = new Promise<void>((resolve, reject) => {
      socket.on('open', () => resolve());
      socket.on('error', reject);
    });
    return { socket, received, closed, opened };
  }

  /** O socket abre antes da sessão ser conferida: espera o servidor assinar o hub. */
  async function waitUntil(check: () => boolean) {
    for (let i = 0; i < 100 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(check()).toBe(true);
  }

  it('GET /agents/visualization-state devolve cada agente com estado, último run e reasoning, sem segredo', async () => {
    const idle = await createAgent({ name: 'Ocioso' });
    const inactive = await createAgent({ name: 'Inativo', status: 'inactive' });
    const ran = await createAgent({ name: 'Rodou' });
    await http().post(`/agents/${ran.id}/runs`).set(auth).send({ input: 'Quanto faz?' }).expect(201);

    const res = await http().get('/agents/visualization-state').set(auth).expect(200);
    const agents = (res.body as { agents: Array<Record<string, unknown>> }).agents;
    const byId = new Map(agents.map((agent) => [agent.id, agent]));

    expect(byId.get(idle.id)).toMatchObject({ name: 'Ocioso', state: 'idle', lastRun: null, lastReasoning: null, liveRunId: null });
    expect(byId.get(inactive.id)).toMatchObject({ status: 'inactive', state: 'inactive' });
    expect(byId.get(ran.id)).toMatchObject({
      state: 'completed',
      model: expect.any(String),
      allowedTools: ['get_temperature'],
      trigger: null,
      lastRun: { status: 'completed', origin: 'manual', stopReason: 'goal_achieved', startedAt: expect.any(String) },
      lastReasoning: 'Respondeu ao objetivo.',
    });
    expect(Object.keys(byId.get(ran.id) ?? {})).not.toContain('instructions');
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
  });

  it('GET /agents/visualization-state exige sessão', async () => {
    await http().get('/agents/visualization-state').expect(401);
  });

  it('recusa o WebSocket sem sessão válida', async () => {
    const { closed } = connect({ Origin: APP_ORIGIN });
    expect(await closed).toBe(WS_CLOSE_UNAUTHORIZED);
  });

  it('recusa o WebSocket vindo de outra origem, mesmo com sessão', async () => {
    const { closed } = connect({ ...auth, Origin: 'https://evil.example' });
    expect(await closed).toBe(WS_CLOSE_FORBIDDEN_ORIGIN);
  });

  it('entrega os eventos de um run no envelope por agentId, sem segredo nem saída', async () => {
    const agent = await createAgent();
    const hub = app.get(RunTelemetryHub);
    const { socket, received, opened } = connect({ ...auth, Origin: APP_ORIGIN });
    await opened;
    await waitUntil(() => hub.subscriberCount === 1);

    const run = await http().post(`/agents/${agent.id}/runs`).set(auth).send({ input: 'Quanto faz?' }).expect(201);
    await waitUntil(() => received.some((event) => event.type === 'run.completed'));

    expect(received.map((event) => event.type)).toEqual(['run.started', 'run.step', 'run.step', 'run.completed']);
    for (const event of received) {
      expect(event).toMatchObject({ agentId: agent.id, runId: (run.body as { id: string }).id, payload: expect.any(Object) });
      expect(Number.isNaN(Date.parse(event.occurredAt))).toBe(false);
    }
    const serialized = JSON.stringify(received);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain('Resposta final.');
    socket.close();
  });
});
