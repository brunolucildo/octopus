# Design System

> **Status:** iniciado em `apps/app` (ADR 0002). Fonte dos tokens: `apps/app/src/index.css`.

## Objetivo

Tokens e componentes compartilhados para a UI do `multi-agents`, com consistência e acessibilidade. Direção visual em `DESIGN.md`.

## Base técnica

- Tailwind CSS v4 (`@theme inline`), tema escuro por padrão (`<html class="dark">`, `color-scheme: dark`).
- shadcn/ui estilo `new-york` com o pacote `radix-ui`. Os componentes ficam em `apps/app/src/components/ui` e são código do projeto.
- Ícones: `lucide-react`. Toasts: Sonner (canto inferior esquerdo, para não cobrir os botões dos painéis).
- Fontes: IBM Plex Sans (texto) e IBM Plex Mono (dado literal), via `@fontsource`.

## Tokens de cor

| Token | Valor | Uso |
| --- | --- | --- |
| `background` | `#0c1117` | fundo da página |
| `card` / `popover` | `#131a22` | superfícies |
| `secondary` / `muted` | `#1a232d` | superfícies discretas |
| `accent` | `#1f2b38` | hover/seleção |
| `border` | `#263241` | divisores |
| `input` | `#55657a` | borda de campo (contraste ≥ 3:1) |
| `foreground` | `#e6edf3` | texto |
| `muted-foreground` | `#8a9aab` | texto secundário |
| `primary` / `ring` | `#46d9c0` | ação principal e foco |
| `destructive` | `#f2706a` | erro e remoção |

Raio base `0.5rem` (`--radius`). Regra: usar o token, não o hex, e não criar cor nova para a mesma decisão.

### Tokens do mascote

A Palmeirinha (`features/mascot`) tem paleta própria `--mascot-*` em `index.css` (pele, focinho, narinas, orelha, olho, pupila, bochecha, camisa, gola, emblema, short, tênis, sombra e os ícones de emoção: coração, gota e brilho). É uma decisão de personagem, separada do tema do app: o verde-folha do corpo tem matiz diferente do teal `primary` e não deve ser usado em outros componentes.

## Componentes base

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
