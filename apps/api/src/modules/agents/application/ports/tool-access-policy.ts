import type { Agent } from '../../domain/agent.js';

/** Decide se um agente pode usar uma tool do catálogo. */
export interface ToolAccessPolicy {
  canUse(agent: Pick<Agent, 'allowedTools'>, toolId: string): boolean;
}

export const TOOL_ACCESS_POLICY = Symbol('TOOL_ACCESS_POLICY');
