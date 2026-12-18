# Plano — 0017 account-api-keys

- **Status:** concluído (2026-12-17: R1–R14 entregues, gates verdes, docs/ADR 0019 e commit/push; verificação manual por curl contra API e Postgres reais feita — matriz do `/mcp` e CRUD de chaves; fluxo no navegador em `/conta` pendente — roteiro em `.docs/QA.md`)
- **Slug:** `0017-account-api-keys`
- **Spec:** `.specs/0017-account-api-keys.md`
- **Data:** 2026-12-17

## Contexto
Contas (usuários com sessão cookie) precisam emitir API keys para integrar o MCP. Hoje o MCP (`/mcp`, `MCP_ENABLED`) é público quando ligado (spec 0016). A spec 0017 exige criar/revogar keys por conta, exibir segredo só na criação, e proteger `/mcp` com `Authorization: Bearer <api-key>` (somente MCP).

## Objetivo
Entregar CRUD de API keys por conta + autenticação Bearer no MCP + UI `/conta`, com testes, docs e ADR.

## Não-objetivos
- API key não autentica REST fora do `/mcp`.
- Sem escopos, expiração, billing, rotação automática, admin cross-conta.
- Sem mudança no contrato das tools MCP/casos de uso de agentes.

## Requisitos
R1-R14 da spec (R1-R13 Must, R14 Should). Critérios na spec.

## Abordagem (fatias verticais)
1. **DB + domínio/infra auth (API keys):** schema `api_keys` + migration; domínio (gerar segredo `octo_` + base64url, hash sha256, prefixo); ports/repos/use-cases (create/list/revoke, limite 10 ativas, isolamento por userId).
2. **API de gerenciamento:** controller `/auth/api-keys` (POST/GET/DELETE) com sessão, Zod, erros pt-BR; testes unit/e2e do CRUD + isolamento + limite + segredo não exposto.
3. **Auth MCP por Bearer:** guard/auth flow aceita Bearer API key **somente** para `/mcp`; `/mcp` deixa de ser `@Public()`; sessão não autentica `/mcp`; key não autentica REST; boot log atualizado; matrizes de auth atualizadas.
4. **UI:** rota `/conta` + link no `AppHeader`, página "Chaves de API" (listar/criar/revogar, copiar segredo uma vez, confirmação, estados).
5. **Docs/ADR/QA:** BUSINESS/ARCHITECTURE/DEVELOPMENT/QA/.env.example, ADR, rodar gates.

## Arquivos previstos
- `apps/api/src/db/schema.ts`, `apps/api/drizzle/*` — tabela api_keys
- `apps/api/src/modules/auth/domain/*` — api-key domain/errors
- `apps/api/src/modules/auth/application/*` — ports/use-cases
- `apps/api/src/modules/auth/infrastructure/*` — repo/crypto
- `apps/api/src/modules/auth/interface/http/*` — controller/schemas/guard
- `apps/api/src/modules/mcp/agents-mcp.module.ts` — remove public decorator
- `apps/api/src/app.module.ts`/config se necessário
- `apps/api/test/*` — e2e/unit
- `apps/app/src/*` — rota /conta, feature api-keys, header/nav
- `.docs/*`, `.adrs/*`

## Testes
- Unit: geração/hash/prefixo/limite/revogação/lookup.
- Integração/e2e: CRUD API keys, isolamento, 401/404/409, MCP Bearer válido/inválido/revogado/ausente/cookie-only/malformado, MCP off 404, matrizes.
- App: página /conta (vazio/lista/criar mostra segredo 1x/revogar/erro).
- Manual: fluxo UI + curl MCP. Curl feito em 2026-12-17 contra API e Postgres reais: `/mcp` sem auth, Basic, Bearer inválido, só cookie e chave revogada → 401 `Chave de API inválida.`; Bearer válido → `tools/list` 200 e `lastUsedAt` preenchido; REST só com Bearer → 401; revogar 204 idempotente; `MCP_ENABLED=false` → 404; segredo ausente do log. Fluxo no navegador pendente.

## Riscos e rollback
- Risco: quebrar guard global. Mitigação: mudar mínimo, cobrir matrizes.
- Risco: MCP virar session-protected. Mitigação: teste explícito cookie-only => 401 e Bearer => 200.
- Rollback: reverter migration/commit; migration adiciona tabela nova (sem alterar dados existentes).

## Critério de pronto
- [x] R1-R14 atendidos (R14 best-effort)
- [x] Gates passando (lint 0/0, check-types, build, API 795 unitários + 245 e2e, app 272)
- [x] Docs/ADR atualizados (BUSINESS, ARCHITECTURE, DEVELOPMENT, QA, .env.example, ADR 0019)
- [x] Commit+push

## Perguntas abertas
| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Premissas P2-P8 da spec | baixo | Não | Engenharia/Produto |