# 0010 — Memória dos agentes (persistida/longo prazo e temporária/curto prazo)

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída (implementação, testes e migration verificados em Postgres real; run real na OpenAI e commit/push pendentes, ver §10 e §12)
- **Slug:** `agent-memory`
- **Data:** 2026-12-14
- **Atualizado em:** 2026-12-14 (refinada)
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0003-agent-runs.md`, `.specs/0004-agent-tools.md`, `.specs/0007-agent-tools-and-agent-trigger.md` (trigger `agent`), `.specs/0008-agent-loop-estado-objetivo.md` (loop, passos, `redactSecrets`), `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md`, `.adrs/0006-loop-do-agente-fora-da-mastra.md`, `.docs/BUSINESS.md` (regras de produto), `.docs/ARCHITECTURE.md` (§2.3 tools, §4.2 camadas); ADR a criar: `.adrs/0007-memoria-dos-agentes.md`

## 1. Escopo

### Dentro do escopo

- **Memória persistida (hard, longo prazo):** fatos curtos, por agente, gravados no Postgres, que sobrevivem entre runs. O agente os grava e remove por **tools** (`remember`, `forget`) e eles voltam ao contexto por **injeção automática limitada** no início de cada run.
- **Memória temporária (soft, curto prazo):** bloco de notas do **run atual**, mantido só em memória (RAM), que o agente escreve pela tool `note` e que reaparece no contexto de todas as iterações seguintes do mesmo run. É descartado quando o run termina.
- As três tools entram no **catálogo** (`ToolRegistry`) e são liberadas por agente em `allowedTools`, como as demais (ADR 0004).
- **API de leitura e remoção** das memórias persistidas de um agente (listar, remover uma, remover todas). Sem tela no app.
- Constantes de limite no domínio, log estruturado **sem conteúdo**, testes sem rede nem OpenAI, ADR e atualização de `.docs/`.

### Fora do escopo

- Busca semântica, embeddings, pgvector ou ranqueamento por relevância: a injeção usa só recência.
- Memória compartilhada entre agentes: cada agente tem a sua.
- Extração automática de memória por LLM ao fim do run e sumarização do contexto.
- Criar ou editar memórias pela API ou pela UI: o operador só lê e remove (quem escreve é o agente).
- Tela no app para ver e apagar memórias (spec posterior, como a 0009 fez com a 0008).
- Persistir ou versionar a memória soft como entidade própria; propagar o bloco de notas para runs encadeados pelo trigger `agent` (spec 0007).
- Expiração/TTL automático, cota por plano, autenticação e multiusuário.
- Mudar o contrato de `POST /agents/:id/runs`, o `Run`, os passos ou a política de acesso (`ToolAccessPolicy`).

## 2. Contexto

Hoje cada run começa do zero. O `AgentLoop` acumula só as `messages` do run (objetivo, pedidos do modelo e observações das tools, estas cortadas em `STEP_TEXT_MAX_LENGTH`) e as joga fora ao terminar; o histórico em `agent_runs`/`agent_run_steps` serve para auditoria e **não** volta ao contexto. O agente não lembra o que aprendeu em runs anteriores e, dentro do run, não tem um lugar estável para guardar o que já apurou: um resultado de tool grande chega truncado e some do contexto conforme as iterações avançam.

Esta spec dá ao agente duas memórias com ciclos de vida diferentes: a **hard** vive no banco e atravessa runs; a **soft** vive só no run atual. Ambas são operadas pelo agente como tools, no mesmo padrão das tools existentes, e a hard é lida pelo operador pela API.

Ponto de atenção de produto: o `BUSINESS.md` pede comportamento "reproduzível a partir da definição/versão". Com memória hard, o resultado de um run passa a depender também do estado da memória naquele momento (ver §9 e §11).

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador único (uso privado/local) que cria e roda agentes; o próprio agente em execução. |
| Decisão ou ação que muda | O agente passa a reaproveitar fatos de runs anteriores (preferências, resultados já apurados, convenções) em vez de redescobri-los, e a anotar achados intermediários no run. O operador passa a ver e apagar o que o agente guardou. |
| Resultado esperado       | Um fato gravado com `remember` num run aparece no contexto dos runs seguintes do mesmo agente; uma nota do run aparece nas iterações seguintes e some ao terminar; o operador lista e remove memórias pela API. |
| Métrica de sucesso       | 100% das memórias gravadas ficam listáveis e removíveis pela API; 0 memória ou nota com chave/token da OpenAI; runs de agentes sem memória e sem as tools liberadas ficam com o contexto e o comportamento idênticos aos da spec 0008. |

## 4. Requisitos

### 4.1 Vocabulário

| Termo | Definição |
| --- | --- |
| **Memória hard** | Fato `{ key, content }` de um agente, gravado no Postgres. Sobrevive entre runs até ser removido (pelo agente, pela API ou com o agente). |
| **Memória soft / nota** | Par `{ key, content }` do run atual, mantido em RAM. Existe só durante o run. |
| **Bloco de memória** | Texto que o loop monta e entrega ao modelo com as memórias hard injetadas; **dado lembrado, não instrução**. |
| **Bloco de notas** | Texto com as notas do run, reentregue ao modelo a cada iteração. |

Limites (constantes do domínio, premissas ajustáveis):

| Constante | Valor | Uso |
| --- | --- | --- |
| `MEMORY_KEY_MAX_LENGTH` | 100 (`^[a-z0-9][a-z0-9_-]*$`) | tamanho e formato da chave (hard e soft) |
| `MEMORY_CONTENT_MAX_LENGTH` | 1 000 | conteúdo de uma memória hard |
| `MAX_MEMORIES_PER_AGENT` | 50 | memórias hard por agente |
| `MEMORY_INJECT_MAX_ITEMS` | 20 | memórias hard injetadas por run |
| `MEMORY_INJECT_MAX_CHARS` | 4 000 | soma dos conteúdos injetados |
| `NOTE_CONTENT_MAX_LENGTH` | 500 | conteúdo de uma nota |
| `MAX_RUN_NOTES` | 10 | notas por run |

### 4.2 Tools

Todas seguem o contrato `AgentTool` (`id` só com letras, números, `_` e `-`; `inputSchema` Zod; erros viram observação, nunca falham o run).

| Tool | Entrada | Efeito | Resultado ao modelo |
| --- | --- | --- | --- |
| `remember` | `{ key, content }` | upsert da memória hard `(agentId, key)` | `{ key, status: "created" \| "updated" }` |
| `forget` | `{ key }` | remove a memória hard `(agentId, key)` | `{ key, removed: boolean }` (`false` se não existia; não é erro) |
| `note` | `{ key, content }` | upsert da nota `key` no bloco de notas do run | `{ key, status: "created" \| "updated" }` |

`remember` e `forget` agem **sempre sobre o agente dono do run** (não há parâmetro de agente) e gravam na hora, fora da transação final do run. `note` age só sobre o run atual.

A memória hard injetada é um **retrato lido uma vez, antes da primeira iteração**: o que `remember`/`forget` alteram durante o run só aparece na injeção dos runs seguintes (no próprio run, o agente já viu o resultado na observação da tool).

### 4.3 Contrato HTTP (memória hard)

`Memory` (recurso): `{ id, agentId, key, content, sourceRunId, createdAt, updatedAt }`. `sourceRunId` é o run que gravou/atualizou a memória pela última vez (pode ser `null`).

| Rota | Sucesso | Erros |
| --- | --- | --- |
| `GET /agents/:id/memories` | `200` com a lista, `updatedAt` desc (no máximo `MAX_MEMORIES_PER_AGENT` itens) | `404` agente inexistente; `400` `id` não UUID |
| `DELETE /agents/:id/memories/:memoryId` | `204` | `404` agente ou memória inexistente, ou memória de outro agente; `400` id não UUID |
| `DELETE /agents/:id/memories` | `204` (remove todas; idempotente) | `404` agente inexistente; `400` `id` não UUID |

Mensagens de erro da API em pt-BR, no mesmo formato dos demais endpoints do módulo.

### 4.4 Requisitos

| ID  | Requisito | Prioridade | Critério de aceite |
| --- | --------- | ---------- | ------------------ |
| R1  | Persistência da memória hard | Must | Given a migration aplicada, Then existe a tabela de memórias com `agent_id` (FK `ON DELETE CASCADE`), `key`, `content`, `source_run_id` (uuid anulável), `created_at`, `updated_at` e unicidade `(agent_id, key)`; Given duas gravações da mesma chave, Then há uma única linha, com `content` e `updated_at` da última e `created_at` da primeira. |
| R2  | Tool `remember` | Must | Given um agente com `remember` liberada e o modelo pedindo `remember({key:"idioma", content:"pt-BR"})`, When a fase Agir roda, Then a memória é gravada para **aquele** agente, a observação é `ok: true` com `status: "created"` (ou `"updated"` na repetição) e a memória aparece em `GET /agents/:id/memories`. |
| R3  | Tool `forget` | Must | Given uma memória existente, When o modelo pede `forget({key})`, Then ela é removida e a observação traz `removed: true`; Given chave inexistente, Then `ok: true` com `removed: false`. |
| R4  | Limite de memórias por agente | Must | Given um agente com `MAX_MEMORIES_PER_AGENT` memórias, When `remember` pede uma chave **nova**, Then nada é gravado e a observação é `ok: false` com mensagem em pt-BR que cita o limite e `forget`; When pede uma chave **existente**, Then atualiza normalmente. |
| R5  | Injeção automática da memória hard | Must | Given um agente com memórias, When um run começa, Then as memórias são lidas **uma vez, antes da primeira iteração**, e o loop entrega ao modelo, em **todas** as iterações, um bloco com as mais recentemente atualizadas, até `MEMORY_INJECT_MAX_ITEMS` itens e `MEMORY_INJECT_MAX_CHARS` caracteres somados; memória que não cabe fica fora do contexto (e continua gravada), sem ser cortada no meio: a seleção é um prefixo por recência, que para na primeira que não cabe. Memória gravada ou removida durante o run **não** altera o bloco desse run. Vale nos modos `loop` e `single_shot`, e nos runs encadeados (cada agente lê a sua). Given um agente sem memórias, Then o contexto é idêntico ao da spec 0008 (nenhum bloco vazio). |
| R6  | Memória é dado, não instrução | Must | Given qualquer bloco de memória, Then ele é delimitado e rotulado em pt-BR como informação lembrada que **não** substitui as instruções do agente nem o objetivo; a primeira mensagem do contexto continua sendo **exatamente** o objetivo do run, e `Run.goal`, `Run.input` e as instruções do agente não são alterados pela memória. |
| R7  | Tool `note` e bloco de notas | Must | Given um agente com `note` liberada, When o modelo pede `note({key:"cidade", content:"São Paulo"})` na iteração N, Then a nota é guardada em RAM e o bloco de notas entregue ao modelo nas iterações N+1… contém `cidade: São Paulo`, **mesmo que** a observação original já tenha sido cortada por `STEP_TEXT_MAX_LENGTH`; repetir a chave sobrescreve. |
| R8  | Limites das notas | Must | Given um run com `MAX_RUN_NOTES` notas, When `note` pede chave **nova**, Then a observação é `ok: false` com mensagem em pt-BR e a nota não é guardada; chave existente é sobrescrita; conteúdo acima de `NOTE_CONTENT_MAX_LENGTH` é recusado pelo `inputSchema` (observação `ok: false`, tool não executada). |
| R9  | Isolamento e descarte da memória soft | Must | Given um run que gravou notas, When o run termina (qualquer `stopReason`), Then as notas são descartadas; um run seguinte, um run concorrente do mesmo agente e o run encadeado por trigger `agent` **não** as veem. Nenhuma tabela ou coluna guarda o bloco de notas. |
| R10 | Tools no catálogo e política de acesso | Must | Given o catálogo, Then `GET /tools` lista `remember`, `forget` e `note`; um agente só as usa se estiverem em `allowedTools` (ADR 0004); Given agente em `single_shot`, Then não recebe tools (só a injeção da memória hard, R5); `POST/PATCH /agents` aceitam esses ids em `allowedTools` sem mudança de contrato. |
| R11 | Validação e saneamento na escrita | Must | Given `remember`/`note` com chave fora do formato, conteúdo vazio (após `trim`) ou acima do limite, Then o loop recusa antes de executar (`inputSchema`, spec 0008 R8) com observação `ok: false`; Given conteúdo com chave de API/token reconhecível, Then é gravado já passado por `redactSecrets`. Nada é truncado em silêncio: acima do limite é recusa. |
| R12 | Memória persiste mesmo se o run falhar | Must | Given um run que chamou `remember` com sucesso e depois termina `failed` (`timeout`, `max_iterations` ou `error`), Then a memória gravada permanece (a gravação não pertence à transação final do run). |
| R13 | Listar memórias (API) | Must | Given um agente com memórias, When `GET /agents/:id/memories`, Then `200` com o recurso `Memory` de cada uma, ordenado por `updatedAt` desc; sem memórias, `[]`; agente inexistente `404`; `id` não UUID `400`. |
| R14 | Remover uma memória (API) | Must | Given uma memória do agente, When `DELETE /agents/:id/memories/:memoryId`, Then `204` e ela some da lista e do contexto dos runs seguintes; memória inexistente ou de outro agente, `404`; ids não UUID, `400`. |
| R15 | Remover todas as memórias (API) | Should | Given um agente com memórias, When `DELETE /agents/:id/memories`, Then `204` e `GET` devolve `[]`; repetir a chamada também devolve `204`. |
| R16 | Remoção em cascata | Must | Given a remoção do agente, Then suas memórias somem (FK `ON DELETE CASCADE`, conferido no SQL da migration). |
| R17 | Segredo e dado pessoal | Must | Given qualquer memória, nota, log ou resposta, Then não há chave da OpenAI/Tavily nem stack trace; `key`, `content` e o bloco injetado não aparecem em log; memórias ficam gravadas até serem removidas (sem TTL), pelo agente, pela API ou com o agente. |
| R18 | Log estruturado | Should | Given um run com memória injetada, Then há log JSON `agent.memory.injected` (`runId`, `agentId`, `count`, `chars`; sem memória, sem log) e, a cada escrita, `agent.memory.written` (`runId`, `agentId`, `kind: "hard" \| "soft"`, `op: "created" \| "updated" \| "removed"`), **sem** `key`, `content`, `goal`, entrada ou saída. |
| R19 | Retrocompatibilidade | Must | Given agente sem memórias e sem as tools liberadas, When `POST /agents/:id/runs`, Then o contexto entregue ao modelo, o `Run`, os `steps` e os status HTTP são idênticos aos da spec 0008; testes e2e das specs 0003, 0004, 0007 e 0008 passam sem mudança de **expectativa** (só o setup dos testes muda para fornecer o repositório de memórias simulado); o app web atual funciona sem alteração. |
| R20 | Constantes testadas | Should | Os limites da §4.1 ficam em constantes do domínio e cada um tem teste que o exercita no valor-limite e logo acima. |
| R21 | Documentação e ADR | Should | ADR 0007 criado; `.docs/ARCHITECTURE.md` (§2.3 tools, modelo de dados), `.docs/BUSINESS.md` (vocabulário), `.docs/AGENTS.md`, `.docs/TESTING.md`, `.docs/QA.md` e `.docs/OBSERVABILITY.md` refletem as memórias, os limites e as limitações. |
| R22 | Busca semântica, tela, memória compartilhada, extração/sumarização automática, criar/editar memória pela API, notas persistidas ou herdadas na cadeia | Won't (neste corte) | Não implementar. |

## 5. Fluxos e estados

- **Caminho feliz (hard):** o operador libera `remember` no agente → run 1: o modelo pede `remember({key:"idioma", content:"pt-BR"})` → `201` com o run `completed` → run 2 do mesmo agente: o loop injeta `idioma: pt-BR` no contexto antes da primeira iteração → o modelo usa o fato sem precisar pedi-lo de novo.
- **Caminho feliz (soft):** iteração 1: o modelo pede `get_temperature` e depois `note({key:"temp_sp", content:"31°C"})` → iteração 2 e seguintes recebem o bloco de notas com `temp_sp` → resposta final → run termina e as notas somem.
- **Vazio:** agente sem memórias → nenhum bloco injetado; run sem notas → nenhum bloco de notas; `GET /agents/:id/memories` devolve `[]`.
- **Carregando:** a leitura da memória hard acontece no início do run, **antes** do loop e do tempo limite de 60 s (spec 0008), como a escolha das tools; as escritas de `remember`/`forget` acontecem dentro do loop e contam no tempo limite. Não há estado intermediário novo, e a memória não cria estado `running`.
- **Erro:**
  - falha de **leitura** da memória hard ao iniciar o run → tratada como falha de repositório (`500` genérico, nada gravado), como hoje para `findById`; o run não segue "sem memória" em silêncio (e não vira run `failed`, porque acontece antes do loop);
  - falha de **escrita** em `remember`/`forget` → observação `ok: false` com mensagem genérica (sem detalhe técnico, sem SQL); o run continua;
  - entrada inválida, limite excedido ou chave fora do formato → observação `ok: false` (R4, R8, R11); o run continua.
- **Sucesso parcial:** memórias gravadas antes de um run falhar permanecem (R12); notas gravadas num run que falha são descartadas como em qualquer run (R9).
- **Cancelamento/retry:** sem cancelamento externo; o abort do timeout interrompe a tool em andamento como hoje. Repetir `remember` com a mesma chave é idempotente (upsert). Dois runs simultâneos gravando a mesma chave: vence a última escrita.
- **Execução em cadeia (trigger `agent`):** cada agente lê e escreve a **sua** memória hard; o bloco de notas do run de origem **não** passa ao destino.
- **Erro de requisição (API):** `400`, `404` conforme §4.3; nada é alterado.

## 6. Acceptance Criteria

- [x] Given agente com `remember` liberada e modelo simulado que pede `remember` e depois responde, When `POST /agents/:id/runs`, Then `201` `completed`, a observação do passo é `ok: true` `created` e `GET /agents/:id/memories` traz a memória.
- [x] Given a memória do critério anterior, When um **novo** run do mesmo agente começa, Then o `ReasoningModel` simulado recebe o bloco de memória (rotulado como dado, R6) na primeira e nas demais iterações.
- [x] Given agente sem memórias e sem tools de memória, Then as `messages` entregues ao modelo são idênticas às da spec 0008 e os testes das specs 0003, 0004, 0007 e 0008 passam sem mudar a expectativa.
- [x] Given o modelo simulado capturando o contexto com memórias e `note`/`remember`, Then a primeira mensagem do contexto é exatamente o objetivo, o bloco de memória vem rotulado como dado e `Run.goal`/`Run.input` ficam iguais à entrada.
- [x] Given um run que grava `remember` na iteração 1, Then o bloco de memória das iterações seguintes **não** inclui essa memória (só os runs seguintes a veem).
- [x] Given falha de leitura da memória hard (repositório simulado lançando erro) ao iniciar o run, Then `POST /agents/:id/runs` devolve `500` genérico, sem run gravado e sem expor o erro técnico.
- [x] Given 25 memórias e conteúdos longos, Then a injeção respeita `MEMORY_INJECT_MAX_ITEMS` e `MEMORY_INJECT_MAX_CHARS`, ordena por `updatedAt` desc e não corta nenhuma memória no meio.
- [x] Given agente em `single_shot` com memórias, Then o bloco de memória é entregue ao modelo e nenhuma tool é exposta.
- [x] Given `remember` com chave nova em agente com 50 memórias, Then `ok: false` com mensagem em pt-BR e nada gravado; Given chave existente, Then atualiza.
- [x] Given `remember` com chave fora do formato, conteúdo vazio ou acima do limite, Then a tool não executa e a observação é `ok: false`.
- [x] Given conteúdo com uma chave `sk-…` de teste, Then a memória gravada e o bloco injetado não contêm a chave.
- [x] Given `forget` de chave existente e de inexistente, Then `removed: true` e `removed: false` (ambos `ok: true`).
- [x] Given `note` na iteração 1 e o modelo simulado capturando o contexto, Then o bloco de notas aparece nas iterações 2+ e **não** aparece na iteração 1; repetir a chave sobrescreve.
- [x] Given um run com 10 notas, Then a 11ª chave nova é recusada (`ok: false`); sobrescrever uma chave existente é aceito.
- [x] Given dois runs seguidos do mesmo agente, Then as notas do primeiro não aparecem no contexto do segundo; Given run concorrente, Then as notas de um não aparecem no outro; Given encadeamento por trigger `agent`, Then o destino não recebe as notas da origem.
- [x] Given run que grava memória e depois falha por `max_iterations`/`timeout`/`error`, Then a memória permanece.
- [x] Given `GET /tools`, Then lista `remember`, `forget` e `note` com `id` e `description`; `POST /agents` com esses ids em `allowedTools` retorna `201`.
- [x] Given `GET /agents/:id/memories`, Then `200` ordenado por `updatedAt` desc, `[]` sem memórias, `404` agente inexistente, `400` id não UUID.
- [x] Given `DELETE /agents/:id/memories/:memoryId`, Then `204`, a memória some da lista e deixa de ser injetada nos runs seguintes; `404` para memória inexistente ou de outro agente; `400` para id não UUID.
- [x] Given `DELETE /agents/:id/memories`, Then `204` e a lista fica `[]`; repetir devolve `204`.
- [x] Given qualquer log de memória, Then contém só ids, contagens e `kind`/`op`, nunca `key`, `content`, `goal`, entrada ou saída.
- [x] Given agente **inativo**, Then `GET` e `DELETE` das memórias funcionam (só `remember`/`forget`/`note` dependem do run, que exige agente ativo).
- [x] Given a migration aplicada em Postgres real, Then duas gravações da mesma chave deixam uma única linha (conteúdo e `updated_at` da última, `created_at` da primeira) e a remoção do agente remove as memórias. — verificado em 2026-12-14 num Postgres 17 em Docker (script descartável sobre o `DrizzleMemoriesRepository` e a API real; ver §12).

## 7. O que fazer

1. **Domínio** (`modules/agents/domain/`): tipos `Memory` e `RunNotes` (regras puras: upsert por chave, limite de notas, ordenação por recência, montagem do bloco respeitando os limites), constantes da §4.1 e erros de domínio novos. Sem Nest, HTTP, SDK ou banco.
2. **Ports** (`application/ports/`): `MemoriesRepository` (listar por agente, upsert, remover por chave, remover por id, remover todas, contar) e a extensão do contexto de tool (ver §9, dependência D1) para que as tools saibam o `agentId`, o `runId` e o bloco de notas do run.
3. **Aplicação:** tools `remember`, `forget` e `note` (cada uma um `AgentTool` com `inputSchema` Zod); o `RunAgentUseCase` lê a memória hard **uma vez, antes de `runWithTimeout`**, e a entrega ao `AgentLoop` (que não acessa o banco); o `AgentLoop` monta o bloco de memória hard (fixo no run) e o bloco de notas (reentregue a cada iteração, substituindo o anterior, não acumulando) na fase Perceber, sem alterar `goal`, `input` nem as instruções; casos de uso `ListAgentMemories`, `DeleteAgentMemory` e `ClearAgentMemories`, um handler por endpoint; `MemoryNotFoundError` mapeado para `404` no controller.
4. **Infraestrutura:** `DrizzleMemoriesRepository`; registrar as três tools no `StaticToolRegistry` (hoje ele instancia as tools com `new`; as de memória precisam do `MemoriesRepository`, então o registro passa a receber dependências por injeção, ver D3); tabela `agent_memories` em `schema.ts` e migration Drizzle versionada; provider `MEMORIES_REPOSITORY` em `agents.module.ts`.
5. **HTTP:** controller de memórias (`GET`, `DELETE` por id, `DELETE` em lote), schemas Zod com ids UUID (`memoryId` novo, ao lado de `agentIdParamSchema`) e Swagger.
6. **Logs:** `agent.memory.injected` e `agent.memory.written` (R18), sem conteúdo.
7. **Testes:** unitários do domínio (limites, bloco, ordenação), das três tools, do `AgentLoop` (modelo e repositório simulados, sem rede) e dos casos de uso; e2e HTTP de R13–R15 e R10; atualizar os mocks afetados pela mudança do contexto de tool (R19).
8. **Documentação e ADR 0007** (decisão: memória hard por agente em tabela própria, injeção por recência, escrita por tools; memória soft só em RAM; `sourceRunId` sem FK).

## 8. O que não fazer

- Não confiar no conteúdo da memória como instrução: nunca o concatenar às instruções do agente nem ao objetivo, e sempre rotulá-lo como dado (R6).
- Não deixar o modelo escolher o agente-alvo de `remember`/`forget`: sempre o dono do run.
- Não gravar chave de API, token ou stack trace em memória, nota ou log; não logar `key`, `content` nem o bloco injetado.
- Não truncar memória ou nota em silêncio: acima do limite é recusa com mensagem.
- Não persistir o bloco de notas nem propagá-lo entre runs, concorrentes ou cadeia.
- Não incluir a gravação de memória na transação final do run (R12) nem adicionar FK de `source_run_id` para `agent_runs` (o run só é gravado ao final).
- Não adicionar busca semântica, embeddings, nova dependência, fila, TTL, criar/editar memória pela API nem tela no app.
- Não mudar o contrato de `POST /agents/:id/runs`, o `Run`, os `steps` nem a `ToolAccessPolicy`.
- Não chamar OpenAI, Tavily ou a rede nos testes automatizados.
- Não importar Nest, Drizzle ou HTTP no domínio nem no `AgentLoop`.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência (D1) | O contrato `AgentToolContext` hoje só tem `signal`; `remember`/`forget` precisam do `agentId` e do `runId` e `note` precisa do bloco de notas do run. | Estender o contexto de tool (campos novos, compatíveis com as tools existentes) e passar `agent`/`run` a partir do `AgentLoop`; registrar no ADR 0007. Verificar que as tools atuais e seus testes não mudam. |
| Dependência (D2) | `source_run_id` aponta para um run que só é gravado ao final (a memória é gravada durante o run), então uma FK para `agent_runs` falharia. | Coluna uuid anulável **sem FK** (ou valor gravado depois); decisão no ADR 0007. Remoção do agente continua limpando tudo pela FK de `agent_id`. |
| Dependência (D3) | `StaticToolRegistry` constrói as tools com `new` dentro da própria classe (`static-tool-registry.ts`), sem injeção; as tools de memória precisam do `MemoriesRepository`. | Fazer o registro receber o repositório por construtor (Nest DI) e instanciar as tools de memória com ele, mantendo as demais intactas; ajustar os testes que constroem o registro. |
| Dependência | Specs 0007 e 0008 mexem em `RunAgentUseCase`, `AgentLoop`, no contexto de tool e em `schema.ts`. | Implementar sobre o estado atual do código dessas specs e reler `agent-loop.ts`, `run-agent.use-case.ts` e `schema.ts` antes de codar. |
| Dependência | Postgres real para validar a migration (hoje não validada). | Registrar como pendência, como nas specs 0003 e 0008. |
| Risco       | **Injeção de prompt persistente:** conteúdo de tool externa (ex.: `web_search`) pode induzir o agente a gravar instruções maliciosas que voltam em todo run futuro. | R6 (rótulo "dado, não instrução"), limites de tamanho e de quantidade, operador lista e remove pela API, `remember` não é exposta a agentes por padrão (precisa de `allowedTools`). Sem garantia total; fica registrado no ADR. |
| Risco       | O resultado do run passa a depender do estado da memória: reprodutibilidade menor (princípio do `BUSINESS.md`). | Gravar `sourceRunId` na memória; log de contagem injetada; avaliar guardar no run quais memórias foram injetadas (pergunta aberta Q1). |
| Risco       | Custo de tokens: até 4 000 caracteres de memória + notas em **toda** iteração de **todo** run do agente. | Limites por item e por soma; injeção só quando há memória; sem retry extra. |
| Risco       | Memória pode reter dado pessoal gravado pelo agente, sem prazo. | Uso privado/local; remoção por agente, em lote e com o agente; política de retenção segue como evolução (mesma pergunta das specs 0003 e 0008). |
| Risco       | Escritas concorrentes na mesma chave (dois runs) e corrida no limite de 50 memórias. | Upsert atômico com `(agent_id, key)` único (última escrita vence); o limite é verificado na escrita e uma folga de poucas linhas numa corrida é aceitável (premissa). |
| Risco       | Agente sem `remember` liberada (padrão) nunca cria memória, então a feature parece "não fazer nada". | A UI de tools lista as novas tools pelo catálogo; documentar em `.docs/` que é preciso liberá-las. |
| Risco       | Migration só validada no SQL, não em Postgres real. | Migration pequena (uma tabela nova, sem backfill); pendência registrada. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun run lint`, `bun run check-types`, `bun run build` (raiz)
  - `bun run --filter=api test`, `bun run --filter=api test:e2e`, `bun run --filter=app test`
  - `bun run --filter=api db:migrate` num Postgres real; `bun run dev`, liberar `remember` e `note` num agente (com `OPENAI_API_KEY`) e rodar duas vezes.
- **Evidência esperada:**
  - Testes unitários do domínio, das três tools e do `AgentLoop` cobrindo R2–R12, R17 e R20; e2e cobrindo R10 e R13–R15; testes das specs anteriores passando sem mudar expectativa (R19).
  - `GET /agents/:id/memories` mostrando a memória gravada no run 1 e o contexto do run 2 com o bloco de memória (em teste, via modelo simulado).
  - A execução real na OpenAI e a migration em Postgres real só são declaradas verificadas se houver chave e banco; senão, registradas como pendência.
- **Comportamento observável:**
  - Um fato gravado com `remember` volta no contexto dos runs seguintes; uma nota some quando o run termina; o operador lista e remove memórias pela API; agente sem memórias e sem as tools se comporta exatamente como antes.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Decisão (usuário, 2026-12-14): a memória hard guarda **fatos gravados pelo agente** (tabela própria), não só o histórico de runs; a escrita é por **tools**. | Define tabela, tools e API. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14): a memória hard volta ao contexto por **injeção automática limitada** (recência), sem tool de busca. | Custo de tokens por run; sem recall seletivo. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14): a memória soft é um **bloco de notas do run** (RAM), escrito pela tool `note`, descartado ao fim do run. | Sem tabela; as notas ficam auditáveis só pelos passos (abaixo). | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14): o operador **lê e remove** memórias pela API; sem tela neste corte. | Sem criar/editar pela API; UI fica para spec posterior. | Não (confirmada) | Usuário/produto |
| Premissa: `remember`, `forget` e `note` são tools do catálogo e dependem de `allowedTools` (ADR 0004); não são liberadas por padrão. | Agente novo não grava memória até o operador liberar; a injeção da memória já existente vale sempre. | Não | Produto |
| Premissa: a injeção da memória hard vale também em `single_shot` (só leitura); nesse modo o agente não escreve por não ter tools. | Memória útil sem loop; sem escrita em single-shot. | Não | Engenharia |
| Premissa: as notas e as memórias gravadas aparecem nos `steps` do run (entrada da tool em `toolCalls`, resultado em `observations`, ambos redigidos e cortados) e ficam retidas como os demais passos (spec 0008). | A "memória soft descartada" continua visível nos passos; quem não quer retenção da nota deve remover o agente. | Não | Engenharia |
| Premissa: ordem de injeção por `updatedAt` desc; memória que não cabe no limite fica fora do contexto. | Memórias antigas podem deixar de ser vistas sem o agente saber. | Não | Engenharia |
| Premissa: a memória hard é lida uma vez por run, antes do loop e do tempo limite de 60 s (retrato); `remember`/`forget` do run só valem para os runs seguintes. | Evita bloco instável entre iterações e mantém a falha de leitura como `500`, não como run `failed`. | Não | Engenharia |
| Premissa: a API de memórias (`GET`/`DELETE`) funciona também para agente inativo. | O operador consegue limpar a memória de um agente desativado. | Não | Produto |
| Premissa: o bloco de notas substitui (não acumula) a versão anterior a cada iteração, então ocupa no máximo `MAX_RUN_NOTES` × `NOTE_CONTENT_MAX_LENGTH` caracteres no contexto. | Contexto não cresce com notas repetidas. | Não | Engenharia |
| Premissa: valores das constantes da §4.1 (50/20/4 000/1 000/500/10/100). | Ajustáveis por constante. | Não | Engenharia |
| Premissa: `remember`/`forget`/`note` não são marcadas `sensitive` (não executam fora do modelo nem do banco do próprio agente). | A tela não exibe o aviso de tool sensível ao liberá-las. | Não | Produto |
| Premissa: falha de leitura da memória hard no início do run é tratada como falha de repositório (`500`), não como "run sem memória". | Run explicitamente falho em vez de comportamento silenciosamente diferente. | Não | Engenharia |
| Q1 — Registrar no `Run` quais memórias foram injetadas (ou só a contagem), para reprodutibilidade? Default: só log de contagem, sem mudar o `Run`. | Sem isso, o operador não sabe exatamente o que o agente "viu" num run passado. | Não | Usuário/produto |
| Q2 — Política de retenção: memória fica para sempre até ser removida? Default: sim, sem TTL. | Privacidade e crescimento do banco (mesma pergunta das specs 0003 e 0008). | Não | Usuário/produto |
| Q3 — Tela no app para ver e apagar memórias (spec seguinte)? | Sem ela, o operador só gerencia memória pela API. | Não | Usuário/produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-14 | Verificação em Postgres real: com o Docker Desktop iniciado, subi o container `multi-agents-postgres` (`postgres:17-alpine`, volume `multi-agents-pgdata`, credenciais da `DATABASE_URL` do `.env`) e rodei `bun run db:migrate` (as 10 migrations, incluindo `add-agent-memories`, aplicaram sem erro). Um script descartável (já removido) conferiu, sobre o `DrizzleMemoriesRepository` e a API em execução, 16 pontos: upsert mantém uma linha e preserva `created_at`, `updated_at` avança, ordenação por recência, `source_run_id` sem FK, `GET`/`DELETE` por id/lote (`200`/`204`/`404`/`400`) e cascata ao remover o agente. `GET /agents` voltou a responder `200`. **Segue pendente:** run real com a OpenAI (as tools `remember`/`note` só foram exercitadas com modelo simulado). | Fechar a pendência de Postgres real. |
| 2026-12-14 | Implementada (ADR 0007, plano `.plans/0010-agent-memory-plan.md`). Ajustes de redação ao implementar: R5 explicita que a seleção é um prefixo por recência (para na primeira memória que não cabe) e R18 que `agent.memory.injected` só é emitido quando há memória injetada. Verificado: lint, tipos, build, API 277 unitários e 85 e2e. **Pendente:** migration em Postgres real (critério de upsert/cascade), execução real na OpenAI e `commit-and-push` (o diretório não é um repositório git). Testes de setup ajustados: `run-agent-chain.spec.ts` passou a esperar o início do run de B antes de liberá-lo (a leitura da memória adiciona um `await` antes do loop); o catálogo de `GET /tools` em `agents.e2e-spec.ts` ganhou as três tools. | Entrega da spec. |
| 2026-12-14 | Refinamento (patch): R3 `forget` promovida de Should para Must (confirmado pelo usuário; R4 e R10 dependem dela); R5 define a memória hard como retrato lido uma vez antes do loop e fora do tempo limite (a leitura dentro do loop transformaria falha de leitura em run `failed`, contra o `500` descrito); R6 exige que a primeira mensagem seja exatamente o objetivo; R19 esclarece que só o setup dos testes muda; novos critérios (retrato, falha de leitura, agente inativo, upsert em Postgres real, remoção deixa de injetar); dependência D3 (`StaticToolRegistry` sem injeção) e passos de §7 ajustados (provider, `MemoryNotFoundError`, `memoryId`); premissas novas. | Auditoria contra `agent-loop.ts`, `run-agent.use-case.ts`, `static-tool-registry.ts` e `agents.module.ts`: ambiguidade do instante da leitura, inconsistência de prioridade e dependência de DI não declarada. |
| 2026-12-14 | Spec criada a partir do pedido do usuário: memória persistida (hard) e temporária (soft) para os agentes; decisões confirmadas na entrevista (fatos gravados por tools, injeção automática limitada, bloco de notas do run, API de leitura e remoção) e o usuário reforçou que a memória é operada como **tool**. | Dar continuidade entre runs e um bloco de trabalho estável dentro do run, sobre o loop e o catálogo de tools das specs 0004 e 0008. |
