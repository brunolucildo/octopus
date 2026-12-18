import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  unique,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  DEFAULT_AGENT_MODEL,
  DEFAULT_AGENT_TEMPERATURE,
  DEFAULT_EXECUTION_MODE,
  DEFAULT_REQUIRES_APPROVAL,
  DEFAULT_AGENT_GUARDRAILS,
  EXECUTION_MODES,
  MAX_AGENT_TEMPERATURE,
  MIN_AGENT_TEMPERATURE,
} from '../modules/agents/domain/agent.js';
import { DECISION_SOURCES, RUN_STATUSES, STOP_REASONS } from '../modules/agents/domain/run.js';
import type {
  DecisionSource,
  GuardrailEvent,
  LoopState,
  RunOrigin,
  StepApprovalStatus,
  StepDecision,
  StepObservation,
  StepToolCall,
  StopReason,
  TokenUsage,
} from '../modules/agents/domain/run.js';

import type { AgentGuardrails } from '../modules/agents/domain/agent.js';

export const agentStatusEnum = pgEnum('agent_status', ['active', 'inactive']);
export const agentExecutionModeEnum = pgEnum('agent_execution_mode', EXECUTION_MODES);

export type AgentTrigger =
  | { type: 'webhook'; config: { endpoint: string } }
  | { type: 'cron'; config: { schedule: string } }
  | { type: 'agent'; config: { agentId: string } }
  | { type: 'github'; config: { event: 'issue_opened' | 'pull_request_opened' } };

export const agents = pgTable(
  'agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull().unique(),
    description: text('description'),
    instructions: text('instructions').notNull(),
    model: text('model').notNull().default(DEFAULT_AGENT_MODEL),
    // numeric(2,1) evita o erro de ponto flutuante (0.1 volta como 0.1); a faixa é garantida pela constraint.
    temperature: numeric('temperature', { precision: 2, scale: 1, mode: 'number' })
      .notNull()
      .default(DEFAULT_AGENT_TEMPERATURE),
    // Single-shot (uma chamada, sem tools) ou loop do agente; loop preserva o comportamento anterior.
    executionMode: agentExecutionModeEnum('execution_mode').notNull().default(DEFAULT_EXECUTION_MODE),
    // Entrada do cron e do RUN manual de agentes com trigger cron.
    defaultPrompt: text('default_prompt'),
    // Ids das tools do catálogo que o agente pode usar (política de acesso, ADR 0004).
    allowedTools: text('allowed_tools')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Com `true`, nenhuma tool executa sem o operador aprovar a proposta do run (spec 0013).
    requiresApproval: boolean('requires_approval').notNull().default(DEFAULT_REQUIRES_APPROVAL),
    // Guardrails do agente (spec 0014): juiz opcional e tratamento de dados pessoais na saída.
    guardrails: jsonb('guardrails')
      .$type<AgentGuardrails>()
      .notNull()
      .default(sql.raw(`'${JSON.stringify(DEFAULT_AGENT_GUARDRAILS)}'::jsonb`)),
    trigger: jsonb('trigger').$type<AgentTrigger | null>(),
    status: agentStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'agents_temperature_range',
      sql`${table.temperature} >= ${sql.raw(String(MIN_AGENT_TEMPERATURE))} and ${table.temperature} <= ${sql.raw(String(MAX_AGENT_TEMPERATURE))}`,
    ),
  ],
);

export const runStatusEnum = pgEnum('run_status', RUN_STATUSES);
export const runStopReasonEnum = pgEnum('run_stop_reason', STOP_REASONS);
export const runStepDecisionSourceEnum = pgEnum('run_step_decision_source', DECISION_SOURCES);
export const runStepDecisionEnum =pgEnum('run_step_decision', ['final_answer', 'tool_calls', 'error']);

/** Transição como fica no jsonb do passo (data em ISO 8601). */
export type StoredTransition = { from: LoopState; to: LoopState; at: string };

/** Decisão de aprovação como fica no jsonb do passo (datas em ISO 8601; spec 0013). */
export type StoredApproval = {
  status: StepApprovalStatus;
  requestedAt: string;
  decidedAt: string | null;
  reason: string | null;
  /** Ausente nos passos gravados antes da autenticação (spec 0014). */
  decidedByUserId?: string | null;
};

export const agentRuns = pgTable(
  'agent_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Remover o agente remove o histórico dele (sem runs órfãos).
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    origin: text('origin').$type<RunOrigin>().notNull().default('manual'),
    // Run que disparou este por encadeamento de agentes; apagar o run de origem não apaga este.
    triggeredByRunId: uuid('triggered_by_run_id').references((): AnyPgColumn => agentRuns.id, { onDelete: 'set null' }),
    status: runStatusEnum('status').notNull(),
    input: text('input').notNull(),
    output: text('output'),
    error: text('error'),
    durationMs: integer('duration_ms').notNull(),
    // Snapshot da configuração do agente usada neste run.
    model: text('model').notNull(),
    temperature: numeric('temperature', { precision: 2, scale: 1, mode: 'number' }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    // Loop do agente (spec 0008): objetivo fixo, passos executados e por que o loop parou.
    goal: text('goal').notNull(),
    iterations: integer('iterations').notNull().default(0),
    // Nulo só enquanto o run aguarda aprovação (spec 0013).
    stopReason: runStopReasonEnum('stop_reason').$type<StopReason>(),
    // Snapshot de `agents.requires_approval` no início do run.
    requiresApproval: boolean('requires_approval').notNull().default(false),
    // Usuário que iniciou o run (spec 0014); o encadeado herda o da cadeia. Nulo em runs anteriores à autenticação.
    startedByUserId: uuid('started_by_user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    // Tokens do run, juiz incluído (spec 0014).
    usageInputTokens: integer('usage_input_tokens').notNull().default(0),
    usageOutputTokens: integer('usage_output_tokens').notNull().default(0),
    usageEstimated: boolean('usage_estimated').notNull().default(false),
    // O que os guardrails fizeram, sem conteúdo (spec 0014).
    guardrailEvents: jsonb('guardrail_events').$type<GuardrailEvent[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (table) => [
    index('agent_runs_agent_started_idx').on(table.agentId, table.startedAt.desc()),
    check(
      'agent_runs_outcome_consistent',
      sql`(${table.status} = 'completed' and ${table.output} is not null and ${table.error} is null) or (${table.status} = 'failed' and ${table.error} is not null and ${table.output} is null) or (${table.status}::text = 'awaiting_approval' and ${table.output} is null and ${table.error} is null)`,
    ),
    check(
      'agent_runs_stop_reason_consistent',
      sql`(${table.status} = 'completed' and ${table.stopReason} is not null and ${table.stopReason} = 'goal_achieved') or (${table.status} = 'failed' and ${table.stopReason} is not null and ${table.stopReason} <> 'goal_achieved') or (${table.status}::text = 'awaiting_approval' and ${table.stopReason} is null)`,
    ),
  ],
);

// Um passo por iteração do loop; removido junto com o run.
export const agentRunSteps = pgTable(
  'agent_run_steps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    iteration: integer('iteration').notNull(),
    decision: runStepDecisionEnum('decision').$type<StepDecision>().notNull(),
    // Passo decidido pelo cache (spec 0012) ou pelo provedor; runs anteriores ficam como provedor.
    decisionSource: runStepDecisionSourceEnum('decision_source').$type<DecisionSource>().notNull().default('provider'),
    thought: text('thought'),
    toolCalls: jsonb('tool_calls').$type<StepToolCall[]>().notNull(),
    observations: jsonb('observations').$type<StepObservation[]>().notNull(),
    // Decisão do operador sobre a proposta de tools do passo; nulo quando o passo não exigiu aprovação.
    approval: jsonb('approval').$type<StoredApproval | null>(),
    // Tokens da chamada ao modelo deste passo (spec 0014).
    usage: jsonb('usage')
      .$type<TokenUsage>()
      .notNull()
      .default(sql`'{"inputTokens":0,"outputTokens":0,"estimated":false}'::jsonb`),
    transitions: jsonb('transitions').$type<StoredTransition[]>().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    durationMs: integer('duration_ms').notNull(),
  },
  (table) => [unique('agent_run_steps_run_iteration_unique').on(table.runId, table.iteration)],
);

// Memória persistida (hard) do agente (spec 0010); removida junto com o agente.
export const agentMemories = pgTable(
  'agent_memories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    content: text('content').notNull(),
    // Run que gravou por último. Sem FK: a memória é gravada durante o run, que só é gravado ao final.
    sourceRunId: uuid('source_run_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('agent_memories_agent_key_unique').on(table.agentId, table.key),
    index('agent_memories_agent_updated_idx').on(table.agentId, table.updatedAt.desc()),
  ],
);

// Cache de duas camadas (spec 0012). L2 (Postgres): só a resposta, nunca o prompt; a chave é um hash.
export const cacheEntries = pgTable(
  'cache_entries',
  {
    namespace: text('namespace').notNull(),
    keyHash: text('key_hash').notNull(),
    value: jsonb('value').$type<unknown>().notNull(),
    // Dono da entrada `llm`: remover o agente apaga o cache dele. Nulo no namespace `knowledge`.
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.namespace, table.keyHash] }),
    index('cache_entries_expires_idx').on(table.expiresAt),
    index('cache_entries_agent_idx').on(table.agentId),
  ],
);

// Época por namespace: invalidar o namespace é incrementá-la (fonte durável; espelho em memória no processo).
export const cacheEpochs = pgTable('cache_epochs', {
  namespace: text('namespace').primaryKey(),
  epoch: bigint('epoch', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type AgentRow = typeof agents.$inferSelect;
export type NewAgentRow = typeof agents.$inferInsert;
export type AgentRunRow = typeof agentRuns.$inferSelect;
export type AgentRunStepRow = typeof agentRunSteps.$inferSelect;
export type AgentMemoryRow = typeof agentMemories.$inferSelect;

// Contas e sessões (spec 0014). A senha só existe como hash lento; o `id` da sessão é o hash do token.
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  name: text('name'),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
export type UserRow = typeof users.$inferSelect;

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [index('sessions_user_idx').on(table.userId), index('sessions_expires_idx').on(table.expiresAt)],
);

// API keys por conta (spec 0017). O segredo só aparece na criação; no banco fica apenas o hash.
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    secretHash: text('secret_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (table) => [index('api_keys_user_idx').on(table.userId), index('api_keys_hash_idx').on(table.secretHash)],
);
export type ApiKeyRow = typeof apiKeys.$inferSelect;

// Agente pessoal (spec 0022). Tudo por usuário; as tabelas do módulo ficam em `public` e NÃO recebem nenhum grant do
// role do agente (que só enxerga o schema `personal_ai`, criado por migration própria).
export const paiConversations = pgTable(
  'pai_conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('pai_conversations_user_updated_idx').on(table.userId, table.updatedAt.desc())],
);

export const paiMessages = pgTable(
  'pai_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => paiConversations.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    mode: text('mode').notNull().default('text'),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('pai_messages_conversation_created_idx').on(table.conversationId, table.createdAt),
    check('pai_messages_role_check', sql`${table.role} in ('user', 'assistant')`),
    check('pai_messages_mode_check', sql`${table.mode} in ('text', 'audio')`),
  ],
);

export const paiMemories = pgTable(
  'pai_memories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    content: text('content').notNull(),
    contentHash: text('content_hash').notNull(),
    confidence: numeric('confidence', { precision: 3, scale: 2, mode: 'number' }).notNull().default(0.7),
    sourceMessageId: uuid('source_message_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('pai_memories_user_hash_unique').on(table.userId, table.contentHash),
    index('pai_memories_user_updated_idx').on(table.userId, table.updatedAt.desc()),
    check('pai_memories_kind_check', sql`${table.kind} in ('fact', 'preference', 'pattern')`),
  ],
);

// Texto dos trechos de conhecimento (fonte de verdade); o vetor vive no Pinecone e pode ser reconstruído daqui.
export const paiChunks = pgTable(
  'pai_chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    content: text('content').notNull(),
    contentHash: text('content_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('pai_chunks_user_hash_unique').on(table.userId, table.contentHash),
    index('pai_chunks_user_created_idx').on(table.userId, table.createdAt.desc()),
  ],
);

// Operação destrutiva proposta pelo agente, à espera do operador (R8). `userId` garante o 404 em aprovação alheia.
export const paiApprovals = pgTable(
  'pai_approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => paiConversations.id, { onDelete: 'cascade' }),
    sql: text('sql').notNull(),
    params: jsonb('params').$type<unknown[]>().notNull().default([]),
    summary: text('summary').notNull(),
    mode: text('mode').notNull().default('text'),
    status: text('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (table) => [
    index('pai_approvals_conversation_idx').on(table.conversationId),
    check('pai_approvals_status_check', sql`${table.status} in ('pending', 'approved', 'rejected', 'expired')`),
    check('pai_approvals_mode_check', sql`${table.mode} in ('text', 'audio')`),
  ],
);

// Todo SQL do agente, inclusive as recusas (R9). Sem FK em conversa: a auditoria sobrevive à conversa apagada.
export const personalAiAudit = pgTable(
  'personal_ai_audit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id'),
    sql: text('sql').notNull(),
    params: jsonb('params').$type<unknown[]>().notNull().default([]),
    durationMs: integer('duration_ms').notNull().default(0),
    rows: integer('rows'),
    outcome: text('outcome').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('personal_ai_audit_user_created_idx').on(table.userId, table.createdAt.desc()),
    check('personal_ai_audit_outcome_check', sql`${table.outcome} in ('ok', 'denied', 'error', 'rejected')`),
  ],
);

// Ciência do aviso de privacidade (R23), uma por usuário.
export const paiConsents = pgTable('pai_consents', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
});
