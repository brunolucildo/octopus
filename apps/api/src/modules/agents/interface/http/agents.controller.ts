import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Agent } from '../../domain/agent.js';
import { AgentNameConflictError, AgentNotFoundError, AgentValidationError } from '../../domain/errors.js';
import { CreateAgentUseCase } from '../../application/use-cases/create-agent.use-case.js';
import { DeleteAgentUseCase } from '../../application/use-cases/delete-agent.use-case.js';
import { GetAgentUseCase } from '../../application/use-cases/get-agent.use-case.js';
import { ListAgentsUseCase } from '../../application/use-cases/list-agents.use-case.js';
import { UpdateAgentUseCase } from '../../application/use-cases/update-agent.use-case.js';
import {
  agentIdParamSchema,
  createAgentSchema,
  updateAgentSchema,
  type CreateAgentBody,
  type UpdateAgentBody,
} from './agent.schemas.js';

function toResponse(agent: Agent) {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    instructions: agent.instructions,
    model: agent.model,
    temperature: agent.temperature,
    executionMode: agent.executionMode,
    defaultPrompt: agent.defaultPrompt,
    allowedTools: agent.allowedTools,
    requiresApproval: agent.requiresApproval,
    guardrails: agent.guardrails,
    trigger: agent.trigger,
    status: agent.status,
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
  };
}

@ApiTags('agents')
@Controller('agents')
export class AgentsController {
  constructor(
    private readonly createAgent: CreateAgentUseCase,
    private readonly listAgents: ListAgentsUseCase,
    private readonly getAgent: GetAgentUseCase,
    private readonly updateAgent: UpdateAgentUseCase,
    private readonly deleteAgent: DeleteAgentUseCase,
  ) {}

  @Post()
  @ApiCreatedResponse({ description: 'Agente criado.' })
  @ApiBadRequestResponse({ description: 'Payload inválido.' })
  @ApiConflictResponse({ description: 'Nome já existente.' })
  async create(
    @Body({ schema: createAgentSchema })
    body: CreateAgentBody,
  ) {
    try {
      const agent = await this.createAgent.execute(body);
      return toResponse(agent);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  @Get()
  @ApiOkResponse({ description: 'Lista de agentes.' })
  async list() {
    const agents = await this.listAgents.execute();
    return agents.map(toResponse);
  }

  @Get(':id')
  @ApiOkResponse({ description: 'Agente encontrado.' })
  @ApiBadRequestResponse({ description: 'ID inválido.' })
  @ApiNotFoundResponse({ description: 'Agente não encontrado.' })
  async getById(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
  ) {
    try {
      const agent = await this.getAgent.execute(id);
      return toResponse(agent);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  @Patch(':id')
  @ApiOkResponse({ description: 'Agente atualizado.' })
  @ApiBadRequestResponse({ description: 'Payload inválido.' })
  @ApiNotFoundResponse({ description: 'Agente não encontrado.' })
  @ApiConflictResponse({ description: 'Nome já existente.' })
  async update(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
    @Body({ schema: updateAgentSchema })
    body: UpdateAgentBody,
  ) {
    try {
      const agent = await this.updateAgent.execute(id, body);
      return toResponse(agent);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Agente removido.' })
  @ApiBadRequestResponse({ description: 'ID inválido.' })
  @ApiNotFoundResponse({ description: 'Agente não encontrado.' })
  async remove(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
  ) {
    try {
      await this.deleteAgent.execute(id);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  private mapError(error: unknown): Error {
    if (error instanceof AgentNotFoundError) {
      return new NotFoundException(error.message);
    }
    if (error instanceof AgentNameConflictError) {
      return new ConflictException(error.message);
    }
    if (error instanceof AgentValidationError) {
      return new BadRequestException(error.details);
    }
    if (error instanceof Error) {
      return error;
    }
    return new Error('Erro interno inesperado.');
  }
}
