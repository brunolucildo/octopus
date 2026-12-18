# 0019 — Chat com roteamento Jev e resposta em streaming

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída
- **Slug:** chat-jev-routing
- **Data:** 2026-12-17
- **Atualizado em:** 2026-12-17
- **Owner:** a definir (produto/engenharia Octopus)
- **Relacionados:** `.specs/0003-agent-runs.md`, `.specs/0008-agent-loop-estado-objetivo.md`, `.specs/0013-agent-approval-mode.md`, `.specs/0014-agent-security-hardening.md`, `.specs/0018-agents-3d-visualization.md` (escopo oposto de streaming), `.adrs/0003-execucao-de-agentes-runs.md`, `.adrs/0006-loop-do-agente-fora-da-mastra.md`, `.adrs/0009-roteamento-minimo-no-app-web.md`, `.adrs/0013-autenticacao-sessao-cookie-allowlist.md`, `.adrs/0014-guardrails-dos-agentes.md`, `.adrs/0015-limites-de-tokens-tempo-e-concorrencia.md`, `.docs/ARCHITECTURE.md`, `.docs/DESIGN.md`, `apps/app/src/app.tsx`, `apps/app/src/lib/router.tsx`, `apps/app/src/components/app-header.tsx`, `apps/api/src/modules/agents/interface/http/agent-runs.controller.ts`

## 1. Escopo

### Dentro do escopo

- Nova rota `/chat` no app (`apps/app`) com uma interface limpa: **sem `AppHeader` e sem footer globais**, corpo de mensagens na página e formulário de envio na parte inferior.
- Um botão no **topo à esquerda** para voltar à aplicação, com destino `/agents`.
- Novo item “Chat” no cabeçalho comum (`AppHeader`) das demais páginas.
- `/agents` passa a ser a rota canônica da tela de Agentes; `/` redireciona para `/agents` preservando a query string (ex.: `?agentId=` da spec 0018).
- Endpoint autenticado na API para enviar uma mensagem do chat e receber a resposta em **streaming** (`text/event-stream`), com eventos de roteamento, trechos da resposta já validados e desfecho.
- Roteamento da mensagem via **Jev** (`Choice` do TypeSafe): uma pergunta tipada sobre a lista de agentes elegíveis; o agente de maior probabilidade é sempre executado.
- Execução do agente escolhido como um run `manual` comum, com o prompt do usuário, registrando saída integral e erro, aplicando guardrails, limites e autenticação já existentes.
- **Streaming da resposta final via AI SDK** (decisão do usuário): o AI SDK entra como adaptador do port `ReasoningModel` existente, injetado somente nos runs do chat; a resposta é gerada por esse adaptador e entregue ao chat em trechos, mas somente depois de aprovada pelos guardrails de saída (decisão do usuário); nada é emitido ao navegador antes dessa validação.
- Mensagens de usuário e assistente na tela, com identificação do agente que respondeu, estados de vazio, roteando, gerando, erro e concluído.
- Regras de dados: o que é enviado ao TypeSafe, chave `TYPESAFE_API_KEY` somente no servidor e nada de segredo em resposta, log ou erro.
- Checagens de entrada em duas etapas: filtro genérico (segredo/injeção), vaga por usuário e presença da chave antes do Jev, em JSON; juiz com as `instructions` do agente depois de `route`, em `error` SSE antes do primeiro `delta`.
- Testes automatizados (API e app), atualização de `.docs/` e ADR novo para o adaptador AI SDK, a divisão das checagens de entrada e o contrato SSE.

### Fora do escopo

- Streaming de passos, `thought`, chamadas de tool ou transições do loop (isso pertence à spec 0018; aqui o streaming é da resposta final).
- Geração de texto pelo Jev: Jev é classificador (`Choice`/`Score`/`Noul`), não modelo de conversa.
- Histórico de conversa persistido no servidor, migrations ou entidade de mensagem/conversa.
- Contexto entre turnos: cada mensagem é um run independente; mensagens anteriores ficam só na tela.
- Agentes com trigger `cron` (o run ignoraria o prompt do usuário) e agentes com “Exigir aprovação” ligado (o chat não terá painel de revisão; usar a UI da spec 0013).
- Vários agentes respondendo à mesma mensagem, comparação de respostas ou menção explícita de agente pelo usuário.
- Cancelamento do run no servidor; anexos, imagens, áudio ou upload pelo chat.
- Alteração das regras de execução, loop, guardrails, limites, persistência de runs ou do endpoint síncrono `POST /agents/:id/runs`.
- Substituição da tela de detalhe do agente; o chat é um ponto de entrada adicional.
- Novo modelo de autenticação: reutilizar sessão em cookie e o guard global da spec 0014.

## 2. Contexto

Hoje o operador executa um agente específico pelo card “Rodar agente” no detalhe (`POST /agents/:id/runs`), uma requisição **síncrona** que espera o run terminar e devolve o `Run` completo (`apps/api/src/modules/agents/interface/http/agent-runs.controller.ts`). O loop é próprio da API e a Mastra é usada apenas como adaptador de uma chamada de modelo por iteração (ADR 0006); não há streaming de token, nem AI SDK instalado (`apps/api/package.json`, `apps/app/package.json`).

O app tem um roteador mínimo com `/` (Agentes) e `/rag` (`apps/app/src/app.tsx`, `apps/app/src/lib/router.tsx`), um cabeçalho comum com `Agentes` e `RAG` (`apps/app/src/components/app-header.tsx`) e `AuthGate` global (`apps/app/src/main.tsx`). O componente `apps/app/src/components/markdown.tsx` já renderiza texto do modelo com Markdown seguro (sem HTML cru, sem imagem remota). A spec 0018 colocou “streaming token a token” fora do seu escopo; esta spec faz o caminho inverso no chat.

Jev é o modelo **System One** da TypeSafe: recebe um estado e perguntas tipadas e devolve valores estruturados com probabilidades; **não gera texto** (https://docs.typesafe.ai/introduction). Para o roteamento pedido, a primitiva adequada é `Choice`, cuja resposta traz `choice`, `probabilities` e `confidence`. O cliente JavaScript/TypeScript é `@typesafe-ai/sdk` e a API HTTP é `POST https://api.typesafe.ai/v1/systemone`, autenticada por `Authorization: Bearer <chave>` (https://docs.typesafe.ai/introduction/quickstart.md). Nem o SDK da TypeSafe, nem o AI SDK (`ai`) estão presentes no repositório hoje — a inclusão é uma dependência nova a justificar em ADR.

A decisão de produto é que o chat **sempre** executa a opção de maior probabilidade devolvida pelo Jev (sem limiar de confiança), e que a resposta do agente é **gerada via AI SDK e entregue em trechos ao chat somente após os guardrails de saída da spec 0014** — segredos, PII conforme o agente, vazamento de instruções e juiz opcional. Como redação e bloqueio podem mudar ou suprimir o texto, a saída é bufferizada e validada antes do primeiro `delta`; nada sensível é enviado ao navegador para depois ser “desenviado”. O histórico da conversa vive apenas na aba do navegador e não entra no prompt do agente nem no estado enviado ao Jev.

Para preservar o contrato do `Run` (R13), o AI SDK não abre um segundo caminho de modelo: ele é um adaptador do port `ReasoningModel`, injetado só nos runs do chat, enquanto o adaptador Mastra permanece nos runs do endpoint síncrono (ADR 0006). Pelas mesmas razões, a entrada é checada em duas etapas: segredo, injeção, vaga por usuário e presença da chave rodam antes do Jev; o juiz, que lê `instructions` do agente e depende da escolha do Jev, roda depois de `route`. A vaga reservada antes do roteamento é a mesma usada pelo executor, sem segunda aquisição.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador autenticado do Octopus (sem papéis nem isolamento por dono nesta fase). |
| Decisão ou ação que muda | Em vez de abrir um agente e decidir qual rodar, o operador escreve uma pergunta em linguagem natural e a plataforma escolhe o agente por uma decisão tipada e rápida. |
| Resultado esperado       | `/chat` mostra a conversa e a resposta do agente aparecendo progressivamente, com o agente escolhido identificado e o run registrado como qualquer outro. |
| Métrica de sucesso       | Em QA manual, uma mensagem simples resulta em escolha de agente, um `delta` por trecho gerado antes do desfecho e um run `completed` correspondente; erros de roteamento, guardrail e streaming são legíveis e não geram run órfão. |

## 4. Requisitos

| ID  | Requisito | Prioridade (Must/Should/Could/Won't) | Critério de aceite       |
| --- | --------- | ------------------------------------ | ------------------------ |
| R1  | Rota `/chat` e entrada no cabeçalho | Must | Given operador autenticado em qualquer página com cabeçalho, When há o item “Chat” no menu principal, Then ele navega para `/chat` sem recarregar; Given `/chat` aberto, Then não há `AppHeader` nem footer globais, há um botão “Voltar” no topo à esquerda e o form de envio na parte inferior. |
| R2  | Rota canônica `/agents` | Must | Given a aplicação carregada em `/`, When o roteador resolve a rota, Then redireciona para `/agents` com `replaceState` preservando a query string; Given `/agents?agentId=<id>`, Then a tela de Agentes abre o detalhe como hoje; Given o cabeçalho, Then o item “Agentes” aponta para `/agents` e segue marcando a página atual com `aria-current="page"`. |
| R3  | Botão “Voltar” | Must | Given a tela `/chat`, When o operador aciona “Voltar”, Then navega para `/agents` sem recarregar a página e o foco vai para o conteúdo da tela de destino. |
| R4  | Endpoint privado | Must | Given usuário sem sessão válida, When `POST /chat`, Then `401`, nenhuma chamada ao TypeSafe e nenhum run; Given usuário autenticado, Then a requisição é processada. A rota nova não é `@Public()` e a matriz de autenticação a reconhece como privada. |
| R5  | Corpo da requisição | Must | Given `POST /chat` com `{ "message": "texto" }` (1–10 000 caracteres após `trim`), Then é aceito; Given campo ausente, vazio, não-texto, acima do limite ou campo desconhecido, Then `400` com mensagem em pt-BR, sem chamar Jev nem criar run. |
| R6  | Filtro genérico de entrada antes do Jev | Must | Given uma mensagem com segredo ou injeção que a API bloqueia, When `POST /chat`, Then responde `422` com `{ "rule": ... }` **antes** de abrir o stream, nenhum conteúdo da mensagem é enviado ao TypeSafe e nenhum run é criado; a checagem usa os detectores comuns da spec 0014 e a ação global de injeção, sem `instructions` nem juiz — esses ficam em R6A, depois do agente escolhido. |
| R6A | Juiz de entrada depois do `route` | Must | Given o agente escolhido com `guardrails.judge` ligado, When o evento `route` já foi emitido, Then o `checkInput` completo da spec 0014 roda antes do primeiro `delta`; dado bloqueio, o cliente recebe `error` com a regra, nenhum `delta` é emitido e nenhum run é criado; a vaga reservada antes do Jev é liberada. |
| R7  | Agentes elegíveis | Must | Given agentes cadastrados, When o chat monta a lista de destinos, Then entram somente os `active`, sem trigger `cron` e com `requiresApproval = false`; Given a lista vazia, Then `409` com mensagem em pt-BR (ex.: “Nenhum agente disponível para o chat.”), sem chamar Jev nem criar run. |
| R8  | Dados enviados ao Jev e chave | Must | Given uma mensagem e a lista elegível, When a chamada ao Jev é feita, Then o estado contém apenas a mensagem do usuário e as opções contêm apenas `name` e `description` dos agentes (`description` vazia → só o nome); `instructions`, histórico de mensagens, dados de run, segredos e credenciais **não** são enviados; `TYPESAFE_API_KEY` fica só no servidor e nunca aparece em resposta, log, erro ou variável `VITE_*`. |
| R9  | Decisão de roteamento | Must | Given pelo menos um agente elegível, When o Jev responde, Then é feita **uma** pergunta `Choice` com uma opção por agente e a opção de maior probabilidade (`choice`) é executada, sem limiar de confiança (decisão do usuário); Given falha, timeout ou chave ausente na chamada ao Jev, Then o erro é legível em pt-BR com status `502` (falha/timeout) ou `503` (chave `TYPESAFE_API_KEY` ausente), em JSON antes do stream, nenhum agente é escolhido, nenhum run é criado e a vaga reservada é liberada. |
| R10 | Contrato do streaming | Must | Given uma mensagem válida, When a resposta começa, Then o HTTP usa `Content-Type: text/event-stream` e o cliente recebe, nesta ordem e com significado equivalente: `route` (`{ agentId, agentName }`), **zero ou mais** `delta` (`{ text }`), **um por trecho gerado**, com trechos da resposta final **já aprovada pelos guardrails de saída (R11A)** e `done` (`{ runId, status, output }`) ou `error` (`{ message, rule? }`); zero `delta` é esperado quando o juiz de entrada (R6A) ou a saída (R11A) bloqueia; os nomes dos eventos podem mudar, os significados e campos mínimos não. |
| R11 | Streaming via AI SDK | Must | Given um adaptador falso do `ReasoningModel` que emite a resposta em várias partes, When a requisição do chat é atendida, Then a resposta final é gerada pelo adaptador AI SDK injetado só no chat e o cliente recebe **um `delta` por parte**, em ordem e antes do `done`, derivado dessa geração — não de um texto completo enviado de uma vez; os trechos só são emitidos depois da aprovação dos guardrails de saída (R11A). Não há mínimo fixo de `delta`s: uma resposta curta pode gerar um único. A correspondência um `delta` por parte vale para a saída aprovada sem redação; quando a redação (R11A) altera o texto, os `delta`s trazem o texto redigido, em ordem, e podem não corresponder 1:1 às partes geradas. |
| R11A | Guardrails de saída antes do primeiro `delta` | Must | Given a resposta gerada, When os guardrails de saída da spec 0014 (segredos, PII conforme o agente, vazamento de instruções e juiz opcional) são aplicados, Then o texto é bufferizado e validado integralmente antes de qualquer `delta`; dada a redação, os `delta` trazem o texto redigido; dado bloqueio, nenhum trecho da resposta original vai ao navegador, o cliente recebe `error` com a regra e o run fica `failed`/`guardrail_blocked` com `output = null`. |
| R12 | Run registrado por mensagem | Must | Given uma mensagem que chega a um agente e cuja saída é aprovada, When o streaming termina, Then existe exatamente **um** run com `origin: "manual"`, `startedByUserId` do operador, `input` igual à mensagem, `output` igual à concatenação dos `delta`, `status` `completed` e duração/modelo/temperatura do agente; Given falha durante a geração ou bloqueio de saída, Then o run é `failed` (com `stopReason = "guardrail_blocked"` e `output = null` no bloqueio) com `error` legível e redigido e o cliente recebe `error`. |
| R13 | Consistência com o run síncrono | Must | Given o mesmo agente e a mesma entrada, When comparado ao `POST /agents/:id/runs`, Then o run gerado pelo chat tem o mesmo contrato de `Run` (status, passos quando em modo `loop`, `stopReason`, `guardrailEvents`, uso de tokens) e as mesmas regras de guardrails e limites da spec 0014; o adaptador AI SDK substitui o de modelo apenas neste run, sem criar outro caminho de geração, e o loop, a persistência e o endpoint síncrono permanecem os mesmos (ADR 0006). |
| R14 | Erros antes do stream | Must | Given `400`, `401`, `409`, `422`, `429`, `502` ou `503`, When a requisição é recusada, Then a resposta é JSON com mensagem em pt-BR e o código correspondente (incluindo `Retry-After` no `429`), sem abrir `text/event-stream`; a checagem da vaga por usuário acontece antes do Jev e a vaga reservada é reaproveitada pelo executor, sem segunda aquisição; o juiz de entrada (R6A) não entra aqui e falha como `error` SSE; o app exibe a mensagem junto ao form e mantém o texto digitado. |
| R15 | Erro durante o stream | Must | Given falha do provedor, timeout, erro interno, reprovação do juiz de entrada (R6A) ou dos guardrails de saída depois do evento `route`, When o fluxo é interrompido, Then o cliente recebe `error` com mensagem sem stack, chave, trecho reprovado ou outro dado sensível, marca a mensagem do assistente como falha e permite reenviar; um reenvio é uma mensagem nova e, portanto, um novo run. |
| R16 | Interface do chat | Must | Given `/chat` aberto, Then o corpo de mensagens é rolável, cada mensagem identifica o remetente (“Você” ou o nome do agente que respondeu), o formulário fica na parte inferior com campo e botão “Enviar”, e o layout funciona em 375, 768 e 1280 px sem overflow horizontal, com foco visível e alvos de toque ≥ 36 px. |
| R17 | Estados de UI e acessibilidade | Must | Given a tela sem mensagens, Then há texto orientativo; Given o envio, Then há status “Escolhendo agente…” e depois “Respondendo…” inclusive enquanto a resposta é gerada e validada, antes do primeiro `delta`; Given trechos chegando, Then eles aparecem progressivamente com `aria-busy` até o desfecho; Given erro, Then mensagem clara em região `aria-live="polite"`; todo o fluxo é operável por teclado. |
| R18 | Envio por teclado e markdown | Must | Given o foco no campo, When pressiona Enter, Then envia como o botão; When pressiona Shift+Enter, Then insere quebra de linha; Given botão desabilitado com campo vazio ou durante o streaming, Then não há envio duplo; Given a resposta do assistente, Then é renderizada com o componente de Markdown seguro já existente no app. |
| R19 | Sem contexto entre turnos | Must | Given várias mensagens já trocadas na tela, When o operador envia outra, Then o corpo da requisição contém somente a mensagem atual; nenhuma mensagem anterior é enviada ao Jev nem entra no prompt do agente. |
| R20 | Testes | Must | Given mudanças nesta spec, Then há testes com Jev e adaptador de modelo simulados (sem rede) para autenticação, validação, filtro genérico antes do Jev, juiz de entrada depois de `route`, reaproveitamento da vaga (sem segunda aquisição), guardrail de saída antes do primeiro `delta`, um `delta` por trecho gerado, elegibilidade, decisão `Choice`, eventos SSE, erro no meio do stream, run gravado, redirecionamento `/agents`, botão “Voltar” e estados da UI. |
| R21 | Documentação e ADR | Must | Given a implementação concluída, Then `.docs/` (ao menos `ARCHITECTURE.md`, `DESIGN.md`, `AGENTS.md` e `QA.md`) reflete rota, endpoint, chave, contrato SSE e limitações, e existe ADR novo registrando o adaptador AI SDK do `ReasoningModel` (sem segundo caminho de modelo), a divisão das checagens de entrada e o contrato SSE em paralelo ao loop/ADR 0006. |
| R22 | Cancelamento, passos e histórico | Won't | Não implementar cancelamento de run no servidor, stream de passos/tools, histórico persistido nem contexto entre turnos nesta spec. |

## 5. Fluxos e estados

- **Caminho feliz:** operador autenticado entra em `/chat` pelo link do cabeçalho → vê o estado vazio e digita a mensagem → “Enviar” (ou Enter) → o app mostra “Escolhendo agente…” → a API valida a entrada, aplica o filtro genérico, reserva a vaga por usuário e consulta o Jev com os agentes elegíveis → emite `route` com o agente escolhido → roda o juiz de entrada do agente (R6A) e inicia o run com o adaptador AI SDK do `ReasoningModel` → gera a resposta, bufferiza e valida os guardrails de saída → emite um `delta` por trecho já aprovado → o app acrescenta o texto progressivamente → emite `done` com `runId` e a saída integral → o app marca a mensagem como concluída e libera o form para novo envio.
- **Vazio:** nenhuma mensagem na conversa → texto curto orientando a escrever a pergunta; nenhum agente elegível → `409` com mensagem clara, sem chamada ao Jev e sem run.
- **Carregando:** entre o envio e o `route`, status “Escolhendo agente…”; após o `route` e até o `done` — inclusive durante a geração e a validação da saída, antes do primeiro `delta` — status “Respondendo…” com `aria-busy` na mensagem em construção; o botão “Enviar” fica desabilitado e o campo continua editável, mas sem permitir envio duplo.
- **Erro antes do stream:** `400`/`401`/`409`/`422`/`429`/`502`/`503` volta como JSON; o app mostra a mensagem da API (incluindo espera do `Retry-After` no `429`) ao lado do form e mantém o texto digitado. Para `400`/`401`/`409`/`422`/`429`, nada é enviado ao Jev nem gravado e a vaga, se reservada, é liberada; para `502`/`503`, a chamada ao Jev falhou e também não há run. Falha do juiz depois de `route` segue o fluxo de erro durante o stream (R6A).
- **Erro durante o stream:** reprovação do juiz de entrada (R6A), falha do provedor, timeout, erro interno ou reprovação dos guardrails de saída depois do início do SSE → evento `error` com texto legível; a mensagem do assistente fica marcada como falha e o reenvio cria uma nova mensagem e um novo run. No bloqueio do juiz, nenhum run nasce e a vaga é liberada; no bloqueio de saída, nenhum `delta` é emitido e o run fica `failed`/`guardrail_blocked`.
- **Sucesso parcial:** se `delta`s já aprovados foram exibidos e o fluxo falha antes do `done` (por exemplo, erro de persistência ou conexão cortada), o texto permanece visível como parcial/falha, o run é gravado como `failed` e a interface oferece novo envio; se a falha vier dos guardrails de saída, não há `delta` algum e a mensagem vira erro.
- **Cancelamento/retry:** não há botão de cancelar nem cancelamento do run no servidor. Fechar a aba ou sair da rota interrompe a leitura no cliente, mas o run em andamento termina e é gravado normalmente; retry é sempre um novo envio (nova mensagem, novo run), nunca um reenvio automático.

## 6. Acceptance Criteria

- [x] Given usuário autenticado, When acessa `/chat` pelo item “Chat” do cabeçalho, Then a tela abre sem `AppHeader`/footer global, com “Voltar” no topo à esquerda e o form na parte inferior.
- [x] Given `/` acessado diretamente, When a app carrega, Then redireciona para `/agents` preservando `?agentId=`; Given `/agents`, Then a tela de Agentes abre com o item do cabeçalho marcado como atual.
- [x] Given `/chat`, When aciona “Voltar”, Then navega para `/agents` sem recarregar e o foco vai para o conteúdo.
- [x] Given requisição sem sessão, When `POST /chat`, Then `401` sem chamar Jev nem criar run.
- [x] Given `{ message }` vazio, inválido, acima de 10 000 caracteres ou com campo extra, When `POST /chat`, Then `400` em pt-BR e nada é chamado ou gravado.
- [x] Given mensagem com segredo/injeção bloqueante, When `POST /chat`, Then `422` com `rule` pelo filtro genérico antes do Jev, nenhum conteúdo vai ao TypeSafe e nenhum run nasce.
- [x] Given agente escolhido com juiz ligado, When `route` é emitido, Then o `checkInput` completo roda antes do primeiro `delta`; se bloquear, há `error` com a regra, nenhum `delta`, nenhum run e a vaga é liberada.
- [x] Given somente agentes inativos, cron ou com aprovação, When `POST /chat`, Then `409` sem chamada ao Jev e sem run.
- [x] Given agentes elegíveis, When o Jev é chamado, Then o estado é só a mensagem e as opções são só `name`/`description`; `instructions`, histórico e credenciais não aparecem na chamada.
- [x] Given `TYPESAFE_API_KEY`, When inspecionados bundle do app, resposta, log e erro, Then a chave não aparece em nenhum deles.
- [x] Given resposta do Jev, When há várias opções, Then a executada é a de maior probabilidade, sem limiar de confiança.
- [x] Given Jev indisponível, com chave ausente ou em timeout, When `POST /chat`, Then `502`/`503` legíveis em pt-BR em JSON antes do stream, nenhum agente executado e nenhum run criado.
- [x] Given mensagem válida, When o stream começa, Then o conteúdo é `text/event-stream` e o cliente recebe `route` → zero ou mais `delta` → `done` (ou `error`) com os campos mínimos definidos em R10.
- [x] Given adaptador falso do `ReasoningModel` que emite vários trechos, When o stream corre, Then há um `delta` por trecho, em ordem e antes do `done`, vindos da geração via AI SDK e emitidos somente após a aprovação dos guardrails de saída; uma resposta curta pode gerar um único `delta`.
- [x] Given `POST /chat` com vaga disponível, When o roteamento e o run terminam, Then o limitador registra um único run por mensagem e a vaga reservada antes do Jev é a mesma usada pelo executor (sem segundo `acquire`).
- [x] Given resposta com segredo, PII configurado para `redact`/`block`, vazamento de instruções ou reprovação do juiz, When os guardrails de saída rodam, Then nenhum trecho sensível aparece em `delta`; a redação altera o texto emitido e o bloqueio gera `error` com a regra, run `failed`/`guardrail_blocked` e `output = null`.
- [x] Given stream concluído com saída aprovada, Then existe um run `manual` com `input` igual à mensagem, `output` igual aos deltas concatenados, `status: completed` e `startedByUserId` do operador.
- [x] Given falha durante a geração ou bloqueio de saída, Then o cliente recebe `error` legível e o run fica `failed` (com `stopReason = "guardrail_blocked"` e `output = null` no bloqueio), com erro redigido.
- [x] Given o mesmo agente/entrada no chat e no RUN síncrono, Then os campos do `Run` e as regras de guardrail/limite coincidem, com o adaptador AI SDK só no chat.
- [x] Given `429`, `409`, `422`, `502`, `503` ou erro de rede, When a requisição falha antes do stream, Then a mensagem da API aparece no form e o texto digitado é mantido.
- [x] Given `/chat` em 375, 768 e 1280 px, Then não há overflow horizontal, todas as ações funcionam por teclado, o foco é visível e os status são anunciados em `aria-live`.
- [x] Given Enter e Shift+Enter no campo, Then Enter envia e Shift+Enter insere quebra de linha; Given campo vazio ou streaming ativo, Then não há envio duplo.
- [x] Given várias mensagens na tela, When nova mensagem é enviada, Then o corpo da requisição contém só a mensagem atual.
- [x] Given a resposta do assistente com Markdown, Then é renderizada pelo componente seguro existente, sem HTML cru nem imagem remota.
- [x] Given a implementação, Then os testes automatizados e o ADR de streaming existem e `.docs/` foi atualizado.

## 7. O que fazer

1. **Roteamento do app:** tornar `/agents` a rota canônica, redirecionar `/` com `replaceState` preservando query, atualizar `NAV_ITEMS`, títulos, testes e deep-link `?agentId=`.
2. **Página `/chat`:** compor a rota sem `AppHeader`/footer, com botão “Voltar” no topo à esquerda, lista de mensagens e form inferior, seguindo `DESIGN.md`/`DESIGN_SYSTEM.md`.
3. **API:** criar o endpoint autenticado `POST /chat` com validação Zod do corpo e contrato SSE (R10), seguindo as camadas do projeto; não abrir a rota com `@Public()`.
4. **Roteamento Jev:** consultar `Choice` sobre os agentes elegíveis (R7/R8/R9), com chave só no servidor; aplicar o filtro genérico de entrada e reservar a vaga por usuário **antes** de enviar a mensagem ao TypeSafe (R6/R14), e rodar o juiz com as `instructions` do agente depois de `route` (R6A), liberando a vaga se Jev ou juiz falhar.
5. **Streaming da resposta:** registrar um adaptador AI SDK do port `ReasoningModel`, injetado só nos runs do chat (R11/R13), reaproveitando a vaga reservada no roteamento, sem segundo `acquire`; bufferizar a saída até a aprovação dos guardrails de saída antes de emitir um `delta` por trecho gerado (R11/R11A), sem duplicar regras de run, guardrail, limite ou persistência.
6. **Cliente do chat:** consumir o stream com estados de roteando/gerando/concluído/erro, renderizar Markdown seguro, rolar para a última mensagem e tratar acessibilidade (R16–R18).
7. **Testes:** cobrir com mocks (sem rede) os cenários de R4–R19, incluindo eventos SSE, erro no meio do stream, run gravado e navegação/redirecionamento.
8. **Registro:** criar o ADR do AI SDK/streaming e atualizar `.docs/` com rota, endpoint, variáveis, contrato SSE e limitações conhecidas.

## 8. O que não fazer

- Não tratar Jev como modelo de conversa nem pedir a ele que escreva a resposta.
- Não enviar `instructions`, histórico de mensagens, dados de run ou segredos ao TypeSafe.
- Não expor `TYPESAFE_API_KEY` no bundle do app, em log, resposta ou mensagem de erro.
- Não executar agentes cron, agentes inativos ou agentes com aprovação pelo chat nesta versão.
- Não aplicar limiar de confiança na decisão do Jev: a decisão de produto é executar sempre a maior probabilidade.
- Não criar entidade, migration ou API de histórico de conversa; não enviar turnos anteriores como contexto.
- Não emitir `delta` antes da validação dos guardrails de saída, nem contar com “apagar” tokens já enviados ao navegador depois de uma redação ou bloqueio.
- Não duplicar guardrails, limites, loop ou persistência de runs fora do que já existe em `agents`.
- Não criar um segundo caminho de geração: o AI SDK substitui o adaptador de modelo só no run do chat; Mastra permanece nos demais runs e o contrato do `Run` não muda.
- Não rodar o juiz de entrada antes do Jev (ele depende das `instructions` do agente escolhido) nem reservar duas vagas para a mesma mensagem; a vaga reservada antes do roteamento é reaproveitada pelo executor.
- Não exigir número mínimo fixo de `delta`s: a regra é um `delta` por trecho gerado; respostas curtas podem gerar um único.
- Não transformar o endpoint do chat em público nem criar um segundo mecanismo de sessão.
- Não implementar stream de passos/tools (escopo da spec 0018) nem cancelamento de run no servidor.
- Não remover o endpoint síncrono existente nem mudar o contrato dele.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | AI SDK (`ai` e provider OpenAI) e cliente/API da TypeSafe não estão instalados; a decisão de streaming via AI SDK é do usuário. | Justificar no ADR (problema, alternativas, custo), instalar só em `apps/api` e registrar o AI SDK como adaptador do `ReasoningModel` existente, sem reescrever as regras de run. |
| Dependência | `TYPESAFE_API_KEY` é nova e não há chave no ambiente de implementação. | Placeholder em `.env.example`, leitura só no servidor; testes com Jev simulado; ausência devolve `503` antes do stream (R9); QA ao vivo fica pendente e registrado como não verificado. |
| Risco | ADR 0006 define a Mastra como adaptador de uma chamada por iteração; incluir geração via AI SDK poderia criar dois caminhos de modelo. | Decidido: AI SDK é adaptador do mesmo port, injetado só no chat; ADR novo registra a decisão e R13 garante `Run` idêntico ao síncrono (passos, `stopReason`, uso e eventos de guardrail). |
| Risco | Se o guardrail rodar depois do roteamento, um prompt com segredo ou injeção chegaria ao TypeSafe antes de ser bloqueado. | Filtro genérico de segredo/injeção e reserva de vaga antes do Jev (R6/R14); juiz com `instructions` do agente depois de `route`, antes do primeiro `delta` (R6A); teste afirma zero chamadas ao TypeSafe quando o filtro genérico bloqueia. |
| Risco | A vaga reservada antes do Jev pode ser adquirida de novo por `RunExecutor.start`, contando dois runs por mensagem e travando o usuário. | Passar a vaga reservada ao executor, sem segundo `acquire`, e liberá-la se Jev ou juiz falhar; teste afirma uma única entrada no limitador por mensagem (R14). |
| Risco | Jev falha depois da reserva da vaga e antes do `route`, deixando a vaga presa. | Responder `502`/`503` em JSON, liberar a vaga e não criar run (R9/R14). |
| Risco | Guardrails de saída podem redigir ou bloquear a resposta depois da geração, e tokens já enviados ao navegador não podem ser retirados. | Bufferizar a resposta gerada via AI SDK, aplicar os guardrails de saída da spec 0014 e só então emitir um `delta` por trecho aprovado (R11/R11A); cobrir com teste que afirma zero `delta` com conteúdo sensível. |
| Risco | O prompt do usuário é enviado a serviço de terceiros; PII em modo `flag` (padrão) não bloqueia a entrada. | Registrar como premissa e limitação em `.docs/`; restringir o estado enviado ao prompt atual e às opções de agente; redobrar a checagem em QA. |
| Risco | Proxy/buffer pode acumular eventos SSE e só entregar a resposta no fim, ou cortar a conexão longa. | Verificar `text/event-stream` em QA com a API real, respeitar a regra de timeout de `RUN_TIMEOUT_MS + 60 s` da spec 0014 e documentar a exigência de timeout de leitura do proxy maior que esse valor. |
| Risco | Cliente sair da rota durante o stream cancela só a leitura; o run continua e gasta tokens. | Declarar como limitação aceita (R22), sem botão de cancelar nesta versão; o run é gravado e consultável no histórico. |
| Dependência | Mudança da rota canônica de `/` para `/agents` afeta links, títulos, testes e o deep-link da spec 0018. | Fazer o redirecionamento preservando query e atualizar header, `app.tsx`, testes e `.docs/` na mesma mudança. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:** `bun run lint`, `bun run check-types`, `bun run build`, `bun run --filter=api test`, `bun run --filter=api test:e2e` e `bun run --filter=app test` na raiz; QA manual no app com API e Jev/modelo simulados e, se houver chave, uma passagem ao vivo.
- **Evidência esperada:** testes passando para rota `/agents` e redirect de `/`, autenticação do endpoint, validação e guardrail antes do Jev, escolha `Choice`, eventos SSE (`route`/`delta`/`done`/`error`), run gravado com o mesmo contrato do RUN síncrono, erro no meio do stream e estados da UI; ADR novo e `.docs/` atualizados.
- **Comportamento observável:** abrir `/chat` pelo link do cabeçalho, digitar uma pergunta, ver “Escolhendo agente…”, o nome do agente escolhido, a resposta aparecendo em partes e a mensagem concluída; conferir em `/agents` que um run `manual` novo existe com a pergunta como entrada; acionar “Voltar” e chegar em `/agents`; repetir com segredo na mensagem (deve dar `422` sem run), sem agentes elegíveis (`409`) e com Jev falhando (erro legível); verificar 375/768/1280 e navegação só por teclado.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Premissa (decisão do usuário): streaming é da **resposta final** via AI SDK, não de passos/tools; o AI SDK é adaptador do port `ReasoningModel`, injetado só nos runs do chat (ADR 0006 preservado). | Contrato do endpoint, do cliente e do `Run`. | Não | Produto/Engenharia |
| Premissa (decisão do usuário): guardrails de saída da spec 0014 são aplicados à resposta gerada antes de qualquer `delta`; redação altera o texto emitido e bloqueio vira `error` sem trecho sensível. | Segurança, contrato do stream e estado do run. | Não | Produto/Engenharia/Segurança |
| Premissa (decisão do usuário, refinamento): checagens de entrada em duas etapas — filtro genérico (segredo/injeção), vaga por usuário e presença da chave antes do Jev, em JSON; juiz com `instructions` do agente depois de `route`, em `error` SSE antes do primeiro `delta`. | Contrato de erro e segurança da chamada ao TypeSafe. | Não | Produto/Engenharia/Segurança |
| Premissa (decisão do usuário, refinamento): um `delta` por trecho gerado, sem mínimo fixo; resposta curta pode gerar um único `delta`. | Aceite e teste do streaming. | Não | Produto/Engenharia |
| Premissa: a vaga reservada antes do Jev é reaproveitada pelo `RunExecutor`, sem segundo `acquire`, e liberada se Jev ou juiz falhar. | Limites e cota por usuário. | Não | Engenharia |
| Premissa: erros do Jev são `502` (falha/timeout) ou `503` (chave ausente), em JSON antes do stream. | Contrato de erro do cliente. | Não | Engenharia |
| Premissa (decisão do usuário): `/agents` é a rota canônica; `/` redireciona preservando query. | Navegação, títulos, testes e deep-link. | Não | Produto/Frontend |
| Premissa (decisão do usuário): elegíveis são agentes ativos, sem trigger `cron` e sem “Exigir aprovação”. | Opções do `Choice` e estados do chat. | Não | Produto |
| Premissa (decisão do usuário): histórico só na aba, sem contexto entre turnos; cada mensagem é um run. | Escopo de dados e entrada do run. | Não | Produto |
| Premissa (decisão do usuário): executar sempre a opção de maior probabilidade, sem limiar de confiança. | Regra de roteamento. | Não | Produto |
| Premissa: endpoint `POST /chat` com corpo `{ message }` e eventos `route`/`delta`/`done`/`error`; nomes podem mudar, significados não. | Contrato app↔api. | Não | Engenharia |
| Premissa: `TYPESAFE_API_KEY` no servidor; chamada ao Jev com timeout de 5 s, sem retry, uma chamada por mensagem; chave ausente devolve `503` sem abrir o stream. | Config, custo e erro de roteamento. | Não | Engenharia |
| Premissa: critérios do `Choice` usam `name` e `description`; `instructions` nunca saem da API. | Privacidade e qualidade do roteamento. | Não | Engenharia/Segurança |
| Premissa: resposta renderizada com o Markdown seguro existente; Enter envia e Shift+Enter quebra linha. | UI e acessibilidade. | Não | Frontend |
| Premissa: Palmeirinha permanece global (`main.tsx`) por não ser header/footer; avaliar ocultá-la em `/chat` só se o produto pedir tela totalmente limpa. | Direção visual. | Não | Produto/Design |
| Premissa: sem botão de cancelar; reenviar é um novo run. | Estado “cancelamento/retry” da spec. | Não | Produto |
| Pergunta: o item do cabeçalho deve se chamar “Chat” ou “Conversar”? | Copy/UX. | Não | Produto/Design |
| Pergunta: a chave da TypeSafe já existe no ambiente de execução? | Define se o QA ao vivo pode ser feito; sem ela, fica pendente como nas specs anteriores. | Não | Usuário/ Engenharia |

Nenhuma pergunta bloqueante restante; as duas perguntas acima são de copy e de disponibilidade de chave para o QA ao vivo.

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-17 | Spec criada a partir do pedido e das decisões confirmadas (streaming da resposta via AI SDK, `/agents` canônico, agentes ativos/manuais, histórico sem contexto, maior probabilidade sem limiar). | Fechar escopo, contrato SSE e aceite antes de planejar/implementar. |
| 2026-12-17 | Decisão do usuário: guardrails de saída aplicados antes do primeiro `delta`. Ajustes em §1, §2, R10–R12, R11A (novo), R15, R17, R20, §5, §6, §7, §8, §9 e §11; correção de `run Órfão` e do typo em `de.timeout`. | Evitar que conteúdo sensível precise ser “desenviado” depois de redação ou bloqueio; manter o `Run` idêntico ao do endpoint síncrono. |
| 2026-12-17 | Refinamento (`refine-spec`): AI SDK passa a ser adaptador do `ReasoningModel` só no chat (§1, §2, R11, R13, R20, R21, §7–§9, §11); entrada dividida em filtro genérico antes do Jev e juiz depois de `route`, com vaga reaproveitada e sem segundo `acquire` (R6, R6A nova, R9, R14, R15, §5–§9, §11); critério de `delta` vira um por trecho gerado, sem mínimo de 2 (§3, R10, R11, R20, §6); erros do Jev ganham `502`/`503`. | Eliminar contradições com ADR 0006, `GuardrailService.checkInput` e `RunLimiter`, e tornar o aceite verificável para respostas curtas. |
| 2026-12-17 | Fechamento do `refine-spec`: status `rascunho` → `pronta`; R11 esclarece que o “um `delta` por parte” vale para saída sem redação e que, com redação, os `delta`s trazem o texto redigido sem correspondência 1:1; §9 troca “fragmentá-la em `delta`s” por “um `delta` por trecho aprovado”. | Remover contradição entre R11 e R11A e alinhar o risco ao critério de `delta` decidido. |
| 2026-12-17 | Entrega (`implement-me`): R1–R21 implementados (R22 Won't); ADR 0020; item do cabeçalho “Chat” (default da pergunta aberta). Testes: API 819 + 263 e2e, app 293. Não verificado ao vivo: Jev/OpenAI reais e a tela no navegador (roteiro em `.docs/QA.md`). | Fechar a spec com a evidência real. |
| 2026-12-17 | Substituído pela spec 0020 (pedido do owner): `/chat` passa a ter o `AppHeader` comum e o botão "Voltar" sai (R3 e o critério "sem `AppHeader`" deixam de valer); volta a `/agents` pelo menu. | Padronizar o cabeçalho em todas as páginas. |
