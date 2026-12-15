# Plano — Aplicação web para gestão de agentes

- **Status:** concluída (validação manual contra a API com Postgres real pendente: Docker indisponível no ambiente)
- **Slug:** `agents-web-app`
- **Spec:** `.specs/0002-agents-web-app.md`
- **Data:** 2026-12-09

## Contexto

A API (`apps/api`) já expõe o CRUD de agentes (spec 0001), mas só dá para usá-la montando requests HTTP à mão. O repositório não tinha cliente web.

## Objetivo

Criar `apps/app` (React + Vite + TypeScript + Tailwind + shadcn/ui) com CRUD completo de agentes contra a API existente: listar, ver detalhe, criar, editar e remover. Tema escuro como padrão, UI em pt-BR, acessível e responsiva (375/768/1280).

## Não-objetivos

Autenticação, execução/verificação de agentes, teste de webhook, busca/filtro/paginação, rascunho local, i18n além de pt-BR e novos campos/endpoints na API (exceto CORS).

## Requisitos

R1–R14 da spec (`.specs/0002-agents-web-app.md`). R15 (busca/filtro) é Won't neste corte.

## Decisões e premissas

- Página única; detalhe e formulário em `Sheet` lateral, remoção em `AlertDialog` (premissa A da spec).
- Dados remotos com TanStack Query; resposta da API validada com Zod na borda (`lib/api-client.ts`).
- Edição envia **só os campos alterados** (`buildUpdatePayload`); `{}` não chama a API.
- 404 prevalece sobre dado em cache no detalhe e na edição.
- CORS habilitado na API com origem configurável (`CORS_ORIGINS`, default `http://localhost:5173`): ajuste mínimo previsto pela spec.
- ADR: `.adrs/0002-app-web-react-vite-tailwind-shadcn.md`.

## Abordagem (fatias verticais)

1. **Scaffold + base visual:** `apps/app` reconhecido pelo Turborepo (`dev`, `build`, `lint`, `check-types`, `test`), tokens dark-first em `index.css`, shadcn/ui, fontes IBM Plex. _(R1, R2)_
2. **Integração HTTP + CORS:** `lib/config.ts` (`VITE_API_URL`, default `http://localhost:3002`), `lib/api-client.ts` (JSON, erros tipados `ApiError`, falha de rede), `enableCors` na API. _(R9)_
3. **Listar:** `features/agents` (types, api, hooks, `AgentsList`), estados carregando/vazio/erro com "Tentar novamente", datas via `Intl`. _(R3, R12)_
4. **Detalhe:** `AgentDetailSheet` com contrato completo, 404 e restauração de foco. _(R4, R12)_
5. **Criar/editar:** `AgentFormSheet` + `form.ts` (validação de endpoint e cron, payload parcial, `null` para limpar), 400/409 inline, descarte com confirmação. _(R5, R6, R8, R10)_
6. **Remover:** `DeleteAgentDialog` com loading e erro recuperável. _(R7)_
7. **Qualidade:** testes unitários e de integração da página, revisão com `web-design-guidelines`, verificação manual em 375/768/1280, teclado, estados. _(R10, R11, R13)_
8. **Documentação:** `.docs/*`, ADR, spec. _(R14)_

## Arquivos / áreas afetadas

- `apps/app/**` (novo)
- `apps/api/src/main.ts`, `apps/api/.env.example` (CORS)
- `.claude/launch.json` (config de preview do app)
- `.docs/{AGENTS,ARCHITECTURE,DEVELOPMENT,DESIGN,DESIGN_SYSTEM,QA,TESTING}.md`
- `.specs/0002-agents-web-app.md`, `.plans/0002-agents-web-app-plan.md`, `.adrs/0002-*.md`

## Testes

- Unitário: `config`, `format`, `api-client`, `form` (payload parcial, validação de trigger).
- Integração (Vitest + Testing Library, `fetch` falso com banco em memória): `agents-page.spec.tsx` cobre listar/vazio/erro de rede, criar (validação, 409, trigger), detalhe, editar (parcial, sem alteração, 404), remover (cancelar/confirmar) e descarte.
- Manual no browser: ver `QA.md` §4 e o relatório final.

## Riscos e rollback

- `DEFAULT_AGENT_MODEL` (`gpt-4.1-mini`) e as regras Zod existem no front e na API (duplicação). Mitigação: o front só exibe o default como dica e a API continua sendo a fonte de verdade (erros dela são mostrados). Evolução: pacote de contrato compartilhado.
- Bundle de ~506 kB (aviso do Vite). Aceitável para o corte; avaliar code splitting se crescer.
- Sem autenticação: uso local/privado.
- Rollback: remover `apps/app` e reverter o `enableCors`; a API não depende do app.

## Critério de pronto

- [x] R1–R13 atendidos; R14 com este conjunto de docs
- [x] `bun run lint`, `bun run check-types`, `bun run build` na raiz passando
- [x] Testes do app (42) e da API (9 unitários, 12 e2e) passando
- [x] Verificação manual 375/768/1280, teclado e estados
- [ ] Validação contra a API com Postgres real (pendente: Docker indisponível)
- [ ] Commit e push (pendente: diretório não é repositório git)

## Perguntas abertas

Nome do produto na UI: adotado "Multi-Agents" (default da spec).
