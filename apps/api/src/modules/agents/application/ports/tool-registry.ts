import type { AgentTool } from './agent-tool.js';

/** Catálogo de todas as tools existentes na plataforma, independente de quem pode usá-las. */
export interface ToolRegistry {
  list(): readonly AgentTool[];
}

export const TOOL_REGISTRY = Symbol('TOOL_REGISTRY');
