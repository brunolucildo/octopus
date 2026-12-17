import { z } from 'zod';
import type { AgentTool, AgentToolContext } from '../../../application/ports/agent-tool.js';
import type { GithubGateway } from '../../../application/ports/github-gateway.js';
import { ToolExecutionError } from '../../../domain/errors.js';
import { buildTraceFooter } from '../../../domain/github/trace-footer.js';
import { redactSecrets } from '../../../domain/run-failure.js';

export const MAX_ISSUES_PER_RUN = 3;
const TRACKED_RUNS_LIMIT = 500;
const DEFAULT_LABEL = 'agent-implement';

const inputSchema = z.strictObject({
  title: z
    .string({ error: 'O título deve ser um texto.' })
    .trim()
    .min(1, 'O título é obrigatório.')
    .max(256, 'O título deve ter no máximo 256 caracteres.'),
  body: z.string({ error: 'O corpo deve ser um texto.' }).max(10_000, 'O corpo deve ter no máximo 10 000 caracteres.').optional(),
  labels: z
    .array(
      z.string({ error: 'Cada label deve ser um texto.' }).trim().min(1, 'A label não pode ser vazia.').max(50, 'Cada label deve ter no máximo 50 caracteres.'),
      { error: 'As labels devem ser uma lista de textos.' },
    )
    .max(5, 'Informe no máximo 5 labels.')
    .optional(),
});

export type CreateGithubIssueInput = z.infer<typeof inputSchema>;
export type CreateGithubIssueOutput = { number: number; url: string };

function mergeLabels(labels: readonly string[]): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const label of [DEFAULT_LABEL, ...labels]) {
    const trimmed = label.trim();
    const key = trimmed.toLowerCase();
    if (trimmed === '' || seen.has(key)) continue;
    seen.add(key);
    merged.push(trimmed);
  }
  return merged;
}

/** Cria uma issue no repositório fixo, com rodapé de rastreio, no máximo 3 por run (spec 0015, R4/R5). */
export class CreateGithubIssueTool implements AgentTool<CreateGithubIssueInput> {
  readonly id = 'create_github_issue';
  readonly description =
    'Cria uma issue no repositório do GitHub configurado no servidor (título, corpo e labels opcionais). ' +
    `Sempre aplica o label "${DEFAULT_LABEL}". Cria no máximo ${MAX_ISSUES_PER_RUN} issues por execução. Devolve o número e a URL.`;
  readonly sensitive = true;
  readonly inputSchema = inputSchema;

  private readonly createdByRun = new Map<string, number>();

  constructor(private readonly gateway: GithubGateway) {}

  async execute(
    { title, body = '', labels = [] }: CreateGithubIssueInput,
    { signal, runId, agentId, agentName, depth }: AgentToolContext,
  ): Promise<CreateGithubIssueOutput> {
    const used = this.createdByRun.get(runId) ?? 0;
    if (used >= MAX_ISSUES_PER_RUN) {
      throw new ToolExecutionError(`Limite de ${MAX_ISSUES_PER_RUN} issues por execução atingido.`);
    }

    const footer = buildTraceFooter({ agentName, agentId, runId, depth: depth + 1, kind: 'issue' });
    const text = body.trim() === '' ? footer : `${redactSecrets(body.trim())}\n\n${footer}`;

    // Reserva a vaga antes da chamada e devolve se falhar: duas chamadas seguidas não passam do teto.
    this.remember(runId, used + 1);
    try {
      return await this.gateway.createIssue({ title: redactSecrets(title), body: text, labels: mergeLabels(labels) }, signal);
    } catch (error) {
      this.remember(runId, used);
      throw error;
    }
  }

  private remember(runId: string, count: number): void {
    this.createdByRun.delete(runId);
    if (count > 0) this.createdByRun.set(runId, count);
    if (this.createdByRun.size > TRACKED_RUNS_LIMIT) {
      const oldest = this.createdByRun.keys().next().value;
      if (oldest !== undefined) this.createdByRun.delete(oldest);
    }
  }
}
