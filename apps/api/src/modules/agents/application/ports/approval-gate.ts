import type { ApprovalDenial } from '../../domain/approval.js';

/** O que o operador vai revisar: as chamadas de tool executáveis do passo (a entrada completa fica no passo gravado). */
export type ApprovalProposal = {
  iteration: number;
  toolCalls: ReadonlyArray<{ id: string; toolId: string }>;
};

/** `decidedBy` é o usuário que decidiu; ausente (ou `null`) nas decisões do sistema: expiração e interrupção. */
export type ApprovalDecision =
  | { type: 'approved'; decidedBy?: string | null }
  | { type: 'denied'; denial: ApprovalDenial; reason: string | null; decidedBy?: string | null };

/**
 * Portão de aprovação do loop (spec 0013): `request` só resolve quando o operador decide (ou o pedido expira ou
 * é descartado). O loop fica parado nele, sem executar nenhuma tool.
 */
export interface ApprovalGate {
  request(proposal: ApprovalProposal): Promise<ApprovalDecision>;
}
