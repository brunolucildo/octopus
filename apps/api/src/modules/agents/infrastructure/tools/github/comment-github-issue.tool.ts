import { z } from 'zod';
import type { AgentTool, AgentToolContext } from '../../../application/ports/agent-tool.js';
import type { GithubGateway } from '../../../application/ports/github-gateway.js';
import { buildTraceFooter } from '../../../domain/github/trace-footer.js';
import { redactSecrets } from '../../../domain/run-failure.js';

const inputSchema = z.strictObject({
  issueNumber: z
    .number({ error: 'O número da issue deve ser um número.' })
    .int('O número da issue deve ser inteiro.')
    .min(1, 'O número da issue deve ser positivo.'),
  body: z
    .string({ error: 'O comentário deve ser um texto.' })
    .trim()
    .min(1, 'O comentário é obrigatório.')
    .max(10_000, 'O comentário deve ter no máximo 10 000 caracteres.'),
});

export type CommentGithubIssueInput = z.infer<typeof inputSchema>;

/** Comenta numa issue do repositório fixo, com rodapé de rastreio (spec 0015, R6). */
export class CommentGithubIssueTool implements AgentTool<CommentGithubIssueInput> {
  readonly id = 'comment_github_issue';
  readonly description =
    'Publica um comentário numa issue do repositório do GitHub configurado no servidor. Devolve a URL do comentário.';
  readonly sensitive = true;
  readonly inputSchema = inputSchema;

  constructor(private readonly gateway: GithubGateway) {}

  async execute(
    { issueNumber, body }: CommentGithubIssueInput,
    { signal, runId, agentId, agentName, depth }: AgentToolContext,
  ): Promise<{ url: string }> {
    const footer = buildTraceFooter({ agentName, agentId, runId, depth, kind: 'comment' });
    return this.gateway.commentOnIssue(issueNumber, `${redactSecrets(body)}\n\n${footer}`, signal);
  }
}
