# Plano — Visualização 3D de agentes

- **Spec:** `.specs/0018-agents-3d-visualization.md`
- **Status:** concluído
- **Branch:** `feat/agents-3d-visualization` (a partir de `main` com a spec 0020)

## Contexto

Os agentes só aparecem em lista e o estado de um run só é visto depois que ele termina (o `POST` é síncrono e runs em background não avisam a UI). A spec 0018 pede uma cena 3D com o estado de cada agente em tempo real, no conceito "Núcleo e braços" da spec 0020.

## Objetivo

Rota `/visualization` com a cena (Three.js), estado base por endpoint read-only, telemetria por WebSocket autenticado com eventos por `agentId`, painel read-only e deep-link `/agents?agentId=`.

## Não-objetivos

Ações de escrita na cena (executar, aprovar, editar), streaming token a token, replay, CRUD em tempo real, VR/AR, Fullscreen API.

## Requisitos

R1–R18 (Must/Should) da spec; R19 (Could) fica por recarga; R20 é Won't.

## Abordagem (fatias verticais)

1. **Telemetria na API (R9–R12):** `domain/visualization.ts` (tipos do envelope, estados, `reasoningOf(step)` com o texto já redigido e cortado do passo). Port `RUN_TELEMETRY` + `RunTelemetryHub` (assinantes em memória, nunca lança; guarda os runs vivos por agente). `RunExecutor` publica `run.started` (também ao retomar aprovado), `run.step` (transição que sai de `reasoning`), `run.awaiting_approval`, `run.completed` e `run.failed` (inclui encadeado barrado/ignorado e órfão interrompido). Todas as origens passam pelo executor.
2. **Estado base (R2, R3, R6, R7):** port `LATEST_RUNS_READER` (`DrizzleRunsRepository` com `DISTINCT ON` por agente e último passo) e `GetVisualizationStateUseCase`; controller `GET /agents/visualization-state`, registrado antes do `AgentsController` para não cair em `/agents/:id` (mudou do rascunho `/visualization/state`: mantém o contrato da spec). Runs vivos do hub sobrepõem o estado gravado.
3. **WebSocket (R8, R9):** `@nestjs/websockets` + `@nestjs/platform-ws` (`WsAdapter` em `configureApp`), gateway em `/agents/telemetry`: confere a origem (lista do CORS ou mesmo host) e a sessão do cookie na conexão (fecha com `4401` sem sessão), revalida a sessão a cada 60 s e repassa os eventos do hub em JSON.
4. **App — dados (R2, R6, R7, R16):** `features/visualization/` com schema Zod do estado e do envelope, reducer puro dos eventos, cliente WS com backoff exponencial (1 s → 30 s), status `connecting|connected|reconnecting|unauthorized` e recarga do estado base a cada reconexão.
5. **App — página e cena (R1, R4, R5, R13, R15, R17, R18):** item "3D" (`aria-label="Visualização 3D"`) no `AppHeader`; `/visualization` com o cabeçalho padrão (decisão do owner na spec 0020: cabeçalho igual em todas as páginas) e a cena ocupando o resto da janela. Cena Three.js (cúpula, núcleo, braços em tubo e nós por agente, cores lidas dos tokens CSS, rotação lenta desligada com movimento reduzido); rótulos são botões reais posicionados sobre o canvas (nome, estado em texto, reasoning). Sem WebGL: aviso e a mesma lista em texto. Painel `Sheet` read-only com "Abrir detalhes do agente".
6. **Deep-link (R14):** `/agents?agentId=<id>` abre o detalhe ao carregar a lista; agente inexistente gera aviso não bloqueante; a query sai da URL depois.
7. **Docs + QA:** ADR (WebSocket e Three.js), `ARCHITECTURE.md`, `DESIGN.md`, `DESIGN_SYSTEM.md`, `QA.md`, `AGENTS.md`; gates e navegador.

## Arquivos previstos

API: `src/modules/agents/domain/visualization.ts`, `application/ports/{run-telemetry,latest-runs-reader}.ts`, `application/run-telemetry-hub.ts`, `application/run-executor.ts`, `application/use-cases/get-visualization-state.use-case.ts`, `infrastructure/drizzle-runs.repository.ts`, `interface/http/visualization.controller.ts`, `interface/ws/telemetry.gateway.ts`, `agents.module.ts`, `app.config.ts`, `test/support/in-memory-runs.repository.ts`, `test/visualization.e2e-spec.ts`, `package.json`.
App: `src/features/visualization/*`, `src/routes/visualization-page.tsx`, `src/app.tsx`, `src/components/app-header.tsx`, `src/routes/agents-page.tsx`, `package.json`.

## Testes

- API unitários: `RunTelemetryHub`, eventos do `RunExecutor` (início, passo, pausa, retomada, fim, encadeado barrado), `reasoningOf`, `GetVisualizationStateUseCase` (inativo, ocioso, vivo, último run).
- API e2e: `GET /visualization/state` (401 sem sessão, forma da resposta, sem segredo), WebSocket (recusa sem sessão, origem estranha, recebe evento com envelope de um run real).
- App: reducer, cliente WS (reconexão, recarga, 4401), página (carregando, vazio, erro + tentar de novo, fallback sem WebGL, painel e foco, eventos por `agentId`), deep-link.

## Riscos e rollback

Sessão revogada com o socket aberto (revalidação a cada 60 s); muitos agentes (layout em espiral, v1 ~50); WebGL ausente (fallback). Rollback: reverter o commit; não há migration.

## Critério de pronto

Acceptance Criteria da spec, gates verdes (lint, tipos, build, testes da API e do app), QA no navegador, docs e ADR, commit e push.

## Perguntas abertas

Nenhuma bloqueante. Premissas: endpoint em `/agents/visualization-state`; entrada pelo item "3D" do menu; a cena mantém o cabeçalho padrão.

## Resultado

- Implementado conforme as fatias 1–7. Ajustes no caminho: rótulos compactos abaixo de 640 px (raciocínio só no painel e para leitor de tela) e enquadramento da câmera pela largura da tela, depois da conferência no navegador em 375 px; `useTestWebSockets` nos e2e que não usam `configureApp`.
- Gates: lint 0 avisos, tipos e build ok; API 835 unitários + 268 e2e; app 383 testes. Conferido no navegador com API simulada (Playwright, WebGL por SwiftShader) em 1280 e 375 px.
