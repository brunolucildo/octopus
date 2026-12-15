import { z } from 'zod';
import type { AgentTool, AgentToolContext } from '../../../application/ports/agent-tool.js';
import type { GithubGateway, GithubReviewComment } from '../../../application/ports/github-gateway.js';
import { ToolExecutionError } from '../../../domain/errors.js';
import { commentableLines } from '../../../domain/github/diff-lines.js';
import { GithubLineOutsideDiffError, GithubOwnPullRequestError } from '../../../domain/github/errors.js';
import { parseConventionalComment } from '../../../domain/github/conventional-comments.js';
import { buildReviewBody, computeVerdict, type ReviewEvent, type ReviewVerdict } from '../../../domain/github/review.js';
import { buildTraceFooter } from '../../../domain/github/trace-footer.js';
import { redactSecrets } from '../../../domain/run-failure.js';

const MAX_COMMENTS = 40;
const MAX_ERRORS_LISTED = 8;
const side = z.enum(['LEFT', 'RIGHT'], { error: 'O lado deve ser LEFT ou RIGHT.' });

const commentSchema = z.strictObject({
  path: z.string({ error: 'O caminho deve ser um texto.' }).min(1).max(500).optional(),
  line: z.number({ error: 'A linha deve ser um número.' }).int('A linha deve ser inteira.').min(1).optional(),
  side: side.optional(),
  startLine: z.number({ error: 'A linha inicial deve ser um número.' }).int().min(1).optional(),
  startSide: side.optional(),
  body: z.string({ error: 'O comentário deve ser um texto.' }).trim().min(1, 'O comentário é obrigatório.').max(4_000, 'O comentário deve ter no máximo 4 000 caracteres.'),
});

const inputSchema = z.strictObject({
  pullNumber: z.number({ error: 'O número do PR deve ser um número.' }).int('O número do PR deve ser inteiro.').min(1, 'O número do PR deve ser positivo.'),
  headSha: z.string({ error: 'O headSha deve ser um texto.' }).trim().regex(/^[0-9a-fA-F]{7,40}$/, 'O headSha deve ser o hash do último commit do PR.'),
  body: z.string({ error: 'O resumo deve ser um texto.' }).trim().min(1, 'O resumo é obrigatório.').max(10_000, 'O resumo deve ter no máximo 10 000 caracteres.'),
  comments: z.array(commentSchema, { error: 'Os comentários devem ser uma lista.' }).max(MAX_COMMENTS, `Informe no máximo ${MAX_COMMENTS} comentários.`),
  partial: z.boolean({ error: 'partial deve ser verdadeiro ou falso.' }).optional(),
});

export type SubmitGithubPrReviewInput = z.infer<typeof inputSchema>;
type ReviewComment = SubmitGithubPrReviewInput['comments'][number];

export type SubmitGithubPrReviewOutput = {
  url: string;
  event: ReviewEvent;
  verdict: ReviewVerdict;
  blockingComments: number;
  inlineComments: number;
  generalComments: number;
  /** Qual fallback do GitHub foi preciso (spec 0015, R11); `null` quando a review saiu como pedida. */
  fallback: 'general_comments' | 'comment' | 'both' | null;
};

function isInline(comment: ReviewComment): comment is ReviewComment & { path: string; line: number } {
  return comment.path !== undefined && comment.line !== undefined;
}

/** Valida o formato dos comentários e devolve os erros por item (nenhuma chamada ao GitHub antes disso). */
function validateComments(comments: readonly ReviewComment[]): { errors: string[]; blocking: number } {
  const errors: string[] = [];
  let blocking = 0;
  comments.forEach((comment, index) => {
    const where = `comentário ${index + 1}`;
    if ((comment.path === undefined) !== (comment.line === undefined)) {
      errors.push(`${where}: informe path e line juntos (inline) ou nenhum dos dois (geral).`);
    }
    if (comment.startLine !== undefined && (comment.line === undefined || comment.startLine >= comment.line)) {
      errors.push(`${where}: startLine deve ser menor que line.`);
    }
    const checked = parseConventionalComment(comment.body);
    if (!checked.ok) errors.push(`${where}: ${checked.error}`);
    else if (checked.comment.blocking) blocking += 1;
  });
  return { errors, blocking };
}

/** Publica **uma** review com veredito calculado aqui, não pelo modelo (spec 0015, R9–R11). */
export class SubmitGithubPrReviewTool implements AgentTool<SubmitGithubPrReviewInput> {
  readonly id = 'submit_github_pr_review';
  readonly description =
    'Publica UMA review num pull request do repositório do GitHub configurado: body (resumo), comments (inline com path+line, ou gerais sem eles) ' +
    'e headSha lido de get_github_pull_request. Cada comentário segue Conventional Comments ("<label> (<decorações>): <assunto>"; ' +
    'labels: praise, nitpick, suggestion, issue, todo, question, thought, chore, note). O veredito é calculado pela tool: ' +
    'qualquer issue ou (blocking) pede mudanças; senão aprova. Use partial: true se não leu o diff inteiro.';
  readonly sensitive = true;
  readonly inputSchema = inputSchema;

  constructor(private readonly gateway: GithubGateway) {}

  async execute(
    { pullNumber, headSha, body, comments, partial = false }: SubmitGithubPrReviewInput,
    { signal, runId, agentId, agentName, depth }: AgentToolContext,
  ): Promise<SubmitGithubPrReviewOutput> {
    const { errors, blocking } = validateComments(comments);
    if (errors.length > 0) {
      const listed = errors.slice(0, MAX_ERRORS_LISTED).join(' | ');
      const rest = errors.length > MAX_ERRORS_LISTED ? ` (+${errors.length - MAX_ERRORS_LISTED})` : '';
      throw new ToolExecutionError(`Review recusada: ${listed}${rest}`);
    }

    const pull = await this.gateway.getPullRequest(pullNumber, signal);
    if (!pull.headSha.toLowerCase().startsWith(headSha.toLowerCase())) {
      throw new ToolExecutionError('O PR recebeu novos commits desde a leitura; leia o PR de novo antes de publicar a review.');
    }

    const { verdict, event } = computeVerdict(blocking, partial);
    const patches = new Map(pull.files.map((file) => [file.path, commentableLines(file.patch)]));

    const inline: GithubReviewComment[] = [];
    const general: string[] = [];
    for (const comment of comments) {
      const text = redactSecrets(comment.body);
      if (!isInline(comment)) {
        general.push(text);
        continue;
      }
      const lines = patches.get(comment.path);
      const sideName = comment.side ?? 'RIGHT';
      const valid = sideName === 'RIGHT' ? lines?.right : lines?.left;
      const startValid = comment.startLine === undefined || valid?.has(comment.startLine) === true;
      if (valid?.has(comment.line) && startValid) {
        inline.push({
          path: comment.path,
          line: comment.line,
          side: sideName,
          ...(comment.startLine === undefined ? {} : { startLine: comment.startLine, startSide: comment.startSide ?? sideName }),
          body: text,
        });
      } else {
        general.push(`\`${comment.path}:${comment.line}\` — ${text}`);
      }
    }

    const footer = buildTraceFooter({ agentName, agentId, runId, depth, kind: 'review' });
    const movedByCheck = general.length - comments.filter((comment) => !isInline(comment)).length;
    const base = { pullNumber, headSha: pull.headSha, summary: redactSecrets(body), footer, verdict, blocking };

    const send = (inlineComments: readonly GithubReviewComment[], generalTexts: readonly string[], ownPr: boolean) =>
      this.gateway.submitReview(
        {
          pullNumber: base.pullNumber,
          headSha: base.headSha,
          event: ownPr ? 'COMMENT' : event,
          body: buildReviewBody({
            verdict: base.verdict,
            blockingCount: base.blocking,
            summary: base.summary,
            generalComments: generalTexts,
            ownPr,
            footer: base.footer,
          }),
          comments: inlineComments,
        },
        signal,
      );

    let inlineToSend: readonly GithubReviewComment[] = inline;
    let generalToSend: readonly string[] = general;
    let ownPr = false;
    let movedAll = false;
    let url: string | null = null;

    for (let attempt = 0; attempt < 3 && url === null; attempt += 1) {
      try {
        url = (await send(inlineToSend, generalToSend, ownPr)).url;
      } catch (error) {
        if (error instanceof GithubLineOutsideDiffError && !movedAll && inlineToSend.length > 0) {
          movedAll = true;
          generalToSend = [...generalToSend, ...inlineToSend.map((c) => `\`${c.path}:${c.line}\` — ${c.body}`)];
          inlineToSend = [];
        } else if (error instanceof GithubOwnPullRequestError && !ownPr) {
          ownPr = true;
        } else if (error instanceof GithubLineOutsideDiffError || error instanceof GithubOwnPullRequestError) {
          throw new ToolExecutionError('O GitHub recusou a review mesmo após os ajustes automáticos.');
        } else {
          throw error;
        }
      }
    }
    if (url === null) throw new ToolExecutionError('Não foi possível publicar a review.');

    const movedInline = movedAll || movedByCheck > 0;
    return {
      url,
      event: ownPr ? 'COMMENT' : event,
      verdict,
      blockingComments: blocking,
      inlineComments: inlineToSend.length,
      generalComments: generalToSend.length,
      fallback: movedInline && ownPr ? 'both' : ownPr ? 'comment' : movedInline ? 'general_comments' : null,
    };
  }
}
