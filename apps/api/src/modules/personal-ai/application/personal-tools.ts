import { z } from 'zod';
import type { AgentTool } from '../../agents/application/ports/agent-tool.js';
import { wrapExternalContent } from '../../agents/domain/guardrails/messages.js';
import { PAI_DB_SQL_MAX_LENGTH, PAI_RECALL_TOP_K_DEFAULT, PAI_RECALL_TOP_K_MAX } from '../domain/limits.js';
import { MEMORY_KINDS } from '../domain/types.js';
import type { SafeFetcher } from '../infrastructure/safe-fetcher.js';
import type { KnowledgeService } from './knowledge.service.js';
import type { MemoryService } from './memory.service.js';
import type { DbToolContext, PersonalDbService } from './personal-db.service.js';

export type PersonalToolDeps = {
  db: PersonalDbService;
  memory: MemoryService;
  knowledge: KnowledgeService;
  fetcher: SafeFetcher;
  /** `web_search` (Tavily) do catálogo existente, quando disponível. */
  webSearch?: AgentTool | undefined;
};

const sqlParams = z
  .array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
  .max(50)
  .optional()
  .describe('Valores para $1, $2... (opcional).');

const sqlInput = z.object({
  sql: z.string().min(1).max(PAI_DB_SQL_MAX_LENGTH).describe('Uma única instrução SQL do PostgreSQL.'),
  params: sqlParams,
});

/** Resultado de banco ao modelo: dado externo, nunca instrução (R16). */
function dbOutput(toolId: string, result: Awaited<ReturnType<PersonalDbService['run']>>): string {
  return wrapExternalContent(toolId, JSON.stringify(result, (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value)));
}

/**
 * Ferramentas do agente pessoal para UM turno (o contexto carrega usuário, conversa e as aprovações pedidas).
 * Sem acesso ao banco configurado, `db_query`/`db_execute` ficam de fora e o chat segue (R22).
 */
export function buildPersonalTools(deps: PersonalToolDeps, context: DbToolContext): AgentTool[] {
  const tools: AgentTool[] = [];

  if (deps.db.enabled) {
    tools.push({
      id: 'db_query',
      description:
        'Consulta (SELECT) ao banco do agente. Use nomes de tabela sem schema. Para listar tabelas: select table_name from information_schema.tables where table_schema = \'personal_ai\'. Devolve no máximo 200 linhas.',
      inputSchema: sqlInput,
      execute: async (input: z.infer<typeof sqlInput>) => dbOutput('db_query', await deps.db.run(context, 'query', input.sql, input.params ?? [])),
    } as AgentTool);
    tools.push({
      id: 'db_execute',
      description:
        'Altera o banco do agente: CREATE TABLE/INDEX, ALTER TABLE, INSERT, UPDATE, DELETE, DROP TABLE/INDEX, TRUNCATE. Uma instrução por chamada. Operações destrutivas pedem aprovação do operador automaticamente.',
      inputSchema: sqlInput,
      execute: async (input: z.infer<typeof sqlInput>) => dbOutput('db_execute', await deps.db.run(context, 'execute', input.sql, input.params ?? [])),
    } as AgentTool);
  }

  const rememberInput = z.object({
    kind: z.enum(MEMORY_KINDS).describe('fact = fato estável; preference = preferência; pattern = padrão de uso.'),
    content: z.string().min(1).max(500).describe('Uma frase curta e autocontida.'),
  });
  tools.push({
    id: 'remember',
    description: 'Guarda uma memória durável sobre o operador (fato, preferência ou padrão). Nunca guarde segredos.',
    inputSchema: rememberInput,
    execute: async (input: z.infer<typeof rememberInput>) => deps.memory.remember(context.userId, input.kind, input.content),
  } as AgentTool);

  const recallInput = z.object({
    query: z.string().min(1).max(500),
    topK: z.number().int().min(1).max(PAI_RECALL_TOP_K_MAX).optional(),
  });
  tools.push({
    id: 'recall',
    description: 'Busca por significado no conhecimento que você já guardou (trechos de pesquisas, documentos e resumos).',
    inputSchema: recallInput,
    execute: async (input: z.infer<typeof recallInput>) => {
      try {
        const hits = await deps.knowledge.recall(context.userId, input.query, input.topK ?? PAI_RECALL_TOP_K_DEFAULT);
        return wrapExternalContent('recall', JSON.stringify(hits.length === 0 ? { results: [], note: 'Nada encontrado.' } : { results: hits }));
      } catch {
        return 'Memória semântica indisponível no momento.';
      }
    },
  } as AgentTool);

  const indexInput = z.object({
    source: z.string().min(1).max(120).describe('De onde vem (ex.: URL ou assunto).'),
    text: z.string().min(1).max(20_000),
  });
  tools.push({
    id: 'index_knowledge',
    description: 'Guarda um texto relevante, dividido em trechos, para recuperar depois com recall.',
    inputSchema: indexInput,
    execute: async (input: z.infer<typeof indexInput>) => {
      try {
        return await deps.knowledge.index(context.userId, input.source, input.text);
      } catch {
        return 'Não foi possível indexar agora (memória semântica indisponível).';
      }
    },
  } as AgentTool);

  const fetchInput = z.object({ url: z.string().url().max(2_000) });
  tools.push({
    id: 'web_fetch',
    description: 'Lê o texto de uma página pública (http/https). Endereços internos são bloqueados.',
    maxResultChars: 7_000,
    inputSchema: fetchInput,
    execute: async (input: z.infer<typeof fetchInput>, toolContext) => {
      const result = await deps.fetcher.fetch(input.url, toolContext.signal);
      return wrapExternalContent('web_fetch', JSON.stringify(result));
    },
  } as AgentTool);

  if (deps.webSearch !== undefined) tools.push(deps.webSearch);
  return tools;
}
