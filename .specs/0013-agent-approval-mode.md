# 0013 — Modo de aprovação: agentes que só executam tools após revisão do operador

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** implementada, com pendências (2026-12-14): R1–R20 entregues e testados; **não** verificados com a OpenAI real nem no navegador; R21 (Could) fora; commit/push pendentes (diretório sem `.git`). Ver `.adrs/0012-run-pausado-aguardando-aprovacao.md`
- **Slug:** `agent-approval-mode`
- **Data:** 2026-12-14
- **Atualizado em:** 2026-12-14
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0003-agent-runs.md` e `.adrs/0003-execucao-de-agentes-runs.md` (run síncrono, só `completed`/`failed`, tempo limite de 60 s), `.specs/0004-agent-tools.md` e `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md` (catálogo, política de acesso, tools `sensitive`), `.specs/0007-agent-tools-and-agent-trigger.md` (runs encadeados), `.specs/0008-agent-loop-estado-objetivo.md` e `.adrs/0006-loop-do-agente-fora-da-mastra.md` (loop, máquina de estados, passos), `.specs/0009-agent-run-steps-ui.md` (painel "Passos do run"), `.specs/0010-agent-memory.md` (tools de memória), `.specs/0012-agent-cache-layers.md` (cache de decisão do modelo; ver §9), `.docs/BUSINESS.md` (regras de produto), `.docs/ARCHITECTURE.md` (§2.2.1 loop, §2.3 tools, §4.2 camadas, §4.3 frontend), `.docs/DESIGN.md`, `.docs/DESIGN_SYSTEM.md`, `.docs/OBSERVABILITY.md`; plano de referência do interruptor: `.plans/0005-agent-status-toggle-plan.md`; ADR a criar (próximo número livre em `.adrs/` na hora da implementação): run pausado aguardando aprovação

## 1. Escopo

### Dentro do escopo

- **Campo booleano `requiresApproval` no agente** (padrão `false`), criado, editado, listado e devolvido pela API (`/agents`), persistido em Postgres com migration.
- **Toggle na UI:** campo "Exigir aprovação" no formulário de criar/editar agente e interruptor de salvamento imediato na lista e no cabeçalho do detalhe, no mesmo padrão do interruptor ativo/inativo (`AgentStatusSwitch`).
- **Pausa do loop antes de executar tools:** num agente com o campo ligado, quando o modelo pede tool calls, **nenhuma tool executa** até o operador decidir. O run pausa no novo estado `awaiting_approval`, gravado e visível no histórico.
- **Aprovar ou rejeitar** o lote de tool calls proposto em cada iteração (aprovação **por iteração**, não um plano completo antecipado):
  - aprovar executa exatamente o que foi mostrado e o loop continua (pode pausar de novo na iteração seguinte);
  - rejeitar encerra o run como `failed` com motivo `rejected`.
- **Novos estados e desfechos do run:** status `awaiting_approval`; `stopReason` novos `rejected`, `approval_expired` e `interrupted`; estado do loop `awaiting_approval`; registro da decisão no passo (`approval`).
- **Endpoints** para aprovar e rejeitar um run pendente; `POST /agents/:id/runs` e os de decisão esperam até o run **terminar ou pausar de novo**.
- **Expiração** da espera (24 h) e tratamento de **reinício do servidor** com run pendente.
- **Cobertura de todos os caminhos de execução:** run manual e run encadeado por trigger `agent` (spec 0007); vale para toda tool do catálogo, inclusive `search_knowledge` forçada na 1ª iteração e as tools de memória (`remember`, `forget`, `note`).
- **UI de revisão:** badge "Aguardando aprovação", painel que lista as chamadas propostas (tool, descrição, marca "sensível", entrada) e as ações "Aprovar e executar" e "Rejeitar" (motivo opcional), com estados de carregando, erro e conflito.
- **Logs estruturados** das decisões (sem conteúdo), testes sem rede nem OpenAI, ADR e atualização de `.docs/`.

### Fora do escopo

- **Modo plano completo** (o agente devolve um plano em texto, o operador aprova e o agente executa tudo sem novas pausas): este corte aprova por iteração. Ver Q1.
- Aprovação seletiva por tool (ex.: só as `sensitive`), lista de tools que dispensam aprovação, aprovar só parte do lote, **editar a entrada** da tool antes de aprovar.
- Devolver a rejeição ao modelo como observação para ele tentar outro caminho (a rejeição encerra o run). Ver Q2.
- Autenticação, papéis, "quem aprovou" (o produto não tem login; registra-se apenas **quando**), aprovação por múltiplas pessoas, delegação.
- Notificações (e-mail, push, mascote, som), polling ou atualização automática da lista, contador de pendências na lista de agentes.
- Aprovação em lote de vários runs, regras automáticas ("aprovar sempre"), aprovação por API key ou webhook.
- **Retomar um run pendente após reinício do servidor** (o loop vive em memória; ver D1 e §5).
- Aprovar a chamada ao **modelo** (Raciocinar): ela não tem efeito colateral e continua automática; o gate é só sobre a execução de tools.
- Disparo automático por cron (continua fora; ver spec 0003) e qualquer mudança em `origin`.
- Cache, fila, worker ou persistência do histórico de mensagens do loop para retomada.

## 2. Contexto

Hoje, ao disparar um run, o `RunAgentUseCase` monta o loop e o `AgentLoop` executa todas as tools que o modelo pede, até 5 por iteração, dentro do mesmo pedido HTTP, sem nenhuma revisão humana. Isso inclui tools com efeito real: `run_command` (comando no servidor, mesmo restrito à allowlist), `remember`/`forget` (gravam no Postgres), `ask_openai` e `web_search` (custo e dado enviado a terceiros). O operador só vê o que foi feito **depois** (painel de passos, spec 0009). Em runs encadeados (trigger `agent`) o efeito se repete sem ninguém presente.

Restrições do desenho atual (verificadas no código em 2026-12-14):

- O run é **síncrono** e só é gravado quando termina (`completed`/`failed`); não existe `running` persistido nem estado intermediário (ADR 0003). O tempo limite de 60 s vale para o run inteiro e o `AbortSignal` cobre modelo e tools.
- O loop vive em memória (`AgentLoop.run`) e o histórico de mensagens (`history`) não é persistido; só os passos já sanitizados e cortados em `STEP_TEXT_MAX_LENGTH` (2 000) são gravados.
- A máquina de estados (`agent-loop-state.ts`) é uma tabela fechada: `reasoning → acting` direto.
- `agent_runs` tem checagens de consistência (`completed` ⇒ saída e `goal_achieved`; `failed` ⇒ erro e motivo ≠ `goal_achieved`) que não admitem run pendente.
- Cadeias de agentes já rodam em segundo plano e em processo (um reinício as perde).

Esta spec acrescenta um **portão de aprovação opcional por agente**, parecido com o modo plano de assistentes de código: o agente raciocina e **propõe**, o operador revisa e só então a ação acontece. Exige pela primeira vez um run **pausado e persistido**, o que muda a premissa "run só é gravado ao terminar" (ver D1 e §9).

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador único (uso privado/local) que cria agentes com tools de efeito real e quer controlar o que roda; engenharia que mantém o loop. |
| Decisão ou ação que muda | O operador deixa de confiar cegamente na execução: para agentes sensíveis, liga o toggle e passa a **ler e autorizar** cada lote de tool calls antes de qualquer efeito; pode rejeitar o que não quer. |
| Resultado esperado       | Com o toggle ligado, **zero tools executam** sem aprovação explícita; o que foi proposto, decidido e executado fica registrado e auditável; com o toggle desligado, o comportamento é idêntico ao atual. |
| Métrica de sucesso       | Em testes com tools simuladas e contadores: 0 chamadas a `execute` antes da aprovação em 100% dos runs de agentes com o campo ligado (manuais e encadeados); 100% dos runs pendentes terminam em estado final por aprovação, rejeição, expiração ou interrupção, nunca ficam eternamente pendentes; 0 mudança de comportamento para agentes com o campo desligado (suítes das specs 0001–0012 passam sem mudar expectativa). Manual: o operador liga o toggle, roda um agente com tool, revisa e aprova pela UI. |

## 4. Requisitos

### 4.1 Vocabulário

| Termo | Definição |
| --- | --- |
| **Agente com aprovação** | Agente com `requiresApproval = true`. O valor é copiado para o run no início (snapshot): mudar o agente depois não altera um run em andamento. |
| **Proposta** | O lote de tool calls pedido pelo modelo numa iteração, que aguarda decisão. Só entram as chamadas que **seriam executadas**; as que o loop recusaria sem executar (R7/R8 da spec 0008: tool não liberada, entrada inválida, acima de `MAX_TOOL_CALLS_PER_ITERATION`) continuam virando observação `ok: false` e **não** pedem aprovação. |
| **Run pendente** | Run com `status = awaiting_approval`: pausado, gravado, sem `output` nem `error`. |
| **Decisão** | `approved` ou `rejected` (do operador), ou `expired` (sem resposta no prazo). `interrupted` (servidor reiniciado) e agente removido também encerram o run, mas não são decisão do operador. |
| **Aprovação por iteração** | Cada iteração do loop que pede tools gera uma nova proposta e, portanto, uma nova pausa. |

### 4.2 Limites e constantes

Constantes do domínio (premissas ajustáveis; cada uma tem teste no valor-limite e logo acima):

| Constante | Valor | Uso |
| --- | --- | --- |
| `RUN_APPROVAL_TTL_MS` | 86 400 000 (24 h) | prazo para decidir; passado, o run vira `failed`/`approval_expired` |
| `APPROVAL_REASON_MAX_LENGTH` | 500 | tamanho máximo do motivo opcional da rejeição |
| `RUN_TIMEOUT_MS` (existente) | 60 000 | passa a valer para o **tempo ativo** do run (ver R9) |
| `STEP_TEXT_MAX_LENGTH` (existente) | 2 000 | limite de entrada de tool que pode ser **revisada** (ver R6) |

### 4.3 Contrato

**Agente (`/agents`):** novo campo `requiresApproval` (boolean). `POST /agents` e `PATCH /agents/:id` aceitam-no (opcional; padrão `false`; não booleano ⇒ `400` com mensagem em pt-BR `"requiresApproval: ..."`); `GET /agents`, `GET /agents/:id` e as respostas de `POST/PATCH` o devolvem. Agentes existentes ficam `false`. Os demais campos e erros não mudam.

**Run:** campos novos e alterados (os demais da spec 0008 não mudam):

| Campo | Tipo | Observações |
| --- | --- | --- |
| `status` | `"completed"` \| `"failed"` \| `"awaiting_approval"` | `awaiting_approval` é o único estado **não terminal** persistido |
| `requiresApproval` | boolean | snapshot do agente no início do run (runs antigos: `false`) |
| `stopReason` | os atuais + `"rejected"` \| `"approval_expired"` \| `"interrupted"`; **`null` enquanto `awaiting_approval`** | `failed` ⇒ qualquer motivo ≠ `goal_achieved` |
| `error` | string \| null | `rejected`: "Run rejeitado pelo operador." (+ ": <motivo>" se houver, redigido); `approval_expired`: "A aprovação expirou após 24 h sem resposta."; `interrupted`: "O servidor foi reiniciado enquanto o run aguardava aprovação. Execute o agente novamente." |
| `durationMs` | inteiro ≥ 0 | tempo **ativo** acumulado (exclui a espera); no run pendente, até a pausa |

`RunStep` ganha `approval`: `null` quando o passo não exigiu aprovação; senão `{ status: "pending" | "approved" | "rejected" | "expired" | "interrupted", requestedAt, decidedAt | null, reason | null }`. Num passo com aprovação, as chamadas propostas estão em `toolCalls`; as **recusadas** já trazem `observations` (sem pausa) e as **aguardando** não têm observação até a decisão. As `transitions` do passo passam a poder conter `reasoning → awaiting_approval`, `awaiting_approval → acting` e `awaiting_approval → failed`.

**Endpoints novos** (sem corpo, exceto onde indicado; respostas no formato `Run` com `steps`, mensagens em pt-BR):

| Rota | Entrada | Sucesso | Erros |
| --- | --- | --- | --- |
| `POST /agents/:id/runs/:runId/approve` | — | `200` com o run **depois de executar**: terminal (`completed`/`failed`) ou de novo `awaiting_approval` | `400` ids que não são UUID; `404` agente ou run inexistente, ou run de outro agente; `409` "Este run não está aguardando aprovação."; `409` "Ative o agente para aprovar o run." (agente inativo) |
| `POST /agents/:id/runs/:runId/reject` | `{ reason? }` JSON estrito, `reason` string ≤ `APPROVAL_REASON_MAX_LENGTH` (trim; vazio vira ausente) | `200` com o run `failed`/`rejected` | `400` ids ou corpo inválidos (campo desconhecido, motivo longo demais); `404`; `409` "Este run não está aguardando aprovação." |

`POST /agents/:id/runs` mantém entrada, validações e erros; muda só que, para agente com aprovação, o `201` pode trazer o run `awaiting_approval`. A requisição espera até o run **terminar ou pausar**, como hoje espera até terminar. `GET /agents/:id/runs` e `GET /agents/:id/runs/:runId` incluem os pendentes (a lista sem `steps`; o detalhe com `steps`).

### 4.4 Requisitos

| ID  | Requisito | Prioridade | Critério de aceite |
| --- | --------- | ---------- | ------------------ |
| R1  | Campo `requiresApproval` no agente (API, banco, validação) | Must | Given `POST /agents` sem o campo, Then `requiresApproval: false`; Given `POST/PATCH` com `true`/`false`, Then é gravado e devolvido em todas as respostas e na listagem; Given valor não booleano, Then `400` em pt-BR; Given a migration aplicada sobre agentes existentes, Then todos ficam `false`. |
| R2  | Toggle na UI | Must | Given o formulário de agente, Then há o campo "Exigir aprovação" (padrão desligado) que vai em `POST/PATCH`; Given a lista e o detalhe, When o operador aciona o interruptor, Then o app envia `PATCH` só com `requiresApproval`, atualiza na hora (otimista) e faz rollback com aviso se a API recusar; Given agente em `single_shot` ou sem tools liberadas, Then o campo mostra a dica de que não há o que aprovar (não é bloqueado). |
| R3  | Nenhuma tool executa sem aprovação | Must | Given agente com aprovação e modelo simulado que pede uma tool, When o run executa, Then o `execute` da tool **não é chamado**, o run é gravado `awaiting_approval` com a proposta no passo atual e a resposta de `POST /agents/:id/runs` é `201` com esse run; Given o modelo pedindo várias tools, Then **nenhuma** executa até a decisão; Given uma resposta final sem tools, Then o run termina `completed` sem pausa; Given `search_knowledge` forçada na 1ª iteração, `remember`, `forget` ou `note`, Then também esperam aprovação. |
| R4  | Aprovar | Must | Given um run pendente, When `POST .../approve`, Then as tools da proposta executam **em sequência e com exatamente a entrada que foi mostrada**, as observações são gravadas, o passo registra `approval.status: approved` e `decidedAt`, o loop continua e a resposta traz o run no próximo estado (terminal, ou `awaiting_approval` de novo se a nova iteração pedir tools); Given a aprovação, Then o modelo recebe as observações como numa execução normal; Given uma tool com erro, Then vira observação `ok: false` e o run segue (spec 0004 R5); Given o cliente desconectando durante `approve`, Then a execução termina e o run é gravado mesmo assim (como no `POST` de run, spec 0003). |
| R5  | Rejeitar | Must | Given um run pendente, When `POST .../reject` (com ou sem `reason`), Then nenhuma tool da proposta executa, o run termina `failed` com `stopReason: rejected` e o `error` da §4.3, o passo registra `approval.status: rejected`, `decidedAt` e `reason` (redigido e cortado), e a resposta traz o run; Given `reason` acima de 500, Then `400` e o run continua pendente. |
| R6  | O que se revê é o que se executa | Must | Given uma proposta, Then cada chamada mostra `toolId` e entrada **íntegra e sem corte** (a entrada passa por `redactSecrets` só para exibição; a execução usa a entrada validada original); Given uma chamada cuja entrada, serializada em JSON e depois de `redactSecrets`, excede `STEP_TEXT_MAX_LENGTH` (o mesmo texto que `serializeForStep` gravaria cortado), Then ela **não entra na proposta**: é recusada sem executar, com observação `ok: false` ("A entrada é grande demais para ser revisada e não foi executada."); Given a aprovação, Then a entrada executada é idêntica à da proposta persistida (nenhuma nova chamada ao modelo entre mostrar e executar). |
| R7  | Recusas determinísticas não pedem aprovação | Must | Given tool não liberada ao agente, inexistente, entrada inválida ou chamada acima de `MAX_TOOL_CALLS_PER_ITERATION`, Then segue como hoje (observação `ok: false`, sem executar e sem pausa); Given um lote só com recusadas, Then não há pausa e o loop segue; Given lote misto, Then a pausa cobre só as chamadas executáveis e as recusadas já constam como observação. |
| R8  | Estado pendente persistido, máquina de estados e migration | Must | Given o loop pedindo tools num agente com aprovação, Then o run é gravado `awaiting_approval` (goal, `requiresApproval`, passos até a pausa, `stopReason` nulo, sem `output`/`error`) **antes** de a requisição responder, e ao decidir é **atualizado** (não duplicado) para o estado final com os passos completos, na mesma transação da atualização; Given falha ao gravar o run pendente, Then a requisição responde `500` genérico, nenhuma tool executa e o loop pausado é descartado; Given a máquina de estados, Then `reasoning → awaiting_approval`, `awaiting_approval → acting` e `awaiting_approval → failed` são válidas e `awaiting_approval → completed`/`perceiving`/`observing` e qualquer saída de estado terminal são recusadas com erro de domínio; Given a migration, Then os checks de consistência do `agent_runs` admitem o pendente e continuam valendo para os terminais, e runs antigos permanecem legíveis (`requiresApproval = false`, `approval = null`). |
| R9  | Tempo limite e prazo de decisão | Must | Given um run com pausas, Then o tempo limite de 60 s conta só o tempo **ativo** (modelo e tools), e a espera pela decisão não conta; Given a aprovação seguida de execução que passa de 60 s ativos acumulados (relógio simulado), Then o run vira `failed`/`timeout` como hoje; Given um run pendente sem decisão por 24 h (relógio simulado), Then vira `failed`/`approval_expired`, o passo registra `expired`, e uma decisão posterior responde `409`; Given uma decisão tentada depois do prazo sem que o temporizador tenha disparado (ex.: máquina suspensa; relógio simulado), Then o run é marcado `approval_expired`, nada executa e a resposta é `409`. |
| R10 | Reinício do servidor com run pendente | Must | Given runs `awaiting_approval` no banco quando a API sobe, Then cada um é marcado `failed`/`interrupted` com o `error` da §4.3 e o passo `interrupted` (log de contagem), antes de aceitar decisões; Given a reconciliação falhando na subida, Then a API sobe mesmo assim (log de erro sem conteúdo) e, para qualquer run `awaiting_approval` sem loop vivo em memória, `approve` e `reject` respondem `409` e o marcam `interrupted`. |
| R11 | Concorrência e idempotência da decisão | Must | Given dois `approve` (ou `approve` e `reject`) simultâneos no mesmo run, Then exatamente **um** é aceito e as tools executam **uma única vez**; o outro recebe `409` "Este run não está aguardando aprovação."; Given decisão num run que já terminou (qualquer desfecho), Then `409` sem efeito; Given dois runs pendentes (do mesmo agente ou de agentes diferentes), Then são independentes. |
| R12 | Agente inativo, removido ou alterado com run pendente | Must | Given agente `inactive` com run pendente, When `approve`, Then `409` "Ative o agente para aprovar o run." e nada executa; When `reject`, Then funciona; Given o agente removido, Then os runs somem (cascata, como hoje) e o loop pausado em memória é descartado sem executar nada nem deixar timer vivo; Given o toggle desligado ou o agente editado (instruções, tools) depois da pausa, Then o run pendente continua com a configuração do início (snapshot) e **não** passa a executar sem decisão. |
| R13 | Runs encadeados | Must | Given agente A (sem aprovação) com trigger `agent` apontando para B (com aprovação), When A conclui, Then o run de B nasce em segundo plano, pausa em `awaiting_approval` sem nenhum efeito e **não** dispara seu próprio encadeamento até ser aprovado e concluído; Given B aprovado e `completed`, Then o encadeamento seguinte (trigger de B) é agendado como hoje, a partir da resposta de `approve`, com a origem e o nível de encadeamento do run preservados (`origin: agent`, `triggeredByRunId`, limite `RUN_CHAIN_MAX_DEPTH`); Given B rejeitado, expirado ou interrompido, Then não encadeia (só `completed` encadeia). |
| R14 | UI de revisão | Must | Given um run `awaiting_approval`, Then a lista de runs mostra o badge "Aguardando aprovação" e a ação "Revisar"; o painel de passos (spec 0009) mostra a proposta (cada chamada com nome da tool, descrição, marca "sensível" quando aplicável — descrição e marca vêm do catálogo `GET /tools`, cruzado por `toolId`, e uma tool que já não está no catálogo mostra só o id — e entrada em bloco de código com quebra de linha, as recusadas com sua observação) e os botões "Aprovar e executar" e "Rejeitar" (com campo de motivo opcional ≤ 500); durante a chamada, os botões ficam desabilitados com indicador, sem duplo envio; após o sucesso, o painel e a lista refletem o novo estado do run; Given `409` ou `404`, Then mensagem clara e atualização do run; Given falha de rede/5xx, Then erro com "Tentar novamente" sem perder o motivo digitado. |
| R15 | Rodar agente com aprovação na UI | Must | Given agente com aprovação, When "Rodar agente" e a resposta chega `awaiting_approval`, Then o card informa "O agente propôs executar N tool(s) e aguarda sua aprovação" com ação "Revisar" (não mostra saída nem erro), limpa o campo como no sucesso, e o run pendente aparece no topo do histórico. |
| R16 | Acessibilidade e responsividade | Must | Campo e interruptor com rótulo e `aria-*`; toggle por teclado; o painel de revisão com foco gerenciado, botões ≥ 36 px, mudança de estado (aprovado/rejeitado/erro) anunciada em `aria-live="polite"`; entradas longas quebram sem overflow horizontal em 375/768/1280; `prefers-reduced-motion` respeitado (spec 0003 R12, `DESIGN.md`). |
| R17 | Retrocompatibilidade | Must | Given agentes com `requiresApproval = false`, Then `POST /agents/:id/runs`, o `Run` e os passos têm o mesmo comportamento e contrato de antes (o `Run` ganha apenas `requiresApproval: false` e `approval: null` nos passos); Given as suítes das specs 0001–0012, Then passam **sem mudar expectativa** (só setup/fixtures para os campos novos); Given o app, Then valores de `status`/`stopReason` desconhecidos têm rótulo de fallback (sem quebrar a tela). |
| R18 | Privacidade e logs | Must | Given qualquer decisão, Then há log JSON do Logger do Nest com `event` `agent.run.approval.requested`, `.approved`, `.rejected`, `.expired` ou `.interrupted` (no estilo de `agent.run.transition`) e os campos `runId`, `agentId`, `iteration`, `toolIds`, `count`, **sem** `goal`, entrada/saída de tool, motivo da rejeição nem segredo; Given o motivo e as entradas gravados, Then passam por `redactSecrets` e a retenção segue a regra dos passos (até o agente ser removido). |
| R19 | Constantes testadas | Should | Cada constante da §4.2 tem teste no valor-limite e logo acima (23 h 59 min 59 s vs. 24 h; motivo de 500 vs. 501 caracteres; entrada de 2 000 vs. 2 001 caracteres). |
| R20 | Documentação e ADR | Should | ADR do run pausado (pausa em memória, `awaiting_approval` persistido, expiração, reinício, alternativa descartada de retomar por reconstrução do histórico); `.docs/ARCHITECTURE.md` (§2.2.1 estados e paradas, §2.3, §4.3), `BUSINESS.md` (vocabulário: aprovação; regra "nenhuma tool sem aprovação quando exigida"), `AGENTS.md`, `DEVELOPMENT.md`, `TESTING.md`, `QA.md`, `OBSERVABILITY.md` (logs `agent.run.approval`) e `DESIGN.md` (se houver padrão novo) refletem a mudança, incluindo as limitações da §9. |
| R21 | Indicador de pendências fora do detalhe | Could | Given um agente com run pendente, Then a lista de agentes mostra um indicador "N aguardando" (exige contagem na API). |
| R22 | Fora deste corte | Won't | Modo plano completo, aprovação seletiva por tool, edição de entrada, rejeição devolvida ao modelo, autenticação e "quem aprovou", notificações, retomada após reinício. |

## 5. Fluxos e estados

- **Caminho feliz (aprovar):** o operador liga "Exigir aprovação" no agente → "Rodar agente" com uma pergunta → o modelo raciocina e pede `get_temperature(-23.55, -46.63)` → o loop **não executa**, grava o run `awaiting_approval` e responde `201` → o card avisa "aguarda sua aprovação" → o operador abre "Revisar", lê a tool e a entrada, clica "Aprovar e executar" → `POST .../approve` executa a tool, registra a observação, o modelo responde → o run é `completed` e o painel mostra os passos, com a decisão `approved`.
- **Caminho feliz (rejeitar):** no mesmo ponto, o operador digita um motivo opcional e clica "Rejeitar" → `POST .../reject` → o run vira `failed` com "Run rejeitado pelo operador.", sem nenhuma execução; o passo registra `rejected`.
- **Várias pausas:** se, depois de aprovar, o modelo pede mais tools na iteração seguinte, o run pausa de novo (nova proposta, nova decisão), até 5 iterações (`MAX_RUN_ITERATIONS`).
- **Sem tools no lote / resposta final:** run sem pedido de tool, ou só com chamadas recusadas, não pausa.
- **Vazio:** sem run pendente, o painel de revisão não aparece. Agente `single_shot` ou sem tools liberadas com o toggle ligado: nada a aprovar, o run termina como hoje (a dica do campo explica).
- **Carregando:** `POST` de run, `approve` e `reject` são síncronos até o próximo desfecho (terminal ou pausa): botão com indicador e desabilitado; a região de status anuncia "Executando as tools aprovadas…" / "Rejeitando…".
- **Erro:**
  - `409` (já decidido, expirado, interrompido ou agente inativo) → mensagem do servidor junto ao painel e o run é recarregado;
  - `404` (run ou agente removido) → "Run não encontrado." e a lista é atualizada;
  - `400` (motivo longo demais) → mensagem no campo; o run segue pendente;
  - falha de rede/5xx → erro com "Tentar novamente"; o run permanece pendente (a decisão é idempotente: a 2ª tentativa só vale se a 1ª não chegou).
- **Sucesso parcial:** lote misto (parte recusada por regra, parte aguardando) → o painel mostra as recusadas com sua observação e as aguardando como propostas. Tool aprovada que falha vira observação `ok: false` e o run continua.
- **Cancelamento/retry:** não há cancelar além de rejeitar. Retry é um novo run. Run expirado ou interrompido não é reaberto. Se o cliente fechar a aba durante `approve`, a execução continua no servidor e o resultado aparece ao reabrir o agente.
- **Encadeamento:** o run de B nascido de A pausa em segundo plano; o operador o encontra ao abrir o detalhe de B (sem notificação, ver Q4).
- **Tempo:** a espera não consome os 60 s; passadas 24 h sem decisão, `approval_expired`. Reinício do servidor com run pendente → `interrupted` na subida.

## 6. Acceptance Criteria

- [ ] Given `POST /agents` sem `requiresApproval`, Then `false`; Given `true`, Then gravado e devolvido em `GET /agents`, `GET /agents/:id`, `POST` e `PATCH`; Given valor não booleano, Then `400` em pt-BR.
- [ ] Given a migration aplicada sobre agentes e runs existentes, Then agentes ficam `requiresApproval = false` e runs antigos continuam legíveis. (**verificação manual**: exige Postgres real; se indisponível, registrar como pendência.)
- [ ] Given agente com aprovação e modelo simulado que pede tool, When `POST /agents/:id/runs`, Then `201` com `status: awaiting_approval`, `stopReason: null`, `requiresApproval: true`, a proposta no último passo (`approval.status: pending`) e **0 chamadas ao `execute`** da tool.
- [ ] Given o modelo pedindo 3 tools numa iteração, Then as 3 aguardam e nenhuma executa antes da decisão.
- [ ] Given `search_knowledge` forçada, `remember`, `forget` e `note` num agente com aprovação, Then nenhuma executa sem aprovação.
- [ ] Given agente com aprovação e resposta final direta (sem tools), Then o run termina `completed` sem pausa.
- [ ] Given agente `single_shot`, ou sem tools liberadas, com o campo ligado, Then o run termina como hoje, sem pausa.
- [ ] Given tool não liberada, inexistente, com entrada inválida ou acima de 5 por iteração, Then vira observação `ok: false` sem pausa; Given lote misto, Then a pausa cobre só as executáveis e as recusadas já têm observação.
- [ ] Given uma chamada com entrada de 2 000 caracteres (JSON depois de `redactSecrets`), Then entra na proposta; Given 2 001, Then é recusada com a observação "grande demais para ser revisada" e não executa.
- [ ] Given o run pendente, When `approve`, Then as tools executam em sequência com a entrada mostrada, o passo registra `approved`, o modelo recebe as observações e a resposta traz o run no próximo estado (terminal ou `awaiting_approval` de novo).
- [ ] Given o run pendente, When `reject` com motivo, Then nada executa, o run fica `failed`/`rejected` com o `error` da §4.3 e o motivo redigido; Given `reject` sem motivo, Then idem sem sufixo; Given motivo de 501 caracteres ou campo desconhecido, Then `400` e o run segue pendente.
- [ ] Given dois `approve` simultâneos (ou `approve` e `reject`), Then só um vale, a tool executa **uma vez** e o outro recebe `409`.
- [ ] Given decisão num run já `completed`/`failed`, Then `409` "Este run não está aguardando aprovação.".
- [ ] Given agente `inactive` com run pendente, Then `approve` responde `409` e não executa; `reject` funciona.
- [ ] Given o agente removido com run pendente, Then o run some e o loop pausado é descartado sem executar nada; Given o toggle desligado depois da pausa, Then o run pendente continua exigindo decisão.
- [ ] Given a máquina de estados, Then `reasoning → awaiting_approval`, `awaiting_approval → acting` e `awaiting_approval → failed` são aceitas; `awaiting_approval → completed|perceiving|observing` e qualquer transição a partir de `completed`/`failed` lançam erro de domínio sem mudar o estado.
- [ ] Given o run com várias pausas, Then o tempo limite de 60 s conta só o tempo ativo (relógio simulado: 50 s ativos + 23 h de espera não expiram o tempo limite; 61 s ativos acumulados expiram) e `durationMs` exclui a espera.
- [ ] Given 24 h sem decisão (relógio simulado), Then o run vira `failed`/`approval_expired` e uma decisão posterior responde `409`; Given 23 h 59 min 59 s, Then ainda pode ser decidido.
- [ ] Given runs `awaiting_approval` no banco na subida da API, Then viram `failed`/`interrupted` antes de aceitar decisões; Given decisão num run pendente sem loop vivo, Then `409` e o run é marcado `interrupted`.
- [ ] Given A (sem aprovação) com trigger `agent` para B (com aprovação), When A conclui, Then o run de B pausa `awaiting_approval` com 0 execuções e não encadeia; When B é aprovado e conclui, Then o trigger de B é agendado como hoje; Given B rejeitado, expirado ou interrompido, Then não encadeia.
- [ ] Given uma decisão tentada depois de 24 h sem que o temporizador tenha disparado (relógio simulado), Then o run vira `approval_expired`, nada executa e a resposta é `409`.
- [ ] Given a reconciliação falhando na subida, Then a API sobe, e `approve`/`reject` num run pendente sem loop vivo respondem `409` e o marcam `interrupted`.
- [ ] Given falha ao gravar o run pendente, Then `POST /agents/:id/runs` responde `500` genérico, nenhuma tool executa e o loop pausado é descartado.
- [ ] Given um run encadeado de profundidade 3 aprovado e `completed`, Then o encadeamento seguinte nasce com `origin: agent`, `triggeredByRunId` do run aprovado e profundidade 4; Given profundidade 5, Then o limite se aplica como hoje.
- [ ] Given o cliente desconectando durante `approve`, Then a execução termina e o run é gravado.
- [ ] Given um run pendente cuja tool saiu do catálogo, Then o painel mostra só o id da tool e a proposta continua revisável.
- [ ] Given agentes com `requiresApproval = false`, Then os testes unitários e e2e das specs 0001–0012 passam sem mudar expectativa e o contrato de runs é o mesmo (acrescido de `requiresApproval: false`/`approval: null`).
- [ ] Given qualquer decisão, Then o log tem só os campos da R18; Given texto sentinela no motivo, na entrada e na saída das tools, Then nenhum log o contém e o motivo/entradas gravados passam por `redactSecrets`.
- [ ] Given o formulário de agente, Then há o campo "Exigir aprovação" com dica; Given o interruptor na lista e no detalhe, Then envia `PATCH` só com `requiresApproval`, atualiza na hora e faz rollback com aviso se a API recusar.
- [ ] Given o app e um run `awaiting_approval`, Then a lista mostra "Aguardando aprovação" e "Revisar"; o painel exibe cada chamada (tool, descrição, "sensível", entrada), as recusadas com observação, e "Aprovar e executar"/"Rejeitar"; botões desabilitados durante a chamada; `409`/`404`/rede/5xx com mensagem clara e atualização do run.
- [ ] Given "Rodar agente" num agente com aprovação cujo run pausa, Then o card mostra "O agente propôs executar N tool(s) e aguarda sua aprovação", com "Revisar", sem exibir saída nem erro.
- [ ] Given navegação por teclado, Then é possível ligar o toggle, revisar, aprovar e rejeitar com foco visível e anúncio em `aria-live`; sem overflow horizontal em 375/768/1280 com entrada de tool longa. (**verificação manual** no navegador.)
- [ ] Given `bun run lint`, `bun run check-types` e `bun run build`, Then passam; testes da API (unitários e e2e) e do app passam.
- [ ] Given Postgres e OpenAI reais, When o operador liga o toggle num agente com `get_temperature`, roda, revisa e aprova pela UI, Then o run termina `completed` e o histórico mostra a pausa e a decisão. (**verificação manual**: depende de banco e chave; se indisponível, registrar como pendência.)

## 7. O que fazer

1. **Domínio** (`modules/agents/domain/`): campo `requiresApproval` em `Agent`/`CreateAgentInput`/`UpdateAgentInput`; `awaiting_approval` em `LoopState` e na tabela de transições (`agent-loop-state.ts`); `awaiting_approval` em `RunStatus`; novos `StopReason` (`rejected`, `approval_expired`, `interrupted`) e `stopReason` nulo no pendente; tipo `StepApproval` em `RunStep`; constantes da §4.2 em `run.ts`; erros de domínio (`RunNotAwaitingApprovalError`, `RunApprovalAgentInactiveError`, entre outros que o desenho pedir); sem Nest, HTTP, SDK ou banco.
2. **Aplicação:** estender o `AgentLoop` para, quando o run exige aprovação, separar as chamadas **executáveis** das recusadas (R7), registrar a proposta e **pausar** antes da fase Agir, aguardando uma decisão por um port (ex.: uma "porta de aprovação" em memória que o `RunAgentUseCase` resolve ao aprovar, rejeitar, expirar ou descartar). Novos casos de uso `ApproveRunUseCase` e `RejectRunUseCase` (um handler por endpoint), e a reconciliação de runs pendentes na subida (R10). Ajustar o `RunAgentUseCase` para gravar o run pendente, devolver na pausa, **atualizar** o run ao decidir (R8), contar só o tempo ativo (R9), evitar a decisão duplicada (R11) e só agendar o encadeamento ao fim do run aprovado (R13). Nenhuma regra de aprovação no controller, no componente React ou no repositório.
3. **Infraestrutura:** coluna `agents.requires_approval boolean not null default false`; em `agent_runs`: novo valor de `run_status`, coluna `requires_approval`, `stop_reason` anulável apenas no pendente, atualização dos checks de consistência, coluna/estrutura para o `approval` por passo; método de **atualização** do run no `RunsRepository` (gravar o pendente e atualizar ao decidir, na mesma transação dos passos); migration Drizzle versionada em `apps/api/drizzle/` com backfill dos existentes.
4. **HTTP:** `requiresApproval` nos schemas Zod de agente; `POST /agents/:id/runs/:runId/approve` e `/reject` com schema do corpo (`reason`), mapeamento de erros (`404`/`409`/`400`), Swagger e `toResponse` com os campos novos.
5. **App (`apps/app`):** `requiresApproval` em `features/agents` (types, form, api); campo "Exigir aprovação" no `agent-form-sheet`; interruptor na lista e no detalhe com o padrão do `AgentStatusSwitch` (otimista, rollback, toast); em `features/runs`: tipos e rótulos de `awaiting_approval`, `stopReason` e `approval` (com fallback), hooks `useApproveRun`/`useRejectRun` que atualizam o detalhe e a lista, painel de revisão no `run-steps-sheet`, badge e ação "Revisar" no `runs-list`, aviso no `run-agent-card`.
6. **Logs:** `agent.run.approval` com os campos da R18.
7. **Testes** (sem rede, Docker nem OpenAI): unitários da máquina de estados, do `AgentLoop` com aprovação (tool simulada com contador de `execute`, relógio simulado para expiração e tempo ativo, aprovação concorrente), de normalização de entrada para revisão (limite de 2 000), da reconciliação na subida e dos limites; e2e HTTP de agentes (`requiresApproval`) e de runs (`approve`/`reject`, `409`/`404`/`400`, encadeamento); testes do app (formulário, interruptor com rollback, painel de revisão e estados, card de rodar); regressão das specs 0001–0012.
8. **Documentação e ADR** (R20).

## 8. O que não fazer

- Não executar **nenhuma** tool de agente com aprovação antes da decisão; não "pré-executar" nem simular com efeito.
- Não chamar o modelo de novo entre mostrar a proposta e executá-la; não alterar a entrada aprovada; não executar entrada diferente da exibida.
- Não confiar em `awaiting_approval` só em memória: o pendente é persistido; não deixar run pendente sem prazo nem sem desfecho possível.
- Não deixar a aprovação decidir sobre run de outro agente, nem executar duas vezes por decisão duplicada.
- Não aprovar run de agente inativo; não aplicar uma mudança de toggle ou de configuração a um run já iniciado.
- Não alterar o contrato nem o comportamento dos runs de agentes sem aprovação; não remover campos do `Run`.
- Não importar Nest, Drizzle ou HTTP no domínio ou no `AgentLoop`; não pôr regra de aprovação no controller, no componente ou no repositório.
- Não logar `goal`, entrada, saída, motivo nem conteúdo de tool; não gravar texto sem `redactSecrets`.
- Não implementar modo plano completo, aprovação por tool, edição de entrada, rejeição devolvida ao modelo, autenticação, notificações, polling nem retomada após reinício.
- Não adicionar dependência, fila ou worker; não chamar OpenAI, Open-Meteo, Tavily ou rede nos testes.
- Não afirmar que a aprovação é uma barreira de segurança contra um agente hostil (ver §9).

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | Esta spec quebra a premissa das specs 0003/0008 e do ADR 0003 ("run só é gravado ao terminar; sem `running`; síncrono"): passa a existir um run pausado, persistido e atualizado. Mexe nos mesmos arquivos de 0003/0008/0010 (`run.ts`, `agent-loop-state.ts`, `agent-loop.ts`, `run-trace.ts`, `run-agent.use-case.ts`, `runs.repository`, `schema.ts`, controller de runs). | ADR; reler esses arquivos no estado atual antes de codar; manter o fluxo dos agentes sem aprovação idêntico (R17) e cobrir com a regressão das specs anteriores. Não implementar em paralelo com outra spec que mexa neles. |
| Dependência | Migration em Postgres: novo valor em enum, colunas e checks (`agent_runs_outcome_consistent`, `agent_runs_stop_reason_consistent`). Migrations anteriores ainda não foram validadas num Postgres real. | Migration pequena e versionada; verificar num banco real e registrar pendência se não houver. |
| Risco       | **Retomada só em memória (D1):** o loop pausado vive no processo. Reinício, deploy ou queda perde o run pendente (vira `interrupted`); várias instâncias da API não se coordenam (a decisão pode cair numa instância sem o loop). | Documentar; premissa de instância única (como as cadeias em processo); `409` + `interrupted` quando não há loop vivo (R10); retomada por reconstrução do histórico fica como evolução. |
| Risco       | **Espera mantém recursos:** cada run pendente segura um loop e um timer em memória por até 24 h. Sem teto, muitos pendentes acumulam memória. | Prazo de 24 h; premissa de uso local; teto de pendentes por agente fica como Q5 (não bloqueante). |
| Risco       | **A aprovação não é fronteira de segurança:** o produto não tem autenticação; qualquer um que alcance a API pode aprovar, e um agente com `run_command` e um cliente HTTP na allowlist poderia chamar o próprio `approve`. | Documentar a limitação em `ARCHITECTURE.md`; não liberar clientes de rede na `RUN_COMMAND_ALLOWLIST`; autenticação segue como evolução. |
| Risco       | O que o operador vê pode diferir do que executa (corte, redação de segredo). | R6: exibe a entrada íntegra e recusa a que não cabe na revisão; a redação de segredos é só visual; execução usa a entrada validada original. |
| Risco       | Run encadeado pendente passa despercebido (sem notificação nem polling) e expira em 24 h. | Expiração explícita e visível no histórico; badge na lista de runs; indicador por agente fica como R21 (Could) e Q4. |
| Risco       | A lista de runs devolve só os 50 mais recentes (`RUN_LIST_LIMIT`): um run pendente muito antigo, empurrado por 50 runs mais novos do mesmo agente dentro de 24 h, sairia da lista e não poderia ser revisado pela UI (expiraria sozinho). | Improvável em uso local; aceito neste corte (Q5 cobre o teto de pendentes); ordenar pendentes primeiro mudaria o contrato da lista e fica como evolução. |
| Risco       | Fadiga de aprovação (aprovar sem ler) ou, ao contrário, fricção alta em agentes de 5 iterações (até 5 pausas). | Aprovação só no agente que o operador marcou; exibir tool, descrição e marca "sensível"; aprovação seletiva por tool e modo plano completo ficam como evolução (Q1). |
| Dependência | Spec 0012 (cache): decisões do modelo podem vir do cache, mas as tools continuam sendo executadas pelo **loop**, portanto o gate de aprovação continua valendo para decisões cacheadas. | Não alterar o `AgentLoop` de forma que o cache o contorne; teste de regressão quando a 0012 for implementada. |
| Risco       | Mudança de enum (`status`) quebra o app ou integrações que assumem só `completed`/`failed`. | Rótulos com fallback no app (R17); atualizar o schema Zod do app no mesmo corte. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun run lint`, `bun run check-types`, `bun run build` (raiz)
  - `bun run --filter=api test`, `bun run --filter=api test:e2e`, `bun run --filter=app test`
  - Manual (exige Postgres; a execução real exige `OPENAI_API_KEY`): `bun run --filter=api db:migrate`, `bun run dev`, ligar "Exigir aprovação" num agente com `get_temperature` liberada, rodar, revisar e aprovar; repetir e rejeitar; reiniciar a API com um run pendente e conferir `interrupted`; conferir em 375/768/1280 e por teclado.
- **Evidência esperada:**
  - Testes unitários da máquina de estados, do `AgentLoop` com aprovação (0 chamadas ao `execute` antes da decisão, tempo ativo, expiração, concorrência, entrada de 2 000 vs. 2 001), da reconciliação e dos limites; e2e de agentes e de runs (`approve`/`reject`/`409`/`404`/`400`, encadeamento); testes do app; regressão das specs 0001–0012 sem mudar expectativa.
  - A migration, o reinício real e a execução real na OpenAI só são declarados verificados se testados em banco e chave reais; senão, registrar como pendência (como nas specs 0003, 0008, 0010 e 0011).
- **Comportamento observável:** com o toggle desligado tudo funciona como antes; com ele ligado, o run pausa em "Aguardando aprovação" antes de qualquer efeito, o operador revê a proposta, e aprova (a tool roda e o run segue) ou rejeita (nada roda e o run falha com o motivo); a decisão fica registrada no histórico.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Decisão (usuário, 2026-12-14): o campo é um **booleano por agente** e um **toggle na UI**; com ele ativo, **nada executa sem aprovação/revisão**, "similar ao modo plano". | Define escopo e o contrato do agente. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14): pré-spec confirmado com a leitura **"pausar a cada pedido de tool e aprovar o lote"** (e não plano completo). | Define fluxo, estados e endpoints. | Não (confirmada) | Usuário/produto |
| D1 — **Decisão (usuário, 2026-12-14, confirmada):** o loop pausado **fica em memória** e o run pendente é **persistido** só para visibilidade e auditoria; reinício ⇒ `interrupted` (sem retomada). Alternativa: persistir o histórico de mensagens do loop e reconstruir o loop ao aprovar (sobrevive a reinício, mas exige guardar texto sem corte e mais migrations). | Complexidade, retenção de dado sensível e confiabilidade. Escolhi a opção simples, na linha do ADR 0003 e das cadeias em processo. | Não (confirmada) | Engenharia/produto |
| D2 — **Decisão (usuário, 2026-12-14, confirmada):** o `POST /agents/:id/runs`, `approve` e `reject` **seguem síncronos até o próximo desfecho** (terminal ou pausa), sem nova API de polling nem `running` persistido. Alternativa: `POST` devolver imediatamente o run e a UI fazer polling. | Compatível com o contrato atual e o app; limita a espera da requisição a 60 s ativos. | Não (confirmada) | Engenharia |
| Q1 — O modo "plano completo" (aprovar um plano em texto uma vez e executar tudo) é desejado como evolução? E aprovação só para tools `sensitive` ou por tool? Default: **não neste corte**. | Reduz fricção em agentes de até 5 iterações; exigiria nova spec. | Não | Produto |
| Q2 — Ao rejeitar, o run **encerra** (default) ou a rejeição volta ao modelo como observação para ele propor outra ação? | Hoje: simples e previsível; alternativa permite diálogo, mas amplia o loop e as pausas. | Não | Produto |
| Q3 — Prazo de decisão de **24 h** (`RUN_APPROVAL_TTL_MS`) e teto de entrada revisável de **2 000** caracteres (`STEP_TEXT_MAX_LENGTH`) são adequados? Default: sim, ajustáveis por constante. | Chamadas com entrada maior são recusadas em vez de aprovadas. | Não | Produto/engenharia |
| Q4 — Como o operador descobre runs encadeados pendentes (sem login nem notificação)? Default: só ao abrir o detalhe do agente; indicador por agente (R21) e notificações ficam como evolução. | Risco de expirar sem ser visto. | Não | Produto |
| Q5 — Teto de runs pendentes por agente (ex.: 10) para limitar memória? Default: **sem teto** (uso local, prazo de 24 h). | Memória e acúmulo de pendências. | Não | Engenharia |
| Premissa: o gate vale para **toda** tool do catálogo, inclusive as de memória (`remember`, `forget`, `note`) e `search_knowledge` forçada, e não só as `sensitive`. | Mais pausas, regra simples e sem brecha; segue o pedido "nada pode ser executado". | Não | Produto |
| Premissa: chamadas recusadas por regra (não liberada, entrada inválida, acima do limite) **não** pedem aprovação, pois nada executa. | Menos ruído; a proposta só mostra o que de fato rodaria. | Não | Engenharia |
| Premissa: agente `single_shot` ou sem tools liberadas com o toggle ligado **não pausa** (não há tool a aprovar); a UI avisa. | Evita bloquear o agente sem motivo; o toggle fica inócuo nesses casos. | Não | Produto |
| Premissa: o campo é **snapshot por run**: mudar o toggle ou o agente não afeta runs em andamento; desligar o toggle **não** libera run já pendente. | Evita brecha de execução por troca de configuração. | Não | Engenharia |
| Premissa: não há "quem aprovou" (o produto não tem login); registra-se `decidedAt`. | Auditoria limitada; autenticação é outra spec. | Não | Produto |
| Premissa: uma instância única da API; a aprovação por outra instância não é suportada. | Sem coordenação distribuída (como as cadeias em processo). | Não | Engenharia |
| Premissa: textos da interface e mensagens da API em pt-BR; a ação principal chama-se "Aprovar e executar" e a secundária "Rejeitar". | Consistência com a UI atual. | Não | Produto |
| Premissa: a retenção das propostas, entradas e motivos segue a dos passos (até o agente ser removido). | Mesma regra da spec 0003/0008. | Não | Usuário/produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-14 | Spec criada a partir do pedido do usuário: modo de aprovação por agente (booleano com toggle na UI) em que nenhuma tool executa sem aprovação/revisão, similar ao modo plano; pré-spec confirmado (pausa por iteração, aprovar/rejeitar o lote; modo plano completo fica como evolução). | Dar ao operador controle prévio sobre efeitos de tools (`run_command`, memória, rede) em agentes sensíveis, hoje executadas sem revisão. |
| 2026-12-14 | Auditoria (refine-spec, modo patch, sem mudar escopo, prioridades nem requisitos): R6 mede o limite de 2 000 caracteres sobre o JSON já redigido (o texto que o passo realmente grava); R8 cobre falha ao gravar o run pendente; R9 troca a "reconciliação" vaga por decisão tardia sem temporizador (máquina suspensa); R10 define o comportamento quando a reconciliação na subida falha; R13 exige preservar origem e profundidade do encadeamento ao aprovar; R14 diz de onde vêm descrição e marca "sensível" (`GET /tools`); R18 fixa os nomes dos eventos de log; R4 e §5 cobrem desconexão do cliente em `approve`; risco da lista limitada a 50 runs; seis Acceptance Criteria novos. | Critérios vagos ou não testáveis, dados da UI sem fonte definida e brechas de execução (entrada cortada, profundidade de cadeia, falha de gravação) encontradas ao conferir contra `step-text.ts`, `agent-loop-state.ts`, `schema.ts` e `run-agent.use-case.ts`. |
| 2026-12-14 | Implementação (`implement-me`): R1–R20 entregues (API, migrations, app, docs, ADR 0012). Desvios: o `CHECK` de `stop_reason` do ramo `completed` ganhou `is not null` explícito (com a coluna anulável o `NULL` passava); o card "Rodar agente" informa "N tools" e aponta para "Revisar" no histórico em vez de ter o botão próprio; erro de rede ao decidir mantém o motivo digitado e os botões (o retry é o próprio "Aprovar e executar"/"Rejeitar"), sem botão "Tentar novamente" separado. R21 não implementado. | Descoberto ao testar as migrations num Postgres real; demais por escolha de menor mudança. |
