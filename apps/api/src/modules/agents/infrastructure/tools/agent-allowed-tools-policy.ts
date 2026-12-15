import { Injectable } from '@nestjs/common';
import type { ToolAccessPolicy } from '../../application/ports/tool-access-policy.js';

/** O agente só usa as tools cujo id está na lista `allowedTools` cadastrada nele. */
@Injectable()
export class AgentAllowedToolsPolicy implements ToolAccessPolicy {
  canUse(agent: { allowedTools: readonly string[] }, toolId: string): boolean {
    return agent.allowedTools.includes(toolId);
  }
}
