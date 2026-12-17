import { isGeneratedFile, paginatePullRequest, PULL_REQUEST_PAGE_CHARS, type PullRequestData } from './pull-request-pages.js';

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

  it('a página 1 traz o índice de todos os arquivos, mesmo os de páginas seguintes', () => {
    const big = `@@ -0,0 +1 @@\n+${'x'.repeat(5_000)}`;
    const pages = paginatePullRequest(pr([file('a.ts', big), file('b.ts', big), file('c.ts', big), file('d.ts', big)]));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]?.pullRequest?.index).toEqual(['modified +1 -0 a.ts', 'modified +1 -0 b.ts', 'modified +1 -0 c.ts', 'modified +1 -0 d.ts']);
    expect(pages[0]?.pullRequest?.indexTruncated).toBeUndefined();
    expect(pages.slice(1).every((p) => p.pullRequest === undefined)).toBe(true);
  });

  it('corta o índice no orçamento e marca indexTruncated, sem estourar a página', () => {
    const files = Array.from({ length: 400 }, (_, i) => file(`src/modulo/arquivo-${i}.ts`, null));
    const [first] = paginatePullRequest(pr(files));
    expect(first?.pullRequest?.indexTruncated).toBe(true);
    expect(first?.pullRequest?.index.length).toBeLessThan(400);
    expect(first?.pullRequest?.changedFiles).toBe(400);
    expect(JSON.stringify(first).length).toBeLessThanOrEqual(PULL_REQUEST_PAGE_CHARS + 600);
  });

  it('paths limita as páginas aos arquivos pedidos e lista os desconhecidos', () => {
    const big = `@@ -0,0 +1 @@\n+${'x'.repeat(5_000)}`;
    const pages = paginatePullRequest(pr([file('a.ts', big), file('b.ts', big), file('c.ts', '@@ -1 +1 @@\n+z')]), { paths: ['c.ts', 'nao-existe.ts'] });
    expect(pages).toHaveLength(1);
    expect(pages[0]?.files.map((f) => f.path)).toEqual(['c.ts']);
    expect(pages[0]?.unknownPaths).toEqual(['nao-existe.ts']);
    expect(pages[0]?.pullRequest).toMatchObject({ changedFiles: 3 });
    expect(pages[0]?.pullRequest?.index).toHaveLength(3);
  });

  it('lockfile e artefato gerado vêm sem diff e não consomem páginas', () => {
    const huge = `@@ -0,0 +1 @@\n+${'x'.repeat(50_000)}`;
    const pages = paginatePullRequest(pr([file('bun.lock', huge), file('apps/api/tsconfig.build.tsbuildinfo', huge), file('src/a.ts', '@@ -1 +1 @@\n+z')]));
    expect(pages).toHaveLength(1);
    expect(pages[0]?.files.find((f) => f.path === 'bun.lock')).toMatchObject({ patch: null, note: expect.stringContaining('gerado') });
    expect(pages[0]?.files.find((f) => f.path === 'src/a.ts')?.patch).toBe('@@ -1 +1 @@\n+z');
  });
});

describe('isGeneratedFile', () => {
  it.each(['bun.lock', 'apps/app/package-lock.json', 'pnpm-lock.yaml', 'x/tsconfig.build.tsbuildinfo', 'public/app.min.js', 'dist/index.js', 'apps/api/dist/main.js'])(
    '%s é gerado',
    (path) => expect(isGeneratedFile(path)).toBe(true),
  );
  it.each(['src/lock.ts', 'docs/dist-notes.md', 'src/distribution/a.ts', 'package.json', 'src/min.js'])('%s não é gerado', (path) =>
    expect(isGeneratedFile(path)).toBe(false),
  );
});
