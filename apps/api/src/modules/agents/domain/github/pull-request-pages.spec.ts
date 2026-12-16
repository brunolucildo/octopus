import { paginatePullRequest, PULL_REQUEST_PAGE_CHARS, type PullRequestData } from './pull-request-pages.js';

const pr = (files: PullRequestData['files'], body = 'descrição'): PullRequestData => ({
  number: 7,
  title: 'feat: algo',
  body,
  author: 'alguem',
  state: 'open',
  draft: false,
  baseRef: 'main',
  headRef: 'feat/x',
  headSha: 'a'.repeat(40),
  files,
});

const file = (path: string, patch: string | null) => ({ path, status: 'modified', additions: 1, deletions: 0, patch });

describe('paginatePullRequest', () => {
  it('PR pequeno cabe em uma página com os metadados', () => {
    const pages = paginatePullRequest(pr([file('a.ts', '@@ -1 +1 @@\n+x')]));
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({ page: 1, pages: 1, hasMore: false });
    expect(pages[0]?.pullRequest).toMatchObject({ number: 7, headSha: 'a'.repeat(40), changedFiles: 1 });
  });

  it('diff grande é dividido sem repetir nem perder linhas, e cada página cabe no limite', () => {
    const lines = Array.from({ length: 4_000 }, (_, i) => `+linha ${i}`);
    const patch = `@@ -0,0 +1,4000 @@\n${lines.join('\n')}`;
    const pages = paginatePullRequest(pr([file('grande.ts', patch), file('b.ts', '@@ -1 +1 @@\n+z')]));

    expect(pages.length).toBeGreaterThan(2);
    for (const page of pages) expect(JSON.stringify(page).length).toBeLessThanOrEqual(PULL_REQUEST_PAGE_CHARS + 600);
    expect(pages.map((p) => p.hasMore)).toEqual(pages.map((_, i) => i < pages.length - 1));

    const rebuilt = pages.flatMap((p) => p.files).filter((f) => f.path === 'grande.ts').map((f) => f.patch).join('\n');
    expect(rebuilt).toBe(patch);
    expect(pages.slice(1).every((p) => p.pullRequest === undefined)).toBe(true);
  });

  it('arquivo sem patch (binário) vem com aviso', () => {
    const [page] = paginatePullRequest(pr([file('logo.png', null)]));
    expect(page?.files[0]).toMatchObject({ patch: null, note: expect.stringContaining('Sem diff') });
  });

  it('PR sem arquivos devolve uma página vazia', () => {
    expect(paginatePullRequest(pr([]))).toHaveLength(1);
  });
});
