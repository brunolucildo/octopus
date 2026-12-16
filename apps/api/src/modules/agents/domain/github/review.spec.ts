import { buildReviewBody, computeVerdict, OWN_PR_NOTE } from './review.js';

describe('computeVerdict', () => {
  it('sem bloqueio aprova; com bloqueio pede mudanças', () => {
    expect(computeVerdict(0, false)).toEqual({ verdict: 'approved', event: 'APPROVE' });
    expect(computeVerdict(2, false)).toEqual({ verdict: 'changes_requested', event: 'REQUEST_CHANGES' });
  });

  it('revisão parcial nunca aprova, mas ainda pede mudanças se houver bloqueio', () => {
    expect(computeVerdict(0, true)).toEqual({ verdict: 'partial', event: 'COMMENT' });
    expect(computeVerdict(1, true).event).toBe('REQUEST_CHANGES');
  });
});

describe('buildReviewBody', () => {
  it('veredito na primeira linha, comentários gerais, nota de PR próprio e rodapé', () => {
    const body = buildReviewBody({
      verdict: 'approved',
      blockingCount: 0,
      summary: 'Tudo certo.',
      generalComments: ['note: ok', 'praise: bom\nsegunda linha'],
      ownPr: true,
      footer: '_rodapé_',
    });

    expect(body.split('\n')[0]).toBe('🟢 **Aprovado** — nenhum comentário bloqueante (`issue` ou `blocking`).');
    expect(body).toContain('## Comentários gerais\n\n- note: ok\n- praise: bom\n  segunda linha');
    expect(body).toContain(OWN_PR_NOTE);
    expect(body.endsWith('_rodapé_')).toBe(true);
  });

  it('sem comentários gerais não cria a seção', () => {
    const body = buildReviewBody({ verdict: 'changes_requested', blockingCount: 2, summary: 's', generalComments: [], ownPr: false, footer: 'f' });
    expect(body).toContain('🔴 **Solicitar mudanças** — 2');
    expect(body).not.toContain('Comentários gerais');
  });
});
