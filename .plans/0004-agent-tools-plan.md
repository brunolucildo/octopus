# Plano — Tools dos agentes e tool de temperatura

- **Status:** implementado (API + app); pendentes: run real na OpenAI chamando a tool e migration em Postgres real
- **Slug:** `agent-tools`
- **Spec:** `.specs/0004-agent-tools.md`
- **Data:** 2026-12-09

## Contexto
O RUN (spec 0003) não tem tools. Pedido: todo agente lista todas as tools e nós checamos quais ele pode usar; primeira tool = temperatura por latitude/longitude (Open-Meteo).

## Objetivo
Catálogo + política de acesso consultada a cada run e a tool `get_temperature` disponível ao modelo.

## Não-objetivos
Histórico de chamadas de tool, geocodificação, permissão por usuário.

## Decisões e premissas
- Decisão do usuário: a regra é uma **lista de tools permitidas no agente** (`allowedTools`, vazio = nenhuma). Foi uma `AllowAllToolAccessPolicy` provisória numa primeira entrega, já substituída.
- Sem dependência nova (`@mastra/core/tools` e `zod` já instalados). ADR: `.adrs/0004-*.md`.

## Abordagem
1. Ports `AgentTool`, `ToolRegistry`, `ToolAccessPolicy`; `AgentRunRequest.tools`; `ToolExecutionError`.
2. `GetTemperatureTool`, `StaticToolRegistry`, política de acesso (primeiro provisória, depois por agente).
3. `RunAgentUseCase` lista e filtra; `MastraAgentRunner` converte com `createTool`; registro no `AgentsModule`.
4. `allowedTools`: coluna + migration, domínio, Zod, use cases (validam contra o catálogo), `AgentAllowedToolsPolicy`, `GET /tools`.
5. App: `Checkbox`, `features/tools`, campo no formulário, item no detalhe.
6. Testes, docs, gates.

## Arquivos
- `apps/api/src/modules/agents/application/ports/{agent-tool,tool-registry,tool-access-policy,agent-runner}.ts`
- `apps/api/src/modules/agents/application/use-cases/run-agent.use-case{,.spec}.ts`
- `apps/api/src/modules/agents/infrastructure/{mastra-agent-runner.ts,tools/*}`
- `apps/api/src/modules/agents/{agents.module.ts,domain/errors.ts}`, `apps/api/test/agent-runs.e2e-spec.ts`
- `apps/api/src/db/schema.ts`, `apps/api/drizzle/*add-agent-allowed-tools*`, `.../interface/http/{agent.schemas,agents.controller,tools.controller}.ts`
- `apps/app/src/{components/ui/checkbox.tsx,features/tools/*,features/agents/{types,form}.ts,features/agents/components/{allowed-tools-field,agent-form-sheet,agent-detail-sheet}.tsx}`
- `.docs/*`, `.specs/0004-*`, `.adrs/0004-*`

## Testes
- Unitário: tool (URL, saída, validação, falhas) e use case (filtro da política).
- E2E: executor só recebe as tools do agente; `GET /tools`; CRUD de `allowedTools` (inclusive `400`).
- App: formulário (marcar/desmarcar, erro de catálogo, tool indisponível) e detalhe.
- Manual: script descartável contra o Open-Meteo real e `createTool`; formulário no navegador com `fetch` simulado.

## Riscos e rollback
- Risco: Open-Meteo indisponível (a tool devolve erro legível); modelo sem suporte a tools. Rollback: remover a tool do `StaticToolRegistry`.

## Critério de pronto
- [x] lint, check-types, testes unit/e2e e build passam.
- [x] App: lint, tipos, build e testes passam; formulário verificado no navegador.
- [ ] Run real na OpenAI chamando a tool e migration em Postgres real.

## Perguntas abertas
| Pergunta | Impacto | Bloqueante? | Quem decide |
| --- | --- | --- | --- |
| Agentes antigos ficam sem tools após a migration; marcar a tool neles é manual. Aceitável? | Comportamento dos agentes existentes | Não | Produto |
