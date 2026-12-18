export type DbResult = {
  command: string;
  rows: Record<string, unknown>[];
  /** Linhas afetadas (escrita) ou devolvidas (leitura), antes do corte. */
  rowCount: number;
  truncated: boolean;
};

/** Falha da instrução do agente (a mensagem é do Postgres e serve ao agente para corrigir o próprio SQL). */
export class PersonalDbError extends Error {
  constructor(
    message: string,
    readonly kind: 'denied' | 'error',
  ) {
    super(message);
    this.name = 'PersonalDbError';
  }
}

/** Banco do agente: conexão própria, com o role dedicado (spec 0022, R5). */
export interface PersonalDb {
  readonly enabled: boolean;
  /** Transação `READ ONLY`. */
  query(sql: string, params: readonly unknown[]): Promise<DbResult>;
  execute(sql: string, params: readonly unknown[]): Promise<DbResult>;
  /** Tabelas existentes no schema do agente (cota, R5). */
  countTables(): Promise<number>;
}

export const PERSONAL_DB = Symbol('PERSONAL_DB');
