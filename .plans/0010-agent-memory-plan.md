# Plano — Memória dos agentes (hard e soft)

- **Status:** concluído (migration verificada em Postgres real; pendências: run real na OpenAI e commit/push, pois o diretório não é um repositório git)
- **Slug:** `agent-memory`
- **Spec:** `.specs/0010-agent-memory.md`
- **Data:** 2026-12-14

## Contexto

Cada run começa do zero: o `AgentLoop` só acumula `messages` do run e as descarta. O agente não lembra de runs anteriores e não tem um lugar estável para guardar achados dentro do run.

## Objetivo

Memória **hard** (Postgres, por agente, escrita por `remember`/`forget`, injetada automaticamente por recência) e memória **soft** (bloco de notas do run em RAM, escrita por `note`), mais API de leitura e remoção das memórias hard.

## Não-objetivos

Busca semântica, memória compartilhada, extração/sumarização automática, criar/editar memória pela API, tela no app, notas persistidas ou herdadas na cadeia (spec §1).

## Decisões de desenho (além da spec)

- **Injeção sem mudar o port `ReasoningModel`:** o `AgentLoop` monta, a cada iteração, `[objetivo, bloco de memória?, bloco de notas?, ...histórico]` como mensagens `user`. A primeira mensagem continua sendo o objetivo; o adaptador Mastra não muda.
- **Retrato da memória hard:** o `RunAgentUseCase` lê as memórias antes de `runWithTimeout`, seleciona as que cabem (prefixo por recência, para na primeira que não cabe) e entrega ao loop (`memories`), que não acessa o banco.
- **Contexto de tool:** `AgentToolContext` ganha `agentId`, `runId` e `notes` (`RunNotes`, estado do run). As tools atuais só usam `signal` e seguem compatíveis.
- **`StaticToolRegistry` com DI:** recebe `MEMORIES_REPOSITORY` por construtor (D3).
- **`source_run_id` sem FK** (D2): a memória é gravada durante o run, que só é gravado ao final.
- **Log** `agent.memory.injected` só quando há memória injetada; `agent.memory.written` nas tools, com `Logger` do Nest, sem conteúdo.
- **Limite de memórias:** `findByKey` + `count` antes do `upsert` (corrida tolerada, spec §9).

## Requisitos

R1–R22 da spec.

## Fatias verticais

1. **Domínio** (`memory.ts`): constantes, `Memory`, `RunNotes`, seleção e formatação dos blocos, erro `MemoryNotFoundError`. Testes puros.
2. **Tools** `remember`, `forget`, `note` + contexto de tool + `MemoriesRepository` (port) e repositório em memória para testes. Testes das tools.
3. **Loop e use case:** blocos por iteração, `runId`/`memories` no `AgentLoop`, leitura antes do timeout, logs. Testes do loop e do use case.
4. **Persistência e API:** tabela `agent_memories`, migration, `DrizzleMemoriesRepository`, três casos de uso, controller, `memoryId`, registro no módulo e no catálogo. E2E.
5. **Docs e ADR 0007.**

## Arquivos previstos

- `apps/api/src/modules/agents/domain/{memory.ts,errors.ts}` (+ spec)
- `apps/api/src/modules/agents/application/ports/{memories.repository.ts,agent-tool.ts}`
- `apps/api/src/modules/agents/application/{agent-loop.ts,use-cases/run-agent.use-case.ts,use-cases/{list-agent-memories,delete-agent-memory,clear-agent-memories}.use-case.ts}`
- `apps/api/src/modules/agents/infrastructure/{drizzle-memories.repository.ts,tools/{remember,forget,note}.tool.ts,tools/static-tool-registry.ts}`
- `apps/api/src/modules/agents/interface/http/{agent-memories.controller.ts,agent.schemas.ts}`, `agents.module.ts`
- `apps/api/src/db/schema.ts`, `apps/api/drizzle/<nova migration>`
- `apps/api/test/{support/in-memory-memories.repository.ts,agent-memories.e2e-spec.ts,agent-runs.e2e-spec.ts}`; specs de loop/use case ajustados no setup
- `.docs/*`, `.adrs/0007-memoria-dos-agentes.md`

## Testes

- Unitário: domínio, tools, `AgentLoop`, `RunAgentUseCase`.
- E2E (HTTP + repositórios em memória): R10, R13–R15, falha de leitura (`500`).
- Manual: sem Postgres nem `OPENAI_API_KEY` neste ambiente (migration e run real ficam pendentes).

## Riscos e rollback

- Migration não validada em Postgres real; reverter com nova migration que remove `agent_memories`.
- Injeção de prompt persistente via memória: rótulo "dado, não instrução", limites e remoção pela API (ADR 0007).

## Critério de pronto

- [ ] Gates `lint`, `check-types`, `build`, testes da API (unit e e2e) executados e verdes (ou falhas pré-existentes registradas).
- [ ] Spec e plano com status atualizado; `.docs` e ADR 0007 criados.
- [ ] Pendências declaradas: Postgres real, OpenAI real, commit/push (sem git).

## Perguntas abertas

| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Q1–Q3 da spec | Reprodutibilidade, retenção e tela | Não | Usuário/produto |
