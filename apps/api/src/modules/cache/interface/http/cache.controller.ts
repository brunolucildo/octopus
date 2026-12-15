import { Controller, Delete, HttpCode, HttpStatus, Query, ServiceUnavailableException } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNoContentResponse, ApiQuery, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CACHE_NAMESPACES } from '../../domain/cache-constants.js';
import { CacheClearUnavailableError, ClearCacheUseCase } from '../../application/use-cases/clear-cache.use-case.js';

const clearCacheQuerySchema = z.object({
  namespace: z
    .enum(CACHE_NAMESPACES, { error: `Namespace desconhecido: use ${CACHE_NAMESPACES.map((n) => `"${n}"`).join(' ou ')}.` })
    .optional(),
});

/** Operação do cache de duas camadas dos agentes (spec 0012, R18). */
@ApiTags('cache')
@Controller('cache')
export class CacheController {
  constructor(private readonly clearCache: ClearCacheUseCase) {}

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiQuery({ name: 'namespace', required: false, enum: CACHE_NAMESPACES, description: 'Ausente = limpa todos.' })
  @ApiNoContentResponse({ description: 'Cache limpo: as próximas consultas vão ao provedor.' })
  @ApiBadRequestResponse({ description: 'Namespace desconhecido.' })
  @ApiServiceUnavailableResponse({ description: 'Nenhuma camada pôde registrar a limpeza.' })
  async clear(@Query({ schema: clearCacheQuerySchema }) query: z.infer<typeof clearCacheQuerySchema>) {
    try {
      await this.clearCache.execute(query.namespace);
    } catch (error) {
      if (error instanceof CacheClearUnavailableError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }
}
