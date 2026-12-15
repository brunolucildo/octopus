import { z } from 'zod';
import {
  AgentInactiveError,
  AgentMissingDefaultPromptError,
  AgentNotFoundError,
  AgentValidationError,
  MissingProviderKeyError,
} from '../../domain/errors.js';
import type { Agent } from '../../domain/agent.js';
import type { NewRun, Run } from '../../domain/run.js';
import { finalAnswerModel, type FakeRun } from '../../../../../test/support/fake-reasoning-model.js';
import { InMemoryMemoriesRepository } from '../../../../../test/support/in-memory-memories.repository.js';
import { AgentLoop } from '../agent-loop.js';
import type { AgentTool } from '../ports/agent-tool.js';
import type { ToolAccessPolicy } from '../ports/tool-access-policy.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import type { RunsRepository } from '../ports/runs.repository.js';
import { RunAgentUseCase } from './run-agent.use-case.js';
import { PendingApprovals } from '../pending-approvals.js';
import { RunExecutor } from '../run-executor.js';
import { testGuardrails, testLimits, testRunLimiter } from '../../../../../test/support/agents-fixtures.js';

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Suporte',
    description: null,
    instructions: 'Responda com cordialidade.',
    model: 'gpt-4.1-mini',
    temperature: 0.7,
    executionMode: 'loop',
    defaultPrompt: null,
    allowedTools: [],
    requiresApproval: false,
    guardrails: { judge: false, pii: 'flag' },
    trigger: null,
    status: 'active',
    createdAt: new Date('2026-12-09T00:00:00.000Z'),
    updatedAt: new Date('2026-12-09T00:00:00.000Z'),
    ...overrides,
  };
}

function makeTool(id: string): AgentTool {
  return { id, description: `Tool ${id}`, inputSchema: z.object({}), execute: async () => ({}) };
}

function setup(
  agent: Agent | null,
  reply: (request: FakeRun) => Promise<string>,
  { tools = [], canUse = () => true }: { tools?: AgentTool[]; canUse?: ToolAccessPolicy['canUse'] } = {},
) {
  const create = vi.fn(async (input: NewRun): Promise<Run> => input);
  const runsRepository: RunsRepository = {
    create,
    findByAgent: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    findAwaitingApproval: vi.fn(),
  };
  const agentsRepository = { findById: vi.fn(async () => agent) } as unknown as AgentsRepository;
  const runMock = vi.fn(reply);
  const loop = new AgentLoop(finalAnswerModel(runMock), testGuardrails(), testLimits());
  const useCase = new RunAgentUseCase(
    agentsRepository,
    new RunExecutor(
      agentsRepository,
      runsRepository,
      loop,
      { list: () => tools },
      { canUse },
      new InMemoryMemoriesRepository(),
      new PendingApprovals(),
      testGuardrails(),
      testRunLimiter(),
      testLimits(),
    ),
  );
  return { useCase, create, runMock };
}

describe('RunAgentUseCase', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('executa com a configuração do agente e grava o run completed com snapshot', async () => {
    const { useCase, create, runMock } = setup(makeAgent(), async () => 'Olá!');

    const result = await useCase.execute('00000000-0000-4000-8000-000000000001', '  Oi, tudo bem?  ');

    expect(runMock).toHaveBeenCalledWith(
      expect.objectContaining({
        input: 'Oi, tudo bem?',
        agent: expect.objectContaining({ instructions: 'Responda com cordialidade.', model: 'gpt-4.1-mini', temperature: 0.7 }),
      }),
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: 'manual',
        status: 'completed',
        input: 'Oi, tudo bem?',
        output: 'Olá!',
        error: null,
        model: 'gpt-4.1-mini',
        temperature: 0.7,
      }),
    );
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  describe('tools', () => {
    it('lista todas as tools do catálogo e entrega ao runner só as que o agente pode usar', async () => {
      const canUse = vi.fn((_agent: Pick<Agent, 'allowedTools'>, toolId: string) => toolId !== 'proibida');
      const permitida = makeTool('permitida');
      const { useCase, runMock } = setup(makeAgent({ allowedTools: ['permitida'] }), async () => 'ok', {
        tools: [permitida, makeTool('proibida')],
        canUse,
      });

      await useCase.execute('id', 'Oi');

      expect(canUse).toHaveBeenCalledTimes(2);
      expect(canUse).toHaveBeenCalledWith(expect.objectContaining({ allowedTools: ['permitida'] }), 'proibida');
      expect(runMock).toHaveBeenCalledWith(expect.objectContaining({ tools: [permitida] }));
    });

    it('em single-shot não entrega tool alguma ao runner, mesmo com tools liberadas', async () => {
      const canUse = vi.fn(() => true);
      const { useCase, runMock } = setup(
        makeAgent({ executionMode: 'single_shot', allowedTools: ['permitida'] }),
        async () => 'ok',
        { tools: [makeTool('permitida')], canUse },
      );

      await useCase.execute('id', 'Oi');

      expect(runMock).toHaveBeenCalledWith(expect.objectContaining({ tools: [] }));
    });

    it('entrega lista vazia quando o agente não pode usar nenhuma tool', async () => {
      const { useCase, runMock } = setup(makeAgent(), async () => 'ok', { tools: [makeTool('a')], canUse: () => false });

      await useCase.execute('id', 'Oi');

      expect(runMock).toHaveBeenCalledWith(expect.objectContaining({ tools: [] }));
    });
  });

  describe('agente com trigger cron', () => {
    const cron = { type: 'cron', config: { schedule: '0 9 * * 1-5' } } as const;

    it('roda com o prompt padrão cadastrado, sem pedir entrada, e grava esse texto como entrada', async () => {
      const { useCase, create, runMock } = setup(
        makeAgent({ trigger: cron, defaultPrompt: '  Resuma as vendas de ontem.  ' }),
        async () => 'Resumo pronto.',
      );

      const result = await useCase.execute('id');

      expect(runMock).toHaveBeenCalledWith(expect.objectContaining({ input: 'Resuma as vendas de ontem.' }));
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'completed', input: 'Resuma as vendas de ontem.', output: 'Resumo pronto.' }),
      );
      expect(result.origin).toBe('manual');
    });

    it('recusa entrada enviada para agente cron e não chama o provedor', async () => {
      const { useCase, create, runMock } = setup(
        makeAgent({ trigger: cron, defaultPrompt: 'Resuma.' }),
        async () => 'x',
      );

      await expect(useCase.execute('id', 'outra pergunta')).rejects.toBeInstanceOf(AgentValidationError);
      expect(runMock).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });

    it('bloqueia agente cron sem prompt padrão (cadastro antigo) com mensagem para editar', async () => {
      const { useCase, runMock } = setup(makeAgent({ trigger: cron, defaultPrompt: null }), async () => 'x');

      await expect(useCase.execute('id')).rejects.toBeInstanceOf(AgentMissingDefaultPromptError);
      expect(runMock).not.toHaveBeenCalled();
    });
  });

  it('exige entrada para agente sem cron', async () => {
    const { useCase, runMock } = setup(makeAgent({ defaultPrompt: 'ignorado' }), async () => 'x');

    await expect(useCase.execute('id')).rejects.toBeInstanceOf(AgentValidationError);
    await expect(useCase.execute('id', '   ')).rejects.toBeInstanceOf(AgentValidationError);
    expect(runMock).not.toHaveBeenCalled();
  });

  it('lança 404 quando o agente não existe e não chama o provedor', async () => {
    const { useCase, create, runMock } = setup(null, async () => 'x');

    await expect(useCase.execute('id', 'oi')).rejects.toBeInstanceOf(AgentNotFoundError);
    expect(runMock).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('bloqueia agente inativo sem chamar o provedor nem gravar', async () => {
    const { useCase, create, runMock } = setup(makeAgent({ status: 'inactive' }), async () => 'x');

    await expect(useCase.execute('id', 'oi')).rejects.toBeInstanceOf(AgentInactiveError);
    expect(runMock).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('grava como failed quando o provedor falha, sem vazar a chave', async () => {
    const { useCase, create } = setup(makeAgent(), async () => {
      throw new Error('Incorrect API key provided: sk-proj-abcdefgh1234');
    });

    const result = await useCase.execute('id', 'oi');

    expect(result.status).toBe('failed');
    expect(result.output).toBeNull();
    expect(result.error).toContain('Falha ao executar o agente');
    expect(result.error).not.toContain('abcdefgh1234');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('grava como failed com a mensagem de chave não configurada', async () => {
    const { useCase } = setup(makeAgent(), async () => {
      throw new MissingProviderKeyError();
    });

    const result = await useCase.execute('id', 'oi');

    expect(result.status).toBe('failed');
    expect(result.error).toBe('Chave da OpenAI não configurada no servidor (OPENAI_API_KEY).');
  });

  it('estoura o tempo limite de 60 s, aborta o provedor e grava failed', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const { useCase } = setup(makeAgent(), (request) => {
      signal = request.signal;
      return new Promise<string>(() => undefined);
    });

    const pending = useCase.execute('id', 'oi');
    await vi.advanceTimersByTimeAsync(60_000);
    const result = await pending;

    expect(result.status).toBe('failed');
    expect(result.error).toBe('A execução excedeu o tempo limite de 60 s.');
    expect(signal?.aborted).toBe(true);
    expect(result.durationMs).toBeGreaterThanOrEqual(60_000);
  });
});
