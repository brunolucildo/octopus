import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  GetVisualizationStateUseCase,
  type VisualizationAgent,
} from '../../application/use-cases/get-visualization-state.use-case.js';

function toResponse({ agent, state, liveRunId, lastRun, lastReasoning }: VisualizationAgent) {
  return {
    ...agent,
    state,
    liveRunId,
    lastRun: lastRun === null ? null : { ...lastRun, startedAt: lastRun.startedAt.toISOString() },
    lastReasoning,
  };
}

export type VisualizationAgentResponse = ReturnType<typeof toResponse>;

/**
 * Estado base da visualização 3D (spec 0018, R3). Registrado antes de `AgentsController` para que
 * `/agents/visualization-state` não caia em `/agents/:id`.
 */
@ApiTags('agents')
@Controller('agents')
export class AgentsVisualizationController {
  constructor(private readonly getState: GetVisualizationStateUseCase) {}

  @Get('visualization-state')
  @ApiOkResponse({ description: 'Agentes com estado atual, último run e último reasoning (somente leitura).' })
  async state() {
    const agents = await this.getState.execute();
    return { agents: agents.map(toResponse) };
  }
}
