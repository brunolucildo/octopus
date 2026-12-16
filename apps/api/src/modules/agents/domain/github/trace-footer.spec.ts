import { buildTraceFooter, parseTraceDepth } from './trace-footer.js';

const ids = { agentId: '00000000-0000-4000-8000-000000000001', runId: '00000000-0000-4000-8000-0000000000aa' };

describe('rodapé de rastreio', () => {
  it('grava e lê a profundidade', () => {
    const footer = buildTraceFooter({ ...ids, agentName: 'Triagem', depth: 2, kind: 'issue' });
    expect(footer).toContain('Triagem');
    expect(footer).toContain(ids.runId);
    expect(parseTraceDepth(`corpo da issue\n\n${footer}`)).toBe(2);
  });

  it('sem marcador, ou nulo, é profundidade 0', () => {
    expect(parseTraceDepth('texto qualquer')).toBe(0);
    expect(parseTraceDepth(null)).toBe(0);
  });

  it('o nome do agente não quebra o markdown nem o marcador', () => {
    const footer = buildTraceFooter({ ...ids, agentName: 'a`b\n-->c', depth: 1, kind: 'review' });
    expect(footer.split('\n')).toHaveLength(2);
    expect(parseTraceDepth(footer)).toBe(1);
  });

  it('o texto visível muda conforme o tipo', () => {
    expect(buildTraceFooter({ ...ids, agentName: 'X', depth: 0, kind: 'review' })).toContain('Revisão automática — agente `X`, run');
    expect(buildTraceFooter({ ...ids, agentName: 'X', depth: 0, kind: 'comment' })).toContain('Comentário automático');
  });
});
