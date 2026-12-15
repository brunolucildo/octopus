# 0010 — Cache de duas camadas (Redis + Postgres) para o harness dos agentes

- **Status:** aceito
- **Data:** 2026-12-14
- **Spec:** `.specs/0012-agent-cache-layers.md`
- **Plano:** `.plans/0012-agent-cache-layers-plan.md`
- **Relacionados:** `.adrs/0006-loop-do-agente-fora-da-mastra.md` (o `ReasoningModel` é o ponto de decoração), `.adrs/0008-base-de-conhecimento-rag-pinecone-local.md` (busca), `.adrs/0011-cliente-de-redis-ioredis.md`

## Contexto

Cada iteração do loop chama o LLM e cada `search_knowledge` gera um embedding e consulta o Pinecone. O mesmo input repetido paga tokens, latência e quota toda vez. A spec 0012 pede duas camadas: memória (Redis) e storage (Postgres), sem nunca derrubar nem atrasar o run quando o cache falha.

## Decisão

1. **Módulo próprio `modules/cache`** (domain / application / infrastructure / interface), com `agents` e `rag` consumindo só portas (`TwoLayerCache`, `CacheInvalidator`, `CacheClearer`).
2. **Decorators no lugar de mudar o loop.** `REASONING_MODEL` passa a ser `CachedReasoningModel(origin, cache)` e `KNOWLEDGE_SEARCH` passa a ser `CachedKnowledgeSearch(origin, cache, scope)`; os adaptadores reais ficam atrás de `REASONING_MODEL_ORIGIN` e `KNOWLEDGE_SEARCH_ORIGIN`. `AgentLoop`, tools e use cases não conhecem o cache. `POST /rag/search` (operador) usa o caso de uso direto e **nunca** é cacheado.
3. **Dois namespaces:** `llm` (decisão do `ReasoningModel`) e `knowledge` (resultado da busca da tool). Cada um tem TTL por camada (`CACHE_<NS>_L1_TTL_SECONDS` / `_L2_`); TTL 0 desliga a camada.
4. **Fluxo:** leitura L1 → L2 (promovendo ao L1 com TTL = mínimo entre o do L1 e o que resta no L2) → origem; escrita nas duas camadas. Valor lido que não passa na validação Zod do namespace é *miss*.
5. **Chave = SHA-256 do JSON canônico** (chaves ordenadas) com namespace, época, versão do formato e a entrada. `llm`: agente, modelo, temperatura, instruções, todas as mensagens em ordem, assinatura das tools (id, descrição, `z.toJSONSchema`) e `forcedToolId`. `knowledge`: pergunta normalizada (trim + espaços colapsados, sensível a maiúsculas), `topK`, modelo de embedding e índice do Pinecone. **Só o hash e a resposta são guardados**, nunca prompt, mensagens, instruções ou pergunta.
6. **Invalidação por época.** Cada namespace tem uma época (tabela `cache_epochs`, incremento atômico com `INSERT … ON CONFLICT`) espelhada na memória do processo (instância única). Invalidar = incrementar; as chaves antigas ficam inalcançáveis sem varrer nada. A época é lida **no início da operação** e a invalidação acontece **depois** de a ingestão/remoção terminar (também após ingestão que falhou depois de gravar vetores e após a limpeza), então um resultado calculado antes da mudança nunca é lido depois dela. Se o Postgres falhar com a época desconhecida, o namespace opera sem cache (`cache.degraded`) e a invalidação fica pendente até a próxima leitura bem-sucedida.
7. **Degradação sem falhar o run.** Tempo limite por operação (L1 200 ms, L2 500 ms), circuito por camada (3 falhas seguidas → ignorada por 30 s), só sucessos são guardados (abort, timeout e erro não), entrada de no máximo 65 536 bytes, *single-flight* por chave (quem segue refaz por conta própria se a líder falha) e expurgo oportunista de linhas expiradas do L2 (a cada 600 s, lote de 500, sem esperar).
8. **L2 tem dono:** `cache_entries.agent_id` (só `llm`) com `ON DELETE CASCADE`, então remover o agente apaga o cache dele.
9. **Indicador no passo:** `decisionSource` (`provider` | `cache`) em `ReasoningDecision.source?` (ausente = provedor), `RunStep`, coluna `agent_run_steps.decision_source` (enum, `NOT NULL`, default `provider`), resposta `GET/POST …/runs` e rótulo "Decisão do cache" no app. Mudança **aditiva**: o `AgentLoop` e o `RunTrace` só transportam a origem.
10. **Operação (Could, R18):** `DELETE /cache?namespace=llm|knowledge` incrementa a época (`204`; `400` namespace desconhecido; `503` se nenhuma camada pôde registrar a limpeza).
11. **Configuração:** `CACHE_ENABLED` (default `true`), `REDIS_URL` (nunca logada), TTLs. Valor inválido impede a API de subir, nomeando a variável sem imprimir a URL. `CACHE_ENABLED=false` não valida nem usa as demais e não abre conexão. Os testes rodam com `CACHE_ENABLED=false` (`test.env` do Vitest); os e2e de cache ligam o cache e trocam as camadas por fakes.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| `@nestjs/cache-manager` | Pacote oficial, interceptor pronto | Sem duas camadas com promoção, sem época, sem degradação nem *single-flight*; cache de resposta HTTP, não de chamada ao provedor | Não cobre o requisito e exigiria código por cima do mesmo tamanho |
| Cache dentro do `AgentLoop`/das tools | Menos classes | Mistura política de cache com o loop; cada tool teria de saber do cache | Decorator mantém o loop intacto e testa o cache isolado |
| Invalidar varrendo chaves (`SCAN`/`DELETE`) | Libera memória na hora | Caro, não atômico entre camadas, Redis fora deixa resíduo servível | Época é O(1) e segura contra Redis fora do ar |
| Época só no Redis | Uma peça a menos | Redis fora na invalidação ressuscitaria entradas antigas | Fonte durável no Postgres + espelho em memória |
| Embeddings/Pinecone cacheados dentro do `RagModule` | Cache perto da origem | `POST /rag/search` passaria a servir resultado velho ao operador | O cache fica só no caminho do agente |

## Consequências

- Positivas: o mesmo input não volta ao LLM nem ao Pinecone (a 2ª execução idêntica vai ao L1; meta de ≤ 50 ms no acerto, ainda **não medida** contra um Redis real); falha do Redis ou do Postgres do cache degrada em silêncio; auditoria visível por passo.
- Negativas: nova dependência (ADR 0011), duas migrations e mais um serviço no `docker-compose`. A resposta do LLM de uma entrada repetida é reaproveitada (comportamento determinístico por design: quem quiser nova resposta muda o input ou limpa o cache).
- Riscos residuais: (a) se o Postgres falhar ao gravar a nova época e a API reiniciar, entradas antigas voltam até o TTL; (b) recriar o Pinecone Local (dados em memória) **não** invalida o `knowledge` — expira pelo TTL (10 min/1 h) ou por `DELETE /cache`; (c) instância única: com várias instâncias o espelho em memória da época precisaria de invalidação distribuída (fora de escopo).
- Impacto: `SourceIngestionService` e `DeleteSourceUseCase` ganham o port `CacheInvalidator` no construtor; fixtures de passo ganham `decisionSource`.
