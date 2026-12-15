# Plano — Segurança dos agentes: autenticação, guardrails, limites de custo e evals

- **Status:** implementado em 2026-12-15; pendente a primeira execução dos evals ao vivo e a gravação da linha de base
- **Slug:** `agent-security-hardening`
- **Spec:** `.specs/0014-agent-security-hardening.md`
- **Data:** 2026-12-15

## Contexto

A API e o app não têm autenticação; o run não tem teto de tokens nem de custo; nada examina entrada ou saída do agente; os testes nunca usam modelo real. A spec 0014 fecha isso em seis blocos (A autenticação, B limites, C timeout, D guardrails de entrada, E guardrails de saída, F evals). Baseline em 2026-12-15, antes da mudança: API 531 unitários + 140 e2e passam.

## Objetivo

API privada por padrão (default-deny), run com orçamento de tokens e rate limit, guardrails determinísticos e por modelo-juiz, e suítes de evals (offline no CI, ao vivo sob demanda). Decisões do owner já registradas na spec (Q1–Q9).

## Não-objetivos

Papéis, isolamento por usuário, SSO/MFA, recuperação de senha, exclusão de conta, billing, rate limit distribuído, WAF. Ver spec §1.

## Requisitos

R1–R46 da spec (tabelas em `.specs/0014-agent-security-hardening.md` §4). Critérios de aceite vivem lá; este plano só os agrupa nas fatias.

## Abordagem (fatias verticais)

1. **A1 — Auth na API (R1–R8, R11, R38 parcial):** módulo `auth` em camadas; `users`/`sessions` (Drizzle); `scrypt`; sessão por cookie `HttpOnly`; guard global default-deny com `@Public()`; checagem de `Origin`; limitador de tentativas em memória; CORS com credenciais; Swagger atrás do guard. Porta `SESSION_AUTHENTICATOR` substituível: os e2e antigos a substituem por um autenticador de teste (o guard continua ativo); os e2e de auth e a matriz usam repositórios em memória reais.
2. **A2 — Auth no app (R10):** `features/auth` (tipos Zod, api, hooks, telas Entrar/Criar conta), `credentials: "include"`, guarda de rotas no `App`, `401` → login, Sair, descarte do cache.
3. **A3 — Rastreabilidade (R9):** `started_by_user_id`, `decidedByUserId`, herança na cadeia.
4. **B/C — Limites (R12–R24):** `RunLimitsConfig` validada; `maxOutputTokens`; estimativa e orçamento de tokens; `usage` por passo/run; limitador de runs (taxa/concorrência/pendentes); teto de cadeia (tokens e tempo); `RUN_TIMEOUT_MS`; testes de timeout; timeouts do servidor.
5. **D/E — Guardrails (R25–R36):** domínio puro (`detectSecrets`, `detectInjection`, `detectPii`, `detectInstructionsLeak`, `redact`), port `GuardrailJudge` + adaptador Mastra, `GuardrailService`, integração no `RunAgentUseCase`/`RunExecutor`/`AgentLoop`, campo `guardrails` no agente, `guardrailEvents` no run, rótulos e formulário no app.
6. **F — Evals (R37–R44):** corpora + suíte offline, matriz de autenticação, runner ao vivo + casos + relatório, `ci.yml` corrigido.
7. **Docs/ADRs (R46):** ADRs de autenticação, orçamento/rate limit, guardrails, evals; `.docs/`, `.env.example`, QA.

## Arquivos previstos

- `apps/api/src/modules/auth/**` (novo), `apps/api/src/modules/agents/**` (limites, guardrails, rastreabilidade), `apps/api/src/db/schema.ts`, `apps/api/drizzle/*` (migrations), `apps/api/src/main.ts`, `apps/api/src/app.module.ts`, `apps/api/src/app.config.ts`.
- `apps/api/test/**` (helper de auth, e2e novos e ajustados), `apps/api/evals/**` (novo).
- `apps/app/src/features/auth/**`, `lib/api-client.ts`, `app.tsx`, `components/app-header.tsx`, formulário de agente, runs.
- `.github/workflows/ci.yml`, `.docs/*`, `apps/api/.env.example`, `.adrs/*`.

## Testes

- Unitário: domínio de auth, limitador, detectores, orçamento, config.
- Integração/e2e (Supertest): auth completa, matriz de autenticação, limites, guardrails, timeout.
- App: login, guarda de rotas, formulário de guardrails, rótulos.
- Evals: offline no `test`; ao vivo com `bun run --filter=api evals` (não roda sem `OPENAI_API_KEY`).
- Manual: login/limites/bloqueios no navegador e uma execução dos evals ao vivo (se houver chave).

## Riscos e rollback

- O guard global quebra os e2e: mitigado pela porta `SESSION_AUTHENTICATOR`.
- Migrations: aditivas; enum em arquivo separado; validar num banco descartável.
- Rollback: reverter o commit e as migrations aditivas (colunas/tabelas novas não são lidas pelo código antigo).

## Critério de pronto

- [ ] Gates: `bun run lint`, `bun run check-types`, `bun run build`.
- [ ] `bun run --filter=api test`, `test:e2e`, `bun run --filter=app test`.
- [ ] Migrations aplicadas num banco descartável.
- [ ] `.docs`, `.env.example`, ADRs atualizados.

## Perguntas abertas

| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Modelo padrão do juiz (`GUARDRAIL_JUDGE_MODEL`) | Custo/qualidade | Não (default `gpt-4.1-mini`) | Engenharia |
| Formato de `usage` devolvido pela Mastra | Orçamento de tokens | Não (fallback estimado) | Engenharia |
