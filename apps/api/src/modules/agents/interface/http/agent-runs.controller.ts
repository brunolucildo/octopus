import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../auth/interface/http/current-user.decorator.js';
import type { AuthUser } from '../../../auth/domain/user.js';
import { RateLimitedException } from '../../../shared/rate-limited.exception.js';
import { ApproveRunUseCase } from '../../application/use-cases/approve-run.use-case.js';
import { RejectRunUseCase } from '../../application/use-cases/reject-run.use-case.js';
import { GetAgentRunUseCase } from '../../application/use-cases/get-agent-run.use-case.js';
import { ListAgentRunsUseCase } from '../../application/use-cases/list-agent-runs.use-case.js';
import { RunAgentUseCase } from '../../application/use-cases/run-agent.use-case.js';
import {
  AgentInactiveError,
  AgentMissingDefaultPromptError,
  AgentNotFoundError,
  AgentValidationError,
  GuardrailBlockedError,
  RunApprovalAgentInactiveError,
  RunLimitExceededError,
  RunNotAwaitingApprovalError,
  RunNotFoundError,
} from '../../domain/errors.js';
import type { Run, RunStep, RunSummary } from '../../domain/run.js';
import {
  agentIdParamSchema,
  rejectRunSchema,
  runAgentSchema,
  runIdParamSchema,
  type RejectRunBody,
  type RunAgentBody,
} from './agent.schemas.js';

function toStepResponse(step: RunStep) {
  return {
    iteration: step.iteration,
    decision: step.decision,
    decisionSource: step.decisionSource,
    thought: step.thought,
    toolCalls: step.toolCalls,
    observations: step.observations,
    usage: step.usage,
    approval: step.approval
      ? {
          status: step.approval.status,
          requestedAt: step.approval.requestedAt.toISOString(),
          decidedAt: step.approval.decidedAt?.toISOString() ?? null,
          reason: step.approval.reason,
          decidedByUserId: step.approval.decidedByUserId,
        }
      : null,
    transitions: step.transitions.map((transition) => ({
      from: transition.from,
      to: transition.to,
      at: transition.at.toISOString(),
    })),
    startedAt: step.startedAt.toISOString(),
    durationMs: step.durationMs,
  };
}

function toSummaryResponse(run: RunSummary) {
  return {
    id: run.id,
    agentId: run.agentId,
    origin: run.origin,
    triggeredByRunId: run.triggeredByRunId,
    status: run.status,
    input: run.input,
    output: run.output,
    error: run.error,
    durationMs: run.durationMs,
    model: run.model,
    temperature: run.temperature,
    startedAt: run.startedAt.toISOString(),
    goal: run.goal,
    iterations: run.iterations,
    stopReason: run.stopReason,
    requiresApproval: run.requiresApproval,
    usageTotal: run.usageTotal,
    guardrailEvents: run.guardrailEvents,
    startedByUserId: run.startedByUserId,
  };
}

/** Run com os passos (execução e detalhe); a lista devolve só o resumo. */
function toResponse(run: Run) {
  return { ...toSummaryResponse(run), steps: run.steps.map(toStepResponse) };
}

@ApiTags('agent runs')
@Controller('agents/:id/runs')
export class AgentRunsController {
  constructor(
    private readonly runAgent: RunAgentUseCase,
    private readonly listAgentRuns: ListAgentRunsUseCase,
    private readonly getAgentRun: GetAgentRunUseCase,
    private readonly approveRun: ApproveRunUseCase,
    private readonly rejectRun: RejectRunUseCase,
  ) {}

  @Post()
  @ApiCreatedResponse({
    description:
      'Run registrado. A requisição espera a execução terminar; falha de execução volta como run com status "failed". Agente com aprovação volta com o run "awaiting_approval" assim que o modelo pede tools, sem executar nada.',
  })
  @ApiBadRequestResponse({
    description:
      'Entrada ou id inválidos. Agentes com trigger cron usam o prompt padrão e não aceitam `input`; os demais exigem `input`.',
  })
  @ApiNotFoundResponse({ description: 'Agente não encontrado.' })
  @ApiConflictResponse({ description: 'Agente inativo, ou agente cron sem prompt padrão cadastrado.' })
  @ApiUnprocessableEntityResponse({
    description:
      'Entrada bloqueada por guardrail (`rule`: secret_in_input, prompt_injection, out_of_scope, policy_violation ou judge_unavailable). Nenhum run é criado.',
  })
  @ApiTooManyRequestsResponse({ description: 'Limite de runs por minuto, simultâneos ou aprovações pendentes; veja `Retry-After`.' })
  async run(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
    @Body({ schema: runAgentSchema })
    body: RunAgentBody,
    @CurrentUser() user: AuthUser,
  ) {
    try {
      return toResponse(await this.runAgent.execute(id, body.input, user.id));
    } catch (error) {
      throw this.mapError(error);
    }
  }

  @Get()
  @ApiOkResponse({ description: 'Runs do agente, do mais recente ao mais antigo (até 50).' })
  @ApiBadRequestResponse({ description: 'ID inválido.' })
  @ApiNotFoundResponse({ description: 'Agente não encontrado.' })
  async list(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
  ) {
    try {
      return (await this.listAgentRuns.execute(id)).map(toSummaryResponse);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  @Get(':runId')
  @ApiOkResponse({ description: 'Run com os passos do loop (decisão, tools e observações de cada iteração).' })
  @ApiBadRequestResponse({ description: 'ID inválido.' })
  @ApiNotFoundResponse({ description: 'Agente ou run não encontrado (inclui run de outro agente).' })
  async detail(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
    @Param('runId', { schema: runIdParamSchema })
    runId: string,
  ) {
    try {
      return toResponse(await this.getAgentRun.execute(id, runId));
    } catch (error) {
      throw this.mapError(error);
    }
  }

  @Post(':runId/approve')
  @HttpCode(200)
  @ApiOkResponse({
    description:
      'Run depois de executar as tools aprovadas: terminal ("completed"/"failed") ou "awaiting_approval" de novo se a nova iteração pedir tools.',
  })
  @ApiBadRequestResponse({ description: 'ID inválido.' })
  @ApiNotFoundResponse({ description: 'Agente ou run não encontrado (inclui run de outro agente).' })
  @ApiConflictResponse({ description: 'O run não está aguardando aprovação, ou o agente está inativo.' })
  async approve(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
    @Param('runId', { schema: runIdParamSchema })
    runId: string,
    @CurrentUser() user: AuthUser,
  ) {
    try {
      return toResponse(await this.approveRun.execute(id, runId, user.id));
    } catch (error) {
      throw this.mapError(error);
    }
  }

  @Post(':runId/reject')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Run "failed" com stopReason "rejected"; nenhuma tool da proposta executa.' })
  @ApiBadRequestResponse({ description: 'ID inválido, campo desconhecido ou motivo acima do limite.' })
  @ApiNotFoundResponse({ description: 'Agente ou run não encontrado (inclui run de outro agente).' })
  @ApiConflictResponse({ description: 'O run não está aguardando aprovação.' })
  async reject(
    @Param('id', { schema: agentIdParamSchema })
    id: string,
    @Param('runId', { schema: runIdParamSchema })
    runId: string,
    @Body({ schema: rejectRunSchema })
    body: RejectRunBody,
    @CurrentUser() user: AuthUser,
  ) {
    try {
      return toResponse(await this.rejectRun.execute(id, runId, body.reason, user.id));
    } catch (error) {
      throw this.mapError(error);
    }
  }

  private mapError(error: unknown): Error {
    if (error instanceof AgentNotFoundError || error instanceof RunNotFoundError) {
      return new NotFoundException(error.message);
    }
    if (
      error instanceof AgentInactiveError ||
      error instanceof AgentMissingDefaultPromptError ||
      error instanceof RunNotAwaitingApprovalError ||
      error instanceof RunApprovalAgentInactiveError
    ) {
      return new ConflictException(error.message);
    }
    if (error instanceof AgentValidationError) return new BadRequestException(error.details);
    if (error instanceof GuardrailBlockedError) {
      return new UnprocessableEntityException({
        statusCode: 422,
        message: error.message,
        rule: error.rule,
        error: 'Unprocessable Entity',
      });
    }
    if (error instanceof RunLimitExceededError) return new RateLimitedException(error.message, error.retryAfterSeconds);
    if (error instanceof Error) return error;
    return new Error('Erro interno inesperado.');
  }
}
