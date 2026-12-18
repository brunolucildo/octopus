import {
  BadGatewayException,
  Body,
  ConflictException,
  Controller,
  Post,
  Res,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthUser } from '../../../auth/domain/user.js';
import { CurrentUser } from '../../../auth/interface/http/current-user.decorator.js';
import { GuardrailBlockedError, RunLimitExceededError } from '../../../agents/domain/errors.js';
import { RateLimitedException } from '../../../shared/rate-limited.exception.js';
import { StartChatTurnUseCase, type ChatTurn } from '../../application/start-chat-turn.use-case.js';
import type { ChatEvent } from '../../domain/chat.js';
import { ChatRouterNotConfiguredError, ChatRouterUnavailableError, NoEligibleAgentsError } from '../../domain/errors.js';
import { chatMessageSchema, type ChatMessageBody } from './chat.schemas.js';

/** Um evento SSE: `event: <tipo>` e `data: <json sem o tipo>`. */
export function formatSseEvent({ type, ...data }: ChatEvent): string {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

@ApiTags('chat')
@Controller('chat')
export class ChatController {
  constructor(private readonly startTurn: StartChatTurnUseCase) {}

  /**
   * Recusas voltam em JSON antes do stream (R14). Aceita a mensagem, abre `text/event-stream` e emite
   * `route` → `delta`* → `done`/`error` (R10). Se o cliente fecha a conexão, só a escrita para: o run termina
   * e é gravado normalmente.
   */
  @Post()
  @ApiOkResponse({
    description:
      'Stream `text/event-stream`: `route` ({ agentId, agentName }), zero ou mais `delta` ({ text }, já aprovados pelos guardrails de saída) e `done` ({ runId, status, output }) ou `error` ({ message, rule? }).',
  })
  @ApiBadRequestResponse({ description: 'Mensagem ausente, vazia, acima de 10 000 caracteres ou campo desconhecido.' })
  @ApiUnprocessableEntityResponse({ description: 'Mensagem barrada pelo filtro genérico (segredo ou injeção); nada vai ao Jev.' })
  @ApiConflictResponse({ description: 'Nenhum agente ativo, manual e sem aprovação disponível.' })
  @ApiTooManyRequestsResponse({ description: 'Limite de runs do usuário; veja `Retry-After`.' })
  @ApiBadGatewayResponse({ description: 'O Jev (TypeSafe) falhou, demorou mais de 5 s ou respondeu fora do contrato.' })
  @ApiServiceUnavailableResponse({ description: '`TYPESAFE_API_KEY` não configurada no servidor.' })
  async send(
    @Body({ schema: chatMessageSchema }) body: ChatMessageBody,
    @CurrentUser() user: AuthUser,
    @Res() response: Response,
  ): Promise<void> {
    let turn: ChatTurn;
    try {
      turn = await this.startTurn.execute(body.message, user.id);
    } catch (error) {
      throw mapError(error);
    }

    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    // Proxies como o Nginx não devem acumular os eventos até o fim.
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();

    let open = true;
    response.on('close', () => {
      open = false;
    });
    await turn.stream((event) => {
      if (open) response.write(formatSseEvent(event));
    });
    if (open) response.end();
  }
}

function mapError(error: unknown): Error {
  if (error instanceof GuardrailBlockedError) {
    return new UnprocessableEntityException({
      statusCode: 422,
      message: error.message,
      rule: error.rule,
      error: 'Unprocessable Entity',
    });
  }
  if (error instanceof NoEligibleAgentsError) return new ConflictException(error.message);
  if (error instanceof RunLimitExceededError) return new RateLimitedException(error.message, error.retryAfterSeconds);
  if (error instanceof ChatRouterNotConfiguredError) return new ServiceUnavailableException(error.message);
  if (error instanceof ChatRouterUnavailableError) return new BadGatewayException(error.message);
  if (error instanceof Error) return error;
  return new Error('Erro interno inesperado.');
}
