import type { Agent } from '../../agents/domain/agent.js';

/** Tamanho máximo da mensagem do chat (spec 0019, R5), igual ao teto de entrada de um run. */
export const CHAT_MESSAGE_MAX_LENGTH = 10_000;

/**
 * Agentes que o chat pode escolher (R7): ativos, sem trigger `cron` (o run ignoraria a mensagem) e sem
 * "Exigir aprovação" (o chat não tem painel de revisão).
 */
export function isChatEligible(agent: Pick<Agent, 'status' | 'trigger' | 'requiresApproval'>): boolean {
  return agent.status === 'active' && agent.trigger?.type !== 'cron' && !agent.requiresApproval;
}

/**
 * Eventos do stream de uma mensagem (R10): `route` → zero ou mais `delta` → `done` ou `error`. Os nomes podem
 * mudar; os campos mínimos não.
 */
export type ChatEvent =
  | { type: 'route'; agentId: string; agentName: string }
  | { type: 'delta'; text: string }
  | { type: 'done'; runId: string; status: string; output: string | null }
  | { type: 'error'; message: string; rule?: string };

/**
 * Trechos a emitir para uma saída já aprovada pelos guardrails (R11/R11A): um por parte gerada quando a saída é
 * exatamente a concatenação delas; se a redação mudou o texto (ou não houve partes), o texto aprovado inteiro.
 */
export function deltasFor(output: string, generatedParts: readonly string[] | null): string[] {
  const parts = (generatedParts ?? []).filter((part) => part !== '');
  if (parts.length > 0 && parts.join('') === output) return parts;
  return output === '' ? [] : [output];
}
