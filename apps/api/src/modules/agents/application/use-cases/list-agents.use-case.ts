import { Inject, Injectable } from '@nestjs/common';
import type { Agent } from '../../domain/agent.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';

@Injectable()
export class ListAgentsUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
  ) {}

  execute(): Promise<Agent[]> {
    return this.agentsRepository.findAll();
  }
}
