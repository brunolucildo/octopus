import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { InMemoryMemoriesRepository } from '../../../../test/support/in-memory-memories.repository.js';
import { InMemoryRunsRepository } from '../../../../test/support/in-memory-runs.repository.js';
import { scriptedModel } from '../../../../test/support/fake-reasoning-model.js';
import { testGuardrails, testLimits, testRunLimiter } from '../../../../test/support/agents-fixtures.js';
import type { Agent } from '../domain/agent.js';
import type { ToolCallRequest } from '../domain/run.js';
import type { RunTelemetryEvent } from '../domain/visualization.js';
import { AgentLoop } from './agent-loop.js';
import { PendingApprovals } from './pending-approvals.js';
import type { AgentTool } from './ports/agent-tool.js';
import type { AgentsRepository } from './ports/agents.repository.js';
import type { ReasoningDecision } from './ports/reasoning-model.js';
import { RunExecutor } from './run-executor.js';
import { RunTelemetryHub } from './run-telemetry-hub.js';
import { ApproveRunUseCase } from './use-cases/approve-run.use-case.js';
import { RunAgentUseCase } from './use-cases/run-agent.use-case.js';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const NOW = new Date('2026-12-17T12:00:00.000Z');

function makeAgent(n: number, overrides: Partial<Agent> = {}): Agent {
  return {
    id: id(n),
    name: `Agente ${n}`,
    description: null,
    instructions: 'Seja útil.',
    model: 'gpt-4.1-mini',
    temperature: 1,
    executionMode: 'loop',
    defaultPrompt: null,
    allowedTools: ['get_temperature'],
    requiresApproval: false,
    guardrails: { judge: false, pii: 'flag' },
    trigger: null,
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const call = (callId: string): ToolCallRequest => ({ id: callId, toolId: 'get_temperature', input: { latitude: 1 } });
const asksFor = (thought: string | null, ...toolCalls: ToolCallRequest[]): ReasoningDecision => ({
  type: 'tool_calls',
  thought,
  toolCalls,
});
const answers = (text: string): ReasoningDecision => ({ type: 'final_answer', text });

function setup(agents: Agent[], steps: Parameters<typeof scriptedModel>[0]) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const agentsRepository = {
    findById: vi.fn(async (agentId: string) => byId.get(agentId) ?? null),
  } as unknown as AgentsRepository;
  const runs = new InMemoryRunsRepository();
  const tool: AgentTool = {
    id: 'get_temperature',
    description: 'Temperatura',
    inputSchema: z.object({ latitude: z.number() }),
    execute: async () => ({ temperature: 21 }),
  };
  const pending = new PendingApprovals();
  const hub = new RunTelemetryHub();
  const events: RunTelemetryEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const executor = new RunExecutor(
    agentsRepository,
    runs,
    new AgentLoop(scriptedModel(steps), testGuardrails(), testLimits()),
    { list: () => [tool] },
    { canUse: () => true },
    new InMemoryMemoriesRepository(),
    pending,
    testGuardrails(),
    testRunLimiter(),
    testLimits(),
    hub,
  );
  return {
    hub,
    events,
    executor,
    run: new RunAgentUseCase(agentsRepository, executor),
    approve: new ApproveRunUseCase(agentsRepository, runs, pending, executor),
  };
}

describe('telemetria dos runs (spec 0018)', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('publica início, um passo por decisão e o desfecho, todos com o agentId e o runId', async () => {
    const a = makeAgent(1);
    const { run, events } = setup([a], [asksFor('Vou ver a temperatura.', call('c1')), answers('21 °C')]);

    const result = await run.execute(a.id, 'Quanto faz?');

    expect(events.map((event) => event.type)).toEqual(['run.started', 'run.step', 'run.step', 'run.completed']);
    for (const event of events) {
      expect(event).toMatchObject({ agentId: a.id, runId: result.id });
      expect(new Date(event.occurredAt).toISOString()).toBe(event.occurredAt);
    }
    expect(events[0]).toMatchObject({ payload: { origin: 'manual', resumed: false } });
    expect(events[1]).toMatchObject({
      payload: { iteration: 1, decision: 'tool_calls', reasoning: 'Vou ver a temperatura.', toolIds: ['get_temperature'] },
    });
    expect(events[2]).toMatchObject({ payload: { iteration: 2, decision: 'final_answer', reasoning: 'Respondeu ao objetivo.' } });
    expect(events[3]).toMatchObject({ payload: { iterations: 2, stopReason: 'goal_achieved' } });
  });

  it('não leva a entrada, a saída nem o erro do run para os eventos', async () => {
    const a = makeAgent(1);
    const { run, events } = setup([a], [answers('SAIDA-SECRETA')]);

    await run.execute(a.id, 'ENTRADA-SECRETA');

    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain('SAIDA-SECRETA');
    expect(serialized).not.toContain('ENTRADA-SECRETA');
  });

  it('redige segredo do thought antes de publicar o passo', async () => {
    const a = makeAgent(1);
    const secret = 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789';
    const { run, events } = setup([a], [asksFor(`Vou usar ${secret}`, call('c1')), answers('ok')]);

    await run.execute(a.id, 'Quanto faz?');

    expect(JSON.stringify(events)).not.toContain(secret);
  });

  it('publica a pausa na aprovação e, ao aprovar, a retomada e o desfecho', async () => {
    const a = makeAgent(1, { requiresApproval: true });
    const { run, approve, events, hub } = setup([a], [asksFor(null, call('c1')), answers('21 °C')]);

    const paused = await run.execute(a.id, 'Quanto faz?');
    expect(events.map((event) => event.type)).toEqual(['run.started', 'run.step', 'run.awaiting_approval']);
    expect(events[2]).toMatchObject({ runId: paused.id, payload: { iteration: 1, toolIds: ['get_temperature'] } });
    expect(hub.liveRunOf(a.id)).toBeNull();

    await approve.execute(a.id, paused.id);

    expect(events.slice(3).map((event) => event.type)).toEqual(['run.started', 'run.step', 'run.completed']);
    expect(events[3]).toMatchObject({ runId: paused.id, payload: { resumed: true } });
  });

  it('publica run.failed quando o run falha', async () => {
    const a = makeAgent(1, { executionMode: 'single_shot' });
    const { run, events } = setup([a], [asksFor(null, call('c1'))]);

    await run.execute(a.id, 'Quanto faz?');

    expect(events.at(-1)).toMatchObject({ type: 'run.failed', payload: { stopReason: 'error' } });
  });

  it('o run encadeado também publica no mesmo contrato, com a origem agent', async () => {
    const target = makeAgent(2);
    const source = makeAgent(1, { trigger: { type: 'agent', config: { agentId: target.id } } });
    const { run, executor, events } = setup([source, target], [answers('primeira'), answers('segunda')]);

    await run.execute(source.id, 'Comece');
    await executor.waitForChains();

    const started = events.filter((event) => event.type === 'run.started');
    expect(started.map((event) => event.agentId)).toEqual([source.id, target.id]);
    expect(started[1]).toMatchObject({ payload: { origin: 'agent' } });
    expect(events.filter((event) => event.type === 'run.completed')).toHaveLength(2);
  });

  it('o encadeamento ignorado (destino inativo) vira run.failed do destino', async () => {
    const target = makeAgent(2, { status: 'inactive' });
    const source = makeAgent(1, { trigger: { type: 'agent', config: { agentId: target.id } } });
    const { run, executor, events } = setup([source, target], [answers('primeira')]);

    await run.execute(source.id, 'Comece');
    await executor.waitForChains();

    expect(events.at(-1)).toMatchObject({ type: 'run.failed', agentId: target.id, payload: { iterations: 0 } });
  });

  it('um assinante que lança não muda o desfecho do run', async () => {
    const a = makeAgent(1);
    const { run, hub } = setup([a], [answers('ok')]);
    hub.subscribe(() => {
      throw new Error('quebrado');
    });

    await expect(run.execute(a.id, 'Oi')).resolves.toMatchObject({ status: 'completed' });
  });
});
