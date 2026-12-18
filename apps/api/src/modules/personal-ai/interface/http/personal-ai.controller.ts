import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  GatewayTimeoutException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  PayloadTooLargeException,
  Post,
  Res,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiConsumes,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { GuardrailBlockedError, RunLimitExceededError } from '../../../agents/domain/errors.js';
import type { AuthUser } from '../../../auth/domain/user.js';
import { CurrentUser } from '../../../auth/interface/http/current-user.decorator.js';
import { VectorStoreFailedError } from '../../../rag/domain/errors.js';
import { RateLimitedException } from '../../../shared/rate-limited.exception.js';
import { KnowledgeService } from '../../application/knowledge.service.js';
import { MemoryService } from '../../application/memory.service.js';
import { PersonalChatService, TurnFailedError, type ApprovalTurn } from '../../application/personal-chat.service.js';
import { PersonalConversationsService } from '../../application/personal-conversations.service.js';
import type { TurnResult } from '../../application/personal-turn.service.js';
import {
  ApprovalAlreadyDecidedError,
  ApprovalNotFoundError,
  AudioTooLargeError,
  AudioTurnTimeoutError,
  AudioTypeError,
  ConsentRequiredError,
  ConversationNotFoundError,
  ItemNotFoundError,
  NoSpeechError,
  PersonalAiNotConfiguredError,
  SpeechProviderError,
} from '../../domain/errors.js';
import { PAI_AUDIO_MAX_BYTES } from '../../domain/limits.js';
import type { Approval, PaiChunk, PaiMemory } from '../../domain/types.js';
import {
  idParamSchema,
  memoryUpdateSchema,
  personalAudioFieldsSchema,
  personalChatSchema,
  type MemoryUpdateBody,
  type PersonalAudioFields,
  type PersonalChatBody,
} from './personal-ai.schemas.js';

type UploadedAudio = { buffer: Buffer };

/** Um evento SSE: `event: <tipo>` e `data: <json>`. */
export function formatSse(type: string, data: unknown): string {
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

const approvalView = (approval: Approval) => ({
  approvalId: approval.id,
  sql: approval.sql,
  summary: approval.summary,
  expiresAt: approval.expiresAt,
  mode: approval.mode,
});
const memoryView = ({ userId: _userId, ...memory }: PaiMemory) => memory;
const chunkView = ({ userId: _userId, ...chunk }: PaiChunk) => chunk;

@ApiTags('personal-ai')
@Controller('personal-ai')
export class PersonalAiController {
  constructor(
    private readonly chat: PersonalChatService,
    private readonly conversations: PersonalConversationsService,
    private readonly memories: MemoryService,
    private readonly knowledge: KnowledgeService,
  ) {}

  @Post('chat')
  @ApiOkResponse({
    description:
      'Stream `text/event-stream`: `meta` ({ conversationId }), `delta`* ({ text }), `approval_required` ({ approvalId, sql, summary }) e `done` ({ conversationId, messageId, status }) ou `error` ({ message, rule? }).',
  })
  @ApiBadRequestResponse({ description: 'Mensagem inválida ou campo desconhecido.' })
  @ApiUnprocessableEntityResponse({ description: 'Mensagem barrada pelo filtro de entrada.' })
  @ApiTooManyRequestsResponse({ description: 'Limite de turnos do usuário; veja `Retry-After`.' })
  @ApiServiceUnavailableResponse({ description: '`OPENAI_API_KEY` ausente.' })
  async send(@Body({ schema: personalChatSchema }) body: PersonalChatBody, @CurrentUser() user: AuthUser, @Res() response: Response): Promise<void> {
    let turn: Awaited<ReturnType<PersonalChatService['startText']>>;
    try {
      turn = await this.chat.startText(user.id, body);
    } catch (error) {
      throw mapError(error);
    }
    await streamTurn(response, turn.conversationId, turn.run);
  }

  @Post('chat/audio')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @ApiOkResponse({ description: 'JSON `{ conversationId, messageId, status, userTranscript, text, audio }`; `audio` é MP3 em base64 ou `null`.' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: PAI_AUDIO_MAX_BYTES, files: 1 } }))
  async sendAudio(
    @UploadedFile() file: UploadedAudio | undefined,
    @Body({ schema: personalAudioFieldsSchema }) fields: PersonalAudioFields,
    @CurrentUser() user: AuthUser,
  ) {
    if (file === undefined) throw new BadRequestException('Envie a gravação no campo "file".');
    try {
      return await this.chat.chatAudio(user.id, { bytes: file.buffer, ...(fields.conversationId !== undefined ? { conversationId: fields.conversationId } : {}) });
    } catch (error) {
      throw mapError(error);
    }
  }

  @Post('approvals/:id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Retoma o turno no formato de origem: SSE (texto) ou JSON com áudio.' })
  @ApiNotFoundResponse({ description: 'Aprovação inexistente ou de outro usuário.' })
  @ApiConflictResponse({ description: 'Aprovação já decidida ou expirada.' })
  approve(@Param('id', { schema: idParamSchema }) id: string, @CurrentUser() user: AuthUser, @Res() response: Response): Promise<void> {
    return this.decide(id, 'approve', user, response);
  }

  @Post('approvals/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Informa a recusa ao agente e conclui o turno, no formato de origem.' })
  @ApiNotFoundResponse({ description: 'Aprovação inexistente ou de outro usuário.' })
  @ApiConflictResponse({ description: 'Aprovação já decidida ou expirada.' })
  reject(@Param('id', { schema: idParamSchema }) id: string, @CurrentUser() user: AuthUser, @Res() response: Response): Promise<void> {
    return this.decide(id, 'reject', user, response);
  }

  private async decide(id: string, decision: 'approve' | 'reject', user: AuthUser, response: Response): Promise<void> {
    let turn: ApprovalTurn;
    try {
      turn = await this.chat.decide(user.id, id, decision);
    } catch (error) {
      throw mapError(error);
    }
    if (turn.mode === 'text') {
      await streamTurn(response, turn.conversationId, turn.run);
      return;
    }
    try {
      response.status(200).json(await this.chat.resumeAudio(turn));
    } catch (error) {
      throw mapError(error);
    }
  }

  @Get('conversations')
  @ApiOkResponse({ description: 'Conversas do usuário, da mais recente para a mais antiga.' })
  async listConversations(@CurrentUser() user: AuthUser) {
    return (await this.conversations.list(user.id)).map(({ userId: _userId, ...conversation }) => conversation);
  }

  @Get('conversations/:id')
  @ApiOkResponse({ description: 'Conversa com mensagens e aprovações pendentes.' })
  @ApiNotFoundResponse({ description: 'Conversa inexistente ou de outro usuário.' })
  async getConversation(@Param('id', { schema: idParamSchema }) id: string, @CurrentUser() user: AuthUser) {
    try {
      const detail = await this.conversations.detail(user.id, id);
      const { userId: _userId, ...conversation } = detail.conversation;
      return { conversation, messages: detail.messages, pendingApprovals: detail.pendingApprovals.map(approvalView) };
    } catch (error) {
      throw mapError(error);
    }
  }

  @Delete('conversations/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Conversa e mensagens apagadas; o conhecimento aprendido permanece.' })
  @ApiNotFoundResponse({ description: 'Conversa inexistente ou de outro usuário.' })
  async deleteConversation(@Param('id', { schema: idParamSchema }) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    try {
      await this.conversations.remove(user.id, id);
    } catch (error) {
      throw mapError(error);
    }
  }

  @Get('consent')
  @ApiOkResponse({ description: '`{ accepted, acceptedAt }` do aviso de privacidade.' })
  consent(@CurrentUser() user: AuthUser) {
    return this.conversations.consent(user.id);
  }

  @Post('consent')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Registra o aceite do aviso de privacidade.' })
  acceptConsent(@CurrentUser() user: AuthUser) {
    return this.conversations.acceptConsent(user.id);
  }

  @Get('memories')
  @ApiOkResponse({ description: 'Memórias aprendidas do usuário.' })
  async listMemories(@CurrentUser() user: AuthUser) {
    return (await this.memories.list(user.id)).map(memoryView);
  }

  @Patch('memories/:id')
  @ApiOkResponse({ description: 'Memória editada.' })
  @ApiNotFoundResponse({ description: 'Memória inexistente ou de outro usuário.' })
  async updateMemory(
    @Param('id', { schema: idParamSchema }) id: string,
    @Body({ schema: memoryUpdateSchema }) body: MemoryUpdateBody,
    @CurrentUser() user: AuthUser,
  ) {
    try {
      return memoryView(await this.memories.update(user.id, id, body.content));
    } catch (error) {
      throw mapError(error);
    }
  }

  @Delete('memories/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Memória apagada do Postgres e do índice vetorial.' })
  @ApiNotFoundResponse({ description: 'Memória inexistente ou de outro usuário.' })
  async deleteMemory(@Param('id', { schema: idParamSchema }) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    try {
      await this.memories.remove(user.id, id);
    } catch (error) {
      throw mapError(error);
    }
  }

  @Delete('memories')
  @ApiOkResponse({ description: 'Esquece todas as memórias do usuário: `{ removed }`.' })
  async deleteAllMemories(@CurrentUser() user: AuthUser) {
    return { removed: await this.memories.removeAll(user.id) };
  }

  @Get('knowledge')
  @ApiOkResponse({ description: 'Trechos de conhecimento do usuário.' })
  async listKnowledge(@CurrentUser() user: AuthUser) {
    return (await this.knowledge.list(user.id)).map(chunkView);
  }

  @Post('knowledge/reindex')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Reindexa no Pinecone, a partir do Postgres, memórias e trechos: `{ memories, chunks }`.' })
  @ApiServiceUnavailableResponse({ description: 'Pinecone indisponível.' })
  async reindex(@CurrentUser() user: AuthUser) {
    try {
      return { memories: await this.memories.reindex(user.id), chunks: await this.knowledge.reindex(user.id) };
    } catch (error) {
      throw mapError(error);
    }
  }

  @Delete('knowledge/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Trecho apagado do Postgres e do índice vetorial.' })
  @ApiNotFoundResponse({ description: 'Trecho inexistente ou de outro usuário.' })
  async deleteKnowledge(@Param('id', { schema: idParamSchema }) id: string, @CurrentUser() user: AuthUser): Promise<void> {
    try {
      await this.knowledge.remove(user.id, id);
    } catch (error) {
      throw mapError(error);
    }
  }

  @Delete('knowledge')
  @ApiOkResponse({ description: 'Apaga todo o conhecimento do usuário: `{ removed }`.' })
  async deleteAllKnowledge(@CurrentUser() user: AuthUser) {
    return { removed: await this.knowledge.removeAll(user.id) };
  }
}

/**
 * Abre o SSE e emite `meta` → `delta`* → `approval_required`* → `done`, ou `error`. Se o cliente fecha a conexão, só a
 * escrita para: o turno termina e é gravado normalmente (como na spec 0019).
 */
async function streamTurn(response: Response, conversationId: string, run: () => Promise<TurnResult>): Promise<void> {
  response.status(200);
  response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  response.setHeader('Cache-Control', 'no-cache, no-transform');
  response.setHeader('Connection', 'keep-alive');
  response.setHeader('X-Accel-Buffering', 'no');
  response.flushHeaders();

  let open = true;
  response.on('close', () => {
    open = false;
  });
  const write = (type: string, data: unknown): void => {
    if (open) response.write(formatSse(type, data));
  };

  write('meta', { conversationId });
  const result = await run();
  if (result.status === 'failed') {
    write('error', { message: result.error?.message ?? 'Não foi possível concluir a resposta.', ...(result.error?.rule !== undefined ? { rule: result.error.rule } : {}) });
  } else {
    for (const text of result.parts) write('delta', { text });
    for (const approval of result.approvals) {
      write('approval_required', { approvalId: approval.approvalId, sql: approval.sql, summary: approval.summary, expiresAt: approval.expiresAt });
    }
    write('done', { conversationId: result.conversationId, messageId: result.messageId, status: result.status });
  }
  if (open) response.end();
}

function mapError(error: unknown): Error {
  if (error instanceof PersonalAiNotConfiguredError) return new ServiceUnavailableException(error.message);
  if (error instanceof ConsentRequiredError) return new ForbiddenException(error.message);
  if (error instanceof ConversationNotFoundError || error instanceof ApprovalNotFoundError || error instanceof ItemNotFoundError) {
    return new NotFoundException(error.message);
  }
  if (error instanceof ApprovalAlreadyDecidedError) return new ConflictException(error.message);
  if (error instanceof GuardrailBlockedError) {
    return new UnprocessableEntityException({ statusCode: 422, message: error.message, rule: error.rule, error: 'Unprocessable Entity' });
  }
  if (error instanceof TurnFailedError) {
    return error.rule !== undefined
      ? new UnprocessableEntityException({ statusCode: 422, message: error.message, rule: error.rule, error: 'Unprocessable Entity' })
      : new BadGatewayException(error.message);
  }
  if (error instanceof RunLimitExceededError) return new RateLimitedException(error.message, error.retryAfterSeconds);
  if (error instanceof AudioTooLargeError) return new PayloadTooLargeException(error.message);
  if (error instanceof AudioTypeError) return new UnsupportedMediaTypeException(error.message);
  if (error instanceof NoSpeechError) return new UnprocessableEntityException(error.message);
  if (error instanceof SpeechProviderError) return new BadGatewayException(error.message);
  if (error instanceof AudioTurnTimeoutError) return new GatewayTimeoutException(error.message);
  if (error instanceof VectorStoreFailedError) return new ServiceUnavailableException('Memória semântica indisponível no momento.');
  if (error instanceof Error) return error;
  return new Error('Erro interno inesperado.');
}
