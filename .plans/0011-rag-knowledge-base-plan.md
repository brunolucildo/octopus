# Plano — Base de conhecimento (RAG): Pinecone local, ingestão em `/rag` e tool de busca

- **Status:** implementado (API e app); pendente só a verificação manual com OpenAI real e `.doc` real
- **Slug:** `rag-knowledge-base`
- **Spec:** `.specs/0011-rag-knowledge-base.md`
- **Data:** 2026-12-14

## Contexto

Os agentes só conhecem prompt, entrada, memória e tools da internet. A spec 0011 adiciona uma base vetorial local (Pinecone Local em Docker), uma ingestão (texto colado e arquivos `.md/.txt/.pdf/.doc/.docx`) em `/rag` e a tool `search_knowledge`. O app não tem menu nem roteador; a API não tem upload, Docker nem Pinecone.

## Objetivo

Operador sobe `docker compose up -d`, abre `/rag`, ingere conteúdo, vê/remove fontes e libera `search_knowledge` num agente, que passa a recuperar trechos. Sem Docker, tudo o mais segue funcionando.

## Não-objetivos

Outras fontes, Pinecone na nuvem, OCR, namespaces por agente, edição/deduplicação de fonte, Postgres para a base, busca híbrida, progresso em tempo real (ver §1 da spec).

## Requisitos

R1–R27 da spec (fonte de verdade dos critérios de aceite; não duplicados aqui).

## Abordagem (fatias verticais)

1. **Infra e config:** `docker-compose.yml` (Pinecone Local), variáveis em `.env.example`, `loadRagConfig` com testes.
2. **Domínio `rag`:** limites, normalização, divisão em trechos (pura), ids/metadados, tipos de arquivo + assinatura, nome saneado, erros. Testes unitários.
3. **Ingestão de texto (vertical):** ports (`EmbeddingProvider`, `VectorStore`), `SourceIngestionService`, `IngestTextUseCase`, adapters OpenAI (embeddings via `fetch`) e Pinecone (REST via `fetch`, índice sob demanda), controller `POST /rag/sources/text`, corpo JSON de 2 MiB. Testes de adapters com `fetch` falso e e2e HTTP com fakes.
4. **Ingestão de arquivo:** extratores (`md/txt` nativos, `unpdf`, `mammoth`, `word-extractor`), `IngestFileUseCase`, `POST /rag/sources/file` (multer em memória).
5. **Gestão e busca:** `GET /rag/sources`, `DELETE /rag/sources/:id` (por prefixo), `POST /rag/search`.
6. **Tool:** `search_knowledge` (`KnowledgeSearch` port no módulo `agents`, adapter para o caso de uso do `rag`), cabendo na serialização.
7. **App:** roteador mínimo próprio (`/`, `/rag`), navegação no cabeçalho compartilhado, `features/rag/` e `routes/rag-page.tsx`.
8. **Docs/ADRs/QA:** ADR 0007 (banco vetorial + embeddings + extração), ADR 0008 (roteamento), `.docs/*`.

## Arquivos previstos

- `docker-compose.yml`, `apps/api/.env.example`
- `apps/api/src/modules/rag/**` (domain, application, infrastructure, interface), `rag.module.ts`
- `apps/api/src/modules/agents/{application/ports/knowledge-search.ts,infrastructure/knowledge-search.adapter.ts,infrastructure/tools/search-knowledge.tool.ts,infrastructure/tools/static-tool-registry.ts,agents.module.ts}`
- `apps/api/src/app.module.ts`, `apps/api/src/main.ts`, `apps/api/src/app.config.ts`
- `apps/app/src/{main.tsx,lib/router.tsx,components/app-header.tsx,routes/*,features/rag/**}`
- `.docs/*`, `.adrs/0007-*`, `.adrs/0008-*`, specs/plano

## Testes

- Unitário (API): domínio, config, extratores com fixtures geradas em teste, adapters com `fetch` falso, tool, casos de uso.
- e2e (API): rotas `/rag/*` e `GET /tools` com fakes de `EmbeddingProvider`/`VectorStore`.
- App: roteador, navegação, página `/rag` (texto, arquivos, lista, remoção).
- Manual: Docker + `OPENAI_API_KEY` (ingestão real e run real) — só se houver Docker/imagem e chave.

## Riscos e rollback

- Pinecone Local real não verificado até subir o container; isolado atrás de `VectorStore`.
- Rollback: remover o módulo `rag`, a tool e a rota `/rag`; nenhuma migration nem tabela envolvida.

## Critério de pronto

- [ ] Gates `lint`, `check-types`, `build` e testes (API unit/e2e, app) executados e passando
- [ ] Docs, ADRs e status das specs atualizados

## Perguntas abertas

| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Q5 da spec: fatos do Pinecone Local (portas, listagem por prefixo) | adapter `VectorStore` | Não | Engenharia |
