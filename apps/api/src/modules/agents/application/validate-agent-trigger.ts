import type { AgentTrigger } from '../domain/agent.js';
import { AgentValidationError } from '../domain/errors.js';
import type { AgentsRepository } from './ports/agents.repository.js';

const FIELD = 'trigger.config.agentId';

/**
 * Confere o trigger `agent` (spec 0007, R12/R13): o destino existe, está ativo, não é o próprio agente e o
 * encadeamento não forma ciclo. Outros triggers não têm regra aqui. `agentId` é o agente que está sendo editado
 * (`null` na criação, quando ele ainda não existe e não há como formar ciclo).
 */
export async function assertValidAgentTrigger(
  trigger: AgentTrigger | null | undefined,
  agentId: string | null,
  agentsRepository: Pick<AgentsRepository, 'findById'>,
): Promise<void> {
  if (!trigger || trigger.type !== 'agent') return;

  const targetId = trigger.config.agentId;
  if (agentId !== null && targetId === agentId) {
    throw new AgentValidationError([`${FIELD}: Agente de destino não pode ser o próprio agente.`]);
  }

  const target = await agentsRepository.findById(targetId);
  if (!target || target.status !== 'active') {
    throw new AgentValidationError([`${FIELD}: Agente de destino não encontrado ou inativo.`]);
  }

  if (agentId === null) return;

  // Segue o trigger de cada destino; `visited` protege contra um ciclo que já existisse sem passar por este agente.
  const visited = new Set<string>([targetId]);
  let current = target;
  while (current.trigger?.type === 'agent') {
    const nextId = current.trigger.config.agentId;
    if (nextId === agentId) {
      throw new AgentValidationError([`${FIELD}: O encadeamento formaria um ciclo.`]);
    }
    if (visited.has(nextId)) return;
    visited.add(nextId);
    const next = await agentsRepository.findById(nextId);
    if (!next) return;
    current = next;
  }
}
