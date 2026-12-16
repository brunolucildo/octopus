import { Logger } from '@nestjs/common';
import type { CommandExecution, CommandExecutor, CommandResult } from '../../application/ports/command-executor.js';
import { ToolExecutionError } from '../../domain/errors.js';
import { GithubLineOutsideDiffError, GithubOwnPullRequestError } from '../../domain/github/errors.js';
import { GhCliGithubGateway, loadGithubCliConfig } from './gh-cli-github.gateway.js';

const REPO = 'dono/repo';
const signal = new AbortController().signal;
const ok = (stdout: string): CommandResult => ({ exitCode: 0, stdout, stderr: '', truncated: false, timedOut: false });
const fail = (stderr: string, stdout = '', exitCode = 1): CommandResult => ({ exitCode, stdout, stderr, truncated: false, timedOut: false });

function setup(results: CommandResult[], repository: string | null = REPO) {
  const calls: CommandExecution[] = [];
  const executor: CommandExecutor = {
    run: async (execution) => {
      calls.push(execution);
      const next = results.shift();
      if (!next) throw new Error('chamada inesperada');
      return next;
    },
  };
  const gateway = new GhCliGithubGateway(executor, { repository, env: { PATH: '/bin', GH_TOKEN: 'ghp_segredo' } });
  return { gateway, calls };
}

let logged: string[];
beforeEach(() => {
  logged = [];
  vi.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => void logged.push(String(message)));
});
afterEach(() => vi.restoreAllMocks());

describe('loadGithubCliConfig', () => {
  it('leva só o necessário para o gh achar a configuração e o token, nada além', () => {
    const config = loadGithubCliConfig(
      { PATH: '/bin', HOME: '/h', APPDATA: 'C:/a', GH_TOKEN: 't', OPENAI_API_KEY: 'sk-x', DATABASE_URL: 'pg://x', SystemRoot: 'C:/W', GITHUB_REPOSITORY: 'a/b' },
      'win32',
    );
    expect(config.repository).toBe('a/b');
    expect(Object.keys(config.env).sort()).toEqual(['APPDATA', 'GH_TOKEN', 'HOME', 'PATH', 'SystemRoot']);
  });

  it('repositório inválido vira null', () => {
    expect(loadGithubCliConfig({ GITHUB_REPOSITORY: 'a/b/c' }).repository).toBeNull();
    expect(loadGithubCliConfig({}).repository).toBeNull();
  });
});

describe('GhCliGithubGateway', () => {
  it('sem repositório configurado não executa o gh', async () => {
    const { gateway, calls } = setup([], null);
    await expect(gateway.createIssue({ title: 't', body: 'b', labels: [] }, signal)).rejects.toThrow('GitHub não configurado.');
    await expect(gateway.getPullRequest(1, signal)).rejects.toThrow('GitHub não configurado.');
    expect(calls).toHaveLength(0);
  });

  it('createIssue: argumentos em array, corpo por stdin, labels repetidas, número lido da URL', async () => {
    const { gateway, calls } = setup([ok('https://github.com/dono/repo/issues/42\n')]);

    const result = await gateway.createIssue({ title: '-t "x"; rm -rf /', body: 'corpo longo', labels: ['bug', 'docs'] }, signal);

    expect(result).toEqual({ number: 42, url: 'https://github.com/dono/repo/issues/42' });
    expect(calls[0]).toMatchObject({
      command: 'gh',
      args: ['issue', 'create', '--repo', REPO, '--title', '-t "x"; rm -rf /', '--body-file', '-', '--label', 'bug', '--label', 'docs'],
      stdin: 'corpo longo',
      timeoutMs: 30_000,
      signal,
      env: { PATH: '/bin', GH_TOKEN: 'ghp_segredo' },
    });
  });

  it('não registra argumentos, corpo nem token', async () => {
    const { gateway } = setup([ok('https://github.com/dono/repo/issues/1')]);
    await gateway.createIssue({ title: 'TITULO-SECRETO', body: 'CORPO-SECRETO', labels: [] }, signal);
    expect(logged.join('\n')).not.toMatch(/TITULO-SECRETO|CORPO-SECRETO|ghp_segredo/);
  });

  it('saída que não é URL de issue é recusada', async () => {
    const { gateway } = setup([ok('qualquer coisa')]);
    await expect(gateway.createIssue({ title: 't', body: '', labels: [] }, signal)).rejects.toThrow('Resposta inesperada do GitHub.');
  });

  it('label inexistente: erro legível', async () => {
    const { gateway } = setup([fail("could not add label: 'xyz' not found")]);
    await expect(gateway.createIssue({ title: 't', body: '', labels: ['xyz'] }, signal)).rejects.toThrow(/labels não existe/);
  });

  it('commentOnIssue: número no argumento, corpo por stdin', async () => {
    const { gateway, calls } = setup([ok('https://github.com/dono/repo/issues/5#issuecomment-99')]);
    expect(await gateway.commentOnIssue(5, 'oi', signal)).toEqual({ url: 'https://github.com/dono/repo/issues/5#issuecomment-99' });
    expect(calls[0]).toMatchObject({ args: ['issue', 'comment', '5', '--repo', REPO, '--body-file', '-'], stdin: 'oi' });
  });

  it('getPullRequest: junta metadados e arquivos de todas as páginas', async () => {
    const pull = {
      number: 3, title: 'T', body: null, state: 'open', draft: true, user: { login: 'ana' },
      base: { ref: 'main' }, head: { ref: 'x', sha: 'abc123' },
    };
    const files = [[{ filename: 'a.ts', status: 'added', additions: 2, deletions: 0, patch: '@@ -0,0 +1 @@\n+a' }], [{ filename: 'b.png', status: 'added', additions: 0, deletions: 0 }]];
    const { gateway, calls } = setup([ok(JSON.stringify(pull)), ok(JSON.stringify(files))]);

    const result = await gateway.getPullRequest(3, signal);

    expect(calls.map((c) => c.args[0])).toEqual(['api', 'api']);
    expect(calls[0]?.args).toEqual(['api', `repos/${REPO}/pulls/3`]);
    expect(calls[1]?.args).toEqual(['api', '--paginate', '--slurp', `repos/${REPO}/pulls/3/files?per_page=100`]);
    expect(result).toMatchObject({ number: 3, body: '', author: 'ana', draft: true, headSha: 'abc123' });
    expect(result.files.map((f) => [f.path, f.patch === null])).toEqual([['a.ts', false], ['b.png', true]]);
  });

  it('PR inexistente (404) e JSON inválido', async () => {
    await expect(setup([fail('gh: Not Found (HTTP 404)')]).gateway.getPullRequest(9, signal)).rejects.toThrow('Pull request não encontrado no repositório.');
    await expect(setup([ok('não é json'), ok('[]')]).gateway.getPullRequest(9, signal)).rejects.toThrow('Resposta inesperada do GitHub.');
  });

  it('submitReview: JSON por stdin com start_line só quando existe, devolve a URL', async () => {
    const { gateway, calls } = setup([ok(JSON.stringify({ html_url: 'https://github.com/dono/repo/pull/3#pullrequestreview-1' }))]);

    const result = await gateway.submitReview(
      {
        pullNumber: 3, headSha: 'abc', event: 'APPROVE', body: 'ok',
        comments: [
          { path: 'a.ts', line: 4, side: 'RIGHT', body: 'praise: x' },
          { path: 'b.ts', line: 9, side: 'RIGHT', startLine: 7, body: 'issue: y' },
        ],
      },
      signal,
    );

    expect(result.url).toContain('pullrequestreview-1');
    expect(calls[0]?.args).toEqual(['api', '--method', 'POST', `repos/${REPO}/pulls/3/reviews`, '--input', '-']);
    expect(JSON.parse(calls[0]?.stdin ?? '')).toEqual({
      commit_id: 'abc', body: 'ok', event: 'APPROVE',
      comments: [
        { path: 'a.ts', line: 4, side: 'RIGHT', body: 'praise: x' },
        { path: 'b.ts', line: 9, side: 'RIGHT', start_line: 7, start_side: 'RIGHT', body: 'issue: y' },
      ],
    });
  });

  it('submitReview: reconhece PR próprio e linha fora do diff', async () => {
    const review = { pullNumber: 3, headSha: 'abc', event: 'APPROVE' as const, body: 'ok', comments: [] };
    await expect(setup([fail('gh: Unprocessable Entity (HTTP 422)', '{"message":"Unprocessable Entity","errors":["Can not approve your own pull request"]}')]).gateway.submitReview(review, signal)).rejects.toBeInstanceOf(GithubOwnPullRequestError);
    await expect(setup([fail('gh: Unprocessable Entity (HTTP 422)', '{"errors":["Pull request review thread line must be part of the diff"]}')]).gateway.submitReview(review, signal)).rejects.toBeInstanceOf(GithubLineOutsideDiffError);
  });

  it.each([
    ['gh auth login', 'O gh não está autenticado no servidor.'],
    ['HTTP 403: Resource not accessible by integration', 'Sem permissão no repositório para esta ação.'],
    ['dial tcp: could not resolve host', 'Não foi possível falar com o GitHub agora.'],
    ['coisa estranha com /home/segredo/token ghp_abc', 'O gh falhou (código 1).'],
  ])('falha "%s" vira mensagem legível sem o stderr', async (stderr, message) => {
    const { gateway } = setup([fail(stderr)]);
    const error = await gateway.commentOnIssue(1, 'x', signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ToolExecutionError);
    expect((error as Error).message).toBe(message);
    expect((error as Error).message).not.toContain('ghp_abc');
  });

  it('timeout e saída truncada', async () => {
    await expect(setup([{ ...fail(''), timedOut: true, exitCode: -1 }]).gateway.commentOnIssue(1, 'x', signal)).rejects.toThrow('demorou demais');
    await expect(setup([{ ...ok('x'), truncated: true }]).gateway.commentOnIssue(1, 'x', signal)).rejects.toThrow('grande demais');
  });

  it('falha ao iniciar o gh (não instalado) passa como erro legível do executor', async () => {
    const executor: CommandExecutor = { run: async () => { throw new ToolExecutionError('Não foi possível iniciar o comando (executável não encontrado ou sem permissão).'); } };
    const gateway = new GhCliGithubGateway(executor, { repository: REPO, env: {} });
    await expect(gateway.commentOnIssue(1, 'x', signal)).rejects.toThrow('executável não encontrado');
  });
});
