import { Inject, Injectable } from '@nestjs/common';
import { AgentNotFoundError } from '../../domain/errors.js';
import { RUN_LIST_LIMIT, type RunSummary } from '../../domain/run.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { RUNS_REPOSITORY } from '../ports/runs.repository.js';
import type { RunsRepository } from '../ports/runs.repository.js';

@Injectable()
export class ListAgentRunsUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(RUNS_REPOSITORY)
    private readonly runsRepository: RunsRepository,
  ) {}

  async execute(agentId: string): Promise<RunSummary[]> {
    const agent = await this.agentsRepository.findById(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    return this.runsRepository.findByAgent(agentId, RUN_LIST_LIMIT);
  }
}
