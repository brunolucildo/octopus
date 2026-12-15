import { Inject, Injectable } from '@nestjs/common';
import { normalizeApprovalReason } from '../../domain/approval.js';
import { AgentNotFoundError, RunNotAwaitingApprovalError, RunNotFoundError } from '../../domain/errors.js';
import type { Run } from '../../domain/run.js';
import { PendingApprovals } from '../pending-approvals.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { RUNS_REPOSITORY } from '../ports/runs.repository.js';
import type { RunsRepository } from '../ports/runs.repository.js';
import { RunExecutor } from '../run-executor.js';

@Injectable()
export class RejectRunUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(RUNS_REPOSITORY)
    private readonly runsRepository: RunsRepository,
    private readonly pendingApprovals: PendingApprovals,
    private readonly executor: RunExecutor,
  ) {}

  /** Rejeita a proposta: nenhuma tool executa e o run termina `failed`/`rejected`. Vale também com o agente inativo. */
  async execute(agentId: string, runId: string, reason?: string, userId: string | null = null): Promise<Run> {
    const agent = await this.agentsRepository.findById(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    const run = await this.runsRepository.findById(agentId, runId);
    if (!run) throw new RunNotFoundError(runId);
    if (run.status !== 'awaiting_approval') throw new RunNotAwaitingApprovalError();

    const pending = this.pendingApprovals.take(runId);
    if (pending === null) {
      if (!this.pendingApprovals.isKnown(runId)) await this.executor.interruptOrphan(agentId, runId);
      throw new RunNotAwaitingApprovalError();
    }

    this.executor.logApproval('rejected', runId, agentId, pending.proposal.iteration, pending.proposal.toolCalls);
    return this.executor.resume(pending, {
      type: 'denied',
      denial: 'rejected',
      reason: normalizeApprovalReason(reason),
      decidedBy: userId,
    });
  }
}
