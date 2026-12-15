# Plano — Loop dos agentes com objetivo, estado e transições

- **Status:** concluído (pendências: migration em Postgres real e run real na OpenAI)
- **Slug:** `agent-loop-estado-objetivo`
- **Spec:** `.specs/0008-agent-loop-estado-objetivo.md`
- **Data:** 2026-12-10

## Contexto

O `RunAgentUseCase` chama o port `AgentRunner`, que faz uma única `mastraAgent.generate(...)`; o laço de tools roda dentro da Mastra e não deixa rastro. O `Run` só tem `completed`/`failed`.

## Objetivo

O loop (Perceber → Raciocinar → Agir → Observar → Iterar) passa a ser do nosso código, com objetivo, estado atual, transições, critérios de parada e passos persistidos. A Mastra vira adaptador de **uma** chamada de modelo por iteração.

## Não-objetivos

UI dos passos, streaming, estado `running` persistido, objetivo no cadastro do agente, tools novas, mudança em `origin`, paralelismo de tools (ver spec §1).

## Verificação do D1 (feita em 2026-12-10, script descartável removido)

Com um modelo falso (`doGenerate`) na `@mastra/core` 1.88.0:

- tool **sem** `execute` + `maxSteps: 1` → `finishReason: "tool-calls"`, `result.toolCalls[i].payload = { toolCallId, toolName, args }`, `toolResults: []`, **1** chamada ao modelo, tool não executada;
- histórico com `assistant: tool-call` e `tool: tool-result` é aceito e a 2ª chamada devolve o texto final;
- tool **com** `execute` + `maxSteps: 1` executa a tool (por isso o adaptador cria as tools sem `execute`).

## Fatias verticais

1. **Domínio:** tipos do loop, tabela de transições, `RunTrace` (estado + passos + parada), constantes e erros. Testes puros.
2. **Aplicação:** port `ReasoningModel` (substitui `AgentRunner`), `AgentLoop` e `RunAgentUseCase` delegando ao loop (timeout global, abort, log de transição). Testes com modelo e tools falsos.
3. **Adaptador Mastra:** `MastraReasoningModel` (uma chamada, tools sem `execute`, `redactSecrets`). Teste com modelo de linguagem falso.
4. **Persistência:** colunas `goal`/`iterations`/`stop_reason`, tabela `agent_run_steps`, migration com backfill, repositório transacional.
5. **HTTP:** campos novos no `Run`, `GET /agents/:id/runs/:runId`, Swagger, e2e.
6. **Docs e ADR 0006.**

## Arquivos previstos

- `apps/api/src/modules/agents/domain/{run.ts,errors.ts,agent-loop-state.ts,run-trace.ts}` (+ specs)
- `apps/api/src/modules/agents/application/ports/{reasoning-model.ts,runs.repository.ts}` (remove `agent-runner.ts`)
- `apps/api/src/modules/agents/application/{agent-loop.ts,use-cases/run-agent.use-case.ts,use-cases/get-agent-run.use-case.ts}` (+ specs)
- `apps/api/src/modules/agents/infrastructure/{mastra-reasoning-model.ts,drizzle-runs.repository.ts}` (remove `mastra-agent-runner.ts`)
- `apps/api/src/db/schema.ts`, `apps/api/drizzle/<nova migration>`
- `apps/api/src/modules/agents/interface/http/{agent-runs.controller.ts,agent.schemas.ts}`, `agents.module.ts`
- `apps/api/test/agent-runs.e2e-spec.ts`
- `.docs/*`, `.adrs/0006-loop-do-agente-fora-da-mastra.md`

## Testes

- Unitário: máquina de estados, `RunTrace`, `AgentLoop`, `RunAgentUseCase`, adaptador.
- E2E (HTTP + repositório em memória): R5–R13, R16.
- Manual: não há Postgres nem `OPENAI_API_KEY` neste ambiente (migration e run real ficam como pendência).

## Riscos e rollback

- Migration com backfill não validada em Postgres real; reverter com nova migration que remove as colunas e a tabela.
- Mudança de interface do port quebra mocks antigos: testes atualizados no mesmo corte.

## Critério de pronto

- [x] lint, check-types, build, testes unitários e e2e da API passam; testes do app passam (1 intermitente fora do escopo)
- [x] spec e plano atualizados; ADR 0006 criado; `.docs` atualizados
- [ ] migration `add-run-loop` aplicada em Postgres real e run real na OpenAI (não verificáveis aqui)

## Perguntas abertas

| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Ordem 0008 → 0007 | decidida (0008 primeiro) | Não | Usuário |
