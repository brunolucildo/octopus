# Plano — Interface dos passos do loop do agente

- **Status:** concluído (pendência: commit e push, o projeto não tem git)
- **Slug:** `agent-run-steps-ui`
- **Spec:** `.specs/0009-agent-run-steps-ui.md`
- **Data:** 2026-12-10

## Contexto

A API (spec 0008) já devolve `goal`, `iterations`, `stopReason` e `steps` (`POST` e `GET /agents/:id/runs/:runId`); a lista traz só o resumo. O app (`apps/app/src/features/runs`) ignora tudo isso. O histórico de runs fica dentro do `AgentDetailSheet`, então o painel de passos abre sobre outro Sheet.

## Objetivo

Mostrar iterações e motivo de parada no resumo de cada run e, num painel lateral aberto por "Ver passos", o passo a passo do loop (decisão, texto do modelo, tools com entrada, observações, transições, duração). Só `apps/app`, sem dependência nova.

## Não-objetivos

Mudanças na API/banco, streaming, polling, gráfico/timeline, exportar/copiar, horário das transições, objetivo editável (spec §1).

## Decisões

- `runSchema` (resumo, usado na lista) ganha `goal`, `iterations`, `stopReason`; `runDetailSchema` = resumo + `steps`. Campos de rótulo (`stopReason`, `decision`, estados) são `string` com rótulo pt-BR e fallback para o valor cru.
- Detalhe: query `["run-detail", agentId, runId]` (fora do prefixo `["runs", agentId]` que o `POST` invalida), `staleTime: Infinity`; o `POST` semeia esse cache.
- O painel é um `Sheet` com `SheetTrigger` (foco volta ao botão sozinho); o corpo só monta aberto, então a busca é preguiçosa.
- `RunText` e `RunStatusBadge` saem de `runs-list.tsx` para `run-parts.tsx` sem mudar o visual.

## Fatias verticais

1. **Contrato, dados e rótulos:** `types.ts`, `api.ts`, `hooks.ts` (+ fixtures dos testes existentes).
2. **Resumo e painel:** `run-parts.tsx`, `run-step-item.tsx`, `run-steps-sheet.tsx`, `runs-list.tsx`.
3. **Testes:** `run-steps.spec.tsx` (painel) e ajustes em `agents-page.spec.tsx` / `emission.spec.tsx`.
4. **Gates, verificação no browser e docs.**

## Arquivos previstos

- `apps/app/src/features/runs/{types.ts,api.ts,hooks.ts}`
- `apps/app/src/features/runs/components/{run-parts.tsx,run-step-item.tsx,run-steps-sheet.tsx,runs-list.tsx}`
- `apps/app/src/routes/agents-page.spec.tsx`, `apps/app/src/features/mascot/emission.spec.tsx`, novo `apps/app/src/features/runs/components/run-steps.spec.tsx`
- `.docs/{QA,DESIGN,DESIGN_SYSTEM,ARCHITECTURE,AGENTS}.md`, spec e plano

## Testes

- Unitário de contrato e rótulos; testes de componente com `fetch` simulado (R1–R10), incl. `Esc` com Sheet sobre Sheet, texto malicioso, 404/500, vazio sem requisição, cache e semeadura.
- Manual: browser contra mock fiel ao contrato (sem Postgres/OpenAI neste ambiente).

## Riscos e rollback

- Sheet sobre Sheet (foco/`Esc`): coberto por teste; se falhar, levar a decisão ao usuário.
- Invalidação da lista revalidando o detalhe: chave separada + teste.
- Rollback: reverter os arquivos de `features/runs`; a API não muda.

## Critério de pronto

- [x] lint, check-types, build, testes do app (170) e da API (235 + 72 e2e) passam; 1 teste intermitente do catálogo de tools fora do escopo
- [x] verificação manual em 375/768/1280 contra a API local real (só leitura), sem mock
- [x] spec/plano/docs atualizados
- [ ] commit e push (sem git no projeto: pendência)
