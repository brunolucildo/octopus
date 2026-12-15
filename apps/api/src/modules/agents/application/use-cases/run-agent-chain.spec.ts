import { Logger } from '@nestjs/common';
import type { Agent } from '../../domain/agent.js';
import type { NewRun, Run } from '../../domain/run.js';
import { finalAnswerModel, type FakeRun } from '../../../../../test/support/fake-reasoning-model.js';
import { InMemoryMemoriesRepository } from '../../../../../test/support/in-memory-memories.repository.js';
import { AgentLoop } from '../agent-loop.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import type { RunsRepository } from '../ports/runs.repository.js';
import { RunAgentUseCase } from './run-agent.use-case.js';
import { PendingApprovals } from '../pending-approvals.js';
import { RunExecutor } from '../run-executor.js';
import { testGuardrails, testLimits, testRunLimiter } from '../../../../../test/support/agents-fixtures.js';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function makeAgent(n: number, overrides: Partial<Agent> = {}): Agent {
  return {
    id: id(n),
    name: `Agente ${n}`,
    description: null,
    instructions: `Instruções do agente ${n}.`,
    model: `modelo-${n}`,
    temperature: 0.5,
    executionMode: 'loop',
    defaultPrompt: null,
    allowedTools: [],
    requiresApproval: false,
    guardrails: { judge: false, pii: 'flag' },
    trigger: null,
    status: 'active',
    createdAt: new Date('2026-12-10T00:00:00.000Z'),
    updatedAt: new Date('2026-12-10T00:00:00.000Z'),
    ...overrides,
  };
}

const chainTo = (n: number) => ({ type: 'agent', config: { agentId: id(n) } }) as const;

/** Agentes por id; o executor responde "saída do agente N" (ou o que `reply` devolver). */
function setup(agents: Agent[], reply: (request: FakeRun) => Promise<string> = async (r) => `saída de ${r.agent.name}`) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const runs: Run[] = [];
  const create = vi.fn(async (input: NewRun): Promise<Run> => {
    runs.push(input);
    return input;
  });
  const runsRepository: RunsRepository = {
    create,
    findByAgent: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    findAwaitingApproval: vi.fn(),
  };
  const agentsRepository = { findById: vi.fn(async (agentId: string) => byId.get(agentId) ?? null) } as unknown as AgentsRepository;
  const runMock = vi.fn(reply);
  const loop = new AgentLoop(finalAnswerModel(runMock), testGuardrails(), testLimits());
  const useCase = new RunAgentUseCase(
    agentsRepository,
    new RunExecutor(
      agentsRepository,
      runsRepository,
      loop,
      { list: () => [] },
      { canUse: () => true },
      new InMemoryMemoriesRepository(),
      new PendingApprovals(),
      testGuardrails(),
      testRunLimiter(),
      testLimits(),
    ),
  );
  return { useCase, runs, runMock, runsRepository };
}

describe('RunAgentUseCase: encadeamento por trigger agent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ao terminar completed, roda o destino com a saída de A como entrada e as configurações de B', async () => {
    const a = makeAgent(1, { trigger: chainTo(2) });
    const b = makeAgent(2, { allowedTools: ['qualquer'], model: 'modelo-b', temperature: 0.9 });
    const { useCase, runs, runMock } = setup([a, b]);

    const first = await useCase.execute(a.id, 'Pergunta inicial');
    await useCase.waitForChains();

    expect(first.origin).toBe('manual');
    expect(first.triggeredByRunId).toBeNull();
    expect(runs).toHaveLength(2);
    expect(runMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        input: 'saída de Agente 1',
        agent: expect.objectContaining({ id: b.id, instructions: 'Instruções do agente 2.', model: 'modelo-b', temperature: 0.9 }),
      }),
    );
    expect(runs[1]).toMatchObject({
      agentId: b.id,
      origin: 'agent',
      triggeredByRunId: first.id,
      status: 'completed',
      input: 'saída de Agente 1',
      output: 'saída de Agente 2',
      model: 'modelo-b',
      temperature: 0.9,
    });
  });

  it('o destino com trigger cron também recebe a saída de A (não usa o prompt padrão)', async () => {
    const a = makeAgent(1, { trigger: chainTo(2) });
    const b = makeAgent(2, { trigger: { type: 'cron', config: { schedule: '0 9 * * *' } }, defaultPrompt: 'Prompt do cron' });
    const { useCase, runMock } = setup([a, b]);

    await useCase.execute(a.id, 'oi');
    await useCase.waitForChains();

    expect(runMock).toHaveBeenLastCalledWith(expect.objectContaining({ input: 'saída de Agente 1' }));
  });

  it('a resposta de A não espera o destino: B bloqueado não atrasa o retorno', async () => {
    const a = makeAgent(1, { trigger: chainTo(2) });
    const b = makeAgent(2);
    let releaseB: (text: string) => void = () => undefined;
    let markBStarted: () => void = () => undefined;
    const bStarted = new Promise<void>((resolve) => (markBStarted = resolve));
    const { useCase, runs } = setup([a, b], (request) =>
      request.agent.id === b.id
        ? new Promise<string>((resolve) => {
            releaseB = resolve;
            markBStarted();
          })
        : Promise.resolve('saída de A'),
    );

    const first = await useCase.execute(a.id, 'oi');

    expect(first.status).toBe('completed');
    expect(runs).toHaveLength(1);

    // B roda em segundo plano (inclui a leitura da memória antes do loop): espera o modelo ser chamado.
    await bStarted;
    releaseB('saída de B');
    await useCase.waitForChains();
    expect(runs).toHaveLength(2);
  });

  it('não encadeia quando o run de A falha', async () => {
    const a = makeAgent(1, { trigger: chainTo(2) });
    const { useCase, runs } = setup([a, makeAgent(2)], async () => {
      throw new Error('falhou');
    });

    const first = await useCase.execute(a.id, 'oi');
    await useCase.waitForChains();

    expect(first.status).toBe('failed');
    expect(runs).toHaveLength(1);
  });

  it('nenhum agente sem trigger agent encadeia (webhook e cron não disparam nada)', async () => {
    const webhook = makeAgent(1, { trigger: { type: 'webhook', config: { endpoint: 'https://x.test/hook' } } });
    const { useCase, runs } = setup([webhook, makeAgent(2)]);

    await useCase.execute(webhook.id, 'oi');
    await useCase.waitForChains();

    expect(runs).toHaveLength(1);
  });

  it('continua a cadeia A → B → C com origem agent e vínculo com o run anterior', async () => {
    const { useCase, runs } = setup([makeAgent(1, { trigger: chainTo(2) }), makeAgent(2, { trigger: chainTo(3) }), makeAgent(3)]);

    await useCase.execute(id(1), 'oi');
    await useCase.waitForChains();

    expect(runs.map((run) => run.agentId)).toEqual([id(1), id(2), id(3)]);
    expect(runs[2]).toMatchObject({ origin: 'agent', triggeredByRunId: runs[1].id, input: 'saída de Agente 2' });
  });

  it('limita a cadeia: com 7 agentes, A1 a A5 rodam, A6 não roda e ganha um run failed com o motivo', async () => {
    const agents = [0, 1, 2, 3, 4, 5, 6].map((n) => makeAgent(n + 1, n < 6 ? { trigger: chainTo(n + 2) } : {}));
    const { useCase, runs, runMock } = setup(agents);

    await useCase.execute(id(1), 'oi');
    await useCase.waitForChains();

    // Rodaram o original e 5 encadeados; o 7º agente só recebe o registro da recusa.
    expect(runMock).toHaveBeenCalledTimes(6);
    expect(runs.map((run) => run.agentId)).toEqual([id(1), id(2), id(3), id(4), id(5), id(6), id(7)]);
    expect(runs[6]).toMatchObject({
      agentId: id(7),
      origin: 'agent',
      triggeredByRunId: runs[5].id,
      status: 'failed',
      output: null,
      error: 'Encadeamento ignorado: limite de 5 encadeamentos atingido.',
      durationMs: 0,
    });
  });

  it('um ciclo que escapou da validação é interrompido pelo limite', async () => {
    const { useCase, runMock } = setup([makeAgent(1, { trigger: chainTo(2) }), makeAgent(2, { trigger: chainTo(1) })]);

    await useCase.execute(id(1), 'oi');
    await useCase.waitForChains();

    expect(runMock).toHaveBeenCalledTimes(6);
  });

  it('destino inativo: grava um run failed no destino, sem executá-lo', async () => {
    const { useCase, runs, runMock } = setup([makeAgent(1, { trigger: chainTo(2) }), makeAgent(2, { status: 'inactive' })]);

    await useCase.execute(id(1), 'oi');
    await useCase.waitForChains();

    expect(runMock).toHaveBeenCalledTimes(1);
    expect(runs[1]).toMatchObject({
      agentId: id(2),
      origin: 'agent',
      triggeredByRunId: runs[0].id,
      status: 'failed',
      input: 'saída de Agente 1',
      error: 'Encadeamento ignorado: agente de destino inativo.',
    });
  });

  it('destino removido: não grava run e registra um log sem conteúdo', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { useCase, runs } = setup([makeAgent(1, { trigger: chainTo(2) })], async () => 'SAÍDA SECRETA');

    await useCase.execute(id(1), 'oi');
    await useCase.waitForChains();

    expect(runs).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(`run=${runs[0].id}`);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('SAÍDA SECRETA');
  });

  it.each([
    ['vazia', ''],
    ['só com espaços', '   \n '],
  ])('saída de A %s: grava um run failed no destino explicando', async (_caso, output) => {
    const { useCase, runs, runMock } = setup([makeAgent(1, { trigger: chainTo(2) }), makeAgent(2)], async () => output);

    await useCase.execute(id(1), 'oi');
    await useCase.waitForChains();

    expect(runMock).toHaveBeenCalledTimes(1);
    expect(runs[1]).toMatchObject({
      agentId: id(2),
      status: 'failed',
      error: 'Encadeamento ignorado: o agente de origem não produziu saída.',
    });
  });

  it('corta a entrada do destino em 10 000 caracteres', async () => {
    const { useCase, runMock } = setup([makeAgent(1, { trigger: chainTo(2) }), makeAgent(2)], async (request) =>
      request.agent.id === id(1) ? 'x'.repeat(12_000) : 'ok',
    );

    await useCase.execute(id(1), 'oi');
    await useCase.waitForChains();

    expect(runMock.mock.calls[1]?.[0].input).toHaveLength(10_000);
  });

  it('exceção no encadeamento é capturada e registrada, sem afetar o run de A', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const a = makeAgent(1, { trigger: chainTo(2) });
    const { useCase, runs, runsRepository } = setup([a, makeAgent(2)]);
    // O banco falha ao gravar o run encadeado (o 2º create).
    const create = vi.spyOn(runsRepository, 'create');
    create.mockImplementationOnce((run) => Promise.resolve(run)).mockRejectedValueOnce(new Error('banco caiu: senha=segredo'));

    const first = await useCase.execute(a.id, 'oi');
    await useCase.waitForChains();

    expect(first.status).toBe('completed');
    expect(runs).toHaveLength(0);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).not.toContain('segredo');
  });
});
