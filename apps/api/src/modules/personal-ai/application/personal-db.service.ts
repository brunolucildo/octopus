import { Inject, Injectable, Logger } from '@nestjs/common';
import { classifySql } from '../domain/sql-classifier.js';
import { PAI_APPROVAL_TTL_MS, PAI_AUDIT_PARAM_MAX_LENGTH } from '../domain/limits.js';
import type { Approval, AuditOutcome, PendingApprovalView, TurnMode } from '../domain/types.js';
import { PERSONAL_AI_CONFIG, type PersonalAiConfig } from '../infrastructure/personal-ai-config.js';
import { PERSONAL_DB, PersonalDbError, type DbResult, type PersonalDb } from './ports/personal-db.js';
import {
  APPROVALS_REPOSITORY,
  AUDIT_REPOSITORY,
  type ApprovalsRepository,
  type AuditRepository,
} from './ports/repositories.js';

export type DbToolContext = {
  userId: string;
  conversationId: string;
  mode: TurnMode;
  /** Aprovações pedidas neste turno; o executor de turno as devolve ao cliente. */
  pendingApprovals: PendingApprovalView[];
};

export type DbToolResult =
  | { ok: true; command: string; rowCount: number; rows: Record<string, unknown>[]; truncated: boolean }
  | { ok: false; error: string }
  | { ok: false; pendingApproval: true; message: string };

function maskParams(params: readonly unknown[]): unknown[] {
  return params.map((value) => (typeof value === 'string' ? value.slice(0, PAI_AUDIT_PARAM_MAX_LENGTH) : value));
}

/**
 * Casa as ferramentas `db_query`/`db_execute` com o banco do agente (spec 0022, R5–R9): classifica por parser,
 * pede aprovação do que é destrutivo, aplica a cota de tabelas e audita TODA instrução, inclusive as recusadas.
 */
@Injectable()
export class PersonalDbService {
  private readonly logger = new Logger(PersonalDbService.name);

  constructor(
    @Inject(PERSONAL_DB) private readonly db: PersonalDb,
    @Inject(AUDIT_REPOSITORY) private readonly audit: AuditRepository,
    @Inject(APPROVALS_REPOSITORY) private readonly approvals: ApprovalsRepository,
    @Inject(PERSONAL_AI_CONFIG) private readonly config: PersonalAiConfig,
  ) {}

  get enabled(): boolean {
    return this.db.enabled;
  }

  async run(
    context: DbToolContext,
    mode: 'query' | 'execute',
    sql: string,
    params: readonly unknown[] = [],
    now: () => Date = () => new Date(),
  ): Promise<DbToolResult> {
    const classification = classifySql(sql, mode, { readableTables: new Set(this.config.readableTables) });
    if (!classification.ok) {
      await this.record(context, sql, params, 0, null, 'denied');
      this.logger.warn({ event: 'personal_ai.sql.denied', userId: context.userId, mode });
      return { ok: false, error: classification.reason };
    }

    if (mode === 'execute' && classification.kind === 'destructive') {
      const approval = await this.approvals.create({
        userId: context.userId,
        conversationId: context.conversationId,
        sql,
        params: maskParams(params),
        summary: classification.summary,
        mode: context.mode,
        expiresAt: new Date(now().getTime() + PAI_APPROVAL_TTL_MS),
      });
      context.pendingApprovals.push({ approvalId: approval.id, sql, summary: approval.summary, expiresAt: approval.expiresAt });
      return {
        ok: false,
        pendingApproval: true,
        message: `Operação destrutiva (${classification.summary}) aguardando a aprovação do operador. Explique o que será feito e encerre a resposta.`,
      };
    }

    if (mode === 'execute' && classification.statement === 'CreateStmt') {
      const quota = await this.exceedsTableQuota();
      if (quota !== null) {
        await this.record(context, sql, params, 0, null, 'denied');
        return { ok: false, error: quota };
      }
    }
    return this.execute(context.userId, context.conversationId, mode, sql, params);
  }

  /** Executa uma operação já aprovada (reclassifica: o SQL guardado precisa continuar válido). */
  async runApproved(approval: Approval): Promise<DbToolResult> {
    return this.execute(approval.userId, approval.conversationId, 'execute', approval.sql, approval.params);
  }

  async recordRejected(approval: Approval): Promise<void> {
    await this.audit.record({
      userId: approval.userId,
      conversationId: approval.conversationId,
      sql: approval.sql,
      params: approval.params,
      durationMs: 0,
      rows: null,
      outcome: 'rejected',
    });
  }

  private async execute(
    userId: string,
    conversationId: string,
    mode: 'query' | 'execute',
    sql: string,
    params: readonly unknown[],
  ): Promise<DbToolResult> {
    const context = { userId, conversationId };
    const classification = classifySql(sql, mode, { readableTables: new Set(this.config.readableTables) });
    if (!classification.ok) {
      await this.record(context, sql, params, 0, null, 'denied');
      return { ok: false, error: classification.reason };
    }
    if (!this.db.enabled) return { ok: false, error: 'O acesso ao banco do agente não está configurado neste ambiente.' };

    const startedAt = performance.now();
    let result: DbResult;
    try {
      result = mode === 'query' ? await this.db.query(sql, params) : await this.db.execute(sql, params);
    } catch (error) {
      const failure = error instanceof PersonalDbError ? error : new PersonalDbError('Erro ao executar a instrução.', 'error');
      await this.record(context, sql, params, performance.now() - startedAt, null, failure.kind === 'denied' ? 'denied' : 'error');
      if (failure.kind === 'denied') this.logger.warn({ event: 'personal_ai.sql.denied', userId, mode });
      return { ok: false, error: failure.message };
    }
    await this.record(context, sql, params, performance.now() - startedAt, result.rowCount, 'ok');
    this.logger.log({ event: 'personal_ai.tool', tool: mode === 'query' ? 'db_query' : 'db_execute', userId, outcome: 'ok', durationMs: Math.round(performance.now() - startedAt) });
    return { ok: true, command: result.command, rowCount: result.rowCount, rows: result.rows, truncated: result.truncated };
  }

  private async exceedsTableQuota(): Promise<string | null> {
    try {
      if ((await this.db.countTables()) >= this.config.maxTables) {
        return `Limite de ${this.config.maxTables} tabelas atingido. Apague uma tabela antes de criar outra.`;
      }
    } catch {
      return 'Não foi possível verificar a cota de tabelas agora.';
    }
    return null;
  }

  private async record(
    context: { userId: string; conversationId: string | null },
    sql: string,
    params: readonly unknown[],
    durationMs: number,
    rows: number | null,
    outcome: AuditOutcome,
  ): Promise<void> {
    await this.audit.record({
      userId: context.userId,
      conversationId: context.conversationId,
      sql,
      params: maskParams(params),
      durationMs: Math.round(durationMs),
      rows,
      outcome,
    });
  }
}
