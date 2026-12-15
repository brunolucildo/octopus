import { Controller, Delete, Get, HttpCode, HttpStatus, NotFoundException, Param } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ClearAgentMemoriesUseCase } from '../../application/use-cases/clear-agent-memories.use-case.js';
import { DeleteAgentMemoryUseCase } from '../../application/use-cases/delete-agent-memory.use-case.js';
import { ListAgentMemoriesUseCase } from '../../application/use-cases/list-agent-memories.use-case.js';
import { AgentNotFoundError, MemoryNotFoundError } from '../../domain/errors.js';
import type { Memory } from '../../domain/memory.js';
import { agentIdParamSchema, memoryIdParamSchema } from './agent.schemas.js';

function toResponse(memory: Memory) {
  return {
    id: memory.id,
    agentId: memory.agentId,
    key: memory.key,
    content: memory.content,
    sourceRunId: memory.sourceRunId,
    createdAt: memory.createdAt.toISOString(),
    updatedAt: memory.updatedAt.toISOString(),
  };
}

/** Memória persistida (hard) dos agentes: o agente grava por tools; o operador só lê e remove (spec 0010). */
@ApiTags('agent memories')
@Controller('agents/:id/memories')
export class AgentMemoriesController {
  constructor(
    private readonly listMemories: ListAgentMemoriesUseCase,
    private readonly deleteMemory: DeleteAgentMemoryUseCase,
    private readonly clearMemories: ClearAgentMemoriesUseCase,
  ) {}

  @Get()
  @ApiOkResponse({ description: 'Memórias do agente, da mais recentemente atualizada para a mais antiga.' })
  @ApiBadRequestResponse({ description: 'ID inválido.' })
  @ApiNotFoundResponse({ description: 'Agente não encontrado.' })
  async list(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
  ) {
    try {
      return (await this.listMemories.execute(id)).map(toResponse);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Todas as memórias do agente removidas (também sem memórias).' })
  @ApiBadRequestResponse({ description: 'ID inválido.' })
  @ApiNotFoundResponse({ description: 'Agente não encontrado.' })
  async clear(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
  ) {
    try {
      await this.clearMemories.execute(id);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  @Delete(':memoryId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Memória removida.' })
  @ApiBadRequestResponse({ description: 'ID inválido.' })
  @ApiNotFoundResponse({ description: 'Agente ou memória não encontrado (inclui memória de outro agente).' })
  async remove(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
    @Param('memoryId', { schema: memoryIdParamSchema })
    memoryId: string,
  ) {
    try {
      await this.deleteMemory.execute(id, memoryId);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  private mapError(error: unknown): Error {
    if (error instanceof AgentNotFoundError || error instanceof MemoryNotFoundError) {
      return new NotFoundException(error.message);
    }
    if (error instanceof Error) return error;
    return new Error('Erro interno inesperado.');
  }
}
