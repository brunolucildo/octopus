# Plano — Cache de duas camadas (Redis + Postgres) para o harness dos agentes

- **Status:** implementado (F0–F8, incluindo F7 opcional); pendências: verificação manual com Redis e OpenAI reais, aplicar as migrations no banco de desenvolvimento e commit/push (repositório sem git). Escopo e critérios confirmados pelo usuário em 2026-12-14
- **Slug:** `agent-cache-layers`
- **Spec:** `.specs/0012-agent-cache-layers.md`
- **Data:** 2026-12-14

## Contexto

Cada iteração do loop chama a OpenAI (`MastraReasoningModel.reason`) e, em agentes com `search_knowledge`, o loop força na 1ª iteração a tool que gera embedding e consulta o Pinecone (`SearchKnowledgeUseCase`). Repetir o mesmo prompt repete custo, latência e dependência externa. O produto é de uso privado e de operador único (sem autenticação), com API em instância única.

Estado atual relevante (verificado no código em 2026-12-14):

- `ReasoningModel` (port) e `KnowledgeSearch` (port) são resolvidos por token em `agents.module.ts` (`REASONING_MODEL` → `MastraReasoningModel`; `KNOWLEDGE_SEARCH` → `RagKnowledgeSearch`). O `AgentLoop` só conhece o port.
- Os e2e (`agent-runs`, `agent-memories`, `rag`) montam o `AppModule` real e trocam por `overrideProvider(REASONING_MODEL)`, repositórios em memória e fakes do RAG; `DrizzleModule` é global e `@InjectDrizzle()` já é usado nos repositórios.
- `RunStep` não tem campo de origem da decisão; `agent_run_steps` tem `decision`, `thought`, `tool_calls`, `observations`, `transitions`, `started_at`, `duration_ms`.
- Não há Redis (`docker-compose.yml` só tem Pinecone Local; nenhum cliente de Redis instalado). Zod 4.6.7 está instalado (`z.toJSONSchema` disponível).
- O diretório **não é um repositório git** (como nos planos 0010/0011): commit/push ficam como pendência.

## Objetivo

Um componente de cache de duas camadas (L1 Redis, L2 Postgres) que, atrás dos ports `ReasoningModel` e `KnowledgeSearch`, evita repetir chamadas ao LLM e à busca (embedding + Pinecone) para entradas idênticas; invalida a busca quando a base muda; nunca falha nem atrasa o run por culpa do cache; e mostra no passo do run quando a decisão veio do cache (`decisionSource`, rótulo "Decisão do cache" no app).

## Não-objetivos

Os da spec §1 "Fora do escopo": cache semântico, do run inteiro, de outras tools, de `POST /rag/search` e de embeddings da ingestão; opt-out por agente; indicador de cache na busca e a camada L1/L2 no contrato; métricas; Redis cluster/TLS/produção; coordenação multi-instância; alterações na `ToolAccessPolicy`, no `Run` e na lista de runs.

## Usuários e permissões

Não se aplica: o produto não tem autenticação nem multiusuário (`ARCHITECTURE.md` §2). O cache é global; a chave inclui o `agentId` só para isolar entradas `llm` por agente e permitir a remoção em cascata (R15). `DELETE /cache` (R18, Could) fica aberto como o restante da API.

## Fluxos e estados

Os da spec §5. Resumo do desenho que os sustenta:

- **Leitura:** `getOrCompute(namespace, entrada)` → lê a época do namespace (memória) → calcula a chave → L1 → L2 (promove) → origem (calcula, grava L2 e L1, devolve). Cada passo respeita o `AbortSignal`, o tempo limite da camada e o circuito.
- **Estados do cache** (internos, sem UI): `ok`, `degradado` (camada ignorada por timeout/erro/circuito aberto), `desligado` (`CACHE_ENABLED=false` ou TTL 0), `sem época` (Postgres indisponível na inicialização: namespace sem cache).
- **UI:** só o rótulo "Decisão do cache" no passo; vazio/carregando do painel não mudam.

## Requisitos

Os critérios completos estão na spec (§4.6 e §6). Este quadro liga cada requisito à fatia que o entrega e à prova principal.

| ID | Requisito | Prioridade | Fatia | Prova principal |
| --- | --- | --- | --- | --- |
| R1 | Duas camadas, promoção, gravação nas duas | Must | F2 | `two-layer-cache.spec.ts` com L1/L2 falsos |
| R2 | Chave canônica e completa | Must | F1 | `cache-key.spec.ts` (sensibilidade campo a campo, ordem de propriedades, normalização) |
| R3 | Cache do `llm` atrás de `ReasoningModel` | Must | F4 | `cached-reasoning-model.spec.ts` + e2e do run repetido |
| R4 | Cache do `knowledge` atrás de `KnowledgeSearch`; `/rag/search` sem cache | Must | F5 | `cached-knowledge-search.spec.ts` + e2e |
| R5 | Invalidação do `knowledge` (ordem, corrida, Redis/Postgres fora) | Must | F2, F5 | `epoch-registry.spec.ts`, `rag-use-cases.spec.ts`, e2e de ingestão/remoção |
| R6 | Degradação segura (timeout, circuito, abort) | Must | F1, F2 | `circuit-breaker.spec.ts`, `two-layer-cache.spec.ts` |
| R7 | Só cachear sucesso; limite de tamanho; validar valor lido | Must | F2, F4, F5 | specs do cache e dos decorators |
| R8 | TTL, interruptores e validação de config | Must | F1, F3 | `cache-config.spec.ts` |
| R9 | Privacidade e retenção (sem prompt gravado, sem conteúdo em log) | Must | F2, F4 | testes com texto sentinela em L1/L2/log |
| R10 | Redis no compose; API sobe sem ele; `REDIS_URL` inválida falha sem exibir a URL | Must | F3 | `cache-config.spec.ts`, `redis-cache.layer.spec.ts`, manual com Docker |
| R11 | Tabelas L2 + migration; expurgo oportunista | Must | F3 | migration aplicada em Postgres real (manual) + `two-layer-cache.spec.ts` (expurgo) |
| R12 | Retrocompatibilidade | Must | F0 e todas | suíte existente verde com `CACHE_ENABLED=false` nos testes |
| R13 | Logs `cache.*` sem conteúdo | Must | F2 | log capturado + texto sentinela |
| R14 | *Single-flight* | Should | F1, F2 | `single-flight.spec.ts`, `two-layer-cache.spec.ts` |
| R15 | Remover agente remove `llm` do L2 | Should | F3 | FK `ON DELETE CASCADE` na migration; verificação manual em Postgres real |
| R16 | Constantes testadas no limite | Should | F1–F3 | specs de constantes |
| R17 | ADRs e `.docs` | Should | F8 | revisão dos arquivos |
| R18 | `DELETE /cache` | Could | F7 | e2e HTTP |
| R19 | `decisionSource` (domínio, coluna, API) | Must | F6 | `run-trace.spec.ts`, e2e, controller |
| R20 | Rótulo "Decisão do cache" no app | Must | F6 | `run-steps.spec.tsx` |

## Contratos de dados

**Tabela `cache_entries` (L2)** — migration `add-cache-tables`:

| Coluna | Tipo | Observação |
| --- | --- | --- |
| `namespace` | text | `llm` ou `knowledge` |
| `key_hash` | text | SHA-256 hex (já inclui namespace, época, versão do formato) |
| `value` | jsonb | resposta exata do provedor (R9); nunca prompt, mensagens ou instruções |
| `agent_id` | uuid null | FK `agents(id)` `ON DELETE CASCADE`; preenchido só em `llm` (R15) |
| `created_at`, `expires_at` | timestamptz | leitura sempre filtra `expires_at > now()` |

PK `(namespace, key_hash)`; índice em `expires_at` (expurgo) e em `agent_id` (cascata).

**Tabela `cache_epochs`:** `namespace` (PK, text), `epoch` (inteiro), `updated_at`. Incremento atômico por `INSERT … ON CONFLICT DO UPDATE SET epoch = epoch + 1 RETURNING epoch`.

**Coluna nova em `agent_run_steps`** — migration `add-run-step-decision-source`: `decision_source` (enum `provider` | `cache`, `NOT NULL`, default `provider`). Linhas existentes viram `provider`.

**Redis (L1):** chave `cache:<namespace>:<key_hash>` com valor JSON e `EX` = TTL; sem persistência em disco. Nada além de resposta e TTL.

**PII/retenção:** a resposta do modelo e os trechos da base podem conter dado do operador. Retenção = TTL (L1 padrão 1 h/10 min; L2 padrão 24 h/1 h) + expurgo; remoção do agente apaga o L2 dele. Nunca em log: prompt, resposta, pergunta, trecho, nome de fonte, chave de cache, `REDIS_URL`.

## Integrações

| Sistema | Autenticação | Timeout | Retry | Falha |
| --- | --- | --- | --- | --- |
| Redis (L1) | `REDIS_URL` (pode ter senha; só servidor) | 200 ms por operação | nenhum por operação; circuito (3 falhas → 30 s fora) | `cache.degraded` (`l1`), segue com L2/origem |
| Postgres (L2 e épocas) | `DATABASE_URL` existente | 500 ms por operação | idem | `cache.degraded` (`l2`); sem época na inicialização, namespace sem cache |
| OpenAI e Pinecone (origem) | inalteradas | inalterados | nenhum (como hoje) | erro segue o fluxo atual do run; nada é gravado |

Idempotência: a gravação é `upsert` por `(namespace, key_hash)`; invalidar é incrementar a época (repetir é inofensivo).

## Decisões e premissas

- **Decisão (spec/usuário):** L1 Redis + L2 Postgres; namespaces `llm` e `knowledge`; sem opt-out por agente; `decisionSource` só para a decisão do modelo (`provider`/`cache`, sem camada); `DELETE /cache` como Could; cliente de Redis dedicado; módulo `modules/cache`; época com fonte durável no Postgres e espelho em memória.
- **Decisão de desenho 1 — decorators com token de origem:** `REASONING_MODEL` passa a ser `CachedReasoningModel(REASONING_MODEL_ORIGIN, cache)` e `KNOWLEDGE_SEARCH` passa a ser `CachedKnowledgeSearch(KNOWLEDGE_SEARCH_ORIGIN, cache, escopo)`. Os e2e existentes continuam trocando `REASONING_MODEL`, o que **contorna** o decorator (nada muda neles); os novos e2e trocam `REASONING_MODEL_ORIGIN`.
- **Decisão de desenho 2 — testes existentes sem cache real:** `vitest.config.ts` e `vitest.config.e2e.ts` definem `CACHE_ENABLED=false` (`test.env`). Com isso o `CacheModule` não cria cliente de Redis nem consulta o Postgres nas suítes atuais, sem editar as expectativas (R12). Os testes novos ligam o cache de propósito, trocando as camadas por fakes via token.
- **Decisão de desenho 3 — cliente de Redis atrás de uma interface mínima** (`get`, `set` com `EX`, `del`, `ping`): a biblioteca real só aparece na fábrica do provider; testes usam um cliente falso; o adapter nunca deixa um evento `error` sem listener (derrubaria o processo) e fecha a conexão no `onModuleDestroy`.
- **Decisão de desenho 4 — época:** `EpochRegistry` mantém o espelho em memória e a bandeira "invalidação pendente" por namespace. `invalidate` grava no Postgres (`increment`) e atualiza a memória; se o Postgres falhar, avança só a memória (ou marca pendência se a época ainda é desconhecida, aplicada no primeiro carregamento bem-sucedido), loga `cache.invalidate_failed`. Época desconhecida ⇒ namespace sem cache. A chave usa a época lida **no início** da operação (R5, corrida).
- **Decisão de desenho 5 — escopo do `knowledge`:** o decorator precisa do modelo de embedding e do nome do índice para a chave; o `rag` os expõe pelo novo port `KNOWLEDGE_CACHE_SCOPE` (`rag/application/ports/`), provido em `rag.module.ts` a partir de `RAG_CONFIG`. O módulo `agents` importa só o port.
- **Decisão de desenho 6 — invalidação pelo `rag`:** `SourceIngestionService` e `DeleteSourceUseCase` recebem o port `CACHE_INVALIDATOR` (exportado por `modules/cache`). Chamam `invalidate('knowledge')` **depois** do fim da gravação ou da remoção, inclusive após falha de ingestão que já tentou gravar vetores. A chamada nunca lança.
- **Decisão de desenho 7 — origem da decisão:** `ReasoningDecision` ganha `source?: 'provider' | 'cache'` (ausente = `provider`); `MastraReasoningModel` e os fakes atuais não mudam. O decorator marca `cache` quando o resultado veio de L1, L2 ou de uma chamada compartilhada (*single-flight*). O `AgentLoop` chama `trace.recordDecisionSource(...)` logo depois de `reason()`; `RunTrace` guarda no passo (`provider` por padrão, inclusive em passo interrompido).
- **Decisão de desenho 8 — valor lido validado por Zod por namespace** (`ReasoningDecision` com `source` fora do valor gravado; lista de trechos `{ sourceName, text, score }`); falha de validação = miss.
- **Decisão de desenho 9 — expurgo oportunista:** ao fim de uma gravação, se passaram `CACHE_PURGE_INTERVAL_MS` desde o último, dispara `purgeExpired(500)` sem aguardar e com `catch`; sem agendador novo.
- **Premissa:** ADRs a criar: `0010` (cache de duas camadas: camadas, chaves, época, degradação, TTL, `decisionSource`) e `0011` (cliente de Redis; Q7, decidida na fatia F3). Biblioteca candidata: `ioredis` ou `redis` (node-redis); critérios: Node ≥ 24 e ESM, conexão preguiçosa, timeout por comando, falhar rápido sem fila offline, `SET … EX`, licença e manutenção.
- **Premissa:** Redis local sem senha e sem persistência, com `maxmemory` e política `volatile-lru` (todas as entradas têm TTL), imagem oficial `redis:7-alpine` (confirmar a tag ao implementar).
- **Premissa:** valores de constantes e TTLs da spec §4.2/§4.3 são ajustáveis por constante/variável.
- **Decidida:** Q7 → `ioredis` (ADR 0011).

## Abordagem

Vertical slices, na ordem abaixo; cada fatia termina com seus testes verdes e a suíte existente verde. Teste primeiro onde fizer sentido (TDD).

1. **F0 — Rede de segurança.** `CACHE_ENABLED=false` em `vitest.config.ts` e `vitest.config.e2e.ts`; rodar a suíte da API e do app e registrar a linha de base (números reais) antes de qualquer mudança.
2. **F1 — Domínio do cache (puro).** `modules/cache/domain/`: constantes da §4.2; namespaces; `cache-config` (defaults, validação de inteiro ≥ 0, TTL 0 desliga, erro nomeando a variável sem exibir a `REDIS_URL`, não valida nada com `CACHE_ENABLED=false`); `cache-key` (JSON canônico com chaves ordenadas, SHA-256 via `node:crypto`, versão do formato, normalização da pergunta, assinatura de tools com `z.toJSONSchema`); `circuit-breaker` (3 falhas consecutivas, 30 s, relógio injetável); `single-flight` (mapa por chave, dona e seguidoras, seguidora tenta sozinha se a dona falhar). Testes unitários, inclusive o valor-limite de cada constante.
3. **F2 — Aplicação do cache.** `modules/cache/application/`: ports `CacheLayer` (get/set/purge), `EpochStore`, `Clock`; `EpochRegistry`; `TwoLayerCache` (`getOrCompute`, `invalidate`, tempo limite por operação com limpeza do timer, respeito ao `AbortSignal`, circuito por camada, promoção com TTL = menor entre o do L1 e o restante do L2, validação injetada pelo chamador, limite `CACHE_ENTRY_MAX_BYTES`, expurgo oportunista, logs `cache.*` sem conteúdo). Testes com camadas, época e relógio falsos (hit/miss/promoção/expiração/degradação/abort/escrita parcial/single-flight/época/log com texto sentinela).
4. **F3 — Infraestrutura do cache.** Escolher a biblioteca de Redis e registrar no ADR 0011; instalar em `apps/api`; `RedisCacheLayer` (sobre a interface mínima, com listener de `error`, lazy connect, `onModuleDestroy`); `DrizzleCacheLayer` e `DrizzleEpochStore`; tabelas em `src/db/schema.ts` e migration `add-cache-tables` gerada pelo drizzle-kit; `CacheModule` (providers: config, camadas, registro de épocas, `TWO_LAYER_CACHE`, `CACHE_INVALIDATOR`; sem criar cliente quando desligado); `.env.example`; serviço Redis no `docker-compose.yml`. Testes do adapter de Redis com cliente falso; adapters Drizzle só verificáveis em Postgres real (manual).
5. **F4 — Cache do `llm` (R3).** `ReasoningDecision.source?`; `CachedReasoningModel` (entrada da chave: `agentId`, modelo, temperatura, instruções, mensagens, assinatura das tools, `forcedToolId`; grava só a decisão); tokens `REASONING_MODEL_ORIGIN`/`REASONING_MODEL` e fábrica em `agents.module.ts`. Testes do decorator (hit, miss, mudança de cada campo, erro/abort sem gravar, valor inválido, `source: 'cache'`) e e2e do run repetido com contador (2ª execução: 0 chamadas ao modelo, tools executadas de novo, run completo).
6. **F5 — Cache do `knowledge` e invalidação (R4, R5).** `KNOWLEDGE_CACHE_SCOPE` no `rag`; `CachedKnowledgeSearch`; tokens `KNOWLEDGE_SEARCH_ORIGIN`/`KNOWLEDGE_SEARCH`; `CACHE_INVALIDATOR` no `SourceIngestionService` (sucesso e falha pós-gravação, depois da limpeza) e no `DeleteSourceUseCase`; ajustar o setup de `rag-use-cases.spec.ts` (novo argumento, fake sem efeito). Testes: decorator, ordem da invalidação, corrida (busca iniciada antes da invalidação), e2e (ingerir/remover invalida; `POST /rag/search` nunca usa o cache; run com `search_knowledge` repetido faz 0 chamadas de embedding/Pinecone).
7. **F6 — Origem da decisão (R19, R20).** Domínio: `DECISION_SOURCES` e `RunStep.decisionSource` em `run.ts`, `RunTrace.recordDecisionSource` (padrão `provider`), `AgentLoop` repassa depois de `reason()`; persistência: coluna e migration `add-run-step-decision-source`, `DrizzleRunsRepository` (gravar e ler), `toStepResponse` e Swagger; app: `decisionSource` em `runStepSchema` (`z.enum`, padrão `provider` quando ausente), rótulo "Decisão do cache" em `run-step-item.tsx` com `components/ui/badge.tsx` (texto, não só cor), testes em `run-steps.spec.tsx`. Ajustar fixtures/expectativas que comparam o passo inteiro por igualdade exata.
8. **F7 — `DELETE /cache` (R18, Could).** Caso de uso e controller finos (`namespace` opcional `llm|knowledge`, `204`/`400`/`503`), invalidando por época; e2e. Pode ficar fora da primeira entrega sem violar a spec.
9. **F8 — Documentação, ADRs e fechamento.** ADR 0010 e 0011; atualizar `.docs/ARCHITECTURE.md` (§2.1, §2.2 variáveis, nova §2.2.4, §3, §4.3 `features/runs`), `BUSINESS.md` (vocabulário), `AGENTS.md`, `DEVELOPMENT.md` (§9/§9.1: Redis no compose e dependência), `TESTING.md`, `QA.md`, `OBSERVABILITY.md` (logs `cache.*`, incluindo "recriar o Pinecone não invalida o `knowledge`"); atualizar o status da spec e deste plano; gates e relatório final (RULES §6).

## Arquivos/áreas afetadas

Novos:

- `apps/api/src/modules/cache/cache.module.ts`
- `apps/api/src/modules/cache/domain/{cache-constants,cache-config,cache-key,circuit-breaker,single-flight}.ts` (+ `*.spec.ts`)
- `apps/api/src/modules/cache/application/ports/{cache-layer,epoch-store,clock,two-layer-cache,cache-invalidator}.ts`
- `apps/api/src/modules/cache/application/{epoch-registry,two-layer-cache.service}.ts` (+ specs)
- `apps/api/src/modules/cache/infrastructure/{redis-cache.layer,drizzle-cache.layer,drizzle-epoch.store,cache-config.loader}.ts` (+ spec do adapter de Redis)
- `apps/api/src/modules/cache/interface/http/cache.controller.ts` e caso de uso (só R18)
- `apps/api/src/modules/agents/infrastructure/{cached-reasoning-model,cached-knowledge-search}.ts` (+ specs)
- `apps/api/src/modules/rag/application/ports/knowledge-cache-scope.ts`
- `apps/api/drizzle/<timestamp>_add-cache-tables/`, `apps/api/drizzle/<timestamp>_add-run-step-decision-source/` (gerados pelo drizzle-kit; não editar o snapshot)
- `apps/api/test/{agent-cache.e2e-spec.ts,support/in-memory-cache-layer.ts,support/fake-clock.ts}`
- `.adrs/0010-*.md`, `.adrs/0011-*.md`

Alterados:

- `apps/api/src/app.module.ts` — importar `CacheModule`
- `apps/api/src/modules/agents/agents.module.ts` — tokens de origem e fábricas dos decorators; importar `CacheModule`
- `apps/api/src/modules/agents/application/ports/reasoning-model.ts` — `source?` na decisão
- `apps/api/src/modules/agents/application/agent-loop.ts` e `domain/{run.ts,run-trace.ts}` — só transportar/guardar a origem
- `apps/api/src/modules/agents/infrastructure/drizzle-runs.repository.ts`, `interface/http/agent-runs.controller.ts`
- `apps/api/src/db/schema.ts` — tabelas de cache e coluna do passo
- `apps/api/src/modules/rag/rag.module.ts`, `application/source-ingestion.service.ts`, `application/use-cases/delete-source.use-case.ts`, `application/rag-use-cases.spec.ts` (setup)
- `apps/api/vitest.config.ts`, `apps/api/vitest.config.e2e.ts` — `CACHE_ENABLED=false`
- `apps/api/package.json` — cliente de Redis (workspace consumidor, sem tocar no lockfile à mão)
- `apps/api/.env.example`, `docker-compose.yml`
- `apps/app/src/features/runs/{types.ts,components/run-step-item.tsx,components/run-steps.spec.tsx}`
- `.docs/*`, spec e plano (status)

Não tocar: `turbo.json`, `AGENTS.md` da raiz (bloco gerenciado), `dist/`, `node_modules/`, lockfile manualmente.

## Estratégia de testes

- **Unitário (Vitest, sem rede, Docker, Redis, Postgres ou OpenAI):** domínio do cache (chave, config, circuito, *single-flight*); `EpochRegistry`; `TwoLayerCache` (todos os cenários da spec §6 com camadas, época e relógio falsos, log capturado com texto sentinela); adapter de Redis com cliente falso; decorators `llm` e `knowledge`; `RunTrace`/`AgentLoop` para a origem; invalidação nos casos de uso do `rag`.
- **Integração/e2e HTTP (`apps/api/test`):** `agent-cache.e2e-spec.ts` com `AppModule`, `REASONING_MODEL_ORIGIN` contador, camadas falsas em memória, fakes do RAG já existentes: run repetido (0 chamadas na 2ª, passos `cache`, tools reexecutadas), `GET /agents/:id/runs/:runId` com `decisionSource`, ingestão/remoção invalidando, `POST /rag/search` sem cache, degradação (camadas que lançam erro e atrasam), `CACHE_ENABLED=false`, e (se F7) `DELETE /cache`.
- **App (`apps/app`):** `run-steps.spec.tsx` com passo `cache`, `provider` e resposta sem o campo; consultas por papel/texto acessível.
- **Regressão:** suítes existentes (API unit + e2e, app) sem mudar expectativa, salvo o setup permitido pela spec R12 (argumento novo em `SourceIngestionService`/`DeleteSourceUseCase`, fixtures de passo com `decisionSource`).
- **Manual (exige Docker e `OPENAI_API_KEY`; registrar como pendência se indisponível):** `docker compose up -d`; aplicar as duas migrations; `bun run dev`; rodar o mesmo agente duas vezes (2ª mais rápida, sem tokens, `cache.hit`, passo "Decisão do cache"); ingerir/remover uma fonte e repetir a busca; `docker compose stop` do Redis e repetir o run; derrubar o Postgres do cache; remover um agente e conferir `cache_entries`; medir o acerto no L1 (≤ 50 ms).

## Riscos e rollback

- **Risco:** chave incompleta serve decisão com contexto diferente. **Mitigação:** teste de sensibilidade por campo (R2), versão do formato da chave.
- **Risco:** invalidação perdida (Postgres falha ao gravar a época; restart relê a antiga). **Mitigação:** época em memória + pendência, `cache.invalidate_failed`, TTL curto do `knowledge`, `DELETE /cache` (R18).
- **Risco:** o cache atrasa o run. **Mitigação:** timeouts por operação (200/500 ms), circuito, leitura L1 antes do L2, escrita fora do caminho crítico além dos limites.
- **Risco:** evento `error` do cliente de Redis derrubar o processo. **Mitigação:** listener sempre registrado; teste do adapter com erro emitido.
- **Risco:** migrations só verificáveis em Postgres real. **Mitigação:** aplicar em Postgres local (Docker) na fatia F3/F6; se indisponível, declarar pendência.
- **Risco:** mudança aditiva no passo quebrar cliente estrito. **Mitigação:** o app ignora chave extra e trata ausência como `provider`; a lista de runs não muda.
- **Risco:** dependência nova (cliente de Redis) com problema em Node ≥ 24/ESM. **Mitigação:** critérios no ADR 0011 e interface mínima que isola a biblioteca.
- **Como reverter:** imediato por configuração com `CACHE_ENABLED=false` (volta ao comportamento anterior, exceto o campo `decisionSource` sempre `provider`); definitivo com uma migration nova que remove `cache_entries`, `cache_epochs` e a coluna `decision_source`, retirada do Redis do compose e da dependência, e revert dos decorators para os tokens originais. Sem git, o rollback de código é manual; registrar os arquivos alterados no relatório.

## Critério de pronto

- [ ] Spec e plano confirmados pelo usuário; status atualizado para "pronto para implementar" e, ao fim, "concluída".
- [ ] `bun run lint`, `bun run check-types` e `bun run build` passam na raiz (executados, com saída real).
- [ ] `bun run --filter=api test`, `bun run --filter=api test:e2e` e `bun run --filter=app test` passam; falhas pré-existentes registradas (há 1 teste intermitente conhecido em `agents-page.spec.tsx`).
- [ ] Linha de base da F0 comparada com o final: nenhuma expectativa existente alterada além do setup permitido.
- [ ] Todos os `Must` (R1–R13, R19, R20) com teste que falha se a regra quebrar; `Should` (R14–R17) entregues ou registrados como pendência; R18 entregue ou declarado fora da primeira entrega.
- [ ] Migrations geradas pelo drizzle-kit e aplicadas em Postgres real, ou pendência declarada.
- [ ] ADR 0010 e 0011 criados; `.docs` atualizados (incluindo a limitação do Pinecone recriado e do cache obsoleto até o TTL).
- [ ] Nenhum segredo nem artefato gerado commitado; nenhum log com prompt, resposta, pergunta, chave de cache ou `REDIS_URL`.
- [ ] Verificações manuais (Docker, OpenAI real, latência do L1) feitas ou registradas como pendência; commit/push pendente por não ser repositório git.

## Perguntas abertas

| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Q7 — Qual biblioteca de Redis (`ioredis` ou `redis`)? | Dependência e forma do adapter; isolada pela interface mínima | Não | Engenharia (ADR 0011, na F3) |
| Fatiar a entrega em duas (núcleo F0–F6 e depois F7/F8) ou em uma só? Default adotado: uma entrega, com F7 (Could) opcional; F8 (docs e ADRs) sempre incluída. | Tamanho do diff e do risco; F7 é Could | Não | Usuário/produto |
| `CACHE_ENABLED=false` nos testes existentes (decisão de desenho 2) em vez de alterar cada e2e. Default adotado: sim; o usuário confirmou o plano sem objeção. | Estratégia de R12; sem isso cada e2e precisaria de fakes do cache | Não | Usuário/engenharia |
