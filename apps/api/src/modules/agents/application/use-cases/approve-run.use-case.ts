import { Inject, Injectable } from '@nestjs/common';
import {
  AgentNotFoundError,
  RunApprovalAgentInactiveError,
  RunNotAwaitingApprovalError,
  RunNotFoundError,
} from '../../domain/errors.js';
import { isApprovalExpired } from '../../domain/approval.js';
import type { Run } from '../../domain/run.js';
import { PendingApprovals } from '../pending-approvals.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { RUNS_REPOSITORY } from '../ports/runs.repository.js';
import type { RunsRepository } from '../ports/runs.repository.js';
import { RunExecutor } from '../run-executor.js';

@Injectable()
export class ApproveRunUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(RUNS_REPOSITORY)
    private readonly runsRepository: RunsRepository,
    private readonly pendingApprovals: PendingApprovals,
    private readonly executor: RunExecutor,
  ) {}

  /**
   * Aprova a proposta do run: as tools executam em sequência com a entrada mostrada ao operador e o loop continua
   * até o próximo desfecho (terminal ou nova pausa). A resposta espera por isso (spec 0013, D2).
   */
  async execute(agentId: string, runId: string, userId: string | null = null, now: Date = new Date()): Promise<Run> {
    const agent = await this.agentsRepository.findById(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    const run = await this.runsRepository.findById(agentId, runId);
    if (!run) throw new RunNotFoundError(runId);
    if (run.status !== 'awaiting_approval') throw new RunNotAwaitingApprovalError();
    if (agent.status !== 'active') throw new RunApprovalAgentInactiveError();

    // Só um decisor leva o run: de duas aprovações simultâneas a segunda não o encontra aqui.
    const pending = this.pendingApprovals.take(runId);
    if (pending === null) {
      // Sem decisão em andamento e sem loop vivo: o servidor reiniciou. Marca e recusa.
      if (!this.pendingApprovals.isKnown(runId)) await this.executor.interruptOrphan(agentId, runId);
      throw new RunNotAwaitingApprovalError();
    }

    // Prazo vencido sem o temporizador ter rodado (processo suspenso): expira em vez de executar.
    if (isApprovalExpired(pending.requestedAt, now)) {
      this.executor.logApproval('expired', runId, agentId, pending.proposal.iteration, pending.proposal.toolCalls);
      await this.executor.resume(pending, { type: 'denied', denial: 'expired', reason: null });
      throw new RunNotAwaitingApprovalError();
    }

    this.executor.logApproval('approved', runId, agentId, pending.proposal.iteration, pending.proposal.toolCalls);
    return this.executor.resume(pending, { type: 'approved', decidedBy: userId });
  }
}
