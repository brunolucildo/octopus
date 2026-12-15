import { Inject, Injectable } from '@nestjs/common';
import { AgentNotFoundError } from '../../domain/errors.js';
import { PendingApprovals } from '../pending-approvals.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';

@Injectable()
export class DeleteAgentUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    private readonly pendingApprovals: PendingApprovals,
  ) {}

  async execute(id: string): Promise<void> {
    const deleted = await this.agentsRepository.delete(id);
    if (!deleted) {
      throw new AgentNotFoundError(id);
    }
    // Os runs somem junto (cascata); o loop pausado em memória é solto sem executar nada nem deixar timer vivo.
    this.pendingApprovals.discardForAgent(id);
  }
}
