# Plano — Chat com roteamento Jev e resposta em streaming

- **Status:** concluído (2026-12-17: R1–R21 entregues, gates verdes, ADR 0020 e docs; QA ao vivo com Jev/OpenAI e navegador pendente — roteiro em `.docs/QA.md`)
- **Slug:** chat-jev-routing
- **Spec:** `.specs/0019-chat-jev-routing.md`
- **Data:** 2026-12-17

## Contexto

Hoje o operador escolhe o agente e roda `POST /agents/:id/runs` (síncrono). A spec 0019 cria `/chat`: a mensagem vai ao Jev (`Choice` da TypeSafe) sobre os agentes elegíveis, o agente de maior probabilidade roda como um run `manual` comum e a resposta volta por SSE, só depois dos guardrails de saída.

## Objetivo

`POST /chat` autenticado devolve `route` → zero ou mais `delta` → `done`/`error` (`text/event-stream`), com erros antes do stream em JSON; `/chat` no app consome o stream; `/agents` vira a rota canônica.

## Não-objetivos

Stream de passos/tools, histórico persistido, contexto entre turnos, cancelamento no servidor, agentes cron/aprovação, mudança do endpoint síncrono ou do contrato do `Run` (spec §1 Fora do escopo, R22).

## Requisitos

R1–R22 da spec (mesmos IDs e critérios). Resumo da rastreabilidade por fatia abaixo.

## Abordagem (fatias verticais)

1. **Núcleo dos runs (agents)** — R11, R13, R14, R6:
   - `AgentLoopRequest.model?` / `RunSessionOptions.model?`: o loop usa o modelo injetado no run quando presente (senão o `REASONING_MODEL` de sempre).
   - `RunExecutor.start(..., options?: { slot?, model? })`: com `slot`, não chama `acquire` de novo e libera a vaga recebida no fim.
   - `GuardrailService.screenInput(input, context)`: só segredo/injeção (ação global), sem juiz nem `instructions`; loga só o bloqueio.
   - `AiSdkReasoningModel` (infra, `ai` + `@ai-sdk/openai`): uma chamada `streamText` por iteração, tools sem `execute`, `toolChoice` forçado, usa `text-delta` como trechos e avisa cada trecho por callback opcional; chave só do servidor, redigida em erro.
   - Testes: unitário do adaptador (modelo simulado do AI SDK, sem rede), do `screenInput`, do executor com vaga/modelo injetados.
2. **API do chat (módulo `chat`)** — R4–R15, R19:
   - `domain`: erros (`NoEligibleAgentsError`, `ChatRouterNotConfiguredError`, `ChatRouterUnavailableError`) e `eligibleAgents()`.
   - `application`: port `AgentRouter` (`choose`), caso de uso `StartChatTurnUseCase` (ordem: filtro genérico → elegíveis → chave → vaga → Jev → turno) que devolve um `ChatTurn` com `stream(emit)`; `PartsRecorder` guarda os trechos da última resposta final.
   - `infrastructure`: `TypesafeJevRouter` (`fetch` para `POST /v1/systemone`, `jev-latest`, timeout 5 s, sem retry, resposta validada com Zod; opções = nome → descrição).
   - `interface`: `ChatController` `POST /chat` (Zod estrito `{ message }` 1–10 000), mapeia erros pré-stream para JSON e escreve SSE.
   - e2e com Jev e modelo simulados.
3. **Rotas do app** — R1–R3: `/agents` canônica, `/` → `/agents` com `replaceState` preservando query; `NAV_ITEMS` com "Chat"; `/chat` sem `AppHeader`.
4. **Página `/chat`** — R14–R19: `features/chat` (cliente SSE via `apiStream` em `lib/api-client.ts`, parser de eventos validado com Zod, estado da conversa), página com "Voltar", lista rolável, form inferior, Markdown seguro, estados e `aria-live`.
5. **Registro** — R21: ADR 0020, `.docs/` (ARCHITECTURE, DESIGN, AGENTS, QA, DEVELOPMENT), `.env.example`.

## Arquivos previstos

- `apps/api/src/modules/agents/application/{agent-loop,run-session,run-executor,guardrail-service}.ts` — modelo/vaga injetados e filtro genérico.
- `apps/api/src/modules/agents/infrastructure/ai-sdk-reasoning-model.ts` — adaptador AI SDK.
- `apps/api/src/modules/agents/agents.module.ts` — provider e exports para o chat.
- `apps/api/src/modules/chat/**` — módulo novo.
- `apps/api/src/app.module.ts`, `apps/api/.env.example`.
- `apps/api/test/chat.e2e-spec.ts` — e2e.
- `apps/app/src/{app.tsx,lib/router.tsx,lib/api-client.ts,components/app-header.tsx,routes/not-found-page.tsx}`.
- `apps/app/src/features/chat/**`, `apps/app/src/routes/chat-page.tsx` (+ specs).
- `.adrs/0020-*.md`, `.docs/*.md`.

## Testes

- Unitário: adaptador AI SDK (trechos, tool calls, uso, erro sem chave), `screenInput`, executor com vaga reaproveitada, roteador Jev (corpo enviado, escolha, timeout/erro → 502, resposta inválida), parser SSE do app.
- E2E (API): 401, 400, 422 sem chamar Jev, 409, 503 sem chave, 502, 429 com `Retry-After`, SSE feliz com um `delta` por trecho e run gravado, redação, bloqueio de saída, juiz pós-`route`, vaga única no limitador, só a mensagem atual ao Jev.
- App (Testing Library): redirect `/` → `/agents`, item "Chat", página do chat (vazio, envio, estados, deltas, erro pré-stream e no stream, Enter/Shift+Enter, Voltar).
- Manual: feito contra a API real (porta 3099): 401, 400 pt-BR, 422 e 503 sem run. Sem `TYPESAFE_API_KEY` e sem Playwright neste ambiente: SSE ponta a ponta na API real e a tela no navegador ficam pendentes (roteiro em `.docs/QA.md`).

## Riscos e rollback

- Risco: alterar `RunExecutor`/`AgentLoop` quebrar runs existentes. Mitigação: parâmetros opcionais; suíte completa da API.
- Risco: proxy bufferizar SSE. Mitigação: `X-Accel-Buffering: no`, `Cache-Control: no-cache`, `flushHeaders`.
- Rollback: reverter o commit; sem migration.

## Critério de pronto

- [x] R1–R21 atendidos (R22 Won't)
- [x] Gates: lint 0/0, check-types, build, API 819 unit + 263 e2e, app 293
- [x] ADR 0020 e `.docs/` atualizados
- [x] Commit+push

## Perguntas abertas

| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Item do cabeçalho "Chat" ou "Conversar"? (default: "Chat") | Copy | Não | Produto |
| Há `TYPESAFE_API_KEY` para QA ao vivo? | QA ao vivo | Não | Usuário |
