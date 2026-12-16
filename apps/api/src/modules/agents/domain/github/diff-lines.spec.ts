import { commentableLines } from './diff-lines.js';

const PATCH = ['@@ -1,3 +1,4 @@', ' a', '-b', '+B', '+C', ' d', '@@ -10,2 +11,2 @@', ' x', '+y', '\\ No newline at end of file'].join('\n');

describe('commentableLines', () => {
  it('lado novo: adicionadas e contexto; lado antigo: removidas e contexto', () => {
    const { left, right } = commentableLines(PATCH);
    expect([...right]).toEqual([1, 2, 3, 4, 11, 12]);
    expect([...left]).toEqual([1, 2, 3, 10]);
  });

  it('sem patch nenhuma linha é válida', () => {
    const { left, right } = commentableLines(null);
    expect(left.size + right.size).toBe(0);
  });
});
