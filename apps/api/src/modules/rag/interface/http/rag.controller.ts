import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { RagRateLimitGuard } from './rag-rate-limit.guard.js';
import { DeleteSourceUseCase } from '../../application/use-cases/delete-source.use-case.js';
import { IngestFileUseCase } from '../../application/use-cases/ingest-file.use-case.js';
import { IngestTextUseCase } from '../../application/use-cases/ingest-text.use-case.js';
import { ListSourcesUseCase } from '../../application/use-cases/list-sources.use-case.js';
import { SearchKnowledgeUseCase } from '../../application/use-cases/search-knowledge.use-case.js';
import {
  EmbeddingsFailedError,
  EmbeddingsNotConfiguredError,
  FileContentMismatchError,
  NoExtractableTextError,
  SourceNotFoundError,
  SourceTooLargeError,
  UnsupportedFileTypeError,
  VectorStoreFailedError,
  VectorStoreUnavailableError,
} from '../../domain/errors.js';
import { RAG_FILE_MAX_BYTES } from '../../domain/limits.js';
import type { Source } from '../../domain/source.js';
import {
  ingestFileFieldsSchema,
  ingestTextSchema,
  searchSchema,
  sourceIdParamSchema,
  type IngestFileFields,
  type IngestTextBody,
  type SearchBody,
} from './rag.schemas.js';

/** O que o multer (armazenamento em memória) entrega; o arquivo nunca vai para o disco. */
type UploadedFileLike = { originalname: string; buffer: Buffer };

function toSourceResponse(source: Source) {
  return {
    id: source.id,
    name: source.name,
    type: source.type,
    chunkCount: source.chunkCount,
    characters: source.characters,
    createdAt: source.createdAt.toISOString(),
  };
}

function mapError(error: unknown): Error {
  if (error instanceof SourceNotFoundError) return new NotFoundException(error.message);
  if (error instanceof UnsupportedFileTypeError || error instanceof FileContentMismatchError) {
    return new UnsupportedMediaTypeException(error.message);
  }
  if (error instanceof NoExtractableTextError || error instanceof SourceTooLargeError) {
    return new UnprocessableEntityException(error.message);
  }
  if (error instanceof EmbeddingsNotConfiguredError || error instanceof VectorStoreUnavailableError) {
    return new ServiceUnavailableException(error.message);
  }
  if (error instanceof EmbeddingsFailedError || error instanceof VectorStoreFailedError) {
    return new BadGatewayException(error.message);
  }
  if (error instanceof Error) return error;
  return new Error('Erro interno inesperado.');
}

/** Base de conhecimento (RAG): ingestão de texto e arquivos, fontes e busca (spec 0011). */
@ApiTags('rag')
@Controller('rag')
export class RagController {
  constructor(
    private readonly ingestText: IngestTextUseCase,
    private readonly ingestFile: IngestFileUseCase,
    private readonly listSources: ListSourcesUseCase,
    private readonly deleteSource: DeleteSourceUseCase,
    private readonly search: SearchKnowledgeUseCase,
  ) {}

  @Post('sources/text')
  @UseGuards(RagRateLimitGuard)
  @ApiTooManyRequestsResponse({ description: 'Mais de 30 requisições por minuto; veja `Retry-After`.' })
  @ApiCreatedResponse({ description: 'Fonte ingerida a partir do texto colado.' })
  @ApiBadRequestResponse({ description: 'Texto ou nome inválido.' })
  async createFromText(@Body({ schema: ingestTextSchema }) body: IngestTextBody) {
    try {
      return toSourceResponse(await this.ingestText.execute(body));
    } catch (error) {
      throw mapError(error);
    }
  }

  @Post('sources/file')
  @UseGuards(RagRateLimitGuard)
  @ApiTooManyRequestsResponse({ description: 'Mais de 30 requisições por minuto; veja `Retry-After`.' })
  @ApiConsumes('multipart/form-data')
  @ApiCreatedResponse({ description: 'Fonte ingerida a partir do arquivo (campo `file`; .md, .txt, .pdf, .doc, .docx).' })
  @ApiBadRequestResponse({ description: 'Arquivo ausente ou nome inválido.' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: RAG_FILE_MAX_BYTES, files: 1 } }))
  async createFromFile(
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body({ schema: ingestFileFieldsSchema }) fields: IngestFileFields,
  ) {
    if (file === undefined) throw new BadRequestException('Envie um arquivo no campo "file".');
    try {
      return toSourceResponse(
        await this.ingestFile.execute({ fileName: file.originalname, content: file.buffer, name: fields.name }),
      );
    } catch (error) {
      throw mapError(error);
    }
  }

  @Get('sources')
  @ApiOkResponse({ description: 'Fontes ingeridas, da mais recente para a mais antiga.' })
  async list() {
    try {
      return (await this.listSources.execute()).map(toSourceResponse);
    } catch (error) {
      throw mapError(error);
    }
  }

  @Delete('sources/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Fonte removida com todos os seus trechos.' })
  @ApiBadRequestResponse({ description: 'ID inválido.' })
  @ApiNotFoundResponse({ description: 'Nenhum trecho existe para o ID.' })
  async remove(@Param('id', { schema: sourceIdParamSchema }) id: string) {
    try {
      await this.deleteSource.execute(id);
    } catch (error) {
      throw mapError(error);
    }
  }

  @Post('search')
  @UseGuards(RagRateLimitGuard)
  @ApiTooManyRequestsResponse({ description: 'Mais de 30 requisições por minuto; veja `Retry-After`.' })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Trechos mais relevantes, do maior para o menor score.' })
  @ApiBadRequestResponse({ description: 'Pergunta ou topK inválido.' })
  async searchKnowledge(@Body({ schema: searchSchema }) body: SearchBody) {
    try {
      const results = await this.search.execute({ query: body.query, topK: body.topK, origin: 'api' });
      return { results };
    } catch (error) {
      throw mapError(error);
    }
  }
}
