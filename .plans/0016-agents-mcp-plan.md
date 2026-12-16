# Plano — MCP da plataforma: listar, criar e atualizar agentes

- **Status:** concluído
- **Slug:** `agents-mcp`
- **Spec:** `.specs/0016-agents-mcp.md`
- **Data:** 2026-12-16

## Contexto

Os agentes só são geridos pela API REST e pelo app. A spec 0016 expõe `list_agents`, `create_agent` e `update_agent` como tools MCP por Streamable HTTP, sem autenticação, atrás de `MCP_ENABLED` (padrão `false`). O `AuthGuard` global nega por padrão; o endpoint do pacote é um controller `@All()` em `/mcp` e aceita `decorators: [Public()]`.

## Objetivo

Com `MCP_ENABLED=true`, um cliente MCP sem cookie vê 3 tools e as usa com as mesmas regras da API REST; com a flag desligada, `POST /mcp` responde `404`.

## Não-objetivos

Autenticação do MCP, `get_agent`/`delete_agent`, runs, resources/prompts, stdio, mudanças no app web e nas regras ou endpoints REST (ver spec §1).

## Requisitos

R1 a R15 da spec (`.specs/0016-agents-mcp.md` §4). Critérios de aceite lá.

## Fatos verificados no pacote (`@nestjs/mcp@1.0.0`, `@modelcontextprotocol/server@2.5.0`)

- Peer `@nestjs/core ^12` (instalado: 12.6.3). Peer `@modelcontextprotocol/client` só é usado por `@nestjs/mcp/testing`; **não** será instalado (os e2e falam JSON-RPC por supertest, porque o helper em memória não executa os guards do endpoint, justamente o que R2 e R11 precisam provar).
- Endpoint: controller com `@All()` em `path` (padrão `mcp`); `decorators` aceita `[Public()]`; GET e DELETE são respondidos 405 pelo SDK.
- Entrada inválida (falha do `inputSchema`) já vira resultado com `isError: true` (a premissa de R7/R8 vale sem validar dentro da tool).
- Exceção que **não** é `HttpException` vira `Internal server error` (inglês): o mapeamento de erros de domínio para `HttpException` com mensagem pt-BR é nosso (inclusive para erro inesperado).
- Origem: o pacote tem `allowedOrigins` (padrão localhost) além do `Origin` do `AuthGuard` global; ambos valem.

## Abordagem (fatias verticais)

1. **Configuração** — `modules/mcp/domain/mcp-config.ts`: `loadMcpConfig(env)` (`MCP_ENABLED` `true|false`, padrão `false`; inválido lança `McpConfigError` citando a variável). Unitário.
2. **Reuso sem duplicar** — extrair `toAgentResponse` do `AgentsController` para `interface/http/agent.response.ts` e exportar o formato dos campos de `updateAgentSchema` (`updateAgentShape`) de `agent.schemas.ts`; REST inalterado, coberto pelos testes existentes. `AgentsModule` passa a exportar os 3 casos de uso.
3. **Tools** — `modules/mcp/interface/mcp/agents-mcp.tools.ts` (3 métodos `@Tool`) + `map-mcp-error.ts` (domínio → `BadRequest/Conflict/NotFound/InternalServerError` com mensagem pt-BR; erro inesperado registrado no log sem conteúdo) + log estruturado por chamada (`tool`, `outcome`, `agentId`, `durationMs`). `update_agent` = `z.strictObject({ id, ...updateAgentShape })` com ao menos um campo além do `id`. Resultado: `CallToolResult` com texto JSON e `structuredContent` (`{ agents }` / `{ agent }`). Unitários com casos de uso falsos.
4. **Módulo e fiação** — `AgentsMcpModule.forRoot()` (lê o ambiente na montagem; desligado devolve módulo vazio; ligado importa `AgentsModule` e `McpModule.forRoot({ include, decorators: [Public()] })`, registra as tools e o aviso de subida "sem autenticação"). `AppModule` importa `AgentsMcpModule.forRoot()`.
5. **E2E** — `test/mcp.e2e-spec.ts` (flag ligada, JSON-RPC por supertest, repositório em memória): `initialize`, `tools/list`, as três tools, erros, ausência de conteúdo nos logs, flag desligada → `404`. Extrair o descobridor de rotas do `auth-matrix` para `test/support/routes.ts` (tratando `RequestMethod.ALL`) e criar `test/mcp-auth-matrix.e2e-spec.ts` com a lista pública ampliada.
6. **Docs e decisão** — ADR 0018, `ARCHITECTURE.md` (estado atual, variável, §2.2.8), `BUSINESS.md` §9, `DEVELOPMENT.md` §4 (exceção à regra de rota privada) e §9 (dependência), `.docs/AGENTS.md`, `apps/api/.env.example`, status da spec e baseline do `QA.md`.

## Arquivos previstos

- `apps/api/package.json`, `bun.lock` — `@nestjs/mcp`, `@modelcontextprotocol/server`.
- `apps/api/src/modules/mcp/**` — config, tools, mapeamento de erros, módulo (novos).
- `apps/api/src/modules/agents/interface/http/agent.response.ts` (novo), `agents.controller.ts`, `agent.schemas.ts`, `agents.module.ts` — extração e exports sem mudar comportamento.
- `apps/api/src/app.module.ts` — import do módulo MCP.
- `apps/api/test/mcp.e2e-spec.ts`, `test/mcp-auth-matrix.e2e-spec.ts`, `test/support/routes.ts`, `test/auth-matrix.e2e-spec.ts` — testes.
- `.adrs/0018-*.md`, `.docs/*`, `apps/api/.env.example`, `.specs/0016-agents-mcp.md`.

## Testes

- Unitário: `loadMcpConfig`; mapeamento de erros; as 3 tools (sucesso, validação, conflito, não encontrado, inesperado, log sem conteúdo).
- Integração/E2E: ver fatia 5; inclui R1 (`404`), R2 (sem cookie), R3 (`tools/list`), R4 a R10, R11 (matriz nos dois estados) e R12.
- Manual: API com `MCP_ENABLED=true` e Postgres + cliente MCP em `http://localhost:3002/mcp` (não executável neste ambiente sem Postgres; registrar como não verificado se for o caso).

## Riscos e rollback

- Risco: pacote novo (1.0.0, pouco tempo de mercado). Rollback: remover a linha de `imports` do `AppModule` e as duas dependências; nada mais depende do módulo.
- Risco: endpoint sem autenticação (aceito na spec §9). Mitigação: padrão desligado, aviso no log, matriz nos dois estados.

## Critério de pronto

- [x] R1 a R15 atendidos e testados.
- [x] `bun run lint`, `bun run check-types`, `bun run build`, testes da API (unitários 769 e e2e 236) passam.
- [x] ADR 0018 e docs atualizados.
- [x] REST `/agents` inalterado (testes existentes verdes).

## Perguntas abertas

| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Autenticação do MCP | Spec futura | Não | Produto/engenharia |
| Descoberta dos ids de `allowedTools` | Resolvido: a descrição da tool é estática (decorator), então a mensagem de erro de tool desconhecida lista os ids do catálogo | Não | Produto/engenharia |
