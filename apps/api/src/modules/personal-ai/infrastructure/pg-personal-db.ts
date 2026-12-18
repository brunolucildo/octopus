import { Pool, type PoolClient } from 'pg';
import { PersonalDbError, type DbResult, type PersonalDb } from '../application/ports/personal-db.js';
import {
  PAI_AGENT_SCHEMA,
  PAI_DB_LOCK_TIMEOUT_MS,
  PAI_DB_MAX_RESULT_BYTES,
  PAI_DB_MAX_ROWS,
  PAI_DB_STATEMENT_TIMEOUT_MS,
} from '../domain/limits.js';

const PERMISSION_DENIED = '42501';
const MAX_ERROR_LENGTH = 300;

/** Corta as linhas no teto de quantidade e de bytes e diz se cortou. */
export function capRows(rows: Record<string, unknown>[]): { rows: Record<string, unknown>[]; truncated: boolean } {
  const kept: Record<string, unknown>[] = [];
  let bytes = 0;
  for (const row of rows) {
    if (kept.length >= PAI_DB_MAX_ROWS) return { rows: kept, truncated: true };
    bytes += JSON.stringify(row, (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value)).length;
    if (bytes > PAI_DB_MAX_RESULT_BYTES) return { rows: kept, truncated: true };
    kept.push(row);
  }
  return { rows: kept, truncated: false };
}

function translate(error: unknown): PersonalDbError {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
  if (code === PERMISSION_DENIED) return new PersonalDbError('Acesso negado pelo banco.', 'denied');
  if (code === '57014') return new PersonalDbError('A instrução excedeu o tempo limite e foi cancelada.', 'error');
  if (code === '55P03') return new PersonalDbError('A tabela está bloqueada por outra operação. Tente de novo.', 'error');
  const message = error instanceof Error ? error.message : 'Erro ao executar a instrução.';
  return new PersonalDbError(message.slice(0, MAX_ERROR_LENGTH), 'error');
}

/**
 * Pool do role `personal_ai_agent` (credencial própria, `PERSONAL_AI_DATABASE_URL`). Cada instrução roda numa
 * transação com `statement_timeout` e `lock_timeout`; `query` é `READ ONLY`. Sem a URL, o gateway fica desligado.
 */
export class PgPersonalDb implements PersonalDb {
  private pool: Pool | null = null;

  constructor(private readonly connectionString: string | null) {}

  get enabled(): boolean {
    return this.connectionString !== null;
  }

  query(sql: string, params: readonly unknown[]): Promise<DbResult> {
    return this.run(sql, params, true);
  }

  execute(sql: string, params: readonly unknown[]): Promise<DbResult> {
    return this.run(sql, params, false);
  }

  async countTables(): Promise<number> {
    const result = await this.run(
      `select count(*)::int as total from information_schema.tables where table_schema = '${PAI_AGENT_SCHEMA}'`,
      [],
      true,
    );
    return Number(result.rows[0]?.total ?? 0);
  }

  async close(): Promise<void> {
    await this.pool?.end();
    this.pool = null;
  }

  private getPool(): Pool {
    if (this.connectionString === null) throw new PersonalDbError('O acesso ao banco do agente não está configurado.', 'error');
    this.pool ??= new Pool({ connectionString: this.connectionString, max: 3, idleTimeoutMillis: 10_000 });
    return this.pool;
  }

  private async run(sql: string, params: readonly unknown[], readOnly: boolean): Promise<DbResult> {
    let client: PoolClient;
    try {
      client = await this.getPool().connect();
    } catch (error) {
      if (error instanceof PersonalDbError) throw error;
      throw new PersonalDbError('Não foi possível conectar ao banco do agente.', 'error');
    }
    try {
      await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
      await client.query(`SET LOCAL statement_timeout = ${PAI_DB_STATEMENT_TIMEOUT_MS}`);
      await client.query(`SET LOCAL lock_timeout = ${PAI_DB_LOCK_TIMEOUT_MS}`);
      const result = await client.query({ text: sql, values: [...params] });
      await client.query('COMMIT');
      const capped = capRows(result.rows as Record<string, unknown>[]);
      return {
        command: result.command,
        rows: capped.rows,
        rowCount: result.rowCount ?? result.rows.length,
        truncated: capped.truncated,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw translate(error);
    } finally {
      client.release();
    }
  }
}
