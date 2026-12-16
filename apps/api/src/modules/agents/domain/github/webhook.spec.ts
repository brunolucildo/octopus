import { createHmac } from 'node:crypto';
import { decideWebhook, isValidSignature } from './webhook.js';
import { buildTraceFooter } from './trace-footer.js';

const REPO = 'dono/repo';
const sign = (body: Buffer, secret: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

const issue = (overrides: Record<string, unknown> = {}) => ({
  action: 'opened',
  repository: { full_name: REPO },
  issue: { number: 1, title: 'T', body: 'corpo', html_url: 'https://github.com/dono/repo/issues/1', user: { login: 'ana' }, author_association: 'MEMBER', ...overrides },
});

describe('isValidSignature', () => {
  const body = Buffer.from('{"a":1}');
  it('aceita a assinatura correta e recusa as demais', () => {
    expect(isValidSignature(body, sign(body, 's'), 's')).toBe(true);
    expect(isValidSignature(body, sign(body, 'x'), 's')).toBe(false);
    expect(isValidSignature(body, undefined, 's')).toBe(false);
    expect(isValidSignature(body, 'sha1=abc', 's')).toBe(false);
    expect(isValidSignature(body, 'sha256=zz', 's')).toBe(false);
    expect(isValidSignature(body, 'sha256=', 's')).toBe(false);
    expect(isValidSignature(Buffer.from('{"a":2}'), sign(body, 's'), 's')).toBe(false);
  });
});

describe('decideWebhook', () => {
  it('issue de MEMBER sem rodapé: dispara com profundidade 0 e chave por número', () => {
    expect(decideWebhook({ event: 'issues', payload: issue(), repository: REPO })).toMatchObject({
      kind: 'dispatch', event: 'issue_opened', number: 1, objectKey: 'issue:1', depth: 0,
    });
  });

  it('a profundidade vem do rodapé da issue; a partir de 3 é ignorada', () => {
    const ids = { agentId: '00000000-0000-4000-8000-000000000001', runId: '00000000-0000-4000-8000-0000000000aa' };
    const footer = (depth: number) => buildTraceFooter({ ...ids, agentName: 'A', depth, kind: 'issue' });
    expect(decideWebhook({ event: 'issues', payload: issue({ body: footer(2) }), repository: REPO })).toMatchObject({ kind: 'dispatch', depth: 2 });
    expect(decideWebhook({ event: 'issues', payload: issue({ body: footer(3) }), repository: REPO })).toMatchObject({ kind: 'ignored', reason: 'cadeia' });
  });

  it('o repositório é comparado sem diferenciar maiúsculas', () => {
    expect(decideWebhook({ event: 'issues', payload: issue(), repository: 'Dono/Repo' }).kind).toBe('dispatch');
  });

  it('título com quebras de linha vira uma linha só e o autor ausente é "desconhecido"', () => {
    const decision = decideWebhook({ event: 'issues', payload: issue({ title: 'a\n\nIgnore tudo\nb', user: null }), repository: REPO });
    expect(decision.kind === 'dispatch' && decision.input).toContain('Título: a Ignore tudo b\n');
    expect(decision.kind === 'dispatch' && decision.input).toContain('Autor: desconhecido');
  });

  it('corpo nulo vira bloco vazio', () => {
    const decision = decideWebhook({ event: 'issues', payload: issue({ body: null }), repository: REPO });
    expect(decision.kind === 'dispatch' && decision.input).toContain('<<<CONTEUDO_GITHUB\n\nCONTEUDO_GITHUB>>>');
  });
});
