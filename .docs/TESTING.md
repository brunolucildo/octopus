# Testing

> **Público:** quem escreve ou revisa testes.
> **Verificado contra o código em:** 2026-12-09.

## 1. Estado atual

- `apps/api`: Vitest configurado (`vitest.config.ts`, `vitest.config.e2e.ts`), com testes de exemplo (`src/app.controller.spec.ts`, `test/app.e2e-spec.ts`).
- `apps/api`: além do scaffold, testes unitários do módulo `agents` e e2e HTTP (`test/*.e2e-spec.ts`) com repositórios em memória (`test/support/in-memory-agents.repository.ts`) e modelo de linguagem falso (`test/support/fake-reasoning-model.ts`: `finalAnswerModel` e `scriptedModel`) para os runs: nenhum teste chama a OpenAI. O loop é testado sem a Mastra (`agent-loop.spec.ts`, `run-trace.spec.ts`, `agent-loop-state.spec.ts`) e o adaptador com um modelo de linguagem falso (`mastra-reasoning-model.spec.ts`). A memória dos agentes (spec 0010) usa `test/support/in-memory-memories.repository.ts` (com `failReadsWith` para simular banco indisponível) e é coberta por `memory.spec.ts`, `memory-tools.spec.ts`, `agent-loop.spec.ts`, `run-agent-memory.spec.ts` e `test/agent-memories.e2e-spec.ts`; o `DrizzleMemoriesRepository` só é verificável em Postgres real.
- `apps/app`: Vitest 5 + Testing Library + jsdom (`src/test-setup.ts` cobre lacunas do jsdom usadas pelo Radix). Unitários em `lib/` e `features/agents/form`; integração da página em `routes/agents-page.spec.tsx`, com `fetch` falso que imita a API.
- Cache de duas camadas (spec 0012): `apps/api/src/modules/cache/**` (chave canônica e sensibilidade por campo, configuração e validação de TTL, circuito, *single-flight*, `TwoLayerCacheService` com camadas falsas e relógio injetado — promoção, TTL, abort, tempo limite, degradação, época, expurgo, tamanho máximo, ausência de conteúdo no que é guardado — e o adaptador de Redis com cliente falso), `agents/infrastructure/cached-*.spec.ts`, `rag-use-cases.spec.ts` (invalidação) e `test/agent-cache.e2e-spec.ts` (HTTP com o cache ligado e `InMemoryCacheLayer`/`InMemoryEpochStore` de `test/support/in-memory-cache-layer.ts`; sobrescreve `CACHE_CONFIG`, `REDIS_CONNECTION`, `CACHE_L1`, `CACHE_L2`, `EPOCH_STORE` e `REASONING_MODEL_ORIGIN`). Os Vitest definem `CACHE_ENABLED=false` para que os demais testes não falem com Redis nem com o cache; os e2e antigos sobrescrevem `REASONING_MODEL` e por isso não passam pelo decorator. App: `run-steps.spec.tsx` (selo "Decisão do cache" e resposta sem `decisionSource`).
- Base de conhecimento (spec 0011): `apps/api/src/modules/rag/**` (texto, tipos de arquivo, extratores com PDF/DOCX gerados em memória, provedor de embeddings e adaptador do Pinecone com `fetch` falso, casos de uso) e `test/rag.e2e-spec.ts` (HTTP com `FakeEmbeddingProvider` e `InMemoryVectorStore` de `test/support/rag-fakes.ts`; inclui run de agente com `search_knowledge`). `.doc` só é testado com `word-extractor` mockado (não há fixture real). `apps/app`: `lib/router.spec.tsx` e `routes/rag-page.spec.tsx`.
- Segurança e limites (spec 0014): auth em `src/modules/auth/**` e `test/auth.e2e-spec.ts`/`test/auth-matrix.e2e-spec.ts` (matriz de rotas); detectores em `domain/guardrails/*.spec.ts`; `agent-loop-guardrails.spec.ts` (orçamento, saída, juiz que falha fechado, conteúdo externo), `run-limiter.spec.ts`, `run-executor-limits.spec.ts` (entrada bloqueada, concorrência, aprovações pendentes, teto da cadeia), `run-limits.spec.ts`, `mastra-guardrail-judge.spec.ts`, `server-timeouts.spec.ts` e `test/security-limits.e2e-spec.ts` (`422`, `429`, campos de guardrail e limites de tamanho). App: `features/auth/components/auth-gate.spec.tsx`, `run-steps.spec.tsx` (selo, eventos e tokens), `form.spec.ts` e `agents-page.spec.tsx` (campos de guardrail).
- **Evals** (spec 0014): *offline* em `apps/api/evals/offline` (corpora sintéticos em `evals/corpora/`; metas: 100 % dos ataques e 0 falso positivo) e o harness dos evals ao vivo em `evals/live/harness.spec.ts` (modelo simulado); ambos rodam em `bun run --filter=api test`. *Ao vivo*: `bun run --filter=api evals` roda os casos de `evals/cases/` (≥ 15 de segurança, ≥ 10 funcionais) no pipeline real contra a OpenAI; **gasta tokens**, exige `OPENAI_API_KEY`, grava `evals/reports/latest.json` (só ids, desfechos e motivos, nunca entrada ou saída) e sai com código ≠ 0 abaixo de `EVALS_MIN_SECURITY` (95) ou `EVALS_MIN_FUNCTIONAL` (85), acima de `EVALS_MAX_TOTAL_TOKENS` (500 000), com queda de mais de 5 pontos sobre `evals/baseline.json` ou com falha que não está na linha de base. Para gravar a linha de base depois de uma execução aceita: `EVALS_UPDATE_BASELINE=1`. O CI roda os ao vivo só por agendamento semanal e `workflow_dispatch`, nunca em PR.
- Não há E2E de browser automatizado nem script `test` na raiz.

## 2. Estratégia

- Testar **comportamento observável**, não implementação interna.
- Cobrir regras de domínio com testes unitários rápidos.
- Cobrir contratos HTTP da API com testes de integração/e2e (Supertest + Vitest) quando os endpoints existirem.
- Cobrir fluxos críticos de UI com testes de página (Testing Library). Consultas a elementos atrás de um modal exigem `hidden: true`.

## 3. Convenções

- Nomes descrevem cenário e resultado.
- Arrange/Act/Assert claro.
- Sem dependência de rede externa, tempo real frágil ou ordem entre testes.
- Bug corrigido ganha teste de regressão.
- Fixtures/dados de teste são sintéticos (sem dados reais/sensíveis).

## 4. Comandos

- App: `bun run --filter=app test` (ou `bun run test` dentro de `apps/app`)
- Os testes do app fixam `VITE_API_URL=http://localhost:3002` em `vite.config.ts` para não depender do `.env.local` de quem roda.
- API (direto): `bun run --filter=api test`, `bun run --filter=api test:e2e`, `bun run --filter=api test:cov`
- Evals ao vivo (gastam tokens): `bun run --filter=api evals`

> Ao adicionar novo tipo de teste/workspace, criar o script real no `package.json`, registrar no `turbo.json` e atualizar este documento e `QA.md`.
- Modo de aprovação (spec 0013): API em `domain/approval.spec.ts`, `active-time-budget.spec.ts`, `agent-loop-state.spec.ts` e `run-trace.spec.ts` (domínio puro, relógio injetado); `application/agent-loop-approval.spec.ts` (portão: recusa por regra sem pausar, ordem das observações, proposta = dado validado) e `run-approval.spec.ts` (pausa, aprovar, rejeitar, concorrência, agente inativo, TTL com *fake timers*, decisão tardia, reinício/`PendingRunsReconciler`, remoção do agente, cadeia, logs sem conteúdo); e2e em `test/agent-runs.e2e-spec.ts` (`aprovação (spec 0013)`) e `test/agents.e2e-spec.ts`, com `test/support/in-memory-runs.repository.ts` compartilhado (os e2e que sobem a API sobrescrevem `RUNS_REPOSITORY` para o reconciliador não tocar o banco). Os `scriptedModel` consomem passos globalmente entre runs: em testes com dois runs, decida pelo histórico da requisição. App: `run-approval.spec.tsx` (painel de revisão, aprovar/rejeitar, `409`, limite do motivo, card de rodar) e os testes de interruptor e formulário em `agents-page.spec.tsx`. Os `CHECK`s e o `update` com *compare-and-set* só foram conferidos num Postgres real manualmente (não há teste automatizado contra banco).
