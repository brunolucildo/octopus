# Plano — Identidade visual e tema escuro do Octopus

- **Spec:** `.specs/0020-brand-identity.md`
- **Status:** concluído
- **Branch:** `feat/brand-identity` (a partir de `feat/chat-jev-routing`, que já traz a tela de Chat)

## Contexto

O Octopus não tem marca: o "logo" são dois círculos genéricos duplicados em `app-header.tsx` e `auth-page.tsx`, repetidos no favicon, e a paleta teal/ardósia foi escolhida sem intenção de marca. A spec 0020 define a identidade "Núcleo e braços" (opção A), a paleta "Fundo do mar" e a tipografia Sora + IBM Plex.

## Objetivo

Aplicar a identidade no `apps/app`: símbolo, lockups, favicon, tokens novos (incluindo `warning`/`success`), fonte display, componente único de marca e guia `BRAND.md`, sem mudar layout nem comportamento.

## Não-objetivos

Tema claro, landing page, mascote, API, cena 3D (spec 0018), animação de logo, PNGs de instalação (R12, Could: fica para depois).

## Requisitos

R1–R11 (Must), R13–R14 (Should) da spec. R12 (Could) fica fora desta entrega.

## Abordagem (fatias verticais)

1. **Paleta + contraste (R5, R6, R7):** trocar os valores de `:root` em `index.css`, adicionar `warning`/`success` em `:root` e `@theme inline`, `--thermo-hot` → `var(--warning)`, `amber-*` → `warning`. Teste `src/theme.spec.ts` lê `index.css` (via `?raw`/fs), calcula contraste WCAG e diferença de matiz.
2. **Marca (R1–R4, R14):** `src/components/brand/` com `OctopusSymbol` (SVG inline, `currentColor` + variante colorida por tokens) e `BrandLogo` (lockup horizontal ou só símbolo; palavra em texto real com `translate="no"`). Usar no cabeçalho, no login e na 404. Ativos SVG em `apps/app/public/brand/` (símbolo cor/mono, lockup cor/mono com a palavra em contornos) e novo `favicon.svg`. Teste de componente.
3. **Tipografia (R8):** `@fontsource/sora` (600, 700) importado em `main.tsx`; `--font-display` em `@theme inline`; classe `font-display` nos `h1`/`h2` de página (não no Markdown do modelo).
4. **Docs (R9, R10):** `.docs/BRAND.md`, `DESIGN.md`, `DESIGN_SYSTEM.md`, índice em `.docs/AGENTS.md`.
5. **QA:** `bun run lint`, `check-types`, `build`, `--filter=app test`; app no navegador em 375/1280 (Playwright, se disponível).

6. **Cabeçalho padrão (R16, pedido do owner na implementação):** `AppHeader` sem `children`, com mascote e usuário fixos; `/chat` usa o cabeçalho; "Novo agente" vai para o título da página; `app.tsx` volta ao topo e foca o `main` com `preventScroll`.

## Arquivos previstos

`apps/app/src/index.css`, `apps/app/src/main.tsx`, `apps/app/index.html`, `apps/app/public/favicon.svg`, `apps/app/public/brand/*.svg`, `apps/app/src/components/brand/*`, `apps/app/src/components/app-header.tsx`, `apps/app/src/features/auth/components/auth-page.tsx`, `apps/app/src/routes/*-page.tsx`, `apps/app/src/features/agents/components/{allowed-tools-field,agents-list}.tsx`, `apps/app/package.json`, `bun.lock`, `.docs/*`.

## Testes

- `theme.spec.ts`: pares de R6 (texto ≥ 4,5:1; UI ≥ 3:1), matiz `primary` × `destructive` ≥ 60°, valores iguais à tabela da spec.
- `brand-logo.spec.tsx`: lockup anuncia "Octopus" uma vez; só-símbolo tem `role="img"` com nome; palavra com `translate="no"`.
- Testes existentes continuam passando (títulos `… · Octopus`).

## Riscos e rollback

Contraste ou fonte quebrando o layout → o teste de contraste falha antes; capturas no navegador. Rollback: reverter o commit (paleta toda em `index.css`, marca em `components/brand`).

## Critério de pronto

Acceptance Criteria da spec marcados, gates verdes, docs atualizados, commit e push.

## Perguntas abertas

Nenhuma (spec sem perguntas abertas).
