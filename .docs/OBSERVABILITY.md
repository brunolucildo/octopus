# Observability

> **Público:** quem implementa ou opera a API/execuções.
> **Verificado contra o código em:** 2026-12-09.

## 1. Estado atual

Não há observabilidade de produto configurada. O scaffold da API inclui `@nestjs/observe`/`@nestjs/mau` como dependências, mas **não há decisão nem configuração de produto** documentada aqui.

### 1.1 Log do loop do agente (spec 0008)

Cada transição do loop gera um log estruturado `agent.run.transition` (Logger do Nest) com `runId`, `agentId`, `iteration`, `from`, `to`, `durationMs` e, nas terminais, `stopReason`. Não leva objetivo, entrada, saída nem conteúdo de tool. Os passos completos ficam em `agent_run_steps` (consulta por `GET /agents/:id/runs/:runId`).

Modo de aprovação (spec 0013): `agent.run.approval.requested`, `.approved`, `.rejected`, `.expired` e `.interrupted` (e `agent.run.approval.reconciled` na subida, com `found` e `interrupted`). Levam só `runId`, `agentId`, `iteration`, `toolIds` e `count`; **nunca** entrada de tool, saída ou o motivo da rejeição.

### 1.2 Logs da memória dos agentes (spec 0010)

- `agent.memory.injected` (ao iniciar um run, só quando há memória injetada): `runId`, `agentId`, `count`, `chars`.
- `agent.memory.written` (a cada escrita de `remember`, `forget` e `note`): `runId`, `agentId`, `kind` (`hard` ou `soft`) e `op` (`created`, `updated` ou `removed`).
- Nenhum dos dois leva `key`, `content`, objetivo, entrada ou saída.

### 1.3 Logs da base de conhecimento (spec 0011)

- `rag.source.ingested`: `sourceId`, `type`, `chunks`, `characters`, `durationMs`. `rag.source.failed`: `type`, `errorName`, `durationMs`. `rag.source.cleanup_failed`: `sourceId` (limpeza após falha de gravação; o resíduo some pelo `DELETE` com esse id). `rag.source.removed`: `sourceId`, `chunks`.
- `rag.search.executed`: `origin` (`api` ou `tool`), `results`, `durationMs`.
- Nenhum leva conteúdo, nome da fonte, nome do arquivo ou pergunta.

### 1.3.1 Logs do agente pessoal (spec 0022)

- Logger `PersonalTurnService`, `PersonalDbService`, `PersonalChatService` e `MemoryService`, sempre objeto estruturado: `personal_ai.turn` (`mode` `text`|`audio`, `status`, `internal`, `durationMs`), `personal_ai.tool` (`tool` `db_query`|`db_execute`, `userId`, `outcome`, `durationMs`), `personal_ai.sql.denied` (`userId`, `mode`), `personal_ai.stt` (`durationMs`, `seconds`), `personal_ai.tts` (`durationMs`, `chars`, ou `outcome: failed`) e `personal_ai.memory.learned` (`outcome` `ok`|`failed`, `count`).
- **Nunca** levam texto de conversa, áudio, transcrição, SQL com valores, linhas lidas, memórias, URLs nem segredos. O SQL e os parâmetros (truncados em 200) ficam só em `personal_ai_audit`, no Postgres.

### 1.4 Logs do cache (spec 0012)

- Logger `Cache` (e `CacheRedis` para a conexão), sempre objeto estruturado: `cache.hit` (`namespace`, `layer` `l1`|`l2`, `durationMs`), `cache.miss` (`namespace`, `durationMs`), `cache.skipped` (`namespace`, `reason: too_large`), `cache.degraded` (`layer`, `op`, `reason` `timeout`|`error`|`circuit_open`, `errorName`; `circuit_open` sai uma vez por abertura), `cache.invalidated` / `cache.invalidate_failed` (`namespace`) e `cache.purged` (`removed`).
- **Nunca** levam prompt, resposta, pergunta, trechos, nome de fonte, chave do cache, mensagem de erro do cliente nem `REDIS_URL`.
- `cache.invalidate_failed` significa que a época não foi gravada no Postgres: entradas antigas podem voltar após um restart até o TTL. Recriar o Pinecone Local **não** invalida o `knowledge`: ele expira pelo TTL ou por `DELETE /cache?namespace=knowledge`.

### 1.5 Logs de autenticação, guardrails e limites (spec 0014)

- `agent.guardrail.triggered` (`runId`, `agentId`, `userId`, `phase` `input`|`output`|`observation`|`memory`, `rule`, `action` `flagged`|`redacted`|`blocked`) e `agent.guardrail.judge` (mesmos ids, `allowed`, tokens e duração): sempre objeto estruturado, **sem** o conteúdo barrado, o trecho que casou, a entrada, a saída nem as instruções. O mesmo vale para `guardrailEvents` no run.
- Limites: recusas por `RunLimitExceededError` e `RateLimitedException` respondem `429` com `Retry-After`; o corpo traz só a mensagem. Login e cadastro **nunca** logam senha, hash, token de sessão nem o e-mail de uma tentativa que falhou.
- O uso de tokens do run (`usageTotal`, por passo `usage` e `estimated`) é a fonte para custo; não há métrica agregada ainda.

## 2. Diretrizes mínimas (quando implementar)

- **Logs estruturados** (JSON) com: operação, ids seguros, duração, resultado/erro.
- **Nunca logar** segredos, tokens, chaves de provedor, headers de autorização, prompts/conteúdos sensíveis sem política definida.
- **Erros** com código estável e contexto suficiente para diagnóstico.
- **Métricas** mínimas: latência por operação, taxa de erro, contagem de execuções e verificações.
- **Traces** para operações de execução/verificação (quando existirem), com atributos sem PII/segredo.

## 3. Decisões em aberto

- Ferramenta/plataforma (NestJS Observe, OpenTelemetry + collector, etc.).
- Quais campos de execução podem ser armazenados/logados (privacidade).
- Retenção de logs/traces e custo.

> Registrar a escolha em ADR antes de instrumentar.
