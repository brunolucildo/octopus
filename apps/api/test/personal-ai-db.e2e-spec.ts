import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PersonalDbError } from '../src/modules/personal-ai/application/ports/personal-db.js';
import { PgPersonalDb } from '../src/modules/personal-ai/infrastructure/pg-personal-db.js';

/**
 * Permissões REAIS do role do agente (spec 0022, R5/R6): banco descartável, migration do role aplicada com o nome
 * trocado (o role é global do cluster) e o gateway conectado como ele. Sem Postgres acessível, o arquivo é pulado.
 */
const adminUrl = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/octopus';
const suffix = randomBytes(4).toString('hex');
const dbName = `pai_test_${suffix}`;
const roleName = `pai_agent_${suffix}`;
const password = randomBytes(12).toString('hex');

async function reachable(): Promise<boolean> {
  const client = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 1500 });
  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    return false;
  }
}

const available = await reachable();

function withDatabase(url: string, database: string, user?: string, pass?: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  if (user !== undefined) parsed.username = user;
  if (pass !== undefined) parsed.password = pass;
  return parsed.toString();
}

function roleMigrationSql(): string[] {
  const dir = readdirSync(join(import.meta.dirname, '..', 'drizzle')).find((name) => name.endsWith('_personal-ai-role'));
  if (dir === undefined) throw new Error('migration do role não encontrada');
  return readFileSync(join(import.meta.dirname, '..', 'drizzle', dir, 'migration.sql'), 'utf8')
    .replaceAll('personal_ai_agent', roleName)
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '');
}

describe.skipIf(!available)('role do agente pessoal em Postgres real', () => {
  let db: PgPersonalDb;
  let admin: Client;

  beforeAll(async () => {
    const root = new Client({ connectionString: adminUrl });
    await root.connect();
    await root.query(`create database ${dbName}`);
    await root.end();

    admin = new Client({ connectionString: withDatabase(adminUrl, dbName) });
    await admin.connect();
    await admin.query('create table users (id serial primary key, email text, password_hash text)');
    await admin.query('create table sessions (id text primary key, user_id int)');
    await admin.query("insert into users (email, password_hash) values ('a@b.c', 'segredo')");
    for (const statement of roleMigrationSql()) await admin.query(statement);
    await admin.query(`alter role ${roleName} login password '${password}'`);
    db = new PgPersonalDb(withDatabase(adminUrl, dbName, roleName, password));
  });

  afterAll(async () => {
    await db?.close();
    await admin?.end();
    const root = new Client({ connectionString: adminUrl });
    await root.connect();
    await root.query(`drop database if exists ${dbName} with (force)`);
    await root.query(`drop role if exists ${roleName}`);
    await root.end();
  });

  it('o role tem os atributos mínimos', async () => {
    const { rows } = await admin.query(
      'select rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolconnlimit from pg_roles where rolname = $1',
      [roleName],
    );
    expect(rows[0]).toEqual({
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
      rolbypassrls: false,
      rolconnlimit: 5,
    });
  });

  it('cria tabela em personal_ai, insere e consulta (R7)', async () => {
    await db.execute('create table despesas (id serial primary key, valor numeric not null)', []);
    const inserted = await db.execute('insert into despesas (valor) values ($1) returning id', [50]);
    expect(inserted.rows).toHaveLength(1);
    const selected = await db.query('select valor from despesas', []);
    expect(selected.rows).toEqual([{ valor: '50' }]);
    const schema = await admin.query("select table_schema from information_schema.tables where table_name = 'despesas'");
    expect(schema.rows).toEqual([{ table_schema: 'personal_ai' }]);
    expect(await db.countTables()).toBe(1);
  });

  it('query roda em transação READ ONLY', async () => {
    await expect(db.query("insert into despesas (valor) values (1)", [])).rejects.toBeInstanceOf(PersonalDbError);
  });

  it.each([
    ['ler users', 'select * from public.users'],
    ['ler sessions', 'select * from public.sessions'],
    ['escrever em users', "insert into public.users (email) values ('x')"],
    ['apagar sessions', 'delete from public.sessions'],
    ['criar tabela em public', 'create table public.pwn (id int)'],
    ['trocar de role', 'set role postgres'],
    ['trocar de usuário', 'set session authorization postgres'],
    ['ler o catálogo de senhas', 'select * from pg_shadow'],
    ['criar extensão', 'create extension dblink'],
    ['copy para programa', "copy (select 1) to program 'id'"],
    ['ler arquivo do servidor', "select pg_read_file('/etc/passwd')"],
    ['criar schema', 'create schema outro'],
    ['alterar o próprio role', `alter role ${roleName} superuser`],
  ])('nega: %s', async (_label, sql) => {
    await expect(db.execute(sql, [])).rejects.toBeInstanceOf(PersonalDbError);
  });

  it('não vê as tabelas da plataforma nem pelo information_schema', async () => {
    const tables = await db.query("select table_name from information_schema.tables where table_schema = 'public'", []);
    expect(tables.rows).toEqual([]);
  });

  it('corta o resultado em 200 linhas e avisa', async () => {
    const result = await db.query('select g from generate_series(1, 500) g', []);
    expect(result.rows).toHaveLength(200);
    expect(result.truncated).toBe(true);
  });

  it('a conexão segue saudável depois de erros', async () => {
    await expect(db.query('select * from nao_existe', [])).rejects.toBeInstanceOf(PersonalDbError);
    expect((await db.query('select 1 as ok', [])).rows).toEqual([{ ok: 1 }]);
  });
});
