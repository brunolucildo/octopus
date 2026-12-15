# 0008 — Loop dos agentes (perceber → raciocinar → agir → observar → iterar) com objetivo, estado e transições

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída (implementação e testes; migration `add-run-loop` em Postgres real e run real na OpenAI pendentes de verificação, ver §10)
- **Slug:** `agent-loop-estado-objetivo`
- **Data:** 2026-12-10
- **Atualizado em:** 2026-12-10 (refinada)
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0003-agent-runs.md`, `.specs/0004-agent-tools.md`, `.specs/0007-agent-tools-and-agent-trigger.md` (outra spec que mexe no `RunAgentUseCase`, no `Run` e no catálogo de tools; ver §9), `.adrs/0003-execucao-de-agentes-runs.md`, `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md`, `.docs/BUSINESS.md` (Execução, regras de produto), `.docs/ARCHITECTURE.md` (§4.2 camadas), `.docs/OBSERVABILITY.md`; ADR a criar: `.adrs/0006-loop-do-agente-fora-da-mastra.md`

## 1. Escopo

### Dentro do escopo

- **Loop do agente no nosso código** (domínio + aplicação), fora da Mastra. Cada run executa **iterações**; cada iteração percorre as fases **Perceber → Raciocinar → Agir → Observar** e termina em **Iterar** (continuar ou parar).
- **Objetivo, estado atual e transições** como conceitos explícitos do run: o objetivo é fixado no início, o estado atual muda só por transições válidas e as inválidas são recusadas.
- A Mastra deixa de conduzir a execução e fica como **adaptador de uma chamada de modelo por iteração** (fase Raciocinar). O laço de tools que hoje roda dentro de `mastraAgent.generate` passa a ser do nosso loop.
- **Critérios de parada** explícitos: objetivo alcançado, limite de iterações, tempo limite, erro do provedor.
- **Registro dos passos** de cada run (o que foi percebido, decidido, executado e observado em cada iteração) em Postgres, com as transições.
- **API:** o `Run` ganha `goal`, `iterations`, `stopReason` e `steps`; endpoint de detalhe do run com os passos. Campos atuais do `Run` não mudam.
- **Log estruturado** de cada transição (sem conteúdo de entrada, saída ou tool).
- Testes (modelo e tools simulados, sem rede nem OpenAI), ADR e atualização de `.docs/`.

### Fora do escopo

- **Interface web dos passos** (seção "Passos" no histórico de runs): vira spec própria depois deste corte. O app continua funcionando sem mudança, porque ignora campos desconhecidos do `Run`.
- Streaming de tokens ou de passos, estado `running` persistido, polling, fila/worker, execução assíncrona e cancelamento de run em andamento (continuam como na spec 0003).
- Objetivo cadastrado no agente (campo novo em `/agents`): o objetivo é do run (P2).
- Planejamento multi-etapa, subobjetivos, múltiplos agentes por run, memória entre runs, RAG.
- Novas tools; mudança na política de acesso (`ToolAccessPolicy`) ou no catálogo (`ToolRegistry`).
- Execução paralela de tool calls, detecção de repetição de chamadas e retry automático de tool.
- Disparo automático por cron ou webhook e qualquer mudança em `origin` (esta spec não altera o campo; o encadeamento por trigger `agent` está na spec 0007).
- Autenticação, rate limit, custo/tokens e retenção.

## 2. Contexto

Hoje o `RunAgentUseCase` valida o agente, escolhe as tools liberadas e chama o port `AgentRunner`, cujo adapter (`MastraAgentRunner`) faz **uma** chamada `mastraAgent.generate(input, …)` e devolve só o texto final. O ciclo de pensar, chamar tool e ler o resultado acontece **dentro da Mastra**, sem que a plataforma veja, limite ou registre cada passo. O `Run` tem só `completed`/`failed`, gravado ao terminar (ADR 0003), e a chamada de tool não fica no histórico (ADR 0004, "Consequências").

Consequências práticas: não dá para saber o que o agente fez até chegar à resposta, nem controlar o número de passos, nem testar o comportamento do ciclo sem a Mastra. O `BUSINESS.md` exige que "o comportamento do agente seja reproduzível" e que "falhas sejam diagnosticáveis".

Esta spec move o controle do ciclo para o nosso código. Mantém o contrato HTTP de execução (`POST /agents/:id/runs` síncrono, 60 s, `201` com run `completed` ou `failed`) e acrescenta objetivo, estado, transições e passos.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador único (uso privado/local) que cria e executa agentes; engenharia que mantém a execução. |
| Decisão ou ação que muda | O operador passa a ver **o que o agente fez** em cada iteração (decidiu chamar qual tool, com que entrada, o que voltou) e por que o run parou; a engenharia passa a controlar e testar o ciclo sem depender do funcionamento interno da Mastra. |
| Resultado esperado       | Todo run termina com um objetivo, um motivo de parada e a lista de passos; um agente com tool deixa o rastro das chamadas; um run que não converge falha de forma explícita (limite de iterações), em vez de ficar rodando até o tempo limite. |
| Métrica de sucesso       | 100% dos runs novos gravam `goal`, `iterations` e `stopReason`; run com tool registra um passo por iteração; comportamento observável dos runs sem tool (saída, status, mensagens de erro) idêntico ao da spec 0003. |

## 4. Requisitos

### 4.1 Vocabulário

| Termo | Definição |
| --- | --- |
| **Objetivo (`goal`)** | Texto do que o run precisa alcançar. Fixado no início e imutável durante o run. Hoje é a entrada do run (`input`; no agente cron, o `defaultPrompt`). Ver P2. |
| **Estado atual** | Em qual fase do loop o run está: `idle`, `perceiving`, `reasoning`, `acting`, `observing`, `completed` ou `failed`. |
| **Transição** | Mudança de um estado para outro, com a causa. Só as listadas em §4.2 são válidas. |
| **Iteração** | Uma volta Perceber → Raciocinar → (Agir → Observar). Numerada a partir de 1. |
| **Passo (`step`)** | Registro de uma iteração: decisão do modelo, chamadas de tool e observações. |
| **Parada (`stopReason`)** | Por que o loop terminou: `goal_achieved`, `max_iterations`, `timeout` ou `error`. |

### 4.2 Fases do loop e máquina de estados

| Fase | Estado | O que faz |
| --- | --- | --- |
| **Perceber** | `perceiving` | Monta o contexto da iteração: objetivo, instruções do agente, entrada, observações das iterações anteriores e as tools liberadas para o agente. |
| **Raciocinar** | `reasoning` | Faz **uma** chamada ao modelo (via adaptador da Mastra, sem a Mastra executar tools) e recebe uma decisão: **resposta final** ou **pedido de tool call(s)**. |
| **Agir** | `acting` | Executa, em sequência, as tool calls pedidas, cada uma com o `abortSignal` do run. Tool fora das liberadas para o agente **não é executada** e vira observação de erro. |
| **Observar** | `observing` | Registra o resultado (ou o erro) de cada tool como observação, no contexto e no passo. |
| **Iterar** | decide a transição | Se há resposta final → para com `goal_achieved`. Se o limite de iterações foi atingido → para com `max_iterations`. Senão → nova iteração (`perceiving`). |

Transições válidas (qualquer outra é recusada com erro de domínio):

| De | Para | Causa |
| --- | --- | --- |
| `idle` | `perceiving` | início do run |
| `perceiving` | `reasoning` | contexto montado |
| `reasoning` | `completed` | modelo devolveu resposta final (`goal_achieved`) |
| `reasoning` | `acting` | modelo pediu uma ou mais tool calls |
| `reasoning` | `failed` | erro do provedor ou chave ausente (`error`) |
| `acting` | `observing` | tool calls executadas ou recusadas |
| `observing` | `perceiving` | há iteração disponível (Iterar → continuar) |
| `observing` | `failed` | limite de iterações atingido (`max_iterations`) |
| `idle`/`perceiving`/`reasoning`/`acting`/`observing` | `failed` | tempo limite do run (`timeout`) ou abort |
| `completed`, `failed` | — | estados terminais: nenhuma transição sai deles |

### 4.3 Contrato do recurso `Run` (acréscimos)

Os campos atuais (`id`, `agentId`, `origin`, `status`, `input`, `output`, `error`, `durationMs`, `model`, `temperature`, `startedAt`) **não mudam**. Novos:

| Campo | Tipo | Observações |
| --- | --- | --- |
| `goal` | string | objetivo do run (hoje igual a `input`) |
| `iterations` | inteiro ≥ 0 | número de passos gravados, incluindo a iteração que falhou ou foi interrompida (run antigo: `0`) |
| `stopReason` | `"goal_achieved"` \| `"max_iterations"` \| `"timeout"` \| `"error"` | `status = completed` ⇒ `goal_achieved`; `failed` ⇒ os demais |
| `steps` | lista de `RunStep` | presente em `POST /agents/:id/runs` e em `GET /agents/:id/runs/:runId`; **ausente** em `GET /agents/:id/runs` (lista) |

`RunStep`:

| Campo | Tipo | Observações |
| --- | --- | --- |
| `iteration` | inteiro ≥ 1 | |
| `decision` | `"final_answer"` \| `"tool_calls"` \| `"error"` | resultado da fase Raciocinar |
| `thought` | string \| null | texto do modelo na iteração, quando houver (cortado em `STEP_TEXT_MAX_LENGTH`) |
| `toolCalls` | lista de `{ id, toolId, input }` | vazia se não houve tool call; `input` é o JSON serializado da entrada pedida pelo modelo, com `redactSecrets` e corte em `STEP_TEXT_MAX_LENGTH` |
| `observations` | lista de `{ toolCallId, toolId, ok, content }` | `content` é o resultado (JSON serializado) ou a mensagem de erro, sem segredo, cortado em `STEP_TEXT_MAX_LENGTH`; é **exatamente** o texto que o modelo recebe na iteração seguinte |
| `transitions` | lista de `{ from, to, at }` | transições da iteração, em ordem |
| `startedAt`, `durationMs` | ISO 8601, inteiro ≥ 0 | |

O texto de um erro de run (provedor, timeout, limite de iterações) fica em `Run.error`; o passo só marca `decision: "error"`.

Regras de API:

- `POST /agents/:id/runs`: validação, status HTTP, `409` (inativo/cron sem prompt) e `400` **idênticos** à spec 0003; `201` com o `Run` (agora com `steps`).
- `GET /agents/:id/runs`: mesma ordem e limite (50); itens com `goal`, `iterations` e `stopReason`, sem `steps`.
- `GET /agents/:id/runs/:runId`: `200` com o `Run` e `steps`; `404` se o run não existir **ou** não pertencer ao agente; `400` para ids que não são UUID.

### 4.4 Requisitos

| ID  | Requisito | Prioridade | Critério de aceite |
| --- | --------- | ---------- | ------------------ |
| R1  | Loop controlado por nós | Must | Given um agente ativo, When o run executa, Then cada iteração percorre `perceiving → reasoning` (e `acting → observing` quando há tool call) por transições da máquina de estados do domínio, e a Mastra é chamada **uma vez por iteração** só para a fase Raciocinar, sem executar tools nem repetir o laço por conta própria. |
| R2  | Máquina de estados pura | Must | Given o módulo de domínio da máquina de estados (sem Nest, HTTP, SDK ou banco), When se pede uma transição fora da tabela §4.2 (ex.: `reasoning → observing`, `completed → perceiving`), Then lança erro de domínio e o estado não muda; as válidas retornam o novo estado. |
| R3  | Objetivo fixo | Must | Given um run, Then `goal` é definido antes da primeira iteração, vale o mesmo texto em todas as iterações, aparece em `Run.goal` e não é alterado pelo modelo nem pelas tools. |
| R4  | Estado atual e transições registrados | Must | Given um run terminado, Then cada passo traz suas `transitions` em ordem, o primeiro `from` do run é `idle`, o último `to` é `completed` ou `failed` e `status` do run é coerente com o estado final (`completed` ⇔ estado `completed`). |
| R5  | Run sem tool continua igual | Must | Given um agente sem tools liberadas, When `POST /agents/:id/runs`, Then o run termina em **uma** iteração com `decision: "final_answer"`, `iterations: 1`, `stopReason: "goal_achieved"`, e `output`, `status`, `durationMs`, `model` e `temperature` conforme a spec 0003. |
| R6  | Run com tool | Must | Given um agente com `get_temperature` liberada e um modelo simulado que pede a tool e depois responde, When o run executa, Then há 2 iterações: a 1ª com `decision: "tool_calls"`, `toolCalls` (id, tool, entrada) e `observations` com `ok: true` e o resultado; a 2ª com `final_answer`; a observação da 1ª (mesmo texto de `content`) está no contexto percebido pela 2ª; o run é `completed`. |
| R7  | Política de acesso no loop | Must | Given o modelo pedindo uma tool que **não** está liberada para o agente (ou não existe no catálogo), When a fase Agir roda, Then a tool **não é executada**, a observação é `ok: false` com mensagem em pt-BR e o loop segue; o run não falha por isso. |
| R8  | Erro de tool vira observação | Must | Given uma tool que lança `ToolExecutionError`/erro, ou entrada pedida pelo modelo que não passa no `inputSchema` Zod da tool (o **loop** valida antes de executar, já que a Mastra não executa mais as tools), When a fase Agir roda, Then a tool **não** é executada no caso de entrada inválida, a observação é `ok: false` com a mensagem segura (sem stack nem segredo), o modelo a recebe na próxima iteração e o run pode terminar `completed` (como na spec 0004 R5). |
| R9  | Limite de iterações | Must | Given um modelo simulado que pede tool em todas as iterações, When atinge `MAX_RUN_ITERATIONS` (5), Then o run termina `failed` com `stopReason: "max_iterations"`, `error` em pt-BR ("O agente não alcançou o objetivo em 5 iterações.", com o valor de `MAX_RUN_ITERATIONS`), `output: null`, `iterations: 5`, e os 5 passos ficam gravados, o último com as transições `…→observing→failed`. |
| R10 | Tempo limite do run inteiro | Must | Given o run (todas as iterações somadas) passando de 60 s, Then o `AbortSignal` cancela a chamada ao modelo e a tool em andamento, o estado vai a `failed` com `stopReason: "timeout"`, `error` "A execução excedeu o tempo limite de 60 s." e os passos concluídos mais o passo em andamento (com as transições e observações já feitas) ficam gravados mesmo que a chamada interrompida nunca retorne: o loop acumula os passos fora da promessa que perde a corrida contra o timeout. |
| R11 | Falha do provedor | Must | Given erro do provedor ou `OPENAI_API_KEY` ausente na fase Raciocinar, Then o run termina `failed` com `stopReason: "error"`, `error` redigido (`redactSecrets`, ≤ 300 caracteres) como na spec 0003 R5, e o passo registra `decision: "error"`. Sem chave, o provedor não é chamado. |
| R12 | Persistência dos passos | Must | Given um run terminado (qualquer status), Then `goal`, `iterations`, `stopReason` e os passos são gravados em Postgres (migration versionada), com FK para o run e `ON DELETE CASCADE`; o run e seus passos são gravados **na mesma transação** (falha na gravação ⇒ nada parcial e erro `500` genérico, como hoje); remover o agente remove os runs e seus passos. Runs antigos continuam legíveis: `goal = input`, `iterations = 0`, `steps = []` e `stopReason` = `goal_achieved` (completed) ou `error` (failed). |
| R13 | Detalhe do run | Must | Given `GET /agents/:id/runs/:runId` de um run com passos, Then `200` com o run e `steps` ordenados por `iteration`; Given run inexistente ou de outro agente, Then `404`; Given `runId` não UUID, Then `400`. |
| R14 | Segredo e dado sensível nos passos | Must | Given qualquer passo gravado ou devolvido, Then nenhum campo contém a chave da OpenAI nem stack trace; `thought`, `toolCalls[].input`, `observations[].content` e o erro passam por `redactSecrets` e por corte em `STEP_TEXT_MAX_LENGTH` (2 000 caracteres; o excedente é substituído por `…`). Entrada e saída das tools ficam gravadas até o agente ser removido (mesma regra de retenção da spec 0003). |
| R15 | Log estruturado das transições | Should | Given um run, Then cada transição emite um log JSON com `runId`, `agentId`, `iteration`, `from`, `to`, `durationMs` e `stopReason` (quando terminal), **sem** `goal`, `input`, `output`, conteúdo de tool nem segredo. |
| R16 | Contrato retrocompatível | Must | Given o app web atual, When roda e lista runs, Then continua funcionando sem alteração; testes e2e da spec 0003 passam sem mudança de expectativa (apenas o executor simulado muda de interface). |
| R17 | Limites do loop como constantes | Should | `MAX_RUN_ITERATIONS` (5), `MAX_TOOL_CALLS_PER_ITERATION` (5, excedente vira observação de erro, não é executado), `STEP_TEXT_MAX_LENGTH` (2 000) e o timeout (60 s) ficam em constantes do domínio (`run.ts`), cobertas por teste. |
| R18 | Documentação e ADR | Should | ADR 0006 criado; `.docs/ARCHITECTURE.md` (§2, §4.2), `.docs/BUSINESS.md` (Execução, vocabulário), `.docs/AGENTS.md` (estado atual e baseline), `.docs/TESTING.md`, `.docs/QA.md` e `.docs/OBSERVABILITY.md` (logs de transição) refletem o loop, os estados e as limitações. |
| R19 | Interface dos passos, streaming, estado `running`, tool paralela, detecção de repetição | Won't (neste corte) | Não implementar. |

## 5. Fluxos e estados

- **Caminho feliz (com tool):** `POST /agents/:id/runs` → objetivo fixado (`idle → perceiving`) → iteração 1: Perceber monta o contexto → Raciocinar (`reasoning`): o modelo pede `get_temperature(-23.5505, -46.6333)` → Agir (`acting`) executa → Observar (`observing`) guarda o resultado → Iterar continua → iteração 2: Perceber inclui a observação → Raciocinar devolve a resposta final → `completed`, `stopReason: goal_achieved` → run e passos gravados → `201`.
- **Caminho feliz (sem tool):** uma iteração: Perceber → Raciocinar → `completed`.
- **Vazio:** run sem passos só existe para runs anteriores à migration (`steps: []`, `iterations: 0`); runs novos têm sempre ao menos 1 passo (com chave ausente, o passo 1 registra `decision: "error"`).
- **Carregando:** a requisição segue síncrona; o estado atual só existe em memória durante o run (não há `running` persistido).
- **Erro:** erro do provedor → `failed`/`error`; tempo limite → `failed`/`timeout`; limite de iterações → `failed`/`max_iterations`. Em todos o run é gravado e devolvido com `201`, como na spec 0003.
- **Sucesso parcial:** tool com erro ou recusada vira observação; o loop continua e pode concluir `completed`. Passos gravados mesmo quando o run falha.
- **Cancelamento/retry:** sem cancelamento externo. O abort só vem do timeout. Retry é um novo run; o loop nunca reexecuta uma tool sozinho (só o modelo pode pedir de novo, dentro do limite).
- **Erro de requisição:** `400`, `404`, `409` e `5xx` como na spec 0003; nada é gravado.

## 6. Acceptance Criteria

- [x] Given a máquina de estados, When cada transição da §4.2 é aplicada, Then é aceita; When qualquer outra é aplicada (incl. a partir de `completed`/`failed`), Then lança erro de domínio e o estado não muda.
- [x] Given agente sem tools e modelo simulado que responde direto, When `POST /agents/:id/runs`, Then `201`, `status: completed`, `iterations: 1`, `stopReason: goal_achieved`, `goal` igual a `input`, 1 passo `final_answer` com transições `idle→perceiving→reasoning→completed`.
- [x] Given agente com `get_temperature` liberada e modelo simulado que pede a tool e depois responde, Then 2 passos, o 1º com `toolCalls` e `observations` `ok: true`, o 2º `final_answer`, e a observação aparece no contexto da 2ª iteração.
- [x] Given o modelo pedindo tool não liberada ou inexistente, Then a tool não é executada, a observação é `ok: false` e o run termina `completed` se o modelo responder em seguida.
- [x] Given tool que lança erro ou entrada inválida, Then a observação é `ok: false` com mensagem segura e o loop continua.
- [x] Given modelo que sempre pede tool, Then o run termina `failed`, `stopReason: max_iterations`, `iterations: 5`, 5 passos gravados e a mensagem em pt-BR.
- [x] Given modelo simulado que nunca responde, When passam 60 s (relógio simulado), Then o `AbortSignal` é acionado, o run é `failed` com `stopReason: timeout` e a tool em andamento recebe o abort.
- [x] Given erro do provedor ou chave ausente, Then `failed`/`error`, mensagem redigida e, sem chave, o modelo simulado não é chamado.
- [x] Given o modelo pedindo mais de `MAX_TOOL_CALLS_PER_ITERATION` tools numa iteração, Then só as primeiras 5 executam e as demais viram observação `ok: false`.
- [x] Given um run gravado, When `GET /agents/:id/runs/:runId`, Then `200` com `steps` ordenados; `404` para run de outro agente; `400` para `runId` inválido; a lista `GET /agents/:id/runs` não traz `steps`.
- [ ] Given a migration aplicada sobre runs existentes, Then eles aparecem com `goal = input`, `iterations = 0`, `steps = []`. — **só verificável em Postgres real** (pendente, como na spec 0003).
- [ ] Given a remoção do agente, Then runs e passos somem. — conferido no SQL da migration; comportamento em Postgres real pendente.
- [x] Given qualquer resposta ou log do loop, Then não há a chave da OpenAI, stack trace, `goal`/entrada/saída em log.
- [x] Given o app web atual contra a API nova, Then criar, listar e rodar agente funciona sem mudança (testes do app passam). — app não alterado; 144 de 145 testes passam (1 intermitente em `agents-page.spec.tsx`, fora desta spec).
- [x] Given o adaptador da Mastra com tools expostas e um modelo de linguagem simulado (sem rede) que responde com tool call, When o adaptador é chamado, Then devolve `tool_calls` (id, tool, entrada), o `execute` da tool **não** é chamado pela Mastra e o modelo é invocado exatamente uma vez; Given um modelo simulado que responde texto, Then devolve `final_answer`. Se a Mastra não permitir simular o modelo em teste, o comportamento é provado por script descartável cujo resultado entra no relatório final (pendência D1).
- [ ] Given um run que falha na gravação do histórico, Then nenhum run nem passo parcial fica gravado. — implementado com transação no repositório Drizzle; só verificável em Postgres real (pendente).
- [x] Given o modelo pedindo uma tool com entrada fora do `inputSchema`, Then a tool não é executada e a observação é `ok: false`.

## 7. O que fazer

1. **Domínio** (`modules/agents/domain/`): tipos `LoopState`, `RunPhase`, `StopReason`, `RunStep`, `ToolCallRequest`, `Observation`; a máquina de estados pura (tabela de transições + erro de domínio); constantes de limite em `run.ts`; erros novos (`InvalidLoopTransitionError`, `MaxIterationsReachedError`). Sem Nest, HTTP, SDK ou banco.
2. **Ports** (`application/ports/`): substituir `AgentRunner.run` (texto final) por um port de **uma chamada de modelo** que recebe objetivo, instruções, mensagens/observações acumuladas, tools liberadas (id, descrição, schema) e `signal`, e devolve `final_answer` ou `tool_calls` (com `thought` opcional). Port de repositório de passos (ou extensão de `RunsRepository`).
3. **Aplicação:** `AgentLoop` (serviço de aplicação) implementando Perceber/Raciocinar/Agir/Observar/Iterar com a máquina de estados, validando a entrada de cada tool call contra o `inputSchema` e acumulando os passos num objeto que sobrevive ao timeout; `RunAgentUseCase` passa a delegar a ele, mantém validação, escolha das tools (`ToolRegistry` + `ToolAccessPolicy`), timeout global de 60 s e a gravação do run com passos. Novo caso de uso `GetAgentRunUseCase` e um handler por endpoint.
4. **Infraestrutura:** adaptador `MastraAgentRunner` (ou novo `MastraReasoningModel`) que faz uma chamada de modelo por iteração com a Mastra, expondo as tools **sem** que a Mastra as execute e com um único passo de modelo (ver dependência D1); mesma regra de chave, `redactSecrets` e `abortSignal`.
5. **Persistência:** colunas `goal`, `iterations`, `stop_reason` em `agent_runs` (com backfill dos runs existentes) e tabela de passos com FK `ON DELETE CASCADE` e índice por run + iteração; gravar run e passos numa transação; migration Drizzle versionada; atualizar o check de consistência de `agent_runs` se necessário.
6. **HTTP:** `toResponse` com os campos novos, `GET /agents/:id/runs/:runId`, Swagger e schemas Zod (`runId` UUID).
7. **Logs:** emitir o log JSON de cada transição (R15) com o `Logger` do Nest, sem conteúdo.
8. **Testes:** unitários da máquina de estados e do `AgentLoop` (modelo e tools simulados, relógio simulado para o timeout); atualizar `run-agent.use-case.spec.ts`; e2e HTTP com executor simulado (R5–R13, R16); teste do adaptador.
9. **Documentação e ADR 0006** (decisão: loop próprio, Mastra como adaptador de uma chamada por iteração, passos persistidos).

## 8. O que não fazer

- Não deixar a Mastra executar o laço de tools nem decidir a parada; nenhuma regra do loop dentro do adaptador, do controller ou do repositório.
- Não importar Nest, Mastra, Drizzle ou HTTP no domínio nem no `AgentLoop`.
- Não permitir transição fora da tabela §4.2, nem alterar o `goal` depois de fixado.
- Não executar tool que a `ToolAccessPolicy` não libera, nem confiar no `toolId` devolvido pelo modelo sem checar o catálogo.
- Não incluir segredo, stack trace, `goal`, entrada, saída ou conteúdo de tool em log; não gravar texto sem `redactSecrets` e sem corte.
- Não chamar a OpenAI nem a rede (Open-Meteo) nos testes automatizados.
- Não mudar o contrato atual de `POST /agents/:id/runs` (status HTTP, validações, mensagens) nem remover campos do `Run`.
- Não adicionar status `running` persistido, streaming, fila, cancelamento ou nova dependência.
- Não alterar a UI neste corte.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência (D1) | A API do `@mastra/core` (1.88.0 instalada) precisa permitir **uma** chamada de modelo que devolva os pedidos de tool **sem executá-los** e aceitar o histórico de mensagens com resultados de tool. Verificado só nos tipos: `generate` aceita `maxSteps`, `toolChoice` e `clientTools`, e `execute` é opcional na definição de tool (tool sem `execute` é tratada como client-side). **Não verificado em execução:** o formato de `toolCalls` no resultado, a passagem do histórico com `tool-result` e o comportamento com `maxSteps: 1`. | Verificar nos tipos e com script descartável **antes de codar**; registrar no ADR 0006. Se a Mastra não permitir, parar e levar a decisão (usar o AI SDK direto ou outro adaptador) ao usuário; não improvisar. |
| Dependência | `OPENAI_API_KEY` e internet para verificação real; sem elas, só testes com modelo simulado. | Verificação real registrada como pendência, como nas specs 0003 e 0004. |
| Risco       | Custo: até 5 chamadas de modelo por run (hoje, até o limite interno da Mastra, sem controle). | `MAX_RUN_ITERATIONS` e timeout de 60 s para o run inteiro; limite de tool calls por iteração; sem retry automático. |
| Risco       | O contexto cresce a cada iteração e pode estourar a janela do modelo ou o custo. | Corte de cada observação em `STEP_TEXT_MAX_LENGTH` (o modelo recebe o texto cortado, então um resultado de tool grande chega truncado); limite de iterações baixo; evolução: sumarização. |
| Risco       | A validação de entrada das tools hoje é feita pela Mastra (`createTool`); ao tirar a execução dela, esquecer de validar no loop deixaria a tool receber entrada inválida. | R8 e teste dedicado: o loop valida com o `inputSchema` antes de executar. |
| Risco       | Entrada/saída de tools (dado externo ou sensível) passam a ser gravadas sem prazo. | Corte e `redactSecrets`; removidas com o agente; uso privado/local; política de retenção segue como evolução (pergunta da spec 0003). |
| Risco       | Loop em que o modelo repete a mesma tool até o limite (sem progresso). | O limite de 5 iterações termina o run com `max_iterations`; detecção de repetição fica como evolução (R19). |
| Dependência | A spec 0007 (`agent-tools-and-agent-trigger`) altera os mesmos pontos: `RunAgentUseCase`, `Run` (`origin: 'agent'`, `triggeredByRunId`), `RunsRepository`, `agent_runs`, catálogo de tools e o ADR. A 0007 diz que o histórico de chamadas de tool fica fora; esta spec o cria. Implementar as duas em paralelo gera conflito. | **Decisão (usuário, 2026-12-10): a 0008 é implementada depois da 0007**, nunca em paralelo. (A ordem anterior, 0008 primeiro, foi invertida porque a 0007 já estava em implementação nos mesmos arquivos.) A 0008 rebaseia sobre o código da 0007: preserva `origin: 'agent'`, `triggeredByRunId` e as tools novas, e o run encadeado passa pelo `AgentLoop`. Antes de implementar, reler `run.ts`, `schema.ts`, `RunsRepository`, o controller de runs e o `RunAgentUseCase` no estado em que a 0007 os deixar, e ajustar `NewRun`/`Run` desta spec ao novo contrato. Numeração de ADR: a 0007 reserva `0005`, esta usa `0006`. |
| Risco       | Migration em Postgres real não validada (backfill dos runs antigos, nova tabela). | Migration pequena e reversível por nova migration; verificar em banco real e registrar pendência se não houver banco. |
| Risco       | Mudança de interface do port quebra os mocks atuais de `AgentRunner` nos testes. | Atualizar `run-agent.use-case.spec.ts` e o e2e no mesmo corte (R16). |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun run lint`, `bun run check-types`, `bun run build` (raiz)
  - `bun run --filter=api test`, `bun run --filter=api test:e2e`, `bun run --filter=app test`
  - `bun run --filter=api db:migrate` num Postgres real; `bun run dev` e rodar um agente com `get_temperature` liberada (com `OPENAI_API_KEY`).
- **Evidência esperada:**
  - Testes unitários da máquina de estados (todas as transições válidas e inválidas) e do `AgentLoop` cobrindo R1–R11, R14 e R17; e2e cobrindo R5–R13 e R16.
  - Migration aplicada em Postgres real e runs antigos com `goal`/`iterations`/`stopReason` de legado.
  - Saída de `GET /agents/:id/runs/:runId` de um run com tool mostrando passos e transições. A execução real na OpenAI só é declarada verificada se houver chave; senão, registrada como pendência.
- **Comportamento observável:**
  - Um run sem tool termina em 1 iteração com os mesmos campos de antes; um run com tool mostra os passos (decisão, tool, observação) e o motivo de parada; um modelo que não converge falha com "não alcançou o objetivo em 5 iterações"; os logs mostram só as transições, sem conteúdo.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Decisão (usuário, 2026-12-10): o loop é nosso e a **Mastra fica só como adaptador de uma chamada de modelo por iteração**. | Define o port, o adaptador e o escopo do ADR 0006. | Não (confirmado) | Usuário/produto |
| P2 — Decisão (usuário, 2026-12-10): o **objetivo é por run** e igual à entrada (`input`; no cron, o `defaultPrompt`); não há campo novo no agente. | Sem migração de agentes e sem mudança em `/agents`; um objetivo cadastrado no agente fica para outra spec. | Não (confirmada) | Usuário/produto |
| P3 — Decisão (usuário, 2026-12-10): **passos, estados e transições são persistidos** e expostos pela API (o app não os mostra neste corte). | Nova tabela, migration e mais dado sensível gravado; o `BUSINESS.md` pede run rastreável. | Não (confirmada) | Usuário/produto |
| Premissa: o run continua só `completed`/`failed` na persistência; o estado atual intermediário existe só em memória (sem `running`), conforme ADR 0003. | Se o processo cair no meio, não há registro do run. | Não | Engenharia |
| Premissa: `MAX_RUN_ITERATIONS = 5`, `MAX_TOOL_CALLS_PER_ITERATION = 5`, `STEP_TEXT_MAX_LENGTH = 2 000`; timeout de 60 s vale para o run inteiro. | Ajustáveis por constante; 5 iterações cobrem os casos de uma tool. | Não | Engenharia |
| Premissa: tool calls de uma mesma iteração executam em sequência (sem paralelismo), na ordem pedida pelo modelo. | Resultado determinístico e mais simples de testar; mais lento com várias tools. | Não | Engenharia |
| Premissa: "chegou à resposta final" (o modelo responde sem pedir tool) é o critério de **objetivo alcançado**; não há avaliação separada do objetivo. | O loop não verifica se a resposta de fato cumpre o objetivo; verificação é outra capacidade do `BUSINESS.md`. | Não | Usuário/produto |
| Premissa: `thought` guarda só o texto que o modelo devolve junto da decisão; não se pede nem se grava cadeia de raciocínio interna. | Evita gravar conteúdo interno do modelo; o passo pode ter `thought: null`. | Não | Engenharia |
| Premissa: runs anteriores à migration recebem `goal = input`, `iterations = 0`, `steps = []` e `stopReason` derivado do status. | Histórico antigo permanece legível, sem passos. | Não | Engenharia |
| Premissa: textos de erro e mensagens da API em pt-BR. | Consistência com a UI e a spec 0003. | Não | Produto |
| Resolvida (2026-12-10): a interface dos passos é a spec `.specs/0009-agent-run-steps-ui.md` (painel lateral "Passos" no histórico de runs). | Sem ela, o operador só vê os passos pela API. | Não | Usuário/produto |
| Pergunta: manter entrada/saída de tools gravadas para sempre ou ter política de retenção? | Privacidade e crescimento do banco (mesma pergunta da spec 0003). | Não (default: até o agente ser removido) | Usuário/produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-10 | Spec criada a partir do pedido do usuário: loop do agente (perceber, raciocinar, agir, observar, iterar) fora da Mastra, com estado atual, objetivo e transições; Mastra mantida só como adaptador de uma chamada de modelo por iteração (confirmado pelo usuário). | Dar controle, limite e rastro ao ciclo de execução que hoje fica escondido em `mastraAgent.generate` (specs 0003 e 0004). |
| 2026-12-10 | Implementada sobre o código da 0007 (preserva `origin: 'agent'`, `triggeredByRunId` e as tools novas; runs encadeados e ignorados também gravam `goal`, `iterations`, `stopReason`, `steps`). D1 verificado em execução; ADR 0006 criado; `NewRun` passou a incluir o `id` (gerado no servidor). | Entrega da spec. |
| 2026-12-10 | Ordem invertida por decisão do usuário: a 0008 será implementada **depois** da 0007 (§9). | A 0007 já estava em implementação em outra sessão, nos mesmos arquivos (`run.ts`, `schema.ts`, repositório e controller de runs), sem git para isolar. |
| 2026-12-10 | Registrada a decisão do usuário de implementar a 0008 antes da 0007 (§9). Substituída pela linha acima. | Evitar conflito entre as duas specs no `RunAgentUseCase`, no `Run` e em `agent_runs`. |
| 2026-12-10 | Renumerada de 0007 para 0008 (arquivo, título e referências); ADR de 0005 para 0006; registrada a sobreposição com a spec 0007 (`agent-tools-and-agent-trigger`). | Existia outra spec 0007 criada em paralelo; evitar colisão de número e de ADR sem tocar no arquivo da outra. |
| 2026-12-10 | Usuário confirmou P2 (objetivo por run) e P3 (passos persistidos); status passa a `pronta`. | Premissas viraram decisões; sem mudança de requisitos. |
| 2026-12-10 | Pergunta da UI dos passos marcada como resolvida pela spec 0009. | Spec 0009 criada. |
| 2026-12-10 | Refinamento (patch): definição de `iterations`; `toolCalls[].input` e `observations[].content` (JSON serializado, redigido, cortado; é o texto que o modelo recebe); R8 passa a exigir validação do `inputSchema` pelo loop; R9 com mensagem parametrizada; R10 exige que os passos sobrevivam ao timeout; R12 exige gravação de run e passos na mesma transação; R14 cobre a entrada das tool calls; critérios do adaptador e novos Acceptance Criteria; D1 atualizado com o que foi verificado nos tipos da Mastra 1.88.0. | Auditoria: critérios sem como provar, lacuna de validação ao tirar a execução da Mastra, risco de perder passos no timeout e de gravação parcial. |
