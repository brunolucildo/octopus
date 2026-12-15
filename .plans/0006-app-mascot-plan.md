# Plano — Mascote Palmeirinha no app web

- **Status:** implementado (app); commit/push pendentes (sem repositório git)
- **Slug:** `app-mascot`
- **Spec:** `.specs/0006-app-mascot.md`
- **Data:** 2026-12-09

## Contexto
O app (`apps/app`) é operacional e sem personalidade. A spec pede um porquinho verde (Palmeirinha) que anda na base da janela, olha o cursor, reage a rodar/criar/remover agente e persegue o cursor após 10 s de mouse parado. Só `apps/app` muda; sem API, sem dependência nova.

## Objetivo
Palmeirinha visível por padrão, ocultável por botão no cabeçalho (preferência em `localStorage`), sem bloquear cliques, foco ou leitura, parada com `prefers-reduced-motion`.

## Não-objetivos
Mexer na API, adicionar dependência, som/falas, controlar o cursor real, mascote fora do navegador (ver spec §1).

## Requisitos
Ver `.specs/0006-app-mascot.md` (R1–R14).

## Abordagem
Fatias verticais, cada uma com teste antes do código:
1. **Comportamento puro** (`features/mascot/behavior.ts`): máquina de estados `tick`/`pointerMoved`/`pointerLeft`/`reactTo` e `pupilOffset`, com relógio, largura, altura, aleatoriedade e preferências injetados. Cobre R2–R6, R8, R11, R12.
2. **Eventos e preferência** (`events.ts`, `preference.ts`): barramento mínimo de eventos nomeados e store `useSyncExternalStore` com `localStorage` tolerante a falha. Cobre R6 (canal) e R7 (estado).
3. **Componente** (`components/mascot.tsx`, `pig-art.tsx`): SVG inline + CSS (`index.css`, tokens `--mascot-*`), laço `requestAnimationFrame` imperativo (sem re-render por quadro), listeners passivos, parada com aba oculta. Cobre R1, R9, R10.
4. **Integração**: `MascotToggle` no cabeçalho de `agents-page.tsx`, espaço inferior no `main`, montagem em `main.tsx`, emissão de eventos em `useRunAgent`, `useCreateAgent`, `useDeleteAgent`.
5. **Docs**: `DESIGN.md` (exceção de movimento), `DESIGN_SYSTEM.md`, `ARCHITECTURE.md`, `AGENTS.md`, `QA.md`.

Seams de teste (propostos; a spec §7.6 já define a lista de testes): a API pública de `behavior.ts` (funções puras), o barramento de eventos, a store de preferência e o componente pelo DOM (atributos `data-*`, `aria-hidden`, botão). Sem mock de colaborador interno.

## Arquivos previstos
- `apps/app/src/features/mascot/{behavior,events,preference}.ts` (+ `.spec.ts`)
- `apps/app/src/features/mascot/components/{mascot,pig-art,mascot-toggle}.tsx` (+ `mascot.spec.tsx`)
- `apps/app/src/index.css` — tokens e animações do mascote
- `apps/app/src/main.tsx`, `apps/app/src/routes/agents-page.tsx`
- `apps/app/src/features/{agents,runs}/hooks.ts` — emissão de eventos
- `.docs/{DESIGN,DESIGN_SYSTEM,ARCHITECTURE,AGENTS,QA}.md`

## Testes
- Unitário: máquina de estados (10 s parado, tremor ≤ 4 px, cancelamento, sem repetir, intervalo de 8 s e prioridade do resultado), olhar do cursor, movimento reduzido, sem hover, limites da janela.
- Componente: `aria-hidden`, ocultar/mostrar e persistência, pupilas, sem re-render por quadro, limpeza no unmount.
- Hooks: eventos emitidos por rodar (incl. run com `status = "failed"`), criar e remover.
- Manual: navegador em desktop e 375 px.

## Riscos e rollback
- Risco: conflito com o princípio de movimento do `DESIGN.md` (registrado como exceção). Rollback: remover o `<Mascot />` de `main.tsx` e o botão do cabeçalho; a feature é isolada em `features/mascot/`.

## Critério de pronto
- [x] lint, tipos, build e testes do app passam (135); docs atualizados; verificação manual feita em desktop e 375 px.
- [x] Visual humanoide aplicado a pedido do usuário (spec R1) e pulos mais altos (mínimo 44 px na captura, 18 px nos pulinhos).
- [ ] Movimento reduzido verificado no browser (só coberto por teste automatizado).
- [ ] Commit e push (o diretório não é um repositório git).

## Perguntas abertas
| Pergunta | Impacto | Bloqueante? | Quem decide |
| -------- | ------- | ----------- | ----------- |
| Nenhuma (ver spec §11) | — | Não | — |
