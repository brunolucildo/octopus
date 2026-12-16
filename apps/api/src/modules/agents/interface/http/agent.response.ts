import type { Agent } from '../../domain/agent.js';

/** Contrato de resposta do recurso Agent, compartilhado pela API REST e pelas tools MCP (spec 0016, R9). */
export function toAgentResponse(agent: Agent) {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    instructions: agent.instructions,
    model: agent.model,
    temperature: agent.temperature,
    executionMode: agent.executionMode,
    defaultPrompt: agent.defaultPrompt,
    allowedTools: agent.allowedTools,
    requiresApproval: agent.requiresApproval,
    guardrails: agent.guardrails,
    trigger: agent.trigger,
    status: agent.status,
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
  };
}

export type AgentResponse = ReturnType<typeof toAgentResponse>;
