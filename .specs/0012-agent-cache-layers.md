# 0012 — Cache de duas camadas (Redis + Postgres) para o harness dos agentes

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** em implementação concluída no código (R1–R20 implementados; falta a verificação manual com Redis e OpenAI reais e o commit/push; ver o relatório e §11)
- **Slug:** `agent-cache-layers`
- **Data:** 2026-12-14
- **Atualizado em:** 2026-12-14
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0003-agent-runs.md` (run, tempo limite), `.specs/0008-agent-loop-estado-objetivo.md` e `.adrs/0006-loop-do-agente-fora-da-mastra.md` (loop, port `ReasoningModel`, passos), `.specs/0009-agent-run-steps-ui.md` (painel "Passos do run"), `.specs/0010-agent-memory.md` (memória injetada no contexto), `.specs/0011-rag-knowledge-base.md` e `.adrs/0008-base-de-conhecimento-rag-pinecone-local.md` (busca, Pinecone Local em memória), `.adrs/0001-persistencia-agentes-postgres-drizzle-mastra.md` (Postgres + Drizzle), `.docs/ARCHITECTURE.md` (§2.2 variáveis, §2.2.1 loop, §2.2.3 base de conhecimento, §4.2 camadas), `.docs/BUSINESS.md` (regras de produto), `.docs/OBSERVABILITY.md`; ADRs a criar (próximos números livres em `.adrs/`): cache de duas camadas e cliente de Redis

## 1. Escopo

### Dentro do escopo

- **Componente de cache compartilhado**, de duas camadas, lido nesta ordem: **L1 = Redis** (memória, TTL curto) e **L2 = Postgres** (durável, TTL longo). Acerto no L2 promove a entrada ao L1; gravação vai às duas camadas.
- **Namespace `llm`:** cache da decisão do modelo na fase Raciocinar (uma chamada por iteração do loop), aplicado atrás do port `ReasoningModel`; a lógica do `AgentLoop` não muda (ele só repassa ao registro do passo a origem da decisão, ver R19).
- **Namespace `knowledge`:** cache do resultado da busca usada pela tool `search_knowledge` (embedding OpenAI + consulta ao Pinecone), aplicado atrás do port `KnowledgeSearch`, sem alterar a tool.
- **Invalidação por namespace:** ingerir ou remover uma fonte em `/rag` invalida o namespace `knowledge`. A "época" que sustenta a invalidação tem fonte durável no Postgres e espelho em memória (decisão do usuário, 2026-12-14).
- **Indicador no passo do run:** cada passo registra se a decisão do modelo veio do cache (`decisionSource`: `provider` ou `cache`), com coluna nova em `agent_run_steps`, campo aditivo na resposta de `GET /agents/:id/runs/:runId` e rótulo "Decisão do cache" no painel "Passos do run" do app (decisão do usuário, 2026-12-14).
- **Degradação segura:** qualquer falha, lentidão ou ausência de uma camada nunca falha nem atrasa o run além de limites fixos; sem cache o comportamento é o de hoje.
- **TTL por namespace e camada**, interruptor global, configuração por variáveis de ambiente (só servidor).
- **Infra local:** Redis no `docker-compose.yml` da raiz; tabela nova no Postgres com migration; expurgo de entradas expiradas sem job externo.
- **Proteção contra chamadas duplicadas simultâneas** (*single-flight*, no processo).
- **Logs estruturados** de acerto, falha, degradação, invalidação e expurgo, sem conteúdo.
- **(Could)** endpoint do operador para limpar o cache por namespace.
- Testes sem rede, Docker, Redis real, Postgres real nem OpenAI; ADRs e atualização de `.docs/`.

### Fora do escopo

- Cache semântico (por similaridade de prompt) ou normalização de linguagem natural: o acerto exige **entrada idêntica** (ver §4.4).
- Cache do **run inteiro** (reaproveitar a saída de um run anterior): o run continua sendo executado e registrado, com seus passos e efeitos das tools (`BUSINESS.md` §9: nenhuma execução sem registro rastreável).
- Cache de outras tools (`web_search`, `get_temperature`, `ask_openai`, `run_command`, `remember`, `forget`, `note`), das listagens (`/agents`, `/rag/sources`, `/agents/:id/memories`) e do embedding na ingestão.
- Cache de `POST /rag/search` (busca do operador): o operador precisa ver o estado real da base (ver §4.4).
- Mudança na `ToolAccessPolicy`, no `Run`, nas tools, na lista `GET /agents/:id/runs` e em qualquer tela além do rótulo no passo (R20); indicador de cache na **busca de conhecimento** (`search_knowledge`) e exposição da camada (L1/L2) no contrato ou na UI (só log).
- Opt-out de cache por agente (nova coluna/campo no agente): só o interruptor global e o TTL por namespace (decisão do usuário, 2026-12-14).
- Redis em cluster/sentinel, TLS, senha gerenciada, infra de produção; coordenação entre várias instâncias da API (*single-flight* e circuito são por processo).
- Métricas, painéis e alertas (só logs; `OBSERVABILITY.md` segue sem ferramenta de métricas).
- Pré-aquecimento do cache, cache de resposta em streaming, compressão de valores.
- Autenticação, multiusuário, isolamento de cache por usuário (o produto não tem autenticação).

## 2. Contexto

Cada iteração do loop chama a OpenAI uma vez (`MastraReasoningModel.reason`, `apps/api/src/modules/agents/infrastructure/mastra-reasoning-model.ts`) e, quando o agente tem `search_knowledge` liberada em modo `loop`, o loop **força** a tool na 1ª iteração (`callFirst`), o que gera um embedding na OpenAI e uma consulta ao Pinecone (`SearchKnowledgeUseCase`) a cada run. Repetir o mesmo prompt repete todo esse custo, latência e dependência de serviço externo.

Estado atual relevante (verificado no código em 2026-12-14):

- O contexto de cada chamada ao modelo é montado pelo `AgentLoop.perceive`: objetivo (= entrada do run), bloco de memória do agente, bloco de notas do run e histórico (pedidos do modelo e observações das tools). Tudo isso é entrada determinística da chamada; junto com as instruções, o modelo, a temperatura, as tools expostas e a tool forçada, define a chamada.
- As tools são executadas pelo **loop**, não pelo modelo: reaproveitar a decisão do modelo não pula nenhuma tool; só evita a chamada ao provedor.
- `RunAgentUseCase` aplica um tempo limite de 60 s ao run inteiro e entrega um `AbortSignal` ao loop.
- Os passos (`agent_run_steps`, devolvidos por `GET /agents/:id/runs/:runId`) guardam decisão, texto do modelo, tool calls, observações, transições e duração; o painel "Passos do run" (`apps/app/src/features/runs/components/run-step-item.tsx`) os exibe. Não existe campo de origem da decisão.
- `RagKnowledgeSearch` implementa o port `KnowledgeSearch` do módulo `agents` sobre o `SearchKnowledgeUseCase` do módulo `rag`; a ingestão (`SourceIngestionService`) e a remoção (`DeleteSourceUseCase`) são os únicos pontos que mudam a base.
- O Pinecone Local guarda dados **só em memória**: recriar o container apaga a base sem avisar a API.
- Não há Redis nem cache: o `docker-compose.yml` tem só o Pinecone Local e `apps/api/package.json` não traz cliente de Redis. O Postgres já existe (Drizzle, `DATABASE_URL`).

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador único (uso privado/local) que executa agentes e paga cada chamada à OpenAI e ao Pinecone; os agentes, que passam a responder mais rápido a entradas repetidas. |
| Decisão ou ação que muda | O operador pode repetir ou reexecutar agentes (testes, cron, encadeamento) sem pagar de novo pelo mesmo trabalho; entradas repetidas dentro do TTL deixam de gerar chamadas ao modelo e à busca. |
| Resultado esperado       | Uma segunda execução idêntica (mesmo agente, mesma entrada, mesma memória e mesmas tools) faz **zero** chamadas ao modelo e **zero** chamadas de embedding/Pinecone dentro do TTL, preserva o registro completo do run, mostra no passo quando a decisão veio do cache e continua correta quando a base de conhecimento muda. |
| Métrica de sucesso       | Em teste com provedores simulados e contadores: 100% das repetições idênticas dentro do TTL sem chamada ao provedor; 0 resposta servida após invalidação; 100% dos passos cuja decisão veio do cache marcados como `cache` (e nenhum outro); run idêntico ao atual com cache desligado ou camadas fora do ar; 0 conteúdo, prompt ou URL de Redis em log. Manual: acerto no L1 em ≤ 50 ms no servidor local, sem a latência do provedor. |

## 4. Requisitos

### 4.1 Vocabulário

| Termo | Definição |
| --- | --- |
| **Namespace** | Partição lógica do cache com TTL e invalidação próprios: `llm` e `knowledge`. |
| **Chave** | Hash SHA-256 (hex) da representação canônica da entrada (§4.4), dentro de um namespace e de uma **época**. |
| **Época** | Contador por namespace que entra na chave; invalidar o namespace é incrementá-lo, o que torna inalcançáveis as entradas anteriores. Fonte durável no Postgres, espelhada na memória do processo; nunca depende do Redis. |
| **Origem da decisão** | `decisionSource` do passo: `cache` se este run não fez chamada ao provedor para aquela decisão (lida de L1/L2 ou compartilhada por uma chamada simultânea, R14); `provider` nos demais casos. |
| **L1 / L2** | Camada 1 (Redis, TTL curto) e camada 2 (Postgres, TTL longo). |
| **Acerto (hit)** | Entrada válida, dentro do TTL, na época atual, lida em L1 ou L2. **Falha (miss)**: não existe em nenhuma camada disponível. |
| **Promoção** | Copiar ao L1 uma entrada lida do L2. |
| **Degradação** | Camada indisponível, lenta (acima do tempo limite) ou aberta pelo circuito: é ignorada, com log, sem falhar o run. |

### 4.2 Limites e constantes

Constantes do domínio/infraestrutura (premissas ajustáveis; cada uma tem teste no valor-limite e logo acima):

| Constante | Valor | Uso |
| --- | --- | --- |
| `CACHE_L1_OP_TIMEOUT_MS` | 200 | tempo limite de uma operação no Redis |
| `CACHE_L2_OP_TIMEOUT_MS` | 500 | tempo limite de uma operação no Postgres |
| `CACHE_CIRCUIT_FAILURES` | 3 | falhas ou timeouts **consecutivos** de uma camada que a "abrem" |
| `CACHE_CIRCUIT_COOLDOWN_MS` | 30 000 | tempo em que a camada aberta é ignorada antes de uma nova tentativa |
| `CACHE_ENTRY_MAX_BYTES` | 65 536 | tamanho máximo do valor serializado; acima disso não se grava (não é erro) |
| `CACHE_PURGE_INTERVAL_MS` | 600 000 | intervalo mínimo entre expurgos oportunistas de linhas expiradas no L2 |
| `CACHE_PURGE_BATCH` | 500 | linhas expiradas removidas por expurgo |

### 4.3 Configuração (só servidor)

Documentar em `.docs/ARCHITECTURE.md` §2.2 e em `apps/api/.env.example`. Ausente = default.

| Variável | Default | Observação |
| --- | --- | --- |
| `CACHE_ENABLED` | `true` | `false` desliga os dois namespaces e as duas camadas (comportamento idêntico ao anterior ao cache) |
| `REDIS_URL` | `redis://localhost:6379` | pode conter senha: **nunca** logar nem devolver; conexão preguiçosa |
| `CACHE_LLM_L1_TTL_SECONDS` | `3600` | TTL no Redis do namespace `llm` |
| `CACHE_LLM_L2_TTL_SECONDS` | `86400` | TTL no Postgres do namespace `llm` |
| `CACHE_KNOWLEDGE_L1_TTL_SECONDS` | `600` | TTL no Redis do namespace `knowledge` |
| `CACHE_KNOWLEDGE_L2_TTL_SECONDS` | `3600` | TTL no Postgres do namespace `knowledge` |

Regras: TTL `0` desliga **aquela camada** daquele namespace; os dois TTLs de um namespace em `0` desligam o namespace. Valor presente que não seja inteiro ≥ 0 faz a API **falhar na inicialização** com mensagem em pt-BR que nomeia a variável (valor ausente não é erro). Com `CACHE_ENABLED=false`, as demais variáveis do cache não são validadas nem usadas. Um acerto promovido do L2 ao L1 recebe TTL = o menor entre o TTL do L1 e o tempo restante da entrada no L2.

### 4.4 Chaves e o que entra em cada namespace

A representação canônica é determinística: mesma entrada lógica ⇒ mesma chave, independentemente da ordem de propriedades dos objetos; qualquer diferença de conteúdo ⇒ chave diferente. Toda chave inclui o namespace, a **época** do namespace e uma versão do formato da chave (mudar o formato invalida o cache).

**`llm`** (decisão da fase Raciocinar, valor = a `ReasoningDecision` devolvida pelo provedor, sem alteração):

- `agentId`, `model`, `temperature`, `instructions` do agente;
- todas as mensagens do contexto, em ordem (objetivo, bloco de memória, bloco de notas, pedidos anteriores do modelo com seus `toolCalls`, observações das tools com seus ids e conteúdos);
- as tools expostas: `id`, `description` e o schema de entrada de cada uma, em ordem estável;
- `forcedToolId` (ou a ausência dele).

Consequências intencionais: mudar instruções, modelo, temperatura, memória, notas, tools ou qualquer observação gera outra chave (cache miss), logo o cache nunca devolve uma decisão tomada com contexto diferente. As tools continuam sendo executadas pelo loop a cada run, inclusive ao reaproveitar uma decisão que pede tools.

**`knowledge`** (busca da tool `search_knowledge`, valor = a lista de trechos `{ sourceName, text, score }` devolvida pelo port, antes de a tool ajustar o tamanho):

- a pergunta **normalizada** (`trim` e espaços/quebras consecutivos reduzidos a um espaço; sensível a maiúsculas);
- `topK`;
- o modelo de embedding (`RAG_EMBEDDING_MODEL`) e o nome do índice (`PINECONE_INDEX_NAME`).

**Não cacheados:** `POST /rag/search` (busca do operador, que serve para conferir o estado real da base e não pode ficar desatualizada por container recriado) e qualquer outro caminho que não seja os dois namespaces acima.

### 4.5 Contrato do componente (comportamento)

O componente expõe, atrás de um port da aplicação (sem Nest, SDK ou SQL no domínio): ler por `(namespace, chave)`; gravar com TTL; invalidar um namespace (incrementar a época); e uma operação "ler ou calcular" que aplica leitura L1 → L2, promoção, gravação nas duas camadas após o cálculo e o *single-flight*. O valor lido é **validado** (formato esperado do namespace) antes de ser usado. A época de cada namespace é gravada no Postgres e espelhada na memória do processo (instância única): invalidar grava no Postgres e atualiza a memória; a leitura da época não passa pelo Redis. Se a época não puder ser lida na inicialização do processo, o namespace opera sem cache (`cache.degraded`) até a leitura funcionar.

Contrato HTTP **somente** se o requisito opcional R18 for implementado:

| Rota | Entrada | Sucesso | Erros |
| --- | --- | --- | --- |
| `DELETE /cache?namespace=llm\|knowledge` | `namespace` opcional (ausente = todos) | `204` | `400` namespace desconhecido; `503` nenhuma camada pôde registrar a limpeza |

Contrato do passo (R19), **aditivo**: cada passo em `GET /agents/:id/runs/:runId` e na resposta de `POST /agents/:id/runs` ganha o campo `decisionSource` (`"provider"` ou `"cache"`); os demais campos não mudam e a lista `GET /agents/:id/runs` (sem passos) permanece igual. Passos interrompidos sem decisão (`decision: "error"`), runs com cache desligado ou camadas fora do ar e runs gravados antes desta spec são `"provider"`.

### 4.6 Requisitos

| ID  | Requisito | Prioridade | Critério de aceite |
| --- | --------- | ---------- | ------------------ |
| R1  | Cache de duas camadas com leitura L1 → L2, promoção e gravação nas duas | Must | Given uma entrada só no L2, When lida, Then é devolvida, promovida ao L1 e a leitura seguinte é servida pelo L1 sem consultar o L2; Given uma miss, When o valor é calculado, Then é gravado em L1 e L2 com os TTLs do namespace; Given a entrada já no L1, Then o L2 não é consultado. |
| R2  | Chave determinística e completa (§4.4) | Must | Given dois pedidos idênticos com propriedades em ordem diferente, Then a mesma chave; Given diferença de 1 caractere na instrução, no objetivo, na memória, numa observação, na temperatura, no modelo, no `topK`, na pergunta, no `forcedToolId`, ou na descrição/schema de uma tool, Then chave diferente; Given a pergunta com espaços extras nas pontas ou repetidos, Then mesma chave que a normalizada. |
| R3  | Cache da chamada ao modelo (`llm`) atrás do port `ReasoningModel` | Must | Given o mesmo run (agente, entrada, memória e tools) executado duas vezes dentro do TTL, When o modelo simulado conta chamadas, Then a 2ª execução faz 0 chamadas ao modelo, produz a mesma saída e o mesmo número de iterações, registra o run completo com passos e executa as tools pedidas; Given a decisão cacheada pedir uma tool, Then o loop a executa de verdade na 2ª execução; Given qualquer entrada do contexto diferente, Then chama o modelo. Vale em `loop` e `single_shot`. |
| R4  | Cache da busca de conhecimento da tool (`knowledge`) atrás do port `KnowledgeSearch` | Must | Given a mesma pergunta e `topK` dentro do TTL e sem invalidação, When a tool roda duas vezes, Then a 2ª faz 0 chamadas de embedding e 0 ao Pinecone (contadores) e devolve o mesmo resultado; Given `POST /rag/search`, Then nunca lê nem grava o cache; Given resultado vazio (`[]`), Then também é cacheado e a tool devolve "Nada encontrado…" como hoje. |
| R5  | Invalidação do namespace `knowledge` | Must | Given uma busca cacheada, When uma fonte é ingerida com sucesso, removida, ou uma ingestão que chegou a gravar vetores falha (com ou sem a limpeza concluir), Then a mesma busca seguinte vai ao Pinecone e reflete a base atual; Given a invalidação, Then ocorre **depois** de a gravação/remoção terminar; Given uma busca iniciada antes da invalidação e concluída depois, Then seu resultado não é lido por buscas posteriores (a época usada na chave é a lida no início da busca); Given o Redis fora do ar durante a invalidação e de volta depois, Then entradas antigas do L1 não são servidas; Given o Postgres incapaz de registrar a nova época, Then a época em memória do processo avança mesmo assim (as buscas deste processo não leem mais entradas antigas), `cache.invalidate_failed` é logado e, após um restart, o resíduo obsoleto é limitado pelo TTL; Given o processo iniciando sem conseguir ler a época no Postgres, Then o namespace opera sem cache (`cache.degraded`) até a leitura funcionar. |
| R6  | Degradação segura | Must | Given Redis fora do ar, lento (acima de `CACHE_L1_OP_TIMEOUT_MS`) ou erro, Then o run segue com L2 e/ou provedor, com o mesmo resultado de um run sem cache; idem para o Postgres (`CACHE_L2_OP_TIMEOUT_MS`); Given `CACHE_CIRCUIT_FAILURES` falhas consecutivas numa camada, Then ela é ignorada por `CACHE_CIRCUIT_COOLDOWN_MS` (sem novas tentativas nesse período) e volta a ser tentada depois; Given as duas camadas fora, Then o run funciona como hoje; em nenhum caso o erro de cache vira erro de run, `5xx` ou passo `error`; Given o `AbortSignal` do run abortado durante uma leitura ou gravação de cache, Then a operação é abandonada sem erro de cache. |
| R7  | Só cachear resultado válido | Must | Given erro do provedor, timeout ou abort do run (`AbortSignal`), Then nada é gravado; Given valor serializado acima de `CACHE_ENTRY_MAX_BYTES`, Then não é gravado e o run segue (log `cache.skipped`); Given entrada lida que não passa na validação do formato (corrompida, formato antigo), Then é tratada como miss e o provedor é chamado; Given falha ao gravar numa camada, Then a outra camada ainda é gravada e o run não falha. |
| R8  | TTL, interruptores e validação de config | Must | Given entrada com TTL vencido (relógio simulado), Then nunca é servida, em nenhuma camada, mesmo que a linha ainda exista no Postgres; Given `CACHE_ENABLED=false`, Then nenhuma camada é consultada nem gravada e o resultado é idêntico ao atual; Given TTL `0` num namespace/camada, Then aquela camada não é usada por ele; Given `CACHE_LLM_L1_TTL_SECONDS=abc` ou `-1`, Then a API falha na inicialização nomeando a variável; Given variáveis ausentes, Then valem os defaults da §4.3; Given acerto promovido ao L1, Then o TTL do L1 ≤ tempo restante no L2. |
| R9  | Privacidade e retenção | Must | Given qualquer gravação, Then o prompt, as mensagens e as instruções **não** são guardados em nenhuma camada: só a chave (hash), o namespace, o valor (resposta) e as datas; Given qualquer log, Then não contém prompt, resposta, pergunta, trecho, nome de fonte, a chave de cache nem a `REDIS_URL`; Given o valor gravado, Then é exatamente a resposta que o provedor devolveu (não é alterado nem truncado); Given uma entrada expirada no Postgres, Then é removida pelo expurgo (R11). |
| R10 | Redis local e API sobe sem ele | Must | Given o repositório limpo, When `docker compose up -d`, Then sobe o Redis (além do Pinecone Local) sem segredo no arquivo e sem persistência em disco; Given Redis parado, When a API sobe, Then inicia normalmente (conexão preguiçosa) e os runs funcionam usando só o L2 e o provedor; Given `REDIS_URL` inválida (não parseável), Then a API falha na inicialização com mensagem em pt-BR sem exibir a URL. |
| R11 | Persistência L2 no Postgres e expurgo | Must | Given a migration aplicada, Then existe tabela de entradas com `namespace`, chave (hash), valor, `agentId` opcional, `createdAt` e `expiresAt`, única por `(namespace, chave)`, e existe tabela de épocas (`namespace`, `epoch`, `updatedAt`), e `agent_run_steps` ganha a coluna `decisionSource` (`provider` por padrão, sem alterar o conteúdo dos passos existentes); Given gravar a mesma chave duas vezes, Then a entrada é substituída (sem erro de duplicidade); Given linhas expiradas, When ocorre uma gravação e já passou `CACHE_PURGE_INTERVAL_MS` desde o último expurgo, Then até `CACHE_PURGE_BATCH` linhas expiradas são removidas, sem job externo, sem bloquear a resposta do run e sem erro de run se falhar. |
| R12 | Retrocompatibilidade | Must | Given os testes existentes das specs 0001–0011, Then passam **sem mudar expectativa** (só o setup do módulo e fixtures podem fornecer as dependências simuladas do cache; uma comparação do passo inteiro por igualdade exata pode incluir `decisionSource: "provider"`); Given `CACHE_ENABLED=false` ou as duas camadas fora, Then o comportamento é o de antes, com todos os passos em `provider`; o contrato HTTP muda **só** pelo campo aditivo `decisionSource` no passo (R19); `Run`, lista de runs, `ToolAccessPolicy` e tools não mudam; `AgentLoop` e `RunTrace` só transportam a origem da decisão. |
| R13 | Observabilidade | Must | Given qualquer operação de cache, Then há log JSON do Logger do Nest apenas com: `cache.hit` (`namespace`, `layer`: `l1`\|`l2`, `durationMs`), `cache.miss` (`namespace`, `durationMs`), `cache.degraded` (`layer`, `op`, `reason`: `timeout`\|`error`\|`circuit_open`, `errorName`), `cache.skipped` (`namespace`, `reason`), `cache.invalidated` (`namespace`), `cache.invalidate_failed` (`namespace`), `cache.purged` (`removed`); nunca conteúdo, chave de cache, URL do Redis ou mensagem bruta de erro. |
| R14 | *Single-flight* por chave no processo | Should | Given duas chamadas simultâneas com a mesma chave e miss, Then só uma chama o provedor e as duas recebem o mesmo resultado; Given a chamada compartilhada falhar (erro ou abort da dona), Then a outra tenta uma vez por conta própria e nada é cacheado do erro; Given chaves diferentes, Then não se bloqueiam. |
| R15 | Remover o agente remove o cache dele no L2 | Should | Given entradas `llm` de um agente no L2, When o agente é removido, Then as linhas dele deixam de existir no Postgres (o L1 expira por TTL, sem ser lido: a chave inclui o `agentId` que não existe mais); entradas `knowledge` não têm agente. |
| R16 | Constantes testadas | Should | Cada limite da §4.2 e cada default da §4.3 tem teste no valor-limite e logo acima (timeouts, circuito, tamanho de entrada, TTL 0, intervalo e lote de expurgo). |
| R17 | Documentação e ADRs | Should | ADR(s) criados (cache de duas camadas: camadas, chaves, época e invalidação, degradação, TTL; escolha do cliente de Redis, com a alternativa `@nestjs/cache-manager`, e onde vive o módulo); `.docs/ARCHITECTURE.md` (§2.1/2.2/2.2.x/3/4.3: `features/runs`), `BUSINESS.md` (vocabulário), `AGENTS.md`, `DEVELOPMENT.md` (§9/9.1: Redis no compose e dependência), `TESTING.md`, `QA.md` e `OBSERVABILITY.md` (logs `cache.*`) refletem a mudança, incluindo "recriar o Pinecone não invalida o cache `knowledge`; expira por TTL ou por limpeza". |
| R18 | Limpar o cache pelo operador | Could | Given `DELETE /cache?namespace=knowledge`, Then `204` e a próxima busca vai ao Pinecone; sem `namespace`, limpa os dois; `namespace` desconhecido → `400`; invalidar incrementa a época (mesmo mecanismo da R5), sem varrer chaves; nenhuma camada capaz de registrar → `503` em pt-BR. |
| R19 | Origem da decisão no passo (domínio, persistência e API) | Must | Given a 1ª execução de um run (miss) e a 2ª idêntica (acerto), When consulto `GET /agents/:id/runs/:runId` de cada uma, Then os passos da 1ª têm `decisionSource: "provider"` e os da 2ª, cujas decisões vieram do cache, têm `"cache"`; Given a resposta de `POST /agents/:id/runs`, Then traz o mesmo campo em cada passo; Given cache desligado, camadas fora do ar ou passo interrompido sem decisão (`decision: "error"`), Then `"provider"`; Given duas chamadas simultâneas à mesma chave (R14), Then a que recebeu o resultado compartilhado grava `"cache"` e a que chamou o provedor grava `"provider"`; Given runs gravados antes da migration, Then `"provider"`; Given a lista `GET /agents/:id/runs`, Then não muda; Given o campo, Then não carrega conteúdo, chave de cache nem a camada. |
| R20 | Rótulo da origem no painel "Passos do run" (app) | Must | Given um passo com `decisionSource: "cache"`, When abro o painel "Passos do run", Then o cabeçalho do passo mostra o texto "Decisão do cache" (componente do design system, informação em texto e não só em cor, lida por leitor de tela); Given `"provider"`, Then nada extra é exibido e o passo fica como hoje; Given uma resposta sem o campo (servidor anterior), Then o app trata como `provider`, sem erro de validação; Given o layout, Then segue `DESIGN.md`/`DESIGN_SYSTEM.md` e continua responsivo de 375 px a 1280 px. |
| R21 | Fora deste corte | Won't | Cache semântico, do run inteiro, de outras tools, de `POST /rag/search`, de embeddings da ingestão; opt-out por agente; indicador de cache na busca de conhecimento e a camada L1/L2 no contrato; métricas; Redis cluster/TLS/produção; coordenação multi-instância. |

## 5. Fluxos e estados

A única UI nova é o rótulo "Decisão do cache" no painel de passos (R20): os estados "vazio" e "carregando" do painel não mudam e nenhuma tela nova existe; fora isso o cache é transparente para o app e para o contrato HTTP.

- **Caminho feliz (acerto no L1):** o loop chama o `ReasoningModel` → o decorator calcula a chave → L1 tem a entrada válida → devolve a decisão sem chamar a OpenAI → o loop segue (executa as tools, observa, itera) → o run é gravado normalmente, com `decisionSource: "cache"` nos passos cujas decisões vieram do cache.
- **Acerto no L2:** L1 sem a entrada → L2 tem → devolve, promove ao L1 (TTL = menor entre o do L1 e o restante do L2) e registra `cache.hit` com `layer: l2`.
- **Miss:** nenhuma camada tem → chama o provedor (OpenAI ou embedding + Pinecone) → grava L2 e L1 com os TTLs do namespace → devolve. `cache.miss` é logado.
- **Run repetido de ponta a ponta:** primeira execução de um agente com `search_knowledge`: miss no `llm` (decisão que força a tool), miss no `knowledge`, miss no `llm` (resposta final com a observação). Segunda execução idêntica: três acertos, 0 chamadas ao provedor; as tools rodam e o run é registrado com os mesmos passos lógicos.
- **Mudança que invalida sozinha:** o agente gravou uma memória (`remember`) no 1º run → no 2º run o bloco de memória mudou → a chave `llm` muda → miss, sem invalidação explícita. O mesmo vale para instruções, modelo, temperatura e observações diferentes.
- **Fonte ingerida/removida:** ao fim da ingestão (ou da remoção) a época do `knowledge` é incrementada → a próxima busca é miss e reflete a base atual.
- **Erro:**
  - Redis fora/lento → `cache.degraded` (`layer: l1`), segue pelo L2 e/ou provedor; após `CACHE_CIRCUIT_FAILURES` falhas seguidas, a camada é ignorada por `CACHE_CIRCUIT_COOLDOWN_MS` (`circuit_open`);
  - Postgres do cache fora/lento → idem para `l2`;
  - provedor falhou ou estourou o tempo → o erro segue o fluxo atual do run (observação ou falha do run) e **nada é gravado**;
  - valor lido inválido → tratado como miss;
  - config inválida → a API não sobe, com mensagem que nomeia a variável.
- **Sucesso parcial:** gravou numa camada e falhou na outra → o run não é afetado; a camada que falhou fica sem a entrada e gera `cache.degraded`. Invalidação registrada só numa camada vale (R5) e a outra é corrigida na próxima oportunidade.
- **Cancelamento/retry:** run abortado pelo tempo limite não grava nada; duas chamadas simultâneas à mesma chave compartilham uma só chamada ao provedor (R14), e se a dona falha a outra tenta sozinha; não há retry automático do provedor (mantém o comportamento atual).
- **Container do Pinecone recriado:** a base some, mas o cache `knowledge` ainda pode devolver resultados antigos até o TTL (≤ 1 h por padrão) ou até limpar/invalidar; é limitação documentada, não erro.

## 6. Acceptance Criteria

- [ ] Given o L1 sem a entrada e o L2 com ela válida, When lida, Then devolve o valor, promove ao L1 com TTL ≤ restante do L2, e a leitura seguinte não consulta o L2.
- [ ] Given uma miss em L1 e L2, When o valor é calculado, Then é gravado em L1 e L2 com os TTLs do namespace e a chamada seguinte é acerto.
- [ ] Given dois pedidos idênticos com propriedades em ordem diferente, Then a chave é a mesma; Given diferença de 1 caractere em instrução, objetivo, memória, observação, temperatura, modelo, `topK`, pergunta, `forcedToolId` ou na descrição/schema de uma tool, Then a chave muda; Given pergunta com espaços extras, Then a chave é a da pergunta normalizada.
- [ ] Given um agente em `loop` com `search_knowledge` liberada e o mesmo run executado duas vezes dentro do TTL (modelo, embedding e Pinecone simulados com contadores), Then a 2ª execução faz 0 chamadas ao modelo, ao embedding e ao Pinecone, devolve a mesma saída e registra o run com os passos.
- [ ] Given a decisão cacheada pedindo uma tool com efeito (ex.: `remember`), When o run se repete, Then a tool é executada de novo pelo loop (o cache não a pula).
- [ ] Given um agente em `single_shot`, When o mesmo run se repete, Then a 2ª execução faz 0 chamadas ao modelo.
- [ ] Given a 1ª execução e a 2ª idêntica (acerto), When consulto `GET /agents/:id/runs/:runId`, Then os passos da 1ª têm `decisionSource: "provider"` e os da 2ª `"cache"`; a resposta do `POST` traz o mesmo campo; a lista `GET /agents/:id/runs` não muda.
- [ ] Given cache desligado, camadas fora do ar, passo interrompido sem decisão ou run gravado antes da migration, Then `decisionSource` é `"provider"`; Given a chamada que recebeu o resultado de uma chamada simultânea compartilhada (R14), Then `"cache"`.
- [ ] Given um passo `cache` no painel "Passos do run", Then aparece o texto "Decisão do cache" (verificável por papéis e texto acessível); Given `provider` ou resposta sem o campo, Then nada extra aparece e a validação não falha.
- [ ] Given mudança nas instruções do agente, no modelo, na temperatura, na memória ou numa observação, Then o modelo é chamado de novo.
- [ ] Given `POST /rag/search` repetido, Then cada chamada vai ao embedding e ao Pinecone (nunca lê nem grava o cache).
- [ ] Given uma busca cacheada, When ingiro uma fonte, Then a mesma busca devolve resultado da base atual; idem após remover uma fonte; idem após uma ingestão que gravou vetores e falhou (limpeza concluída ou não).
- [ ] Given uma busca que começa antes de uma invalidação e termina depois, Then o resultado dela não é lido por buscas posteriores.
- [ ] Given o Redis fora do ar durante a invalidação e de volta depois, Then entradas antigas do L1 não são servidas.
- [ ] Given o Postgres incapaz de gravar a nova época, Then as buscas do mesmo processo não leem mais entradas antigas e há `cache.invalidate_failed`; Given o processo iniciando sem ler a época no Postgres, Then o namespace opera sem cache (`cache.degraded`) até a leitura funcionar.
- [ ] Given Redis fora, lento (> 200 ms) ou com erro, Then o run produz o mesmo resultado de um run sem cache e termina `completed`/`failed` pelas mesmas regras de hoje; idem para o Postgres (> 500 ms).
- [ ] Given 3 falhas consecutivas do Redis, Then as 4ª em diante, dentro de 30 s, não tentam o Redis (relógio simulado) e, passados 30 s, uma nova tentativa ocorre.
- [ ] Given as duas camadas indisponíveis, Then `POST /agents/:id/runs` responde como antes, sem `5xx` causado por cache.
- [ ] Given erro do provedor, timeout ou abort do run, Then nenhuma entrada é gravada e a chamada seguinte vai ao provedor.
- [ ] Given valor de 65 536 bytes, Then é gravado; Given 65 537 bytes, Then não é gravado e o run segue (`cache.skipped`).
- [ ] Given entrada lida com formato inválido, Then conta como miss e o provedor é chamado.
- [ ] Given a gravação falhando no L1 (ou no L2), Then a outra camada é gravada, o run termina normalmente e há `cache.degraded` para a camada que falhou.
- [ ] Given entrada com TTL vencido, Then não é servida por L1 nem por L2, mesmo que a linha ainda exista no Postgres.
- [ ] Given `CACHE_ENABLED=false`, Then nenhuma camada é consultada/gravada e o comportamento é idêntico ao atual; Given TTL `0` num namespace/camada, Then aquela camada não é usada por ele.
- [ ] Given `CACHE_LLM_L1_TTL_SECONDS=abc` ou `-1`, Then a API falha na inicialização com mensagem em pt-BR que nomeia a variável e não imprime a `REDIS_URL`; Given as variáveis ausentes, Then valem os defaults da §4.3 (teste do carregador de configuração).
- [ ] Given `REDIS_URL` não parseável, Then a API falha na inicialização com mensagem em pt-BR que não exibe a URL; Given `CACHE_ENABLED=false`, Then variáveis de cache inválidas não impedem a inicialização.
- [ ] Given gravar o prompt/as mensagens/as instruções de um run, Then nenhuma camada contém esse texto (inspeção do L1 e L2 simulados): só chave, namespace, valor e datas.
- [ ] Given qualquer operação de cache, Then o log contém só os campos da R13; não contém prompt, resposta, pergunta, trecho, nome de fonte, chave de cache nem `REDIS_URL` (teste com texto sentinela).
- [ ] Given duas chamadas simultâneas com a mesma chave e miss, Then 1 só chamada ao provedor; Given a dona falhar, Then a outra tenta uma vez e nada é cacheado do erro; Given chaves diferentes, Then ambas chamam o provedor.
- [ ] Given a mesma chave gravada duas vezes no L2, Then a segunda substitui a primeira, sem erro; Given linhas expiradas e já passado o intervalo de expurgo, When ocorre uma gravação, Then até 500 delas são removidas e uma falha no expurgo não afeta o run.
- [ ] Given entradas `llm` de um agente no L2, When o agente é removido, Then elas deixam de existir.
- [ ] Given o `docker-compose.yml`, Then sobe Redis e Pinecone Local, sem segredo; Given Redis parado, When a API sobe, Then inicia normalmente. (**verificação manual**: exige Docker.)
- [ ] Given os testes existentes das specs 0001–0011, Then passam sem mudança de expectativa; `bun run lint`, `bun run check-types` e `bun run build` passam.
- [ ] Given Redis, Postgres e OpenAI reais, When rodo o mesmo agente com a mesma entrada duas vezes, Then a 2ª é mais rápida, sem consumo de tokens e com `cache.hit` nos logs (acerto no L1 em ≤ 50 ms), e o histórico mostra os dois runs. (**verificação manual**: depende de Docker e de chave; se indisponível, registrar como pendência.)
- [ ] (Could, se R18 for implementado) Given `DELETE /cache?namespace=knowledge`, Then `204` e a próxima busca vai ao Pinecone; `namespace=xyz` → `400`.

## 7. O que fazer

1. **Infra local:** adicionar o serviço Redis ao `docker-compose.yml` (sem persistência em disco; memória limitada e política que não descarte as chaves de época; comentário explicando que é cache e que perder os dados é seguro); documentar em `DEVELOPMENT.md` e listar as variáveis da §4.3 em `apps/api/.env.example` e em `ARCHITECTURE.md` §2.2.
2. **Domínio/aplicação (módulo próprio `modules/cache`, decisão do usuário; sem Nest/SDK/SQL no domínio):** constantes da §4.2, construção da chave canônica (§4.4), tipos de namespace, port do cache de duas camadas, política de TTL/promoção, circuito e *single-flight* como lógica pura e testável. `agents` e `rag` dependem só do port, sem importar a infraestrutura um do outro.
3. **Infraestrutura:** adapter do L1 com **cliente de Redis dedicado** (decisão do usuário; o ADR registra a biblioteca escolhida e por que não `@nestjs/cache-manager`, RULES §7) e do L2 (Postgres via Drizzle: tabelas de entradas e de épocas, migration em `apps/api/drizzle/`, upsert por `(namespace, chave)`, leitura filtrando `expiresAt`, expurgo oportunista), ambos atrás de ports, com tempo limite por operação; carregador de configuração com validação (R8).
4. **Época e invalidação:** época por namespace com fonte durável no Postgres e espelho em memória (decisão do usuário), incrementada pela invalidação (R5), incluindo as garantias de ordem, de corrida e de Redis offline; registrar no ADR.
5. **Decorators:** `ReasoningModel` com cache (`llm`) e `KnowledgeSearch` com cache (`knowledge`), ligados no `agents.module.ts` no lugar das implementações atuais, que passam a ser a "origem" do cálculo. `MastraReasoningModel`, `RagKnowledgeSearch` e tools permanecem como estão.
   - **Origem da decisão (R19):** o resultado do port `ReasoningModel` ganha um campo opcional de origem (ausente = `provider`, então `MastraReasoningModel` e os fakes atuais não mudam); o decorator marca `cache` quando não chamou o provedor; `AgentLoop` o repassa ao `RunTrace`, que o guarda no `RunStep`; migration da coluna `decisionSource` em `agent_run_steps`; o repositório e o controller de runs persistem e devolvem o campo.
   - **App (R20):** `decisionSource` no schema Zod do passo (padrão `provider` quando ausente), rótulo "Decisão do cache" em `run-step-item.tsx` com o componente de badge do design system e testes com Testing Library.
6. **Invalidação no módulo `rag`:** `SourceIngestionService` e `DeleteSourceUseCase` pedem a invalidação do `knowledge` ao fim da operação (R5), por um port, sem acoplar ao Redis.
7. **Remoção de agente:** garantir R15 no L2 (relacionamento com `agents` com remoção em cascata, ao estilo de `agent_memories`).
8. **Logs** da R13 e **testes** (ver §10), sem rede, Docker, Redis, Postgres nem OpenAI reais; fakes em `apps/api/test/support/` para L1, L2, relógio, modelo e busca com contadores.
9. **(Could)** `DELETE /cache` (R18), com controller fino e um caso de uso.
10. **Documentação e ADRs** (R17).

## 8. O que não fazer

- Não cachear o run inteiro, outras tools, `POST /rag/search`, listagens nem embeddings de ingestão.
- Não alterar a lógica do `AgentLoop` e do `RunTrace` (só transportam a origem da decisão), o `Run`, a `ToolAccessPolicy`, as tools existentes nem o contrato HTTP de runs além do campo aditivo `decisionSource` no passo.
- Não guardar prompt, mensagens ou instruções em nenhuma camada; não logar conteúdo, chave de cache nem `REDIS_URL`.
- Não deixar erro de cache virar erro de run, `5xx` ou passo `error`; não fazer retry em loop contra camada fora do ar (usar o circuito).
- Não cachear erro, timeout, abort nem resposta inválida; não alterar nem truncar o valor gravado.
- Não servir entrada expirada ou de época anterior; não depender de limpeza física para respeitar o TTL.
- Não criar fila, worker, agendador externo nem dependência de cron para expurgo.
- Não usar `KEYS`/varredura de todas as chaves para invalidar; invalidar por época.
- Não adicionar dependência sem justificar problema, alternativa e custo (cliente de Redis, `@nestjs/cache-manager`).
- Não importar Nest, Redis, Drizzle ou SQL no domínio; não deixar `agents` importar infraestrutura do `rag` nem o contrário.
- Não chamar OpenAI, Pinecone, Redis ou Postgres reais nos testes automatizados; não exigir Docker no CI.
- Não alterar o layout nem o comportamento do app além do rótulo "Decisão do cache" no passo (R20).
- Não expor L1/L2, chave de cache ou conteúdo no `decisionSource`, nem marcar a busca de conhecimento como "do cache" na UI.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | Docker e a porta `6379` livres na máquina do operador para o Redis; sem ele só o L2 funciona. | Conexão preguiçosa; API sobe sem Redis; documentar em `DEVELOPMENT.md`. |
| Dependência | Cliente de Redis novo em `apps/api` (compatível com Node ≥ 24 e ESM) e nova tabela no Postgres com migration. | ADR com justificativa (problema, alternativa, custo, manutenção, licença); migration versionada. |
| Dependência | Specs 0008/0010/0011 mexem em `agents.module.ts`, `SourceIngestionService` e `DeleteSourceUseCase`. | Reler esses arquivos no estado atual antes de codar; decorators por injeção, sem tocar nas implementações. |
| Risco       | **Comportamento observável muda:** com `temperature > 0`, repetir o mesmo run dentro do TTL devolve a mesma resposta (ex.: "conte uma piada"). | Documentar no ADR e em `BUSINESS.md`; interruptor global e TTL `0` por namespace; sem opt-out por agente (decisão do usuário). |
| Risco       | **Cache obsoleto de busca:** recriar o container do Pinecone (dados em memória) ou falhar ao registrar a invalidação deixa resultados antigos até o TTL. | TTL curto do `knowledge` (10 min/1 h), log `cache.invalidate_failed`, documentação e limpeza manual (R18 ou `FLUSHDB`/SQL); `POST /rag/search` nunca usa cache. |
| Risco       | **Invalidação com Redis offline:** entradas antigas voltarem com o Redis. | A época tem fonte durável no Postgres e espelho em memória, fora do Redis (decisão); teste com Redis simulado indo e voltando. |
| Risco       | **Época só em memória após restart:** se o Postgres falhar ao gravar a nova época, um restart relê a época antiga e entradas obsoletas voltam até o TTL. | Log `cache.invalidate_failed`, TTL curto do `knowledge`, limpeza manual (R18); instância única. |
| Risco       | **Contrato dos passos muda (aditivo):** cliente que valide o passo com schema estrito falharia ao ver `decisionSource`. | O app usa schema que ignora chave extra e trata ausência como `provider`; a lista de runs não muda; coluna com default. |
| Risco       | **Dados no cache:** respostas do modelo (podem conter dado sensível do operador) ficam no Redis e no Postgres até o TTL. | Prompt não é guardado; chave é hash; TTL e expurgo; remoção do agente apaga o L2 (R15); uso local/privado, operador único (sem autenticação no produto). |
| Risco       | Postgres do cache e Postgres dos agentes são o mesmo (`DATABASE_URL`): gravações do cache disputam conexões e a tabela cresce. | Operações com tempo limite e circuito; valores ≤ 64 KiB; TTL; expurgo oportunista; cache fora da transação do run. |
| Risco       | *Single-flight* por processo não coordena várias instâncias e a dona pode abortar (tempo limite do run). | Fallback: a outra chamada tenta sozinha (R14); multi-instância fora do escopo (premissa de instância única, como as cadeias de agentes em processo). |
| Risco       | Chave incompleta serviria resposta com contexto diferente (ex.: esquecer a descrição de uma tool). | R2 lista os componentes e exige teste de sensibilidade por campo; versão do formato da chave. |
| Risco       | Latência extra do cache em cada chamada, mesmo em miss. | Tempos limite curtos por operação, circuito e leitura L1 antes do L2; verificação manual de latência. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun run lint`, `bun run check-types`, `bun run build` (raiz)
  - `bun run --filter=api test`, `bun run --filter=api test:e2e`, `bun run --filter=app test`
  - Manual (exige Docker e `OPENAI_API_KEY`): `docker compose up -d`, aplicar a migration, `bun run dev`, rodar duas vezes o mesmo agente (com `search_knowledge` liberada) e comparar duração e logs; ingerir uma fonte e repetir a busca; `docker compose stop` do Redis e repetir o run; `docker compose down` e repetir.
- **Evidência esperada:**
  - Testes unitários da chave canônica (sensibilidade por campo), da política de TTL/promoção, do circuito, do *single-flight*, da validação de config e dos limites; do componente com L1/L2 simulados (hit/miss/degradação/expiração/época); dos decorators `llm` e `knowledge` com contadores de chamadas; da invalidação em `rag` (ingestão com sucesso, falha e remoção); de log sem conteúdo (texto sentinela); e2e do run repetido (0 chamadas na 2ª, passos `cache`) e de `POST /rag/search` sem cache; testes do domínio (`RunTrace` guarda a origem), do repositório em memória e do controller de runs para `decisionSource`; testes do app para o rótulo "Decisão do cache" no painel (com e sem o campo); regressão das specs 0001–0011 sem mudar expectativa.
  - O adapter do Redis e o do Postgres só são declarados verificados se testados contra instâncias reais; senão, registrar como pendência (como na 0010/0011).
- **Comportamento observável:** execuções repetidas e idênticas ficam mais rápidas e sem consumo de tokens dentro do TTL; mudar instruções, memória ou a base de conhecimento passa a ter efeito imediato; com o Redis ou o cache fora do ar tudo continua funcionando como antes; os logs mostram `cache.hit`/`cache.miss` sem conteúdo; o painel "Passos do run" mostra "Decisão do cache" nos passos reaproveitados.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Decisão (usuário, 2026-12-14): duas camadas, **L1 em memória via Redis** e **L2 em storage via Postgres**, para não chamar Pinecone nem LLM a cada input repetido. | Define infra, dependência nova e tabela. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14): prosseguir com o pré-spec: os dois pontos de cache (`llm` e `knowledge`) como namespaces do mesmo componente. | Define escopo. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14), Q1: **sem opt-out por agente**; só `CACHE_ENABLED` e TTL `0` por namespace. | Sem campo novo no agente. Repetir o mesmo run dentro do TTL devolve a mesma resposta, mesmo com `temperature > 0`. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14), Q2: **indicar no passo** se a decisão veio do cache, só para a decisão do modelo (não para a busca), com `provider`/`cache` e sem expor L1/L2. | Campo aditivo no passo (spec 0008), coluna e migration, rótulo no painel (spec 0009). | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14), Q3: incluir `DELETE /cache` como **Could** (R18). | Pode ficar fora da primeira entrega sem violar a spec. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14), Q4: **cliente de Redis dedicado** (não `@nestjs/cache-manager`). | Dependência nova em `apps/api`; o ADR registra a biblioteca. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14), Q5: módulo próprio **`modules/cache`**, com port usado por `agents` e `rag`. | Estrutura de pastas e DI. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14), Q6: época com **fonte durável no Postgres e espelho em memória**. | Sem ida ao banco por busca; sem Postgres na inicialização o namespace fica sem cache. | Não (confirmada) | Usuário/produto |
| Q7 — Qual biblioteca de Redis (ex.: `ioredis` ou `redis`), com Node ≥ 24 e ESM. **Decidida:** `ioredis` ^6 (`.adrs/0011-cliente-de-redis-ioredis.md`). | Dependência e forma do adapter. | Não | Engenharia |
| Premissa: **uma única instância** da API (como as cadeias de agentes em processo); *single-flight* e circuito são por processo. | Sem coordenação distribuída. | Não | Engenharia |
| Premissa: a chave do `llm` inclui o `agentId`; agentes com configuração idêntica **não** compartilham entradas. | Menos acertos, mais isolamento e remoção simples (R15). | Não | Engenharia |
| Premissa: cache vale para qualquer temperatura; agentes `single_shot` e `loop` usam o `llm`. | Ver o risco de comportamento. | Não | Produto |
| Premissa: valores das constantes (§4.2) e dos TTLs (§4.3). | Ajustáveis por constante/variável. | Não | Engenharia |
| Premissa: o Redis local roda sem senha e sem persistência; `REDIS_URL` pode conter senha em outros ambientes e por isso nunca é logada. | Segurança de configuração. | Não | Engenharia |
| Premissa: dependência de serviço no CI/testes é zero (tudo simulado). | Testes dos adapters reais ficam como verificação manual. | Não | Engenharia |
| Premissa: `decisionSource` é `cache` quando o run não fez chamada ao provedor para aquela decisão, inclusive a chamada que recebeu um resultado compartilhado de uma chamada simultânea (R14). | Mede economia de custo, não a camada que respondeu. | Não | Produto |
| Premissa: o rótulo aparece só nos passos `cache`; passos `provider` ficam como hoje. | Menos ruído visual no painel. | Não | Produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-14 | Spec criada a partir do pedido do usuário: cache em duas camadas (Redis e Postgres) no harness dos agentes para não repetir chamadas ao LLM e ao Pinecone com o mesmo input; pré-spec tratado como confirmado ao escolher "Criar a 0012 do cache". | Reduzir custo, latência e dependência de serviços externos em execuções repetidas. |
| 2026-12-14 | Auditoria (refine-spec, modo patch, sem mudar escopo nem prioridades): meta de latência numérica (≤ 50 ms no L1, verificação manual); validação de config com `CACHE_ENABLED=false`; abort do run durante operação de cache (R6); critérios de aceite que faltavam para falha de gravação parcial (R7) e `REDIS_URL` inválida (R10). | Metas vagas ("dezenas de ms") e Musts sem critério verificável no §6. |
| 2026-12-14 | Respostas do quiz (Q1–Q6): sem opt-out por agente; **indicador `decisionSource` no passo** (domínio, coluna, API e rótulo no app: novos R19 e R20, antigo R19 vira R21; contrato aditivo, `AgentLoop`/`RunTrace` só transportam a origem); `DELETE /cache` mantido como Could; cliente de Redis dedicado (biblioteca no ADR, Q7); módulo `modules/cache`; época com fonte durável no Postgres e espelho em memória (R5, R11, §4.5, tabela de épocas). Q1–Q6 viram decisões. | O usuário respondeu as perguntas abertas; a Q2 ampliou o escopo ao contrato dos passos e ao app. |
| 2026-12-14 | Implementação (implement-me): R1–R20 entregues, incluindo o Could R18 (`DELETE /cache`); Q7 decidida (`ioredis`, ADR 0011); arquitetura no ADR 0010. Ajustes de implementação sem mudar requisito: `503` de R18 quando a época é desconhecida e o Postgres está fora (com a época conhecida, a limpeza vale na memória e conta como registrada); a pergunta do `knowledge` vai ao provedor como veio e só a chave usa a forma normalizada. | Fechar a spec com o que foi construído e verificado. |
