import { parseConventionalComment } from './conventional-comments.js';

const ok = (text: string) => {
  const result = parseConventionalComment(text);
  if (!result.ok) throw new Error(result.error);
  return result.comment;
};

describe('parseConventionalComment', () => {
  it('issue bloqueia sempre; suggestion só com (blocking)', () => {
    expect(ok('issue (bug): divide por zero').blocking).toBe(true);
    expect(ok('suggestion: extrair função').blocking).toBe(false);
    expect(ok('suggestion (blocking, tests): falta teste').blocking).toBe(true);
    expect(ok('praise: boa nomeação').blocking).toBe(false);
  });

  it('aceita decorações de dimensão e comportamento', () => {
    expect(ok('question (non-blocking, security): por que o token fica no log?').decorations).toEqual(['non-blocking', 'security']);
  });

  it.each([
    ['bug: x', /Conventional Comments/],
    ['sem label', /Conventional Comments/],
    ['issue:', /Conventional Comments/],
    ['suggestion (inventada): x', /decoração desconhecida "inventada"/],
    ['issue (non-blocking): x', /sempre bloqueante/],
    ['praise (blocking): x', /nunca bloqueia/],
    ['nitpick (blocking): x', /nunca bloqueia/],
    ['suggestion (blocking, non-blocking): x', /juntos/],
  ])('recusa "%s"', (text, message) => {
    const result = parseConventionalComment(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });
});
