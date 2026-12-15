# Plano — Fluxo multi-agentes com GitHub

- **Status:** concluído (gates verdes; ponta a ponta real não verificado)
- **Slug:** github-multi-agent-flow
- **Spec:** `.specs/0015-github-multi-agent-flow.md`
- **Data:** 2026-12-15

## Contexto

Agentes da plataforma (OpenAI via Mastra) só rodam por ação manual ou encadeados. A spec liga o GitHub a eles: tools do `gh`, um receptor de webhook assinado e um trigger `github` que dispara a triagem de issues e a code review de PRs. A main já traz a spec 0014 (autenticação por padrão, guardrails, `RunLimits`/`RunLimiter`): o plano parte dela.

## Objetivo

Issue criada → comentário de triagem; PR aberto → review com comentários inline e veredito calculado pela regra do projeto; agente da plataforma consegue criar issue.

## Não-objetivos

Agente que implementa issue/abre PR, re-review por push, labels, merge, outros repositórios, Cursor, fila/worker, migration.

## Requisitos

R1–R29 da spec. Os critérios de aceite estão na spec; este plano só os distribui por fatias.

## Decisões

- Port `GithubGateway` (application) com adaptador `GhCliGithubGateway` sobre `CommandExecutor`; as regras (veredito, fallbacks, limites, rodapé) ficam nas tools e no domínio, testáveis sem `gh`.
- `AgentTool.maxResultChars` opt-in; a observação do passo continua com 2 000 caracteres e o texto maior vai ao modelo por um mapa local do run (`modelContents`), sem mudar o tipo persistido.
- `AgentToolContext` ganha `agentName` e `depth` (rodapé de rastreio e freio de cadeia).
- Receptor dentro do módulo `agents` (controller `@Public()`, `ReceiveGithubEventUseCase` e registro de entregas em memória): usa `RunExecutor`, `RunLimiter` e o repositório de agentes, que já vivem ali; um módulo à parte exigiria exportá-los. Reconciliado na implementação.
- Teto de runs `github` em `RunLimits` (`GITHUB_MAX_CONCURRENT_RUNS`, padrão 3) aplicado no `RunLimiter` (nova espécie `github`, só vaga global).
- Sem migration: `agent_runs.origin` é `text` e `agents.trigger` é `jsonb`.

## Fatias

1. **Portas do loop:** `stdin` no `CommandExecutor`; `maxResultChars`; `agentName`/`depth` no contexto da tool; origem `github`; `RunLimiter`/`RunLimits` para `github`.
2. **Tools do `gh`:** domínio (Conventional Comments, veredito, rodapé, paginação), gateway `gh`, 4 tools, registro no catálogo.
3. **Trigger e receptor:** trigger `github` (domínio, Zod, schema do banco), assinatura, filtros, entrada do run, idempotência, teto, controller público, matriz de autenticação.
4. **App, docs, ADR e guia:** opção "GitHub" no formulário e rótulo de origem; `.env.example`, `.docs/`, ADR 0017 e guia com os payloads dos dois agentes e o webhook.

## Estratégia de testes

Unitários por fatia (executor/gateway falsos, payloads com assinatura calculada no teste); e2e do `POST /webhooks/github` e da matriz de autenticação; app com Testing Library. Nada usa rede, `gh` real ou OpenAI.

## Riscos e rollback

Mudança no loop (opt-in; testes antigos inalterados são critério); exposição pública do webhook (assinatura obrigatória); tudo reversível por commit, sem migration.

## Critério de pronto

Gates de `QA.md` passam; roteiro ponta a ponta documentado (a execução real depende de túnel, webhook e `OPENAI_API_KEY`, ver relatório).
