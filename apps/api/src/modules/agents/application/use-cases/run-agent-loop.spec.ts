import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { scriptedModel } from '../../../../../test/support/fake-reasoning-model.js';
import { InMemoryMemoriesRepository } from '../../../../../test/support/in-memory-memories.repository.js';
import type { Agent } from '../../domain/agent.js';
import { MAX_RUN_ITERATIONS, RUN_TIMEOUT_MS, type NewRun, type Run } from '../../domain/run.js';
import { AgentLoop } from '../agent-loop.js';
import type { AgentTool } from '../ports/agent-tool.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import type { ReasoningDecision } from '../ports/reasoning-model.js';
import type { RunsRepository } from '../ports/runs.repository.js';
import { RunAgentUseCase } from './run-agent.use-case.js';
import { PendingApprovals } from '../pending-approvals.js';
import { RunExecutor } from '../run-executor.js';
import { testGuardrails, testLimits, testRunLimiter } from '../../../../../test/support/agents-fixtures.js';

const agent: Agent = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Clima',
  description: null,
  instructions: 'Responda sobre o clima.',
  model: 'gpt-4.1-mini',
  temperature: 0.5,
  executionMode: 'loop',
  defaultPrompt: null,
  allowedTools: ['get_temperature'],
  requiresApproval: false,
  guardrails: { judge: false, pii: 'flag' },
  trigger: null,
  status: 'active',
  createdAt: new Date('2026-12-10T00:00:00.000Z'),
  updatedAt: new Date('2026-12-10T00:00:00.000Z'),
};

const tool: AgentTool = {
  id: 'get_temperature',
  description: 'Temperatura atual',
  inputSchema: z.object({ latitude: z.number(), longitude: z.number() }),
  execute: async () => ({ temperature: 21 }),
};

const asksForTemperature: ReasoningDecision = {
  type: 'tool_calls',
  thought: 'Vou consultar o clima.',
  toolCalls: [{ id: 'c1', toolId: 'get_temperature', input: { latitude: 1, longitude: 2 } }],
};

function setup(steps: Parameters<typeof scriptedModel>[0], tools: AgentTool[] = [tool]) {
  const create = vi.fn(async (input: NewRun): Promise<Run> => input);
  const runsRepository: RunsRepository = {
    create,
    findByAgent: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    findAwaitingApproval: vi.fn(),
  };
  const agentsRepository = { findById: vi.fn(async () => agent) } as unknown as AgentsRepository;
  const model = scriptedModel(steps);
  const useCase = new RunAgentUseCase(
    agentsRepository,
    new RunExecutor(
      agentsRepository,
      runsRepository,
      new AgentLoop(model, testGuardrails(), testLimits()),
      { list: () => tools },
      { canUse: () => true },
      new InMemoryMemoriesRepository(),
      new PendingApprovals(),
      testGuardrails(),
      testRunLimiter(),
      testLimits(),
    ),
  );
  return { useCase, create, model };
}

describe('RunAgentUseCase com o loop do agente', () => {
  let events: Array<Record<string, unknown>>;

  beforeEach(() => {
    events = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      events.push(message as Record<string, unknown>);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('grava objetivo, iterações, motivo de parada e passos junto com o run (uma gravação só)', async () => {
    const { useCase, create } = setup([asksForTemperature, { type: 'final_answer', text: 'Faz 21 °C.' }]);

    const run = await useCase.execute(agent.id, '  Quanto faz lá?  ');

    expect(create).toHaveBeenCalledTimes(1);
    expect(run).toMatchObject({
      status: 'completed',
      input: 'Quanto faz lá?',
      goal: 'Quanto faz lá?',
      output: 'Faz 21 °C.',
      error: null,
      iterations: 2,
      stopReason: 'goal_achieved',
    });
    expect(run.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(run.steps.map((step) => [step.iteration, step.decision])).toEqual([
      [1, 'tool_calls'],
      [2, 'final_answer'],
    ]);
    expect(run.steps[0]).toMatchObject({ thought: 'Vou consultar o clima.', observations: [{ ok: true }] });
  });

  it('run sem tool: uma iteração, final_answer, goal_achieved (comportamento da spec 0003 preservado)', async () => {
    const { useCase } = setup([{ type: 'final_answer', text: 'Olá!' }], []);

    const run = await useCase.execute(agent.id, 'Oi');

    expect(run).toMatchObject({ status: 'completed', output: 'Olá!', iterations: 1, stopReason: 'goal_achieved' });
    expect(run.steps).toHaveLength(1);
  });

  it('modelo que não converge: run failed com max_iterations, mensagem em pt-BR e todos os passos', async () => {
    const { useCase } = setup([asksForTemperature]);

    const run = await useCase.execute(agent.id, 'oi');

    expect(run).toMatchObject({
      status: 'failed',
      output: null,
      error: `O agente não alcançou o objetivo em ${MAX_RUN_ITERATIONS} iterações.`,
      iterations: MAX_RUN_ITERATIONS,
      stopReason: 'max_iterations',
    });
    expect(run.steps).toHaveLength(MAX_RUN_ITERATIONS);
  });

  it('tempo limite do run inteiro: aborta o modelo e mantém os passos já feitos e o que estava em andamento', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const { useCase } = setup([
      asksForTemperature,
      (request) => {
        signal = request.signal;
        return new Promise<ReasoningDecision>(() => undefined);
      },
    ]);

    const pending = useCase.execute(agent.id, 'oi');
    await vi.advanceTimersByTimeAsync(RUN_TIMEOUT_MS);
    const run = await pending;

    expect(signal?.aborted).toBe(true);
    expect(run).toMatchObject({
      status: 'failed',
      error: 'A execução excedeu o tempo limite de 60 s.',
      stopReason: 'timeout',
      iterations: 2,
    });
    expect(run.steps[0]).toMatchObject({ decision: 'tool_calls', observations: [{ ok: true }] });
    expect(run.steps[1].decision).toBe('error');
    expect(run.steps[1].transitions.at(-1)).toMatchObject({ from: 'reasoning', to: 'failed' });
    expect(run.durationMs).toBeGreaterThanOrEqual(RUN_TIMEOUT_MS);
  });

  it('erro do provedor: failed com stopReason error e o texto redigido', async () => {
    const { useCase } = setup([
      async () => {
        throw new Error('Incorrect API key provided: sk-proj-abcdefgh1234');
      },
    ]);

    const run = await useCase.execute(agent.id, 'oi');

    expect(run).toMatchObject({ status: 'failed', stopReason: 'error', iterations: 1 });
    expect(JSON.stringify(run)).not.toContain('abcdefgh1234');
  });

  it('loga cada transição com ids, estados e duração, sem o conteúdo do run', async () => {
    const { useCase } = setup([asksForTemperature, { type: 'final_answer', text: 'RESPOSTA SECRETA' }]);

    const run = await useCase.execute(agent.id, 'PERGUNTA SECRETA');

    expect(events.map((event) => [event.from, event.to].join('>'))).toEqual([
      'idle>perceiving',
      'perceiving>reasoning',
      'reasoning>acting',
      'acting>observing',
      'observing>perceiving',
      'perceiving>reasoning',
      'reasoning>completed',
    ]);
    expect(events.every((event) => event.runId === run.id && event.agentId === agent.id)).toBe(true);
    expect(events.at(-1)).toMatchObject({ iteration: 2, stopReason: 'goal_achieved' });
    expect(events[0]).not.toHaveProperty('stopReason');
    const logged = JSON.stringify(events);
    expect(logged).not.toContain('SECRETA');
    expect(logged).not.toContain('temperature');
  });
});
