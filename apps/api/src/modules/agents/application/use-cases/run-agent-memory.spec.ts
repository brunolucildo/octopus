import { Logger } from '@nestjs/common';
import { scriptedModel } from '../../../../../test/support/fake-reasoning-model.js';
import { InMemoryMemoriesRepository } from '../../../../../test/support/in-memory-memories.repository.js';
import { ForgetTool } from '../../infrastructure/tools/forget.tool.js';
import { NoteTool } from '../../infrastructure/tools/note.tool.js';
import { RememberTool } from '../../infrastructure/tools/remember.tool.js';
import type { Agent } from '../../domain/agent.js';
import { MEMORY_INJECT_MAX_ITEMS } from '../../domain/memory.js';
import type { NewRun, Run } from '../../domain/run.js';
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
  name: 'Memorioso',
  description: null,
  instructions: 'Lembre-se das coisas.',
  model: 'gpt-4.1-mini',
  temperature: 0.5,
  executionMode: 'loop',
  defaultPrompt: null,
  allowedTools: ['remember', 'forget', 'note'],
  requiresApproval: false,
  guardrails: { judge: false, pii: 'flag' },
  trigger: null,
  status: 'active',
  createdAt: new Date('2026-12-14T00:00:00.000Z'),
  updatedAt: new Date('2026-12-14T00:00:00.000Z'),
};

const asksFor = (toolId: string, input: unknown): ReasoningDecision => ({
  type: 'tool_calls',
  thought: null,
  toolCalls: [{ id: `call-${toolId}`, toolId, input }],
});
const answers = (text: string): ReasoningDecision => ({ type: 'final_answer', text });

function setup(steps: Parameters<typeof scriptedModel>[0], overrides: Partial<Agent> = {}) {
  const memories = new InMemoryMemoriesRepository();
  const tools: AgentTool[] = [new RememberTool(memories), new ForgetTool(memories), new NoteTool()];
  const create = vi.fn(async (input: NewRun): Promise<Run> => input);
  const runsRepository: RunsRepository = {
    create,
    findByAgent: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    findAwaitingApproval: vi.fn(),
  };
  const current = { ...agent, ...overrides };
  const agentsRepository = { findById: vi.fn(async () => current) } as unknown as AgentsRepository;
  const model = scriptedModel(steps);
  const useCase = new RunAgentUseCase(
    agentsRepository,
    new RunExecutor(
      agentsRepository,
      runsRepository,
      new AgentLoop(model, testGuardrails(), testLimits()),
      { list: () => tools },
      { canUse: () => true },
      memories,
      new PendingApprovals(),
      testGuardrails(),
      testRunLimiter(),
      testLimits(),
    ),
  );
  return { useCase, create, model, memories };
}

describe('RunAgentUseCase com memória dos agentes (spec 0010)', () => {
  let events: Array<Record<string, unknown>>;

  beforeEach(() => {
    events = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      events.push(message as Record<string, unknown>);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('o fato gravado com remember num run volta no contexto do run seguinte do mesmo agente', async () => {
    const { useCase, model, memories } = setup([
      asksFor('remember', { key: 'idioma', content: 'pt-BR' }),
      answers('Anotado.'),
      answers('Olá!'),
    ]);

    const first = await useCase.execute(agent.id, 'Responda sempre em pt-BR.');
    const second = await useCase.execute(agent.id, 'Oi');

    expect(first.status).toBe('completed');
    expect(first.steps[0].observations[0]).toMatchObject({ ok: true, content: '{"key":"idioma","status":"created"}' });
    expect(memories.items).toHaveLength(1);
    expect(memories.items[0].sourceRunId).toBe(first.id);
    expect(second.input).toBe('Oi');
    // run 1: iterações 1 e 2; run 2: iteração 3 do roteiro
    expect(JSON.stringify(model.requests[0].messages)).not.toContain('idioma');
    expect(JSON.stringify(model.requests[1].messages)).not.toContain('Memória do agente');
    expect(model.requests[2].messages[0]).toEqual({ role: 'user', content: 'Oi' });
    expect(JSON.stringify(model.requests[2].messages[1])).toContain('- idioma: pt-BR');
  });

  it('a memória gravada durante o run só vale para os runs seguintes (retrato lido antes do loop)', async () => {
    const { useCase, model } = setup([asksFor('remember', { key: 'cor', content: 'azul' }), answers('ok')]);

    await useCase.execute(agent.id, 'Guarde a cor');

    expect(model.requests).toHaveLength(2);
    expect(JSON.stringify(model.requests[1].messages)).not.toContain('Memória do agente');
  });

  it('a memória gravada fica mesmo quando o run falha depois (max_iterations)', async () => {
    const { useCase, memories } = setup([asksFor('remember', { key: 'cor', content: 'azul' })]);

    const run = await useCase.execute(agent.id, 'Guarde a cor');

    expect(run).toMatchObject({ status: 'failed', stopReason: 'max_iterations' });
    expect(memories.items.map((memory) => memory.key)).toEqual(['cor']);
  });

  it('as notas somem quando o run termina: o run seguinte não as recebe', async () => {
    const { useCase, model } = setup([
      asksFor('note', { key: 'cidade', content: 'São Paulo' }),
      answers('ok'),
      answers('ok de novo'),
    ]);

    await useCase.execute(agent.id, 'Anote a cidade');
    await useCase.execute(agent.id, 'Outra pergunta');

    expect(JSON.stringify(model.requests[1].messages)).toContain('- cidade: São Paulo');
    expect(JSON.stringify(model.requests[2].messages)).not.toContain('São Paulo');
    expect(JSON.stringify(model.requests[2].messages)).not.toContain('Notas deste run');
  });

  it('injeta no máximo MEMORY_INJECT_MAX_ITEMS memórias, as mais recentes, e loga só contagens', async () => {
    const { useCase, model, memories } = setup([answers('ok')]);
    for (let i = 0; i < MEMORY_INJECT_MAX_ITEMS + 5; i += 1) {
      await memories.upsert({ agentId: agent.id, key: `k${i}`, content: `valor-secreto-${i}`, sourceRunId: null });
    }

    await useCase.execute(agent.id, 'Oi');

    const block = JSON.stringify(model.requests[0].messages[1]);
    expect(block).toContain(`- k${MEMORY_INJECT_MAX_ITEMS + 4}:`);
    expect(block).not.toContain('- k0:');
    expect(events).toContainEqual({
      event: 'agent.memory.injected',
      runId: expect.any(String),
      agentId: agent.id,
      count: MEMORY_INJECT_MAX_ITEMS,
      chars: expect.any(Number),
    });
    expect(JSON.stringify(events)).not.toContain('valor-secreto');
  });

  it('agente sem memórias não emite o log de injeção nem ganha bloco no contexto', async () => {
    const { useCase, model } = setup([answers('ok')]);

    await useCase.execute(agent.id, 'Oi');

    expect(model.requests[0].messages).toEqual([{ role: 'user', content: 'Oi' }]);
    expect(events.some((event) => event.event === 'agent.memory.injected')).toBe(false);
  });

  it('em single-shot a memória é injetada e nenhuma tool é exposta', async () => {
    const { useCase, model, memories } = setup([answers('ok')], { executionMode: 'single_shot' });
    await memories.upsert({ agentId: agent.id, key: 'idioma', content: 'pt-BR', sourceRunId: null });

    await useCase.execute(agent.id, 'Oi');

    expect(model.requests[0].tools).toEqual([]);
    expect(JSON.stringify(model.requests[0].messages)).toContain('- idioma: pt-BR');
  });

  it('falha de leitura da memória vira erro de repositório: nenhum run é gravado e o erro técnico sobe', async () => {
    const { useCase, create, memories, model } = setup([answers('ok')]);
    memories.failReadsWith = new Error('connection refused');

    await expect(useCase.execute(agent.id, 'Oi')).rejects.toThrow('connection refused');

    expect(create).not.toHaveBeenCalled();
    expect(model.requests).toHaveLength(0);
  });

  it('não vaza chave de API gravada: a memória é salva redigida', async () => {
    const { useCase, memories } = setup([
      asksFor('remember', { key: 'cred', content: 'a chave é sk-abcdefgh12345678' }),
      answers('ok'),
    ]);

    await useCase.execute(agent.id, 'Guarde');

    expect(memories.items[0].content).not.toContain('sk-abcdefgh12345678');
  });
});
