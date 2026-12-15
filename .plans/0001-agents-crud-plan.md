# Plano — CRUD de agentes

- **Status:** concluída (validação manual com Postgres real pendente no ambiente)
- **Slug:** `agents-crud`
- **Spec:** `.specs/0001-agents-crud.md`
- **Data:** 2026-12-09

## Contexto
API NestJS (`apps/api`) está em scaffold sem domínio/banco. Precisamos do primeiro domínio `agents` com CRUD REST persistido em PostgreSQL (Drizzle) e modelo compatível com Mastra (definição, sem runtime).

## Objetivo
Entregar endpoints `POST/GET/PATCH/DELETE /agents` com validação Zod, persistência Postgres/Drizzle, migration, Swagger básico e testes automatizados.

## Não-objetivos
Execução de agente, disparo real de webhook/cron, auth, UI, paginação, soft delete, versionamento.

## Requisitos
R1-R14 da spec (ver `.specs/0001-agents-crud.md`). Todos os Must têm critério Given/When/Then.

## Abordagem (fatias verticais)
1. **Fundação de dados/validação**: deps (drizzle-orm, @nestjs/drizzle, pg, zod, @nestjs/swagger, @mastra/core, drizzle-kit), schema Drizzle `agents`, config DrizzleModule, migration, env (`DATABASE_URL`), alinhar `PORT` fallback 3002.
2. **Domínio + aplicação**: tipos/entidade Agent, erros de domínio (not found/conflict/validation), port de repositório, casos de uso (create/list/get/update/delete) com regras (trim name, unicidade, trigger shape, PATCH semântica).
3. **Interface HTTP**: controller `/agents`, DTOs/schemas Zod (create/update/params), mapeamento de erros, Swagger decorators, wiring no `AgentsModule` e `AppModule`.
4. **Testes/QA**: unit tests de validação/regras/use-cases; e2e HTTP com repositório/DB mockado via Nest Testing + supertest; rodar lint/types/build/tests.

## Arquivos previstos
- `apps/api/src/modules/agents/**` (domain/application/infrastructure/interface)
- `apps/api/src/db/schema.ts`, `apps/api/src/db/relations.ts` (se necessário)
- `apps/api/drizzle.config.ts`, `apps/api/drizzle/**` (migration)
- `apps/api/src/app.module.ts`, `apps/api/src/main.ts`
- `apps/api/package.json`, `apps/api/.env.example`
- `apps/api/src/modules/agents/**/*.spec.ts`, `apps/api/test/agents.e2e-spec.ts`
- `.specs/0001-agents-crud.md`, `.plans/0001-agents-crud-plan.md`, `.adrs/*` (se criado)

## Testes
- Unitário: validação Zod (trigger/name/instructions/unknown fields), casos de uso (conflito, not found, patch vazio/null limpa trigger).
- Integração/E2E: endpoints HTTP com mock do repositório/DB (POST/GET/PATCH/DELETE, 400/404/409/204).
- Manual: curl/httpie contra API com Postgres real (quando disponível).

## Riscos e rollback
- Risco: ambiente sem Postgres para e2e real. Mitigação: e2e com mock + migration/config prontos para DB real.
- Risco: incompatibilidade de versões Nest 12/ESM. Mitigação: usar first-party @nestjs/drizzle e padrões ESM.
- Rollback: reverter módulo `agents` e migration (drop table) / não aplicar migration.

## Critério de pronto
- [ ] R1-R11 atendidos (R12-R14 best-effort conforme spec)
- [ ] `bun run lint`, `bun run check-types`, `bun run build`, `bun run --filter=api test` passando
- [ ] Migration gerada
- [ ] Spec/plano/relatório atualizados

## Perguntas abertas
Nenhuma bloqueante. Premissas registradas na spec.
