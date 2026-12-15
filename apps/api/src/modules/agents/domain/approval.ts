import { RUN_APPROVAL_TTL_MS, type Run, type StopReason } from './run.js';
import { sanitizeStepText } from './step-text.js';

/** Formas de um run aguardando aprovação terminar sem aprovação (spec 0013). */
export const APPROVAL_DENIALS = ['rejected', 'expired', 'interrupted'] as const;
export type ApprovalDenial = (typeof APPROVAL_DENIALS)[number];

const DENIAL_STOP_REASON: Readonly<Record<ApprovalDenial, Extract<StopReason, 'rejected' | 'approval_expired' | 'interrupted'>>> =
  {
    rejected: 'rejected',
    expired: 'approval_expired',
    interrupted: 'interrupted',
  };

/** Motivo de parada e mensagem em pt-BR (sem segredo) para cada forma de negar a aprovação. */
export function approvalFailure(
  denial: ApprovalDenial,
  reason: string | null = null,
): { stopReason: (typeof DENIAL_STOP_REASON)[ApprovalDenial]; error: string } {
  const stopReason = DENIAL_STOP_REASON[denial];
  switch (denial) {
    case 'rejected': {
      const cleaned = normalizeApprovalReason(reason);
      return { stopReason, error: cleaned ? `Run rejeitado pelo operador: ${cleaned}` : 'Run rejeitado pelo operador.' };
    }
    case 'expired':
      return {
        stopReason,
        error: `A aprovação expirou após ${Math.round(RUN_APPROVAL_TTL_MS / 3_600_000)} h sem resposta.`,
      };
    case 'interrupted':
      return {
        stopReason,
        error: 'O servidor foi reiniciado enquanto o run aguardava aprovação. Execute o agente novamente.',
      };
  }
}

/** Motivo da rejeição como fica gravado: sem espaços nas pontas e sem segredo; vazio vira ausente. */
export function normalizeApprovalReason(reason: string | null | undefined): string | null {
  const trimmed = reason?.trim() ?? '';
  return trimmed === '' ? null : sanitizeStepText(trimmed);
}

/** O prazo de decisão já passou? (relógio injetável para os testes.) */
export function isApprovalExpired(requestedAt: Date, now: Date): boolean {
  return now.getTime() - requestedAt.getTime() >= RUN_APPROVAL_TTL_MS;
}

/**
 * Run que ficou `awaiting_approval` sem loop vivo (servidor reiniciado): vira `failed`/`interrupted`
 * e o passo pendente registra `interrupted` (spec 0013, R10).
 */
export function interruptPendingRun(run: Run, now: Date): Run {
  const { stopReason, error } = approvalFailure('interrupted');
  const steps = run.steps.map((step, index) => {
    if (index !== run.steps.length - 1 || step.approval?.status !== 'pending') return step;
    return {
      ...step,
      approval: { ...step.approval, status: 'interrupted' as const, decidedAt: now, reason: null },
      transitions: [...step.transitions, { from: 'awaiting_approval' as const, to: 'failed' as const, at: now }],
    };
  });
  return { ...run, status: 'failed', output: null, error, stopReason, steps };
}
