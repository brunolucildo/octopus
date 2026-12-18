# 0020 — Chat roteado pelo Jev, adaptador AI SDK do `ReasoningModel` e resposta por SSE

- **Status:** aceito
- **Data:** 2026-12-17

## Contexto

A spec 0019 cria `/chat`: o operador escreve em linguagem natural, a plataforma escolhe o agente e a resposta aparece em partes. Decisões do usuário que restringem a solução:

- O roteamento é feito pelo **Jev** (modelo System One da TypeSafe): classificador tipado (`Choice`), não gera texto; sempre vale a opção de maior probabilidade, sem limiar.
- A resposta final é gerada **via AI SDK** e entregue em trechos, mas **só depois** dos guardrails de saída da spec 0014 (redação ou bloqueio não podem "desenviar" texto do navegador).
- O run do chat precisa ter **o mesmo contrato de `Run`** do endpoint síncrono (R13). A ADR 0006 tem o loop próprio da API, com a Mastra como adaptador de **uma** chamada de modelo por iteração.
- A mensagem vai a um serviço de terceiros: segredo e injeção precisam ser barrados **antes** do Jev; o juiz de entrada lê `instructions` do agente e só pode rodar depois da escolha.
- O limitador (`RunLimiter`, ADR 0015) é por usuário; reservar antes do Jev e de novo no executor contaria dois runs por mensagem.

## Decisão

1. **AI SDK como adaptador do port, só no chat:** `AiSdkReasoningModel` (`ai` 7 + `@ai-sdk/openai` 4, em `apps/api`) implementa o mesmo `ReasoningModel` da Mastra — uma chamada `streamText` por iteração (`isStepCount(1)`), tools sem `execute`, `toolChoice` forçado quando o loop pede — e também `StreamingReasoningModel`, que entrega cada `text-delta` a um callback. `AgentLoop`/`RunSession`/`RunExecutor.start` aceitam um `model` opcional por run; só o chat o passa. Mastra continua nos demais runs; loop, guardrails, limites e persistência são os mesmos. O adaptador do chat **não** passa pelo cache de duas camadas (ADR 0010): os trechos precisam vir do provedor.
2. **Saída bufferizada até a aprovação:** o loop aplica `checkOutput` à resposta inteira como sempre. Só com o run `completed` o chat emite os trechos: um `delta` por parte gerada quando a saída aprovada é exatamente a concatenação delas; se a redação mudou o texto, o texto aprovado inteiro num único `delta`. Bloqueio vira `error` com a regra e run `failed`/`guardrail_blocked`, sem nenhum `delta`.
3. **Entrada em duas etapas:** `GuardrailService.screenInput` (segredo e injeção com a ação global, sem juiz) roda antes do Jev e responde `422` em JSON. O `checkInput` completo (com juiz e `instructions`) continua dentro do executor, depois do `route`; o bloqueio do juiz vira `error` no stream, sem run.
4. **Uma vaga por mensagem:** o chat reserva a vaga (`RunLimiter.acquire`) antes do Jev e a entrega ao executor em `start(..., { slot })`; o executor não pede outra e a devolve ao fim. Falha do Jev devolve a vaga antes de responder.
5. **Jev por `fetch`, sem SDK:** `TypesafeJevRouter` faz **uma** pergunta `choice` a `POST https://api.typesafe.ai/v1/systemone` (`jev-latest`), estado = só a mensagem atual, opções = nome → descrição (sem descrição, o nome); timeout de 5 s, sem retry, resposta validada com Zod. Chave `TYPESAFE_API_KEY` só no servidor; ausente → `503`; falha/timeout/fora do contrato → `502`. Mesmo padrão de Pinecone e OpenAI (ADR 0008).
6. **Contrato HTTP:** `POST /chat` (privado pelo guard global) com `{ message }` estrito (1–10 000). Recusas antes do stream em JSON — `400`, `401`, `409` (sem agentes ativos, manuais e sem aprovação), `422`, `429` (`Retry-After`), `502`, `503`. Aceita, responde `text/event-stream` (`Cache-Control: no-cache`, `X-Accel-Buffering: no`) com `route` `{ agentId, agentName }` → zero ou mais `delta` `{ text }` → `done` `{ runId, status, output }` ou `error` `{ message, rule? }`. Fechar a conexão só para a escrita: o run termina e é gravado. O endpoint síncrono `POST /agents/:id/runs` não muda.
7. **App:** `/agents` vira a rota canônica; `/` redireciona com `replaceState` preservando a query. `/chat` não tem `AppHeader`: "Voltar" para `/agents`, conversa só na aba (sem contexto entre turnos) e leitura do stream por `apiStream` em `lib/api-client.ts`.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| ----------- | ---- | ------- | ----------- |
| Geração final fora do loop, só com AI SDK | Streaming token a token direto | Segundo caminho de modelo; `Run` diferente (passos, uso, guardrails) | Quebra R13 e a ADR 0006 |
| Mastra gera e o AI SDK só "embala" os trechos | Nenhuma dependência nova | Contradiz "gerada via AI SDK"; trechos artificiais | Decisão do usuário pede geração via AI SDK |
| Emitir tokens antes dos guardrails de saída | Primeiro texto mais cedo | Redação/bloqueio exigiria "desenviar" texto já exibido | Vaza conteúdo que a spec 0014 barra |
| Juiz de entrada antes do Jev (agente genérico) | Tudo em JSON antes do stream | Perde as `instructions` do agente escolhido | O juiz depende do agente |
| SDK `@typesafe-ai/sdk` | Tipos prontos | Dependência para uma única chamada HTTP | `fetch` + Zod basta e segue o padrão do repo |
| `@Sse()` do Nest | Decorator pronto | Só `GET`; recusas em JSON antes do stream ficariam difíceis | O chat precisa de `POST` com corpo e erros JSON |
| Limiar de confiança do Jev | Evitaria escolhas fracas | Contraria a decisão de produto | Sempre a maior probabilidade |

## Consequências

- **Positivas:** o run do chat é um run `manual` comum (histórico, passos, guardrails, limites); a mensagem nunca vai ao Jev com segredo ou injeção bloqueante; uma vaga por mensagem; nenhum texto sensível chega ao navegador.
- **Negativas:** o "streaming" acontece depois da resposta completa e aprovada — o primeiro `delta` chega no fim da geração, não durante; os runs do chat não usam o cache de modelo; a mensagem do usuário vai a um terceiro (TypeSafe), inclusive PII em modo `flag`.
- **Impacto:** dependências novas em `apps/api` (`ai`, `@ai-sdk/openai`); variável `TYPESAFE_API_KEY`; módulo `chat`; `AgentsModule` exporta executor, limitador, guardrails, repositório de agentes e o modelo de streaming. Proxy na frente da API precisa repassar SSE sem buffer e com timeout de leitura maior que `RUN_TIMEOUT_MS + 60 s` (R24 da spec 0014).
