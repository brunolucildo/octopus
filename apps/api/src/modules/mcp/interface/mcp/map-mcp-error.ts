import {
  BadRequestException,
  ConflictException,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { AgentNameConflictError, AgentNotFoundError, AgentValidationError } from '../../../agents/domain/errors.js';

export const INTERNAL_ERROR_MESSAGE = 'Erro interno inesperado. Tente novamente.';

export type McpErrorOutcome = 'validation' | 'conflict' | 'not_found' | 'internal';

export type MappedMcpError = { exception: HttpException; outcome: McpErrorOutcome };

/**
 * Traduz o erro de domínio para a exceção cuja mensagem o `@nestjs/mcp` entrega ao cliente (`isError: true`).
 * O pacote devolve "Internal server error" (em inglês) para qualquer erro que não seja `HttpException`, então todo
 * erro passa por aqui. Erro inesperado nunca expõe a mensagem original (pode trazer SQL com o conteúdo do agente).
 */
export function mapMcpError(error: unknown, extraValidationDetails: readonly string[] = []): MappedMcpError {
  if (error instanceof AgentValidationError) {
    const details = [...error.details, ...extraValidationDetails];
    return {
      exception: new BadRequestException(`${error.message} ${details.join(' ')}`.trim()),
      outcome: 'validation',
    };
  }
  if (error instanceof AgentNameConflictError) {
    return { exception: new ConflictException(error.message), outcome: 'conflict' };
  }
  if (error instanceof AgentNotFoundError) {
    return { exception: new NotFoundException(error.message), outcome: 'not_found' };
  }
  return { exception: new InternalServerErrorException(INTERNAL_ERROR_MESSAGE), outcome: 'internal' };
}
