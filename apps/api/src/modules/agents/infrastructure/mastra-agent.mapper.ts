import type { Agent } from '../domain/agent.js';

/**
 * Mapeia o agente persistido para a definição compatível com Mastra Agent.
 * Mantém apenas os campos de definição (sem execução/runtime).
 *
 * Referência: conceito de Agent do @mastra/core (name, instructions/system prompt, model).
 */
export type MastraAgentDefinition = {
  id: string;
  name: string;
  description?: string;
  instructions: string;
  model: string;
  /** Parâmetro do modelo (0.1–2.0); usado como configuração do modelo na execução. */
  temperature: number;
};

export function toMastraAgentDefinition(agent: Agent): MastraAgentDefinition {
  return {
    id: agent.id,
    name: agent.name,
    ...(agent.description ? { description: agent.description } : {}),
    instructions: agent.instructions,
    model: agent.model,
    temperature: agent.temperature,
  };
}
