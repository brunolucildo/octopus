# 0022 — Telemetria dos runs por WebSocket (`ws`) e cena 3D com Three.js

- **Status:** aceito
- **Data:** 2026-12-17

## Contexto

A spec 0018 pede a cena `/visualization` com o estado de cada agente ao vivo, para runs de qualquer origem (manual, encadeado, GitHub, chat). Até aqui o app só sabia de um run quando o `POST` respondia; runs em background (encadeados, GitHub) e a pausa na aprovação não avisavam a tela. Era preciso decidir: (1) como o servidor publica o ciclo do run, (2) por qual transporte o app recebe, autenticado pela sessão em cookie, e (3) com que biblioteca desenhar a cena.

## Decisão

1. **Publicação:** o `RunExecutor` (único ponto que grava runs) publica eventos no port `RUN_TELEMETRY`, implementado pelo `RunTelemetryHub` em memória. Eventos: `run.started` (também na retomada aprovada), `run.step` (a cada decisão do modelo), `run.awaiting_approval`, `run.completed`, `run.failed` (inclui encadeado barrado/ignorado e órfão interrompido). Envelope `{ agentId, type, occurredAt, runId, payload }`; o payload leva só ids, contagens, duração, motivo de parada e o texto do passo já redigido e cortado (`reasoningOf` sobre o `thought` gravado). Nunca entrada, saída, erro nem entrada de tool. Publicar nunca lança nem muda o desfecho do run. O hub também lembra o run vivo de cada agente, que entra no estado base.
2. **Estado base:** `GET /agents/visualization-state` (privado pelo guard global) junta o cadastro, o último run gravado de cada agente (`DISTINCT ON` no índice `(agent_id, started_at desc)` e último passo) e os runs vivos do hub. O app chama na carga e a cada (re)conexão do WebSocket.
3. **Transporte:** WebSocket com os pacotes oficiais `@nestjs/websockets` + `@nestjs/platform-ws` (`WsAdapter`, biblioteca `ws`) na mesma porta da API, em `/agents/telemetry`, só servidor → cliente. Na conexão, o gateway confere o `Origin` (lista do CORS ou mesmo host; o navegador não aplica CORS a WebSocket) e a sessão do cookie pelo mesmo `SessionAuthenticator` do HTTP; sem sessão fecha com `4401`, origem estranha com `4403`. A sessão é conferida de novo a cada 60 s. Uma conexão por aba recebe os eventos de todos os agentes e o app filtra pelo `agentId`.
4. **Cena:** `three` (+ `OrbitControls` dos exemplos) num chunk carregado sob demanda (`React.lazy`). Controlador imperativo (`AgentsSceneController`) com cúpula, braços (tubos) e nós; cores lidas das variáveis CSS do tema na hora; rótulos são botões HTML posicionados sobre o canvas a cada quadro (teclado e leitor de tela não dependem do canvas). Sem WebGL, a mesma lista em texto.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| SSE (`text/event-stream`), como o chat | Já usado no app; HTTP simples | A spec pede WebSocket; uma conexão longa por aba em HTTP/1.1 conta no limite de 6 do navegador | O owner escolheu WebSocket na spec; Nest tem pacote oficial |
| Socket.IO (`@nestjs/platform-socket.io`) | Reconexão e salas prontas | Protocolo próprio, cliente extra no app (~40 kB), salas não são necessárias | `ws` puro basta: o app filtra por `agentId` e já tem backoff próprio |
| `ws` direto no evento `upgrade`, sem Nest | Uma dependência a menos | Fora do ciclo de vida do Nest; o `apps/api/AGENTS.md` pede os pacotes oficiais primeiro | O gateway reaproveita DI, logs e o encerramento do app |
| Polling de `GET /agents/visualization-state` | Sem transporte novo | Atraso, carga no Postgres proporcional às abas abertas | Não atende "tempo real" (R6/R10) |
| `@react-three/fiber` + drei | Declarativo em JSX | Mais duas dependências e um reconciliador; a cena tem poucos objetos | Um controlador imperativo pequeno é suficiente e mais fácil de testar isolado |
| Canvas 2D/SVG "falso 3D" | Sem dependência | Não atende a spec (cena 3D com câmera) | — |

## Consequências

- Positivas: a cena e qualquer tela futura passam a saber do ciclo do run sem refresh; um único ponto de publicação (o executor) cobre todas as origens; o Three.js não pesa nas outras páginas (chunk próprio de ~576 kB, ~143 kB gzip).
- Negativas: o hub é **em memória**: com mais de uma instância da API, cada uma só vê os próprios runs (precisaria de Redis pub/sub); o estado "vivo" se perde se a API reiniciar (o estado base volta a ser só o gravado). O cliente recebe eventos de todos os agentes (não há dono de agente no domínio hoje).
- Impacto: dependências novas `@nestjs/websockets`, `@nestjs/platform-ws` e `ws` (+ `@types/ws`) na API e `three` (+ `@types/three`) no app; `configureApp` liga o `WsAdapter`; e2e que montam a aplicação sem `configureApp` chamam `useTestWebSockets` (`test/support/websocket.ts`). Testes do executor podem omitir a telemetria (parâmetro opcional; padrão não publica).
