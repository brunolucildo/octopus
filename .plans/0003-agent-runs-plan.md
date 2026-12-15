# Plano — Executar agentes (RUN) e histórico de runs

- **Status:** implementada; pendentes: migrations em Postgres real e execução real na OpenAI
- **Slug:** `agent-runs`
- **Spec:** `.specs/0003-agent-runs.md`
- **Data:** 2026-12-09

## Contexto
O CRUD de agentes existe (specs 0001/0002) com `model` e `temperature`, mas não há execução. O `@mastra/core ^1.88` já está instalado na API.

## Objetivo
`POST /agents/:id/runs` (síncrono) e `GET /agents/:id/runs`, persistindo o histórico em Postgres, e no app um card "Rodar agente" + lista "Runs" no detalhe do agente.

## Não-objetivos
Streaming, chat com memória, tools, webhook/cron real, cancelamento, outros provedores, custo/tokens, paginação, auth.

## Decisões e premissas
- Provedor só OpenAI; `model` do agente vira `openai/<model>` para o roteador do Mastra; chave em `OPENAI_API_KEY`. Agente `inactive` => `409`.
- Execução atrás de um port (`AGENT_RUNNER`); os testes usam um executor simulado, sem rede.
- Falha de execução (provedor, 60 s, chave ausente) devolve `201` com run `failed`; mensagens redigem segredos (`sk-...`).
- Run só é gravado ao terminar. `agent_runs` com FK `ON DELETE CASCADE` e constraint de coerência status/saída/erro.
- ADR: `.adrs/0003-execucao-de-agentes-runs.md`.

## Abordagem (fatias verticais)
1. **Domínio e dados:** `Run`, erros, ports, tabela `agent_runs` + migration. _(R2, R8)_
2. **Executar:** `RunAgentUseCase` (valida status, mede, timeout 60 s, classifica falhas) + adapter Mastra. _(R1, R4, R5, R7)_
3. **Listar + HTTP:** `ListAgentRunsUseCase`, controller `agents/:id/runs`, Zod, Swagger, `.env.example`. _(R3, R6)_
4. **Testes da API:** unitários dos casos de uso e do schema; e2e com executor simulado.
5. **App:** `features/runs` (tipos, api, hooks), `RunAgentCard` e `RunsList` no detalhe; estados e acessibilidade. _(R9–R13)_
6. **Docs/ADR/gates.** _(R14)_

## Arquivos / áreas afetadas
- `apps/api/src/modules/agents/{domain,application,infrastructure,interface}/**` (runs), `apps/api/src/db/schema.ts`, `apps/api/drizzle/**`, `apps/api/.env.example`, `apps/api/test/**`
- `apps/app/src/features/runs/**`, `apps/app/src/features/agents/components/agent-detail-sheet.tsx`, `apps/app/src/routes/agents-page.spec.tsx`
- `.docs/*`, `.specs/0003-agent-runs.md`, `.adrs/0003-*.md`

## Testes
- Unitário: validação do input, casos de uso (inativo, falha, timeout, chave ausente, sucesso), redação de segredos.
- E2E HTTP (executor e repositórios em memória): 201 completed/failed, 400, 404, 409, ordem da lista.
- App: página com `fetch` falso (rodar, histórico, falha, inativo, vazio, erro).
- Manual: browser 375/768/1280, teclado; execução real só com `OPENAI_API_KEY` (senão, pendência declarada).

## Riscos e rollback
Custo/duplo envio (botão desabilitado), requisição longa (60 s), dado sensível sem retenção, sem auth. Rollback: reverter módulo de runs e a migration (`drop table agent_runs`).

## Critério de pronto
- [x] R1–R14, R16 e R17 atendidos (R1 só com executor simulado)
- [x] lint, check-types, build e testes passando (app 67, API 36 unitários + 40 e2e)
- [ ] Migration aplicada num Postgres real
- [x] Verificação manual no browser contra um mock da API (375 e desktop); execução real com a OpenAI **pendente** (sem chave)

## Reconciliação (2026-12-09)

- Incluído o prompt padrão do cron (`defaultPrompt`, R16/R17) a pedido do usuário: coluna `default_prompt`, obrigatório com trigger cron, `input` do RUN opcional (recusado em cron, obrigatório sem cron), card do app sem campo de pergunta para cron.
