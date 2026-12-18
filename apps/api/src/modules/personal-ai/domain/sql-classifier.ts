import { parseSync, loadModule } from 'libpg-query';
import { PAI_AGENT_SCHEMA, PAI_DB_SQL_MAX_LENGTH } from './limits.js';

/**
 * Classificador de SQL do agente pessoal (spec 0022, R5–R8). Usa o parser do próprio PostgreSQL (`libpg-query`),
 * nunca regex. É a camada de UX e de aprovação: a barreira real é o role do Postgres (permissões e `search_path`).
 */
export type SqlMode = 'query' | 'execute';
export type SqlKind = 'read' | 'write' | 'destructive';

export type SqlClassification =
  | { ok: true; kind: SqlKind; statement: string; summary: string; tables: string[] }
  | { ok: false; reason: string };

export type ClassifyOptions = {
  /** Tabelas da plataforma (schema `public`) liberadas só para leitura. Vazia por padrão (R6). */
  readableTables?: ReadonlySet<string>;
};

type Node = Record<string, unknown>;

const WRITE_STATEMENTS = new Set([
  'CreateStmt',
  'IndexStmt',
  'AlterTableStmt',
  'InsertStmt',
  'UpdateStmt',
  'DeleteStmt',
  'DropStmt',
  'TruncateStmt',
]);

const DESTRUCTIVE_ALTER = new Set(['AT_DropColumn', 'AT_DropConstraint', 'AT_AlterColumnType']);
const DROPPABLE = new Set(['OBJECT_TABLE', 'OBJECT_INDEX']);
const FORBIDDEN_FUNCTION =
  /^(set_config|pg_sleep.*|pg_read_.*|pg_ls_.*|pg_stat_file|lo_.*|dblink.*|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_advisory.*|query_to_xml.*|table_to_xml.*|database_to_xml.*|xmlquery|ts_debug)$/i;

let ready: Promise<void> | null = null;
/** Carrega o módulo WASM do parser uma vez. */
export function loadSqlParser(): Promise<void> {
  ready ??= loadModule();
  return ready;
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function walk(value: unknown, visit: (node: Node) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
    return;
  }
  if (!isNode(value)) return;
  visit(value);
  for (const child of Object.values(value)) walk(child, visit);
}

function strings(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    const value = isNode(item) && isNode(item.String) ? item.String.sval : undefined;
    return typeof value === 'string' ? [value] : [];
  });
}

function checkSchema(schema: string | undefined, table: string, mode: SqlMode, options: ClassifyOptions): string | null {
  if (schema === undefined || schema === PAI_AGENT_SCHEMA) return null;
  if (mode === 'query' && schema === 'information_schema') return null;
  if (mode === 'query' && schema === 'public' && options.readableTables?.has(table)) return null;
  return `Acesso negado: o schema "${schema}" não está liberado para o agente.`;
}

function describe(stmt: string, tables: string[], extra?: string): string {
  const names = tables.length > 0 ? ` em ${[...new Set(tables)].join(', ')}` : '';
  return `${stmt}${names}${extra ? ` (${extra})` : ''}`;
}

/** Classifica uma instrução. `query` aceita só SELECT; `execute`, só a lista fechada de DDL/DML do módulo. */
export function classifySql(sql: string, mode: SqlMode, options: ClassifyOptions = {}): SqlClassification {
  if (sql.trim() === '') return { ok: false, reason: 'SQL vazio.' };
  if (sql.length > PAI_DB_SQL_MAX_LENGTH) return { ok: false, reason: 'SQL acima do tamanho máximo.' };

  let parsed: { stmts?: { stmt?: Node }[] };
  try {
    parsed = parseSync(sql) as { stmts?: { stmt?: Node }[] };
  } catch {
    return { ok: false, reason: 'SQL inválido para o PostgreSQL.' };
  }
  const statements = parsed.stmts ?? [];
  if (statements.length !== 1) return { ok: false, reason: 'Envie exatamente uma instrução SQL por chamada.' };
  const stmt = statements[0]?.stmt;
  const kindName = stmt ? Object.keys(stmt)[0] : undefined;
  if (stmt === undefined || kindName === undefined) return { ok: false, reason: 'SQL inválido para o PostgreSQL.' };
  const body = stmt[kindName];

  // Relações citadas (qualquer objeto com `relname`) e funções proibidas, em qualquer profundidade.
  const tables: string[] = [];
  let denial: string | null = null;
  let nestedWrite = false;
  let destructive = false;
  walk(body, (node) => {
    if (typeof node.relname === 'string') {
      const schema = typeof node.schemaname === 'string' ? node.schemaname : undefined;
      if (typeof node.catalogname === 'string') denial ??= 'Acesso negado: catálogo explícito não é permitido.';
      denial ??= checkSchema(schema, node.relname, mode, options);
      tables.push(node.relname);
    }
    if (Array.isArray(node.funcname)) {
      const name = strings(node.funcname).at(-1);
      if (name !== undefined && FORBIDDEN_FUNCTION.test(name)) denial ??= `Função "${name}" não é permitida.`;
    }
    if ('InsertStmt' in node || 'UpdateStmt' in node || 'DeleteStmt' in node) nestedWrite = true;
    if (isNode(node.DeleteStmt) && node.DeleteStmt.whereClause === undefined) destructive = true;
    if (isNode(node.UpdateStmt) && node.UpdateStmt.whereClause === undefined) destructive = true;
  });
  if (denial !== null) return { ok: false, reason: denial };

  if (mode === 'query') {
    if (kindName !== 'SelectStmt') return { ok: false, reason: 'db_query aceita só SELECT. Use db_execute para alterar dados.' };
    const select = body as Node;
    if (select.intoClause !== undefined) return { ok: false, reason: 'SELECT ... INTO não é permitido; use CREATE TABLE.' };
    if (Array.isArray(select.lockingClause) && select.lockingClause.length > 0) {
      return { ok: false, reason: 'SELECT ... FOR UPDATE/SHARE não é permitido.' };
    }
    if (nestedWrite) return { ok: false, reason: 'CTE que altera dados não é permitida em db_query; use db_execute.' };
    return { ok: true, kind: 'read', statement: kindName, summary: describe('Consulta', tables), tables };
  }

  if (!WRITE_STATEMENTS.has(kindName)) {
    return {
      ok: false,
      reason: 'Instrução não permitida. Em db_execute só há CREATE TABLE/INDEX, ALTER TABLE, INSERT, UPDATE, DELETE, DROP TABLE/INDEX e TRUNCATE.',
    };
  }
  const node = body as Node;

  if (kindName === 'DropStmt') {
    if (typeof node.removeType !== 'string' || !DROPPABLE.has(node.removeType)) {
      return { ok: false, reason: 'DROP só é permitido para tabelas e índices.' };
    }
    const labels: string[] = [];
    for (const object of Array.isArray(node.objects) ? node.objects : []) {
      const parts = strings(isNode(object) && isNode(object.List) ? object.List.items : object);
      if (parts.length > 2) return { ok: false, reason: 'Acesso negado: catálogo explícito não é permitido.' };
      const schema = parts.length === 2 ? parts[0] : undefined;
      const name = parts.at(-1) ?? '';
      const refused = checkSchema(schema, name, 'execute', options);
      if (refused !== null) return { ok: false, reason: refused };
      labels.push(name);
    }
    const what = node.removeType === 'OBJECT_TABLE' ? 'Apagar tabela' : 'Apagar índice';
    return { ok: true, kind: 'destructive', statement: kindName, summary: describe(what, labels), tables: labels };
  }
  if (kindName === 'TruncateStmt') {
    return { ok: true, kind: 'destructive', statement: kindName, summary: describe('Esvaziar tabela', tables), tables };
  }
  if (kindName === 'AlterTableStmt') {
    const subtypes = (Array.isArray(node.cmds) ? node.cmds : []).flatMap((cmd) => {
      const subtype = isNode(cmd) && isNode(cmd.AlterTableCmd) ? cmd.AlterTableCmd.subtype : undefined;
      return typeof subtype === 'string' ? [subtype] : [];
    });
    if (subtypes.some((subtype) => DESTRUCTIVE_ALTER.has(subtype))) {
      return { ok: true, kind: 'destructive', statement: kindName, summary: describe('Alterar tabela removendo/alterando colunas', tables), tables };
    }
    return { ok: true, kind: 'write', statement: kindName, summary: describe('Alterar tabela', tables), tables };
  }
  if (kindName === 'UpdateStmt' || kindName === 'DeleteStmt') {
    const verb = kindName === 'UpdateStmt' ? 'Atualizar' : 'Apagar linhas';
    if (node.whereClause === undefined) {
      return { ok: true, kind: 'destructive', statement: kindName, summary: describe(`${verb} TODAS as linhas`, tables), tables };
    }
    return { ok: true, kind: destructive ? 'destructive' : 'write', statement: kindName, summary: describe(verb, tables), tables };
  }
  const label: Record<string, string> = { CreateStmt: 'Criar tabela', IndexStmt: 'Criar índice', InsertStmt: 'Inserir' };
  return { ok: true, kind: destructive ? 'destructive' : 'write', statement: kindName, summary: describe(label[kindName] ?? 'Escrever', tables), tables };
}
