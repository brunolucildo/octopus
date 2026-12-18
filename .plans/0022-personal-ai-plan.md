# Plano — Agente pessoal (`/personal-ai`)

- **Status:** fatias 1–10 implementadas; falta o QA manual (voz em dois navegadores) e aplicar as migrations/role no banco de dev
- **Slug:** personal-ai
- **Spec:** `.specs/0022-personal-ai.md`
- **Data:** 2026-12-17

## Contexto

O Octopus só roda agentes cadastrados (tabela `agents`) pelo `RunExecutor`/`AgentLoop`. A spec 0022 cria um agente **fixo em código** com acesso controlado ao Postgres, aprendizado (memória + chunks no Postgres e Pinecone), busca na web por `fetch`, chat em texto (SSE) e em áudio (STT/TTS), numa tela `/personal-ai` com identidade própria. Código relevante verificado: `modules/agents` exporta `RunExecutor`, `RunLimiter`, `GuardrailService`, `TOOL_REGISTRY` e `STREAMING_REASONING_MODEL`; `AgentLoop` é o núcleo do loop; `modules/chat` (spec 0019) é o molde de módulo + SSE; `modules/rag` tem Pinecone/embeddings, mas o `VectorStore` não tem namespace nem filtro; não há parser de SQL nem código de áudio.

## Objetivo

`/personal-ai` autenticado conversa com o agente: texto volta em SSE; áudio volta em JSON com `audio/mpeg`; o agente cria/consulta tabelas só em `personal_ai` (role dedicado), pede aprovação para operações destrutivas, audita todo SQL, aprende e recupera conhecimento por usuário e pesquisa na web com proteção SSRF.

## Não-objetivos

Os da spec §1 (sem mudar agentes, `/chat`, Jev, cache; sem multiusuário/papéis; sem full-duplex nem áudio em streaming; sem fine-tuning; sem escrita em tabelas da plataforma; sem `run_command`).

## Usuários e permissões

Operador autenticado (sessão, `AuthGuard` global). Dados do módulo são por `userId` (conversas, memórias, chunks, aprovações; `404` em recurso de outro usuário). Agente → banco: role `personal_ai_agent` (credencial própria), escrita só em `personal_ai`, leitura só da allowlist (vazia por padrão), nenhum grant nas tabelas `pai_*`/`personal_ai_audit`/`users`/`sessions`/`api_keys`.

## Fluxos e estados

Os da spec §5. Pontos de plano: (a) turno pausado por aprovação fecha o stream com `done awaiting_approval` e devolve a vaga; `approve|reject` retoma no formato do turno de origem; (b) texto: `meta → delta* → done|error`; (c) áudio: JSON único; (d) degradações: Pinecone fora → `recall` indisponível, role/URL ausente → ferramentas de banco off, TTS falha → só texto.

## Requisitos

R1–R22 da spec, mais **R23 (Should)** criado por esta decisão: aviso na tela, no primeiro uso, de que áudio e conteúdo são enviados a um provedor externo (OpenAI), com confirmação registrada por usuário. Rastreabilidade por fatia abaixo.

## Contratos de dados

Tabelas (schema `public`, Drizzle), todas com `user_id uuid → users(id) on delete cascade`:

- `pai_conversations` (`id`, `title`, `created_at`, `updated_at`).
- `pai_messages` (`id`, `conversation_id` fk cascade, `role` user|assistant, `mode` text|audio, `content`, `created_at`).
- `pai_memories` (`id`, `kind` fact|preference|pattern, `content`, `confidence`, `source_message_id` sem fk, `created_at`, `updated_at`; dedup por similaridade/`content_hash`).
- `pai_chunks` (`id`, `source`, `content`, `content_hash`, `created_at`; vetor no Pinecone namespace `personal-ai`, id = `chunk:<id>`, metadado `userId`).
- `pai_approvals` (`id`, `conversation_id`, `sql`, `summary`, `status` pending|approved|rejected|expired, `decided_at`, `expires_at`, snapshot mínimo para retomar o turno).
- `personal_ai_audit` (`id`, `user_id`, `conversation_id`, `sql`, `params` (valores truncados em 200), `duration_ms`, `rows`, `outcome` ok|denied|error|rejected, `created_at`).
- `pai_consents` (`user_id` pk, `accepted_at`) para o aviso do R23.
- Schema `personal_ai` (vazio inicialmente) e role `personal_ai_agent` **NOLOGIN** na migration.

Retenção: sem expiração automática; apagamento manual pelo painel (decisão do usuário). PII: conversas, áudio (não persistido), memórias e SQL; nunca em log.

## Integrações

- **OpenAI** (LLM via adaptador AI SDK, embeddings, STT, TTS): chave só no servidor; timeouts (STT 30 s, TTS 30 s, LLM pelo orçamento do turno), sem retry automático de escrita; falha → erro padronizado sem corpo do provedor.
- **Pinecone Local**: namespace `personal-ai`; indisponível → degrada (R11/R14).
- **Tavily** (`web_search`) e **`web_fetch`** (próprio, SSRF-safe).
- **Postgres do agente**: pool separado com `PERSONAL_AI_DATABASE_URL`; timeouts de statement/lock.

## Decisões e premissas

- **Decisão (quiz):** reusar o **AgentLoop** com um `Agent` **em memória** e registry de tools próprio, sem gravar em `agent_runs` (o agente pessoal não aparece nas telas de runs). Reuso de guardrails, limites e adaptador AI SDK.
- **Decisão (quiz):** streaming de texto com a **política da 0019** (partes após guardrails de saída); token a token fica fora.
- **Decisão (quiz):** role provisionado por **script de dev + passo manual em produção**; a migration só cria o role sem `LOGIN`.
- **Decisão (quiz):** **aviso na tela + apagamento manual**, sem expiração automática (cria R23).
- **Premissa:** o `AgentLoop` pode ser usado diretamente (exportado do `AgentsModule`) sem passar pelo `RunExecutor`, que persiste run; a fatia 2 confirma isso lendo `agent-loop.ts` e, se faltar um seam, o ajuste é mínimo e retrocompatível.
- **Premissa:** parser de SQL do PostgreSQL via biblioteca (`libpg-query` ou `pgsql-parser`), a decidir no ADR com prova de compatibilidade em Bun/Node e CI.
- **Dúvida em aberto (bloqueante):** o usuário de migration pode `CREATE SCHEMA`/`CREATE ROLE` em dev, CI e produção?

## Abordagem (fatias verticais, nesta ordem)

1. **Fundação e dados** (R5, R22, parte de R9/R13): ADR `.adrs/0022-*` (agente fixo, role/schema, aprovação por retomada, áudio, escolha do parser); `schema.ts` + migration Drizzle (tabelas `pai_*`, `personal_ai_audit`, schema e role `NOLOGIN` com grants/revokes); script `apps/api/scripts/provision-personal-ai-role.ts` (define senha/LOGIN e imprime `PERSONAL_AI_DATABASE_URL`); `personal-ai-config.ts` com validação Zod das `PERSONAL_AI_*`; pool separado; módulo `PersonalAiModule` vazio registrado no `AppModule`; `.env.example`. Teste de migration contra cópia do banco (`pg_dump`) e banco descartável (regra de `DEVELOPMENT.md`).
2. **Núcleo do agente** (R1, R16): `PersonalAgent` (definição em código: prompt de sistema, `Agent` sintético, limites 8 iterações/60 s); `PersonalToolRegistry` (implementa o port de tools, só as do módulo); uso do `AgentLoop` exportado, guardrails (`screenInput` + saída) e `RunLimiter` (kind `manual`); sem persistir em `agent_runs`. Testes unitários com modelo simulado.
3. **Banco do agente** (R5–R9): `SqlStatementClassifier` (parser: tipo de statement, statement único, destrutivo), `PersonalDbGateway` (pool do role, `READ ONLY` em `db_query`, timeouts, cap de 200 linhas/64 KiB, cota de 50 tabelas), tools `db_query`/`db_execute`, auditoria, e **e2e com Postgres real** provando permissões do role (denied em `sessions`, `SET ROLE`, `CREATE FUNCTION`, `COPY`, `public`).
4. **Aprovação destrutiva** (R8): `pai_approvals`, pausa do loop, evento `approval_required` + `done awaiting_approval`, `POST /personal-ai/approvals/:id/approve|reject`, retomada no formato de origem, expiração de 10 min, `404`/`409`.
5. **Conversas e chat em texto** (R2, R3, R13, R16): `PersonalAiController` com `POST /personal-ai/chat` (SSE `meta/delta/done/error`), histórico (`GET/DELETE /personal-ai/conversations[/:id]`, título dos 60 primeiros caracteres), consentimento (`GET/POST /personal-ai/consent`, R23); atualização de `auth-matrix.e2e-spec.ts`.
6. **Memória e conhecimento** (R10, R11, R14, R15): `PersonalVectorStore` (port próprio + adaptador Pinecone com namespace/filtro), `Chunker` (reuso das regras do RAG), `MemoryExtractor` (modelo barato, em segundo plano, dedup, filtro de segredos), tools `remember`/`recall`/`index_knowledge`, injeção de até 8 memórias, endpoints de gestão e `reindex`.
7. **Web** (R12): `SafeFetcher` (validação de URL, DNS + bloqueio de faixas privadas, IP fixado, redirects ≤ 3, limites de tamanho/tipo/tempo, HTML→texto, delimitação como dado) e tools `web_fetch` + `web_search` (reuso do Tavily).
8. **Áudio** (R4, R19 no servidor): ports `SpeechToText`/`TextToSpeech` + adaptadores OpenAI, validação por assinatura/tamanho, `POST /personal-ai/chat/audio` (multipart em memória, como o RAG), limite de 4 000 caracteres no TTS, orçamento de 100 s, retomada de aprovação em JSON.
9. **App** (R17–R20, R23): rota `/personal-ai` em `app.tsx`/`router.tsx` sob `AuthGate`, `features/personal-ai` (cliente SSE reaproveitando `sse.ts`/`apiStream`, `use-recorder` com `MediaRecorder`, player, lista de conversas, painel de memória, cartão de aprovação, aviso de consentimento), tipografia/paleta/tema próprios isolados em CSS escopado (sem tokens nem `AppHeader` da plataforma), acessibilidade e `prefers-reduced-motion`.
10. **Observabilidade, docs e evals** (R21, §10): eventos `personal_ai.*`, `ARCHITECTURE.md`, `DESIGN.md`, `DEVELOPMENT.md` (provisionamento do role), `OBSERVABILITY.md`, `QA.md` (roteiro de voz), eval ao vivo opcional de injeção via página web; fechar o relatório.

## Arquivos/áreas afetadas

- `apps/api/src/db/schema.ts`, `apps/api/drizzle/*` — tabelas e migration do módulo (schema/role).
- `apps/api/src/modules/personal-ai/**` — módulo novo em camadas (domain, application, infrastructure, interface).
- `apps/api/src/modules/agents/agents.module.ts` (+ `application/agent-loop.ts` só se faltar um seam) — exportar o `AgentLoop`/providers necessários.
- `apps/api/src/app.module.ts`, `apps/api/.env.example`, `apps/api/scripts/provision-personal-ai-role.ts`, `apps/api/package.json` (parser de SQL).
- `apps/api/test/personal-ai*.e2e-spec.ts`, `apps/api/test/auth-matrix.e2e-spec.ts`.
- `apps/app/src/app.tsx`, `apps/app/src/lib/router.tsx`, `apps/app/src/features/personal-ai/**`, `apps/app/src/routes/personal-ai-page.tsx` (+ specs), CSS escopado da tela.
- `.adrs/0022-*.md`, `.docs/{ARCHITECTURE,DESIGN,DEVELOPMENT,OBSERVABILITY,QA}.md`.

## Estratégia de testes

- **Unitário:** classificador de SQL (matriz de statements permitidos/negados/destrutivos), `SafeFetcher` (IPs privados, redirects, rebinding, limites), `Chunker`, `MemoryExtractor` com modelo simulado (dedup, filtro de segredos), validação de áudio (assinatura/tamanho), config Zod, política de `delta`, tradução de erros.
- **Integração/e2e (API, Postgres real):** permissões do role; auditoria (`ok/denied/error/rejected`); aprovação (pausa, retomada em SSE e em JSON, `404`/`409`, expiração); chat SSE; áudio com STT/TTS simulados (`413/415/422/504`, `audio: null` acima de 4 000 caracteres); isolamento por usuário; `auth-matrix` sem rota pública nova; Pinecone indisponível (degradação) e `reindex`.
- **App (Testing Library):** gravação com `MediaRecorder` simulado (permitir/negar/cancelar/limite), streaming, cartão de aprovação, consentimento, painel de memória, acessibilidade (roles/`aria-live`).
- **Manual:** roteiro em `QA.md`: voz em Chrome e Safari, criar tabela e registrar dado, `DROP` com aprovação, preferência aprendida em outra conversa, página com instrução maliciosa.

## Riscos e rollback

- **Escape do role / SQL destrutivo:** defesa em profundidade (credencial separada, grants mínimos, allowlist de statements, aprovação, auditoria). Rollback: remover `PERSONAL_AI_DATABASE_URL` desliga as ferramentas de banco sem derrubar o chat.
- **Parser incompatível com Bun/Node/CI:** prova de compatibilidade no ADR (fatia 1) antes das fatias 3–4; sem alternativa por regex.
- **Seam no `AgentLoop`:** mudança mínima e retrocompatível, coberta pelos testes existentes do módulo de agentes.
- **Custo/latência do áudio:** limites, orçamento de 100 s e métricas em log.
- **Reversão geral:** módulo isolado e rota nova; remover o `PersonalAiModule` do `AppModule` e a rota do `app.tsx` desliga a feature; migrations são aditivas (tabelas novas, schema e role próprios), reversíveis por `DROP` manual do schema/role/tabelas `pai_*`.

## Critério de pronto

- [x] R1–R23 atendidos conforme os critérios da spec (§4 e §6), cobertos por testes automatizados.
- [x] `bun run --filter=api test`, `test:e2e`, `lint`, `check-types` e `bun run --filter=app test` verdes; `auth-matrix` verde.
- [x] e2e de permissões do role passa contra Postgres real (denied em `sessions`, `SET ROLE`, `CREATE FUNCTION`, `COPY`, `public`).
- [ ] Migration validada em cópia do banco e em banco descartável.
- [x] Logs `personal_ai.*` sem conteúdo de conversa, áudio, valores SQL ou segredos.
- [x] ADR 0023 (o 0022 já era de outra spec) e docs atualizados; [ ] roteiro de QA manual executado (voz em dois navegadores).

## Perguntas abertas

| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| O usuário de migration pode `CREATE SCHEMA`/`CREATE ROLE` em dev, CI e produção? | Fatia 1; pode exigir provisionamento manual por ambiente. | **Sim** (antes da fatia 1) | Infra |
| Qual parser de SQL (`libpg-query`, `pgsql-parser` ou outro)? | Fatias 3–4; dependência nativa/WASM no Bun e no CI. | Não, decidir no ADR antes da fatia 3 | Engenharia |
| O `AgentLoop` pode ser usado sem o `RunExecutor` sem alterar o módulo de agentes? | Fatia 2; pode exigir um seam novo. | Não (verificado na fatia 2) | Engenharia |
| Allowlist de tabelas da plataforma legíveis (começa vazia)? | R6; amplia o que o agente enxerga. | Não | Produto |
| Nome e identidade do produto (provisórios) e voz do TTS. | R17; textos e visual. | Não | Produto/Design |
