import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { InMemoryMemoriesRepository } from '../../../../test/support/in-memory-memories.repository.js';
import { InMemoryRunsRepository } from '../../../../test/support/in-memory-runs.repository.js';
import { scriptedModel } from '../../../../test/support/fake-reasoning-model.js';
import type { Agent } from '../domain/agent.js';
import {
  AgentNotFoundError,
  RunApprovalAgentInactiveError,
  RunNotAwaitingApprovalError,
  RunNotFoundError,
} from '../domain/errors.js';
import { RUN_APPROVAL_TTL_MS, type ToolCallRequest } from '../domain/run.js';
import { AgentLoop } from './agent-loop.js';
import { PendingApprovals } from './pending-approvals.js';
import { PendingRunsReconciler } from './pending-runs-reconciler.js';
import type { AgentTool } from './ports/agent-tool.js';
import type { AgentsRepository } from './ports/agents.repository.js';
import type { ReasoningDecision, ReasoningRequest } from './ports/reasoning-model.js';
import { RunExecutor } from './run-executor.js';
import { ApproveRunUseCase } from './use-cases/approve-run.use-case.js';
import { DeleteAgentUseCase } from './use-cases/delete-agent.use-case.js';
import { RejectRunUseCase } from './use-cases/reject-run.use-case.js';
import { RunAgentUseCase } from './use-cases/run-agent.use-case.js';
import { testGuardrails, testLimits, testRunLimiter } from '../../../../test/support/agents-fixtures.js';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const NOW = new Date('2026-12-14T12:00:00.000Z');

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
    requiresApproval: true,
    guardrails: { judge: false, pii: 'flag' },
    trigger: null,
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const call = (callId: string): ToolCallRequest => ({ id: callId, toolId: 'get_temperature', input: { latitude: 1, longitude: 2 } });
const asksFor = (...toolCalls: ToolCallRequest[]): ReasoningDecision => ({ type: 'tool_calls', thought: null, toolCalls });
const answers = (text: string): ReasoningDecision => ({ type: 'final_answer', text });
const chainTo = (n: number) => ({ type: 'agent', config: { agentId: id(n) } }) as const;

function setup(agents: Agent[], steps: Parameters<typeof scriptedModel>[0]) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const agentsRepository = {
    findById: vi.fn(async (agentId: string) => byId.get(agentId) ?? null),
    delete: vi.fn(async (agentId: string) => byId.delete(agentId)),
  } as unknown as AgentsRepository;
  const runs = new InMemoryRunsRepository();
  const execute = vi.fn(async () => ({ temperature: 21 }));
  const tool: AgentTool = {
    id: 'get_temperature',
    description: 'Temperatura',
    inputSchema: z.strictObject({ latitude: z.number(), longitude: z.number() }),
    execute,
  };
  const pending = new PendingApprovals();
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
  );
  return {
    byId,
    runs,
    execute,
    pending,
    executor,
    run: new RunAgentUseCase(agentsRepository, executor),
    approve: new ApproveRunUseCase(agentsRepository, runs, pending, executor),
    reject: new RejectRunUseCase(agentsRepository, runs, pending, executor),
    remove: new DeleteAgentUseCase(agentsRepository, pending),
    reconciler: new PendingRunsReconciler(runs, executor),
  };
}

describe('aprovação de runs (spec 0013)', () => {
  let logs: Array<Record<string, unknown>>;

  beforeEach(() => {
    vi.useFakeTimers();
    logs = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      if (typeof message === 'object' && message !== null) logs.push(message as Record<string, unknown>);
    });
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('pausa', () => {
    it('grava o run awaiting_approval sem executar nenhuma tool e devolve na pausa', async () => {
      const a = makeAgent(1);
      const { run, runs, execute, pending } = setup([a], [asksFor(call('c1')), answers('21 °C')]);

      const result = await run.execute(a.id, 'Quanto faz?');

      expect(result).toMatchObject({
        status: 'awaiting_approval',
        stopReason: null,
        output: null,
        error: null,
        requiresApproval: true,
        iterations: 1,
      });
      expect(result.steps[0]?.approval).toMatchObject({ status: 'pending' });
      expect(execute).not.toHaveBeenCalled();
      expect(runs.items).toHaveLength(1);
      expect(pending.size).toBe(1);
    });

    it('o snapshot do run guarda se o agente exigia aprovação; agente sem aprovação roda direto', async () => {
      const a = makeAgent(1, { requiresApproval: false });
      const { run, execute, pending } = setup([a], [asksFor(call('c1')), answers('21 °C')]);

      const result = await run.execute(a.id, 'Quanto faz?');

      expect(result).toMatchObject({ status: 'completed', requiresApproval: false });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(pending.size).toBe(0);
    });

    it('falha ao gravar o run pendente: erro, nada executa e o loop é descartado', async () => {
      const a = makeAgent(1);
      const { run, runs, execute, pending } = setup([a], [asksFor(call('c1')), answers('ok')]);
      vi.spyOn(runs, 'create').mockRejectedValueOnce(new Error('banco caiu'));

      await expect(run.execute(a.id, 'oi')).rejects.toThrow('banco caiu');
      await vi.advanceTimersByTimeAsync(0);

      expect(execute).not.toHaveBeenCalled();
      expect(pending.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('aprovar', () => {
    it('executa a proposta, atualiza o mesmo run e devolve o resultado', async () => {
      const a = makeAgent(1);
      const { run, approve, runs, execute, pending } = setup([a], [asksFor(call('c1')), answers('21 °C')]);
      const paused = await run.execute(a.id, 'Quanto faz?');

      const done = await approve.execute(a.id, paused.id);

      expect(done).toMatchObject({ id: paused.id, status: 'completed', output: '21 °C', stopReason: 'goal_achieved' });
      expect(done.steps[0]?.approval).toMatchObject({ status: 'approved' });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(runs.items).toHaveLength(1);
      expect(runs.items[0]?.status).toBe('completed');
      expect(pending.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('nova iteração com tools pausa de novo no mesmo run', async () => {
      const a = makeAgent(1);
      const { run, approve, execute, pending } = setup([a], [asksFor(call('c1')), asksFor(call('c2')), answers('fim')]);
      const first = await run.execute(a.id, 'oi');

      const second = await approve.execute(a.id, first.id);

      expect(second).toMatchObject({ id: first.id, status: 'awaiting_approval', iterations: 2 });
      expect(second.steps.map((s) => s.approval?.status)).toEqual(['approved', 'pending']);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(pending.size).toBe(1);

      const third = await approve.execute(a.id, first.id);
      expect(third.status).toBe('completed');
      expect(execute).toHaveBeenCalledTimes(2);
    });

    it('agente inativo: 409 e nada executa; rejeitar continua valendo', async () => {
      const a = makeAgent(1);
      const { run, approve, reject, execute, byId } = setup([a], [asksFor(call('c1')), answers('ok')]);
      const paused = await run.execute(a.id, 'oi');
      byId.set(a.id, { ...a, status: 'inactive' });

      await expect(approve.execute(a.id, paused.id)).rejects.toBeInstanceOf(RunApprovalAgentInactiveError);
      expect(execute).not.toHaveBeenCalled();

      const rejected = await reject.execute(a.id, paused.id);
      expect(rejected).toMatchObject({ status: 'failed', stopReason: 'rejected' });
    });

    it('agente ou run inexistente (ou de outro agente): não encontrado', async () => {
      const a = makeAgent(1);
      const b = makeAgent(2);
      const { run, approve } = setup([a, b], [asksFor(call('c1')), answers('ok')]);
      const paused = await run.execute(a.id, 'oi');

      await expect(approve.execute(id(9), paused.id)).rejects.toBeInstanceOf(AgentNotFoundError);
      await expect(approve.execute(a.id, id(8))).rejects.toBeInstanceOf(RunNotFoundError);
      await expect(approve.execute(b.id, paused.id)).rejects.toBeInstanceOf(RunNotFoundError);
    });

    it('run que já terminou: 409 sem efeito', async () => {
      const a = makeAgent(1);
      const { run, approve, execute } = setup([a], [asksFor(call('c1')), answers('ok')]);
      const paused = await run.execute(a.id, 'oi');
      await approve.execute(a.id, paused.id);

      await expect(approve.execute(a.id, paused.id)).rejects.toBeInstanceOf(RunNotAwaitingApprovalError);
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('duas aprovações simultâneas: uma vale, a tool executa uma vez e a outra recebe 409', async () => {
      const a = makeAgent(1);
      const { run, approve, execute } = setup([a], [asksFor(call('c1')), answers('ok')]);
      const paused = await run.execute(a.id, 'oi');

      const results = await Promise.allSettled([approve.execute(a.id, paused.id), approve.execute(a.id, paused.id)]);

      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      const failure = results.find((r) => r.status === 'rejected');
      expect(failure?.status === 'rejected' && failure.reason).toBeInstanceOf(RunNotAwaitingApprovalError);
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('aprovar e rejeitar simultâneos: só um é aceito', async () => {
      const a = makeAgent(1);
      const { run, approve, reject, execute } = setup([a], [asksFor(call('c1')), answers('ok')]);
      const paused = await run.execute(a.id, 'oi');

      const results = await Promise.allSettled([approve.execute(a.id, paused.id), reject.execute(a.id, paused.id)]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(execute.mock.calls.length).toBeLessThanOrEqual(1);
    });

    it('runs pendentes são independentes', async () => {
      const a = makeAgent(1);
      // Decide pelo histórico (cada run começa pedindo a tool), não pela ordem global das chamadas.
      const byHistory = async (req: ReasoningRequest): Promise<ReasoningDecision> =>
        req.messages.some((message) => message.role === 'tool') ? answers('ok') : asksFor(call('c1'));
      const { run, approve, reject, execute } = setup([a], [byHistory]);
      const first = await run.execute(a.id, 'um');
      const second = await run.execute(a.id, 'dois');

      await reject.execute(a.id, first.id);
      const done = await approve.execute(a.id, second.id);

      expect(done.status).toBe('completed');
      expect(execute).toHaveBeenCalledTimes(1);
    });
  });

  describe('rejeitar', () => {
    it('não executa nada, falha com rejected e guarda o motivo redigido', async () => {
      const a = makeAgent(1);
      const { run, reject, execute, pending } = setup([a], [asksFor(call('c1')), answers('ok')]);
      const paused = await run.execute(a.id, 'oi');

      const result = await reject.execute(a.id, paused.id, '  Não faça isso sk-proj-abcdefgh1234 ');

      expect(execute).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        status: 'failed',
        stopReason: 'rejected',
        output: null,
        error: 'Run rejeitado pelo operador: Não faça isso sk-***',
      });
      expect(result.steps[0]?.approval).toMatchObject({ status: 'rejected', reason: 'Não faça isso sk-***' });
      expect(pending.size).toBe(0);
    });

    it('sem motivo: mensagem sem sufixo', async () => {
      const a = makeAgent(1);
      const { run, reject } = setup([a], [asksFor(call('c1'))]);
      const paused = await run.execute(a.id, 'oi');

      const result = await reject.execute(a.id, paused.id);

      expect(result.error).toBe('Run rejeitado pelo operador.');
      expect(result.steps[0]?.approval?.reason).toBeNull();
    });
  });

  describe('prazo de 24 h', () => {
    it('sem decisão em 24 h o run expira sem executar e o timer some', async () => {
      const a = makeAgent(1);
      const { run, runs, execute, pending } = setup([a], [asksFor(call('c1')), answers('ok')]);
      const paused = await run.execute(a.id, 'oi');

      await vi.advanceTimersByTimeAsync(RUN_APPROVAL_TTL_MS);

      expect(execute).not.toHaveBeenCalled();
      expect(runs.items[0]).toMatchObject({ id: paused.id, status: 'failed', stopReason: 'approval_expired' });
      expect(runs.items[0]?.steps[0]?.approval?.status).toBe('expired');
      expect(pending.size).toBe(0);
      expect(logs.map((l) => l.event)).toContain('agent.run.approval.expired');
    });

    it('decisão depois do prazo sem o timer ter rodado: expira e responde 409', async () => {
      const a = makeAgent(1);
      const { run, approve, runs, execute } = setup([a], [asksFor(call('c1')), answers('ok')]);
      const paused = await run.execute(a.id, 'oi');
      const late = new Date(paused.steps[0]!.approval!.requestedAt.getTime() + RUN_APPROVAL_TTL_MS + 1_000);

      await expect(approve.execute(a.id, paused.id, null, late)).rejects.toBeInstanceOf(RunNotAwaitingApprovalError);

      expect(execute).not.toHaveBeenCalled();
      expect(runs.items[0]).toMatchObject({ status: 'failed', stopReason: 'approval_expired' });
    });

    it('depois de expirado, aprovar responde 409', async () => {
      const a = makeAgent(1);
      const { run, approve } = setup([a], [asksFor(call('c1'))]);
      const paused = await run.execute(a.id, 'oi');
      await vi.advanceTimersByTimeAsync(RUN_APPROVAL_TTL_MS);

      await expect(approve.execute(a.id, paused.id)).rejects.toBeInstanceOf(RunNotAwaitingApprovalError);
    });
  });

  describe('reinício do servidor', () => {
    async function restarted() {
      const a = makeAgent(1);
      const ctx = setup([a], [asksFor(call('c1')), answers('ok')]);
      const paused = await ctx.run.execute(a.id, 'oi');
      // Reinício: a memória se perde (o loop pausado e o registro), o banco fica.
      const fresh = setup([a], [answers('ok')]);
      fresh.runs.items.push(...ctx.runs.items);
      return { a, paused, ...fresh };
    }

    it('a reconciliação marca os runs pendentes como interrupted', async () => {
      const { reconciler, runs, paused } = await restarted();

      const count = await reconciler.reconcile();

      expect(count).toBe(1);
      expect(runs.items[0]).toMatchObject({ id: paused.id, status: 'failed', stopReason: 'interrupted' });
      expect(runs.items[0]?.steps[0]?.approval?.status).toBe('interrupted');
      expect(logs.map((l) => l.event)).toContain('agent.run.approval.interrupted');
    });

    it('reconciliação que falha não derruba a subida', async () => {
      const { reconciler, runs } = await restarted();
      vi.spyOn(runs, 'findAwaitingApproval').mockRejectedValueOnce(new Error('banco fora'));

      await expect(reconciler.onApplicationBootstrap()).resolves.toBeUndefined();
    });

    it('decisão num run sem loop vivo: 409 e o run fica interrupted (approve e reject)', async () => {
      const { a, approve, reject, runs, execute, paused } = await restarted();

      await expect(approve.execute(a.id, paused.id)).rejects.toBeInstanceOf(RunNotAwaitingApprovalError);
      expect(runs.items[0]).toMatchObject({ status: 'failed', stopReason: 'interrupted' });
      await expect(reject.execute(a.id, paused.id)).rejects.toBeInstanceOf(RunNotAwaitingApprovalError);
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe('agente removido', () => {
    it('descarta o loop pausado: nada executa e não sobra timer', async () => {
      const a = makeAgent(1);
      const { run, remove, execute, pending } = setup([a], [asksFor(call('c1')), answers('ok')]);
      await run.execute(a.id, 'oi');
      expect(vi.getTimerCount()).toBe(1);

      await remove.execute(a.id);
      await vi.advanceTimersByTimeAsync(0);

      expect(pending.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe('encadeamento', () => {
    it('run pausado de B não encadeia; só depois de aprovado e concluído agenda o próximo, preservando a origem', async () => {
      const a = makeAgent(1, { requiresApproval: false, allowedTools: [], trigger: chainTo(2) });
      const b = makeAgent(2, { trigger: chainTo(3) });
      const c = makeAgent(3, { requiresApproval: false, allowedTools: [] });
      const { run, approve, runs, executor } = setup(
        [a, b, c],
        [answers('saída de A'), asksFor(call('c1')), answers('saída de B'), answers('saída de C')],
      );

      await run.execute(a.id, 'oi');
      await executor.waitForChains();

      const bRun = runs.items.find((item) => item.agentId === b.id);
      expect(bRun).toMatchObject({ status: 'awaiting_approval', origin: 'agent' });
      expect(runs.items.some((item) => item.agentId === c.id)).toBe(false);

      await approve.execute(b.id, bRun!.id);
      await executor.waitForChains();

      const cRun = runs.items.find((item) => item.agentId === c.id);
      expect(cRun).toMatchObject({ origin: 'agent', triggeredByRunId: bRun!.id, status: 'completed' });
    });

    it('B rejeitado não encadeia', async () => {
      const a = makeAgent(1, { requiresApproval: false, allowedTools: [], trigger: chainTo(2) });
      const b = makeAgent(2, { trigger: chainTo(3) });
      const c = makeAgent(3, { requiresApproval: false, allowedTools: [] });
      const { run, reject, runs, executor } = setup([a, b, c], [answers('saída de A'), asksFor(call('c1'))]);

      await run.execute(a.id, 'oi');
      await executor.waitForChains();
      const bRun = runs.items.find((item) => item.agentId === b.id)!;

      await reject.execute(b.id, bRun.id);
      await executor.waitForChains();

      expect(runs.items.some((item) => item.agentId === c.id)).toBe(false);
    });
  });

  describe('logs', () => {
    it('registram ids e contagem, nunca entrada, objetivo nem motivo', async () => {
      const a = makeAgent(1);
      const { run, reject } = setup([a], [asksFor(call('c1')), answers('ok')]);
      const paused = await run.execute(a.id, 'SEGREDO-DO-OBJETIVO');
      await reject.execute(a.id, paused.id, 'SEGREDO-DO-MOTIVO');

      const approval = logs.filter((entry) => String(entry.event).startsWith('agent.run.approval.'));
      expect(approval.map((entry) => entry.event)).toEqual(['agent.run.approval.requested', 'agent.run.approval.rejected']);
      expect(approval[0]).toEqual({
        event: 'agent.run.approval.requested',
        runId: paused.id,
        agentId: a.id,
        iteration: 1,
        toolIds: ['get_temperature'],
        count: 1,
      });
      const serialized = JSON.stringify(logs);
      expect(serialized).not.toContain('SEGREDO');
      expect(serialized).not.toContain('latitude');
    });
  });
});
