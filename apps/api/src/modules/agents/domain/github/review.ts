export type ReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';
export type ReviewVerdict = 'approved' | 'changes_requested' | 'partial';

export type VerdictResult = { verdict: ReviewVerdict; event: ReviewEvent };

/**
 * Regra de veredito do projeto (`conventional-comments.md`): qualquer comentário bloqueante pede mudanças; sem
 * bloqueio, aprova. Revisão parcial nunca aprova o que não leu: sai como comentário (spec 0015, R10).
 */
export function computeVerdict(blockingCount: number, partial: boolean): VerdictResult {
  if (blockingCount > 0) return { verdict: 'changes_requested', event: 'REQUEST_CHANGES' };
  if (partial) return { verdict: 'partial', event: 'COMMENT' };
  return { verdict: 'approved', event: 'APPROVE' };
}

export function verdictLine(verdict: ReviewVerdict, blockingCount: number): string {
  switch (verdict) {
    case 'changes_requested':
      return `🔴 **Solicitar mudanças** — ${blockingCount} comentário(s) bloqueante(s) (\`issue\` ou \`blocking\`).`;
    case 'partial':
      return '🟡 **Revisão parcial** — parte do diff não foi lida; não há aprovação.';
    case 'approved':
      return '🟢 **Aprovado** — nenhum comentário bloqueante (`issue` ou `blocking`).';
  }
}

export const OWN_PR_NOTE =
  '> O GitHub não permite aprovar nem solicitar mudanças no próprio PR. Esta revisão foi publicada como comentário, mas o veredito acima vale.';

export type ReviewBodyInput = {
  verdict: ReviewVerdict;
  blockingCount: number;
  summary: string;
  /** Comentários sem linha (ou movidos do inline), um por item, cada um já com o texto final. */
  generalComments: readonly string[];
  /** Nota quando a revisão sai como comentário porque o autor é o revisor. */
  ownPr: boolean;
  footer: string;
};

function asListItem(text: string): string {
  return `- ${text.trim().replaceAll(/\r?\n/g, '\n  ')}`;
}

export function buildReviewBody({ verdict, blockingCount, summary, generalComments, ownPr, footer }: ReviewBodyInput): string {
  const parts = [verdictLine(verdict, blockingCount), summary.trim()];
  if (generalComments.length > 0) parts.push(`## Comentários gerais\n\n${generalComments.map(asListItem).join('\n')}`);
  if (ownPr) parts.push(OWN_PR_NOTE);
  parts.push(footer);
  return parts.join('\n\n');
}
