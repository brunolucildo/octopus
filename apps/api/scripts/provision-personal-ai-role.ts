/**
 * Liga o login do role `personal_ai_agent` (spec 0022, R5). A migration cria o role sem `LOGIN`/senha para que
 * nenhum segredo vá ao repositório; este script define a senha e imprime a `PERSONAL_AI_DATABASE_URL`.
 *
 *   bun run scripts/provision-personal-ai-role.ts [--write-env]
 *
 * Usa `DATABASE_URL` (um usuário que possa `ALTER ROLE`). `--write-env` acrescenta a variável a `apps/api/.env`
 * quando ela ainda não existir. Em produção, a infra roda o mesmo `ALTER ROLE` com a senha do cofre de segredos.
 */
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { Client } from 'pg';

const ROLE = 'personal_ai_agent';
const adminUrl = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/octopus';
const password = process.env.PERSONAL_AI_ROLE_PASSWORD ?? randomBytes(24).toString('base64url');

const client = new Client({ connectionString: adminUrl });
await client.connect();
try {
  const exists = await client.query('select 1 from pg_roles where rolname = $1', [ROLE]);
  if (exists.rowCount === 0) {
    throw new Error(`O role ${ROLE} não existe. Rode as migrations antes: bun run --filter=api db:migrate`);
  }
  await client.query(`alter role ${ROLE} login password ${client.escapeLiteral(password)}`);
} finally {
  await client.end();
}

const url = new URL(adminUrl);
url.username = ROLE;
url.password = password;
const line = `PERSONAL_AI_DATABASE_URL=${url.toString()}`;

if (process.argv.includes('--write-env')) {
  const envPath = new URL('../.env', import.meta.url);
  const current = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
  if (/^PERSONAL_AI_DATABASE_URL=/m.test(current)) {
    console.log('PERSONAL_AI_DATABASE_URL já existe em .env; não foi alterada (a senha do role foi redefinida: atualize a variável).');
  } else {
    appendFileSync(envPath, `${current.endsWith('\n') || current === '' ? '' : '\n'}${line}\n`);
    console.log('PERSONAL_AI_DATABASE_URL gravada em apps/api/.env.');
  }
} else {
  console.log(line);
}
