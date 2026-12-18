import { beforeAll, describe, expect, it } from 'vitest';
import { classifySql, loadSqlParser } from './sql-classifier.js';

beforeAll(async () => {
  await loadSqlParser();
});

const kind = (sql: string, mode: 'query' | 'execute' = 'execute') => {
  const result = classifySql(sql, mode);
  return result.ok ? result.kind : `denied:${result.reason}`;
};

describe('classifySql — db_query', () => {
  it('aceita SELECT simples e com schema liberado', () => {
    expect(kind('select * from despesas', 'query')).toBe('read');
    expect(kind('select * from personal_ai.despesas', 'query')).toBe('read');
    expect(kind('select table_name from information_schema.tables', 'query')).toBe('read');
  });

  it('nega o que não é SELECT, INTO, FOR UPDATE e CTE que escreve', () => {
    expect(kind('delete from x where id = 1', 'query')).toContain('denied');
    expect(kind('select * into novo from despesas', 'query')).toContain('denied');
    expect(kind('select * from despesas for update', 'query')).toContain('denied');
    expect(kind('with d as (delete from x returning *) select * from d', 'query')).toContain('denied');
  });

  it('nega tabelas da plataforma por padrão e libera só as da allowlist', () => {
    expect(kind('select * from public.sessions', 'query')).toContain('denied');
    expect(kind('select * from pg_catalog.pg_shadow', 'query')).toContain('denied');
    expect(kind('select * from public.users u join public.sessions s on true', 'query')).toContain('denied');
    const allowed = classifySql('select * from public.notas', 'query', { readableTables: new Set(['notas']) });
    expect(allowed.ok).toBe(true);
    const other = classifySql('select * from public.sessions', 'query', { readableTables: new Set(['notas']) });
    expect(other.ok).toBe(false);
  });

  it('nega funções perigosas, inclusive qualificadas', () => {
    expect(kind("select pg_sleep(100)", 'query')).toContain('denied');
    expect(kind("select pg_catalog.set_config('a','b',false)", 'query')).toContain('denied');
    expect(kind("select pg_read_file('/etc/passwd')", 'query')).toContain('denied');
  });
});

describe('classifySql — db_execute', () => {
  it('classifica escritas comuns como write', () => {
    expect(kind('create table despesas (id serial primary key, valor numeric)')).toBe('write');
    expect(kind('create index on despesas (valor)')).toBe('write');
    expect(kind("insert into despesas (valor) values (50)")).toBe('write');
    expect(kind('update despesas set valor = 1 where id = 2')).toBe('write');
    expect(kind('delete from despesas where id = 2')).toBe('write');
    expect(kind('alter table despesas add column nota text')).toBe('write');
  });

  it('marca como destrutivas as operações que perdem dados', () => {
    expect(kind('drop table despesas')).toBe('destructive');
    expect(kind('drop table personal_ai.despesas')).toBe('destructive');
    expect(kind('drop index idx')).toBe('destructive');
    expect(kind('truncate despesas')).toBe('destructive');
    expect(kind('delete from despesas')).toBe('destructive');
    expect(kind('update despesas set valor = 0')).toBe('destructive');
    expect(kind('alter table despesas drop column nota')).toBe('destructive');
    expect(kind('alter table despesas alter column valor type text')).toBe('destructive');
  });

  it('nega DROP de outros objetos e de schemas alheios', () => {
    expect(kind('drop schema personal_ai cascade')).toContain('denied');
    expect(kind('drop table public.users')).toContain('denied');
    expect(kind('drop table pg_catalog.pg_class')).toContain('denied');
    expect(kind('drop role personal_ai_agent')).toContain('denied');
    expect(kind('drop function f()')).toContain('denied');
  });

  it('nega tudo fora da lista fechada', () => {
    for (const sql of [
      'set role postgres',
      'reset role',
      'set session authorization postgres',
      'set search_path = public',
      'create function f() returns int language sql as $$ select 1 $$',
      "do $$ begin perform 1; end $$",
      'create extension dblink',
      'create trigger t before insert on x for each row execute function f()',
      "copy despesas to program 'id'",
      'grant all on despesas to public',
      'revoke all on despesas from public',
      'alter role personal_ai_agent superuser',
      'create table t as select 1',
      'vacuum',
      'select 1',
    ]) {
      expect(kind(sql), sql).toContain('denied');
    }
  });

  it('nega escrita em outro schema e references para fora', () => {
    expect(kind('create table public.t (id int)')).toContain('denied');
    expect(kind('insert into public.users (email) values (1)')).toContain('denied');
    expect(kind('create table t (id int references public.users(id))')).toContain('denied');
  });

  it('exige exatamente uma instrução válida', () => {
    expect(kind('insert into a values (1); drop table a')).toContain('denied');
    expect(kind('')).toContain('denied');
    expect(kind('isto não é sql')).toContain('denied');
  });

  it('descreve a operação para a confirmação do operador', () => {
    const result = classifySql('drop table despesas', 'execute');
    expect(result.ok && result.summary).toBe('Apagar tabela em despesas');
  });
});
