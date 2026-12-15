import { Inject, Injectable } from '@nestjs/common';
import type { Agent } from '../../domain/agent.js';
import { AgentNotFoundError } from '../../domain/errors.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';

@Injectable()
export class GetAgentUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
  ) {}

  async execute(id: string): Promise<Agent> {
    const agent = await this.agentsRepository.findById(id);
    if (!agent) {
      throw new AgentNotFoundError(id);
    }
    return agent;
  }
}
