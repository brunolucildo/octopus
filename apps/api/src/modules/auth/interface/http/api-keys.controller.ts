import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  ConflictException,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiKeyLimitReachedError } from '../../domain/errors.js';
import { type ApiKeyView, type CreatedApiKey } from '../../domain/api-key.js';
import { CreateApiKeyUseCase } from '../../application/use-cases/create-api-key.use-case.js';
import { ListApiKeysUseCase } from '../../application/use-cases/list-api-keys.use-case.js';
import { RevokeApiKeyUseCase } from '../../application/use-cases/revoke-api-key.use-case.js';
import { CurrentUser } from './current-user.decorator.js';
import type { AuthUser } from '../../domain/user.js';
import { apiKeyIdSchema, createApiKeySchema, type ApiKeyId, type CreateApiKeyBody } from './api-keys.schemas.js';

@ApiTags('auth')
@Controller('auth/api-keys')
export class ApiKeysController {
  constructor(
    private readonly createApiKey: CreateApiKeyUseCase,
    private readonly listApiKeys: ListApiKeysUseCase,
    private readonly revokeApiKey: RevokeApiKeyUseCase,
  ) {}

  @Post()
  @ApiCreatedResponse({ description: 'Chave de API criada. O segredo é retornado apenas nesta resposta.' })
  @ApiBadRequestResponse({ description: 'Nome inválido.' })
  @ApiConflictResponse({ description: 'Limite de chaves ativas atingido.' })
  @ApiUnauthorizedResponse({ description: 'Autenticação necessária.' })
  async create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createApiKeySchema }) body: CreateApiKeyBody,
  ): Promise<CreatedApiKey> {
    try {
      return await this.createApiKey.execute({ userId: user.id, name: body.name });
    } catch (error) {
      if (error instanceof ApiKeyLimitReachedError) throw new ConflictException(error.message);
      throw error;
    }
  }

  @Get()
  @ApiOkResponse({ description: 'Lista as chaves de API da conta autenticada.' })
  @ApiUnauthorizedResponse({ description: 'Autenticação necessária.' })
  async list(@CurrentUser() user: AuthUser): Promise<ApiKeyView[]> {
    return this.listApiKeys.execute(user.id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Chave revogada (idempotente).' })
  @ApiNotFoundResponse({ description: 'Chave não encontrada.' })
  @ApiUnauthorizedResponse({ description: 'Autenticação necessária.' })
  async revoke(@CurrentUser() user: AuthUser, @Param('id', { schema: apiKeyIdSchema }) id: ApiKeyId): Promise<void> {
    const revoked = await this.revokeApiKey.execute(id, user.id);
    if (!revoked) throw new NotFoundException('Chave de API não encontrada.');
  }
}