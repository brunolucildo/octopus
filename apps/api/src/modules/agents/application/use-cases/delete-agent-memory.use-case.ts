import { Inject, Injectable } from '@nestjs/common';
import { AgentNotFoundError, MemoryNotFoundError } from '../../domain/errors.js';
import { AGENTS_REPOSITORY } from '../ports/agents.repository.js';
import type { AgentsRepository } from '../ports/agents.repository.js';
import { MEMORIES_REPOSITORY } from '../ports/memories.repository.js';
import type { MemoriesRepository } from '../ports/memories.repository.js';

@Injectable()
export class DeleteAgentMemoryUseCase {
  constructor(
    @Inject(AGENTS_REPOSITORY)
    private readonly agentsRepository: AgentsRepository,
    @Inject(MEMORIES_REPOSITORY)
    private readonly memoriesRepository: MemoriesRepository,
  ) {}

  /** `MemoryNotFoundError` também quando a memória existe mas é de outro agente. */
  async execute(agentId: string, memoryId: string): Promise<void> {
    const agent = await this.agentsRepository.findById(agentId);
    if (!agent) throw new AgentNotFoundError(agentId);
    const deleted = await this.memoriesRepository.deleteById(agentId, memoryId);
    if (!deleted) throw new MemoryNotFoundError(memoryId);
  }
}
