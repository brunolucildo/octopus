import { Logger } from '@nestjs/common';
import { z } from 'zod';
import type { CommandExecutor, CommandResult } from '../../application/ports/command-executor.js';
import type {
  GithubGateway,
  GithubReviewSubmission,
  NewGithubIssue,
} from '../../application/ports/github-gateway.js';
import { GithubLineOutsideDiffError, GithubOwnPullRequestError } from '../../domain/github/errors.js';
import type { PullRequestData } from '../../domain/github/pull-request-pages.js';
import { ToolExecutionError } from '../../domain/errors.js';
import { parseGithubRepository } from '../../../shared/github-repository.js';
import { tmpdir } from 'node:os';

export const GH_TIMEOUT_MS = 30_000;
/** Teto de saída por chamada: o diff de um PR grande cabe, o que passar disso é recusado, nunca truncado. */
export const GH_MAX_OUTPUT_CHARS = 1_500_000;

export type GithubCliConfig = {
  /** `owner/name` validado; `null` quando `GITHUB_REPOSITORY` falta ou é inválido (R2). */
  repository: string | null;
  /** Só o que o `gh` precisa para achar a configuração e, se definido, `GH_TOKEN` (R3). */
  env: Readonly<Record<string, string>>;
};

const ENV_NAMES = ['PATH', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'GH_TOKEN'];

export function loadGithubCliConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
): GithubCliConfig {
  const processEnv: Record<string, string> = {};
  for (const name of ENV_NAMES) {
    const value = env[name] ?? (name === 'PATH' ? env.Path : undefined);
    if (value !== undefined && value !== '') processEnv[name] = value;
  }
  if (platform === 'win32' && env.SystemRoot) processEnv.SystemRoot = env.SystemRoot;
  return { repository: parseGithubRepository(env.GITHUB_REPOSITORY), env: processEnv };
}

const pullRequestSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.string(),
  draft: z.boolean().optional(),
  user: z.object({ login: z.string() }).nullable(),
  base: z.object({ ref: z.string() }),
  head: z.object({ ref: z.string(), sha: z.string() }),
});

const filesSchema = z.array(
  z.object({
    filename: z.string(),
    status: z.string(),
    additions: z.number().int(),
    deletions: z.number().int(),
    patch: z.string().optional(),
  }),
);

const reviewResponseSchema = z.object({ html_url: z.string().url() });

const ISSUE_URL = /^https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/(\d+)(?:#[\w-]+)?$/;
const COMMENT_URL = /^https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/(?:issues|pull)\/\d+#issuecomment-\d+$/;

/** Executa o `gh` (sem shell) e traduz cada falha em mensagem legível, sem stderr bruto, caminho ou token. */
export class GhCliGithubGateway implements GithubGateway {
  private readonly logger = new Logger(GhCliGithubGateway.name);

  constructor(
    private readonly executor: CommandExecutor,
    private readonly config: GithubCliConfig,
  ) {}

  async createIssue({ title, body, labels }: NewGithubIssue, signal: AbortSignal): Promise<{ number: number; url: string }> {
    const repository = this.requireRepository();
    const result = await this.gh(
      ['issue', 'create', '--repo', repository, '--title', title, '--body-file', '-', ...labels.flatMap((label) => ['--label', label])],
      signal,
      body,
    );
    this.assertSuccess(result, 'issue');
    const url = lastLine(result.stdout);
    const match = ISSUE_URL.exec(url);
    if (!match?.[1]) throw invalidOutput();
    return { number: Number(match[1]), url };
  }

  async commentOnIssue(issueNumber: number, body: string, signal: AbortSignal): Promise<{ url: string }> {
    const repository = this.requireRepository();
    const result = await this.gh(
      ['issue', 'comment', String(issueNumber), '--repo', repository, '--body-file', '-'],
      signal,
      body,
    );
    this.assertSuccess(result, 'issue');
    const url = lastLine(result.stdout);
    if (!COMMENT_URL.test(url)) throw invalidOutput();
    return { url };
  }

  async getPullRequest(pullNumber: number, signal: AbortSignal): Promise<PullRequestData> {
    const repository = this.requireRepository();
    const pullResult = await this.gh(['api', `repos/${repository}/pulls/${pullNumber}`], signal);
    this.assertSuccess(pullResult, 'pull');
    const filesResult = await this.gh(
      ['api', '--paginate', '--slurp', `repos/${repository}/pulls/${pullNumber}/files?per_page=100`],
      signal,
    );
    this.assertSuccess(filesResult, 'pull');

    const pull = pullRequestSchema.safeParse(parseJson(pullResult.stdout));
    const pages = z.array(filesSchema).safeParse(parseJson(filesResult.stdout));
    if (!pull.success || !pages.success) throw invalidOutput();

    return {
      number: pull.data.number,
      title: pull.data.title,
      body: pull.data.body ?? '',
      author: pull.data.user?.login ?? 'desconhecido',
      state: pull.data.state,
      draft: pull.data.draft ?? false,
      baseRef: pull.data.base.ref,
      headRef: pull.data.head.ref,
      headSha: pull.data.head.sha,
      files: pages.data.flat().map((file) => ({
        path: file.filename,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        patch: file.patch ?? null,
      })),
    };
  }

  async submitReview(review: GithubReviewSubmission, signal: AbortSignal): Promise<{ url: string }> {
    const repository = this.requireRepository();
    const payload = JSON.stringify({
      commit_id: review.headSha,
      body: review.body,
      event: review.event,
      comments: review.comments.map((comment) => ({
        path: comment.path,
        line: comment.line,
        side: comment.side,
        ...(comment.startLine === undefined ? {} : { start_line: comment.startLine }),
        ...(comment.startLine === undefined ? {} : { start_side: comment.startSide ?? comment.side }),
        body: comment.body,
      })),
    });
    const result = await this.gh(
      ['api', '--method', 'POST', `repos/${repository}/pulls/${review.pullNumber}/reviews`, '--input', '-'],
      signal,
      payload,
    );

    if (result.exitCode !== 0 && !result.timedOut) {
      const text = `${result.stderr}\n${result.stdout}`;
      if (/can not (approve|request changes on) your own pull request/i.test(text)) throw new GithubOwnPullRequestError();
      if (/(line|start_line)[^\n]*(could not be resolved|must be part of the diff)|path.*(could not be resolved)/i.test(text)) {
        throw new GithubLineOutsideDiffError();
      }
    }
    this.assertSuccess(result, 'pull');
    const parsed = reviewResponseSchema.safeParse(parseJson(result.stdout));
    if (!parsed.success) throw invalidOutput();
    return { url: parsed.data.html_url };
  }

  private requireRepository(): string {
    if (this.config.repository === null) throw new ToolExecutionError('GitHub não configurado.');
    return this.config.repository;
  }

  private async gh(args: readonly string[], signal: AbortSignal, stdin?: string): Promise<CommandResult> {
    const startedAt = performance.now();
    const result = await this.executor.run({
      command: 'gh',
      args,
      cwd: tmpdir(),
      env: this.config.env,
      timeoutMs: GH_TIMEOUT_MS,
      maxOutputChars: GH_MAX_OUTPUT_CHARS,
      signal,
      ...(stdin === undefined ? {} : { stdin }),
    });
    // Nunca registra argumentos, entrada nem saída: podem trazer conteúdo do usuário ou segredo.
    this.logger.log(
      `gh=${args[0]} exitCode=${result.exitCode} timedOut=${result.timedOut} duracaoMs=${Math.round(performance.now() - startedAt)}`,
    );
    return result;
  }

  /** `resource` diz o que um 404 significa: a issue ou o PR pedido. */
  private assertSuccess(result: CommandResult, resource: 'issue' | 'pull'): void {
    if (result.timedOut) throw new ToolExecutionError('O GitHub demorou demais para responder.');
    if (result.truncated) throw new ToolExecutionError('A resposta do GitHub é grande demais para ser lida.');
    if (result.exitCode === 0) return;

    const text = `${result.stderr}\n${result.stdout}`;
    if (/auth login|not logged in|gh_token|authentication (required|failed)|bad credentials|http 401/i.test(text)) {
      throw new ToolExecutionError('O gh não está autenticado no servidor.');
    }
    if (/label/i.test(text) && /(not found|could not add|does not exist)/i.test(text)) {
      throw new ToolExecutionError('Uma das labels não existe no repositório; nada foi criado.');
    }
    if (/http 404|not found|could not resolve to/i.test(text)) {
      throw new ToolExecutionError(resource === 'issue' ? 'Issue não encontrada no repositório.' : 'Pull request não encontrado no repositório.');
    }
    if (/http 403|forbidden|permission|resource not accessible/i.test(text)) {
      throw new ToolExecutionError('Sem permissão no repositório para esta ação.');
    }
    if (/http 422|unprocessable/i.test(text)) {
      throw new ToolExecutionError('O GitHub recusou os dados enviados.');
    }
    if (/could not resolve host|timeout|timed out|connection|network|http 5\d\d/i.test(text)) {
      throw new ToolExecutionError('Não foi possível falar com o GitHub agora.');
    }
    throw new ToolExecutionError(`O gh falhou (código ${result.exitCode}).`);
  }
}

const invalidOutput = () => new ToolExecutionError('Resposta inesperada do GitHub.');

function lastLine(text: string): string {
  return text.trim().split(/\r?\n/).pop()?.trim() ?? '';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw invalidOutput();
  }
}
