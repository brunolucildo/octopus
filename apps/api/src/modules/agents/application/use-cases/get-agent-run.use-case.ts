import { Inject, Injectable } from '@nestjs/common';
import { AgentNotFoundError, RunNotFoundError } from '../../domain/errors.js';
import type { Run } from '../../domain/run.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { RUNS_REPOSITORY } from '../ports/runs.repository.js';
import type { RunsRepository } from '../ports/runs.repository.js';

@Injectable()
export class GetAgentRunUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(RUNS_REPOSITORY)
    private readonly runsRepository: RunsRepository,
  ) {}

  /** Run com os passos; `RunNotFoundError` também quando o run existe mas é de outro agente. */
  async execute(agentId: string, runId: string): Promise<Run> {
    const agent = await this.agentsRepository.findById(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    const run = await this.runsRepository.findById(agentId, runId);
    if (!run) throw new RunNotFoundError(runId);
    return run;
  }
}
