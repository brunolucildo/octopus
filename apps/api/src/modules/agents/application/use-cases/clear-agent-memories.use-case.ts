import { Inject, Injectable } from '@nestjs/common';
import { AgentNotFoundError } from '../../domain/errors.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { MEMORIES_REPOSITORY } from '../ports/memories.repository.js';
import type { MemoriesRepository } from '../ports/memories.repository.js';

@Injectable()
export class ClearAgentMemoriesUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(MEMORIES_REPOSITORY)
    private readonly memoriesRepository: MemoriesRepository,
  ) {}

  /** Idempotente: sem memórias também termina sem erro. */
  async execute(agentId: string): Promise<void> {
    const agent = await this.agentsRepository.findById(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    await this.memoriesRepository.deleteAll(agentId);
  }
}
