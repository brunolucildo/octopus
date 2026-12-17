import type { Mock } from 'vitest';
import type { AgentTool, AgentToolContext } from '../../../application/ports/agent-tool.js';
import type { GithubGateway } from '../../../application/ports/github-gateway.js';
import { RunNotes } from '../../../domain/memory.js';
import { ToolExecutionError } from '../../../domain/errors.js';
import { GithubLineOutsideDiffError, GithubOwnPullRequestError } from '../../../domain/github/errors.js';
import { parseTraceDepth } from '../../../domain/github/trace-footer.js';
import type { PullRequestData } from '../../../domain/github/pull-request-pages.js';
import { CommentGithubIssueTool } from './comment-github-issue.tool.js';
import { CreateGithubIssueTool } from './create-github-issue.tool.js';
import { GetGithubPullRequestTool, PULL_REQUEST_RESULT_CHARS } from './get-github-pull-request.tool.js';
import { SubmitGithubPrReviewTool } from './submit-github-pr-review.tool.js';

const SHA = 'a'.repeat(40);
const PATCH = '@@ -1,2 +1,3 @@\n a\n+b\n c';

function context(overrides: Partial<AgentToolContext> = {}): AgentToolContext {
  return {
    signal: new AbortController().signal,
    agentId: '00000000-0000-4000-8000-000000000001',
    agentName: 'Revisor',
    runId: '00000000-0000-4000-8000-0000000000aa',
    depth: 1,
    notes: new RunNotes(),
    ...overrides,
  };
}

const pull: PullRequestData = {
  number: 3, title: 'T', body: 'b', author: 'ana', state: 'open', draft: false, baseRef: 'main', headRef: 'x', headSha: SHA,
  files: [{ path: 'src/a.ts', status: 'modified', additions: 1, deletions: 0, patch: PATCH }],
};

type FakeGateway = { [K in keyof GithubGateway]: Mock<GithubGateway[K]> };

function fakeGateway(overrides: Partial<GithubGateway> = {}): FakeGateway {
  return {
    createIssue: vi.fn<GithubGateway['createIssue']>(async () => ({ number: 10, url: 'https://github.com/o/r/issues/10' })),
    commentOnIssue: vi.fn<GithubGateway['commentOnIssue']>(async () => ({ url: 'https://github.com/o/r/issues/1#issuecomment-1' })),
    getPullRequest: vi.fn<GithubGateway['getPullRequest']>(async () => pull),
    submitReview: vi.fn<GithubGateway['submitReview']>(async () => ({ url: 'https://github.com/o/r/pull/3#pullrequestreview-1' })),
    ...overrides,
  } as FakeGateway;
}

describe('create_github_issue', () => {
  it('é sensível, valida o limite e recusa título de 257 caracteres sem chamar o gateway', () => {
    const tool = new CreateGithubIssueTool(fakeGateway());
    expect(tool.sensitive).toBe(true);
    expect(tool.inputSchema.safeParse({ title: 'x'.repeat(257) }).success).toBe(false);
    expect(tool.inputSchema.safeParse({ title: '  ' }).success).toBe(false);
    expect(tool.inputSchema.safeParse({ title: 't', labels: ['a', 'b', 'c', 'd', 'e', 'f'] }).success).toBe(false);
    expect(tool.inputSchema.safeParse({ title: 't', body: 'x'.repeat(10_001) }).success).toBe(false);
    expect(tool.inputSchema.safeParse({ title: 't', repo: 'outro/repo' }).success).toBe(false);
  });

  it('cria com rodapé de rastreio (profundidade + 1), segredo redigido e labels (inclui agent-implement por padrão)', async () => {
    const gateway = fakeGateway();
    const tool = new CreateGithubIssueTool(gateway);

    const result = await tool.execute({ title: 'Bug', body: 'usa sk-proj-abcdefghijklmnopqrstuvwx1234', labels: ['bug'] }, context({ depth: 1 }));

    expect(result).toEqual({ number: 10, url: 'https://github.com/o/r/issues/10' });
    const sent = gateway.createIssue.mock.calls[0]?.[0];
    expect(sent?.labels).toEqual(['agent-implement', 'bug']);
    expect(sent?.body).not.toContain('sk-proj-abcdefghijklmnopqrstuvwx1234');
    expect(sent?.body).toContain('Criada pelo agente `Revisor`');
    expect(parseTraceDepth(sent?.body)).toBe(2);
  });

  it('não duplica o label agent-implement quando já informado', async () => {
    const gateway = fakeGateway();
    const tool = new CreateGithubIssueTool(gateway);

    await tool.execute({ title: 'Bug', labels: ['agent-implement', 'Bug', 'bug'] }, context());

    const sent = gateway.createIssue.mock.calls[0]?.[0];
    expect(sent?.labels).toEqual(['agent-implement', 'Bug']);
  });

  it('a 4ª issue do mesmo run é recusada sem chamar o gateway; outro run tem a própria cota', async () => {
    const gateway = fakeGateway();
    const tool = new CreateGithubIssueTool(gateway);
    for (let i = 0; i < 3; i += 1) await tool.execute({ title: `t${i}` }, context());

    await expect(tool.execute({ title: 't4' }, context())).rejects.toThrow(/Limite de 3 issues/);
    expect(gateway.createIssue).toHaveBeenCalledTimes(3);
    await expect(tool.execute({ title: 'outro' }, context({ runId: '00000000-0000-4000-8000-0000000000bb' }))).resolves.toBeDefined();
  });

  it('falha do gateway não consome a cota', async () => {
    const gateway = fakeGateway({ createIssue: vi.fn().mockRejectedValue(new ToolExecutionError('label')) });
    const tool = new CreateGithubIssueTool(gateway);
    for (let i = 0; i < 5; i += 1) await expect(tool.execute({ title: 't' }, context())).rejects.toThrow('label');
    expect(gateway.createIssue).toHaveBeenCalledTimes(5);
  });
});

describe('comment_github_issue', () => {
  it('comenta com rodapé e devolve a URL', async () => {
    const gateway = fakeGateway();
    const result = await new CommentGithubIssueTool(gateway).execute({ issueNumber: 1, body: 'Triagem: bug' }, context());

    expect(result.url).toContain('issuecomment');
    const [number, body] = gateway.commentOnIssue.mock.calls[0] ?? [];
    expect(number).toBe(1);
    expect(body).toMatch(/^Triagem: bug\n\n_Comentário automático — agente `Revisor`/);
  });

  it('valida entrada', () => {
    const tool = new CommentGithubIssueTool(fakeGateway());
    expect(tool.sensitive).toBe(true);
    expect(tool.inputSchema.safeParse({ issueNumber: 0, body: 'x' }).success).toBe(false);
    expect(tool.inputSchema.safeParse({ issueNumber: 1, body: '' }).success).toBe(false);
    expect(tool.inputSchema.safeParse({ issueNumber: 1, body: 'x'.repeat(10_001) }).success).toBe(false);
  });
});

describe('get_github_pull_request', () => {
  it('não é sensível e declara 12 000 caracteres', () => {
    const tool = new GetGithubPullRequestTool(fakeGateway());
    expect((tool as AgentTool).sensitive).toBeUndefined();
    expect(tool.maxResultChars).toBe(PULL_REQUEST_RESULT_CHARS);
    expect(PULL_REQUEST_RESULT_CHARS).toBe(12_000);
  });

  it('percorre as páginas até hasMore ser false e recusa página inexistente', async () => {
    const big = { ...pull, files: Array.from({ length: 6 }, (_, i) => ({ path: `f${i}.ts`, status: 'added', additions: 1, deletions: 0, patch: `@@ -0,0 +1 @@\n+${'x'.repeat(5_000)}` })) };
    const tool = new GetGithubPullRequestTool(fakeGateway({ getPullRequest: vi.fn(async () => big) }));

    const first = await tool.execute({ pullNumber: 3 }, context());
    expect(first.page).toBe(1);
    expect(first.hasMore).toBe(true);
    expect(first.pullRequest?.headSha).toBe(SHA);

    const seen = new Set(first.files.map((f) => f.path));
    let current = first;
    while (current.hasMore) {
      current = await tool.execute({ pullNumber: 3, page: current.page + 1 }, context());
      expect(JSON.stringify(current).length).toBeLessThanOrEqual(PULL_REQUEST_RESULT_CHARS);
      current.files.forEach((f) => seen.add(f.path));
    }
    expect([...seen].sort()).toEqual(big.files.map((f) => f.path));
    await expect(tool.execute({ pullNumber: 3, page: current.page + 1 }, context())).rejects.toThrow(/não existe/);
  });
});

describe('get_github_pull_request — paths', () => {
  const files = ['a.ts', 'b.ts', 'c.ts'].map((path) => ({ path, status: 'modified', additions: 1, deletions: 0, patch: '@@ -1 +1 @@\n+x' }));
  const tool = () => new GetGithubPullRequestTool(fakeGateway({ getPullRequest: vi.fn(async () => ({ ...pull, files })) }));

  it('devolve só os arquivos pedidos, com o índice do PR inteiro', async () => {
    const result = await tool().execute({ pullNumber: 3, paths: ['b.ts'] }, context());
    expect(result.files.map((f) => f.path)).toEqual(['b.ts']);
    expect(result.pullRequest?.index).toHaveLength(3);
  });

  it('recusa quando nenhum caminho existe no PR', async () => {
    await expect(tool().execute({ pullNumber: 3, paths: ['x.ts'] }, context())).rejects.toThrow(/Nenhum dos caminhos/);
  });

  it('valida paths: não vazio, sem itens vazios e até 50', () => {
    const { inputSchema } = tool();
    expect(inputSchema.safeParse({ pullNumber: 3, paths: [] }).success).toBe(false);
    expect(inputSchema.safeParse({ pullNumber: 3, paths: [''] }).success).toBe(false);
    expect(inputSchema.safeParse({ pullNumber: 3, paths: Array.from({ length: 51 }, (_, i) => `f${i}`) }).success).toBe(false);
    expect(inputSchema.safeParse({ pullNumber: 3, paths: ['a.ts'] }).success).toBe(true);
  });
});

describe('submit_github_pr_review', () => {
  const base = { pullNumber: 3, headSha: SHA, body: 'Resumo.' };
  const run = (input: Record<string, unknown>, gateway = fakeGateway()) =>
    new SubmitGithubPrReviewTool(gateway).execute({ ...base, comments: [], ...input } as never, context());

  it('é sensível; recusa label inexistente e issue (non-blocking) antes de qualquer chamada ao GitHub', async () => {
    const gateway = fakeGateway();
    expect(new SubmitGithubPrReviewTool(gateway).sensitive).toBe(true);

    await expect(run({ comments: [{ path: 'src/a.ts', line: 2, body: 'bug: x' }] }, gateway)).rejects.toThrow(/comentário 1: não segue Conventional Comments/);
    await expect(run({ comments: [{ body: 'issue (non-blocking): x' }] }, gateway)).rejects.toThrow(/sempre bloqueante/);
    await expect(run({ comments: [{ path: 'src/a.ts', body: 'note: x' }] }, gateway)).rejects.toThrow(/path e line juntos/);
    expect(gateway.getPullRequest).not.toHaveBeenCalled();
    expect(gateway.submitReview).not.toHaveBeenCalled();
  });

  it('só suggestion/praise: APPROVE, uma review, comentários inline, veredito e rodapé no corpo', async () => {
    const gateway = fakeGateway();
    const result = await run({ comments: [{ path: 'src/a.ts', line: 2, body: 'suggestion: renomear' }, { path: 'src/a.ts', line: 1, body: 'praise: bom' }] }, gateway);

    expect(gateway.submitReview).toHaveBeenCalledTimes(1);
    const review = gateway.submitReview.mock.calls[0]?.[0];
    expect(review).toMatchObject({ event: 'APPROVE', headSha: SHA, pullNumber: 3 });
    expect(review?.comments).toHaveLength(2);
    expect(review?.body.split('\n')[0]).toContain('🟢 **Aprovado**');
    expect(review?.body).toContain('Revisão automática — agente `Revisor`');
    expect(result).toMatchObject({ event: 'APPROVE', verdict: 'approved', inlineComments: 2, generalComments: 0, fallback: null });
  });

  it.each([
    ['issue (bug): erro', 'REQUEST_CHANGES'],
    ['suggestion (blocking, tests): falta teste', 'REQUEST_CHANGES'],
  ])('"%s" → %s', async (text, event) => {
    const gateway = fakeGateway();
    await run({ comments: [{ path: 'src/a.ts', line: 2, body: text }] }, gateway);
    expect(gateway.submitReview.mock.calls[0]?.[0].event).toBe(event);
  });

  it('comentário geral bloqueante (sem path) conta no veredito e vai para "Comentários gerais"', async () => {
    const gateway = fakeGateway();
    const result = await run({ comments: [{ body: 'issue (tests): sem testes' }] }, gateway);

    const review = gateway.submitReview.mock.calls[0]?.[0];
    expect(review?.event).toBe('REQUEST_CHANGES');
    expect(review?.comments).toEqual([]);
    expect(review?.body).toContain('## Comentários gerais\n\n- issue (tests): sem testes');
    expect(result).toMatchObject({ generalComments: 1, blockingComments: 1 });
  });

  it('partial sem bloqueio vira COMMENT com aviso; com bloqueio continua REQUEST_CHANGES', async () => {
    const gateway = fakeGateway();
    await run({ partial: true }, gateway);
    expect(gateway.submitReview.mock.calls[0]?.[0]).toMatchObject({ event: 'COMMENT' });
    expect(gateway.submitReview.mock.calls[0]?.[0].body).toContain('Revisão parcial');

    await run({ partial: true, comments: [{ body: 'issue: x' }] }, gateway);
    expect(gateway.submitReview.mock.calls[1]?.[0].event).toBe('REQUEST_CHANGES');
  });

  it('linha fora do diff: os demais ficam inline e o comentário vai para o corpo', async () => {
    const gateway = fakeGateway();
    const result = await run({ comments: [{ path: 'src/a.ts', line: 2, body: 'note: dentro' }, { path: 'src/a.ts', line: 99, body: 'note: fora' }, { path: 'nao/existe.ts', line: 1, body: 'note: outro' }] }, gateway);

    const review = gateway.submitReview.mock.calls[0]?.[0];
    expect(review?.comments.map((c) => c.body)).toEqual(['note: dentro']);
    expect(review?.body).toContain('`src/a.ts:99` — note: fora');
    expect(result).toMatchObject({ inlineComments: 1, generalComments: 2, fallback: 'general_comments' });
  });

  it('GitHub recusa a linha mesmo assim: refaz uma vez movendo todos os inline para o corpo', async () => {
    const submitReview = vi.fn<GithubGateway['submitReview']>()
      .mockRejectedValueOnce(new GithubLineOutsideDiffError())
      .mockResolvedValueOnce({ url: 'https://github.com/o/r/pull/3#pullrequestreview-2' });
    const result = await run({ comments: [{ path: 'src/a.ts', line: 2, body: 'issue: x' }] }, fakeGateway({ submitReview }));

    expect(submitReview).toHaveBeenCalledTimes(2);
    expect(submitReview.mock.calls[1]?.[0]).toMatchObject({ event: 'REQUEST_CHANGES', comments: [] });
    expect(submitReview.mock.calls[1]?.[0].body).toContain('`src/a.ts:2` — issue: x');
    expect(result.fallback).toBe('general_comments');
  });

  it('autor do PR é o revisor: publica como COMMENT mantendo o veredito escrito no corpo', async () => {
    const submitReview = vi.fn<GithubGateway['submitReview']>()
      .mockRejectedValueOnce(new GithubOwnPullRequestError())
      .mockResolvedValueOnce({ url: 'https://github.com/o/r/pull/3#pullrequestreview-3' });
    const result = await run({}, fakeGateway({ submitReview }));

    expect(submitReview.mock.calls[1]?.[0].event).toBe('COMMENT');
    expect(submitReview.mock.calls[1]?.[0].body).toContain('🟢 **Aprovado**');
    expect(submitReview.mock.calls[1]?.[0].body).toContain('não permite aprovar');
    expect(result).toMatchObject({ event: 'COMMENT', verdict: 'approved', fallback: 'comment' });
  });

  it('os dois fallbacks juntos', async () => {
    const submitReview = vi.fn<GithubGateway['submitReview']>()
      .mockRejectedValueOnce(new GithubOwnPullRequestError())
      .mockRejectedValueOnce(new GithubLineOutsideDiffError())
      .mockResolvedValueOnce({ url: 'https://github.com/o/r/pull/3#pullrequestreview-4' });
    const result = await run({ comments: [{ path: 'src/a.ts', line: 2, body: 'note: x' }] }, fakeGateway({ submitReview }));
    expect(result.fallback).toBe('both');
  });

  it('o PR recebeu commits novos: recusa pedindo nova leitura, sem publicar', async () => {
    const gateway = fakeGateway();
    await expect(run({ headSha: 'b'.repeat(40) }, gateway)).rejects.toThrow(/novos commits/);
    expect(gateway.submitReview).not.toHaveBeenCalled();
  });

  it('aceita headSha abreviado e erro de outro tipo passa adiante', async () => {
    await expect(run({ headSha: SHA.slice(0, 7) })).resolves.toBeDefined();
    const gateway = fakeGateway({ submitReview: vi.fn().mockRejectedValue(new ToolExecutionError('Sem permissão no repositório para esta ação.')) });
    await expect(run({}, gateway)).rejects.toThrow('Sem permissão');
  });

  it('segredo no comentário e no resumo é redigido', async () => {
    const gateway = fakeGateway();
    const secret = 'sk-proj-abcdefghijklmnopqrstuvwx1234';
    await run({ body: `resumo ${secret}`, comments: [{ path: 'src/a.ts', line: 2, body: `note: ${secret}` }] }, gateway);
    expect(JSON.stringify(gateway.submitReview.mock.calls[0]?.[0])).not.toContain(secret);
  });
});
