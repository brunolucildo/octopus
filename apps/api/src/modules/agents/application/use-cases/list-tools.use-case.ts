import { Inject, Injectable } from '@nestjs/common';
import type { AgentTool } from '../ports/agent-tool.js';
import { TOOL_REGISTRY } from '../ports/tool-registry.js';
import type { ToolRegistry } from '../ports/tool-registry.js';

@Injectable()
export class ListToolsUseCase {
  constructor(
    @Inject(TOOL_REGISTRY)
    private readonly toolRegistry: ToolRegistry,
  ) {}

  execute(): readonly AgentTool[] {
    return this.toolRegistry.list();
  }
}
