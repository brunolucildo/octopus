# Design System

> **Status:** iniciado em `apps/app` (ADR 0002). Fonte dos tokens: `apps/app/src/index.css`.

## Objetivo

Tokens e componentes compartilhados para a UI do Octopus, com consistência e acessibilidade. Direção visual em `DESIGN.md`.

## Base técnica

- Tailwind CSS v4 (`@theme inline`), tema escuro por padrão (`<html class="dark">`, `color-scheme: dark`).
- shadcn/ui estilo `new-york` com o pacote `radix-ui`. Os componentes ficam em `apps/app/src/components/ui` e são código do projeto.
- Ícones: `lucide-react`. Toasts: Sonner (canto inferior esquerdo, para não cobrir os botões dos painéis).
- Fontes: Sora (títulos e logotipo), IBM Plex Sans (texto) e IBM Plex Mono (dado literal), via `@fontsource`.

## Tokens de cor

Paleta "Fundo do mar" (spec 0020; nomes, contraste e regras em `BRAND.md`). O teste `src/theme.spec.ts` confere os valores e o contraste.

| Token | Valor | Uso |
| --- | --- | --- |
| `background` | `#0a0d16` | fundo da página |
| `card` / `popover` | `#111522` | superfícies |
| `secondary` / `muted` | `#181d2d` | superfícies discretas |
| `accent` | `#20263a` | hover/seleção |
| `border` | `#272e44` | divisores |
| `input` | `#5d6687` | borda de campo (contraste ≥ 3:1) |
| `foreground` | `#e8eaf4` | texto |
| `muted-foreground` | `#959cb8` | texto secundário |
| `primary` / `ring` | `#9b8cff` | ação principal e foco |
| `destructive` | `#f2706a` | erro e remoção |
| `warning` | `#f0b54a` | aviso (ex.: tool sensível) |
| `success` | `#4fd18b` | sucesso |

Na cena 3D (spec 0018) as cores vêm dos mesmos tokens, lidos das variáveis CSS em tempo de execução (`features/visualization/scene-colors.ts`, mapa `STATE_TOKEN`): nada de hex no código do Three.js.

Cada cor de fundo tem o seu `*-foreground`. Raio base `0.5rem` (`--radius`). Regra: usar o token, não o hex nem a paleta crua do Tailwind (`amber-*`, `green-*`…), e não criar cor nova para a mesma decisão.

## Tipografia

`font-sans` (IBM Plex Sans), `font-mono` (IBM Plex Mono) e `font-display` (Sora, 600/700) via `@fontsource`. `font-display` vai nos `h1`/`h2` das páginas e no logotipo; nunca no Markdown do modelo. Escala em `BRAND.md` §6.

### Tokens do mascote

A Palmeirinha (`features/mascot`) tem paleta própria `--mascot-*` em `index.css` (pele, focinho, narinas, orelha, olho, pupila, bochecha, camisa, gola, emblema, short, tênis, sombra e os ícones de emoção: coração, gota e brilho). É uma decisão de personagem, separada do tema do app: o verde-folha do corpo tem matiz diferente do violeta `primary` e do `success` e não deve ser usado em outros componentes.

## Componentes base

Marca (`apps/app/src/components/brand`): `BrandLogo` (lockup horizontal ou só símbolo, tons `brand`/`mono`, tamanhos `sm`/`md`) sobre `OctopusSymbol` (SVG inline). É o único lugar que desenha o logo; usado no `AppHeader` (todas as páginas com cabeçalho, inclusive a 404) e na tela de login/cadastro. Ativos SVG em `apps/app/public/brand/`.


`Button`, `Input`, `Textarea`, `Label`, `RadioGroup`, `Badge`, `Skeleton`, `Alert`, `Sheet`, `AlertDialog`, `Sonner`.

Componentes de feature (`apps/app/src/features/agents/components`): `AgentsList`, `StatusBadge`, `AgentDetailSheet`, `AgentFormSheet`, `DeleteAgentDialog`.

Runs (`apps/app/src/features/runs/components`): `RunsList`, `RunAgentCard`, `RunStepsSheet` (Sheet com `SheetTrigger`, aberto **sobre** o `AgentDetailSheet`; o Radix trata o aninhamento: `Esc`, Fechar e clique no fundo fecham só o de cima e o foco volta ao botão), `RunStepItem` e `run-parts` (`RunText`, `RunStatusBadge`, `OutcomeBadge`). Conteúdo do modelo e de tools é sempre texto puro.

Mascote (`apps/app/src/features/mascot`): `Mascot` (montado em `main.tsx`, `position: fixed`, `z-40`, abaixo de Sheet/AlertDialog `z-50`), `PigArt` (SVG inline) e `MascotToggle` (botão no cabeçalho). O movimento é imperativo (`transform` e atributos `data-state`, `data-reaction`, `data-blink` por `requestAnimationFrame`, sem re-render por quadro); a lógica fica em funções puras (`behavior.ts`). Os fluxos do app avisam o mascote por `emitMascotEvent` (`events.ts`).

## Padrões de acessibilidade

- Todo campo tem `<label>`; erro e dica ligados por `aria-describedby`; `aria-invalid` no campo com erro.
- Ao enviar com erro, o foco vai ao primeiro campo inválido e há resumo com `role="alert"`.
- Mudanças assíncronas (carregando, contagem, toasts) usam região `aria-live="polite"`.
- Botões só de ícone têm nome acessível (`aria-label` ou texto `sr-only`). Painéis e diálogos têm título e descrição.
- `focus-visible` com anel de 3px; nunca `outline-none` sem substituto. Link "Ir para o conteúdo" no topo.
- Alvos de toque ≥ 36px; `touch-action: manipulation`; `overscroll-behavior: contain` nos painéis.
- Sem `transition: all`; movimento reduzido via `prefers-reduced-motion`.

## Composição

- Radix: `Sheet`/`AlertDialog` controlados e sem `Trigger` precisam de `onCloseAutoFocus` para devolver o foco; `onOpenChange` do `Sheet` deve estar ligado para Escape, X e clique fora funcionarem.
- `AlertDialogAction` fecha o diálogo sozinho; para ação assíncrona use um `Button` comum.
- O CLI do shadcn pode gerar `from "cn"` e instalar pacotes indevidos; confira os imports (`@/lib/utils`) depois de adicionar componentes.

> Não crie componentes especulativos antes de haver uso real. Promova para `packages/ui` só com repetição concreta em mais de um app.
