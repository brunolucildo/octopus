import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { ListToolsUseCase } from '../../application/use-cases/list-tools.use-case.js';

@ApiTags('tools')
@Controller('tools')
export class ToolsController {
  constructor(private readonly listTools: ListToolsUseCase) {}

  @Get()
  @ApiOkResponse({ description: 'Catálogo de tools que um agente pode receber em `allowedTools`.' })
  list() {
    return this.listTools
      .execute()
      .map((tool) => ({ id: tool.id, description: tool.description, sensitive: tool.sensitive ?? false }));
  }
}
