# Marca

> **Público:** quem cria UI, ativos ou telas novas do Octopus (inclusive a cena 3D da spec 0018).
> **Origem:** spec 0020 (`.specs/0020-brand-identity.md`). Tokens aplicados em `apps/app/src/index.css`; componentes em `DESIGN_SYSTEM.md`.
> **Uso:** projeto de estudo, sem registro de marca.

## 1. Conceito: "Núcleo e braços"

O Octopus é um núcleo que pensa e coordena braços que agem. Cada braço termina num **nó**: um agente, uma tool, uma execução. O símbolo junta duas leituras, polvo e grafo de orquestração. Ele é original e não imita outras marcas de polvo (Octocat/GitHub, Octopus Deploy, Octopus Energy).

**Voz:** técnica, calma e direta, de operador para operador. A metáfora do mar fica no visual; o texto da interface não faz trocadilho de mar.

## 2. Símbolo

Construção numa grade de 24 × 24 (fonte única: `apps/app/src/components/brand/octopus-symbol.tsx`):

| Parte | Construção |
| --- | --- |
| Cabeça | Cúpula: semicírculo de raio 7 (centro 12, 11,5) sobre uma base de 2 unidades com cantos arredondados, preenchida. |
| Núcleo | Círculo vazado de raio 1,75 em (12, 9,5), recortado da cabeça (`fill-rule="evenodd"`). |
| Braços | 5 traços de espessura 2, pontas arredondadas, saindo da base em leque simétrico: central reto, dois intermediários curvando para fora e dois externos curvando para cima. |
| Nós | Círculos cheios de raio 1,5 (1,4 nos externos) na ponta de cada braço. |

- **Cores:** na versão colorida, cabeça e braços em `primary` (`#9B8CFF`) e nós em `foreground` (`#E8EAF4`). Na versão mono, tudo em `currentColor`.
- **Área de proteção:** margem livre mínima de **4 unidades da grade** (1/6 do lado) em volta do símbolo; no lockup, a margem é a altura de um nó × 2.
- **Tamanho mínimo:** símbolo ≥ **16 px** (favicon); lockup horizontal ≥ **96 px** de largura.

## 3. Logotipo e lockups

- **Palavra:** "Octopus" em **Sora SemiBold (600)**, só o "O" maiúsculo, tracking −1%.
- **Lockup horizontal:** símbolo com altura ≈ altura das maiúsculas × 1,4, alinhado ao centro das maiúsculas, e espaço de metade do símbolo até a palavra. No app, o componente `BrandLogo` usa `size-6` + `text-base` + `gap-1.5`, ajustado para o cabeçalho caber em 375 px.
- **Só símbolo:** favicon, avatar, espaços pequenos.

| Arquivo | Conteúdo |
| --- | --- |
| `apps/app/public/brand/octopus-symbol.svg` | Símbolo colorido |
| `apps/app/public/brand/octopus-symbol-mono.svg` | Símbolo em `currentColor` (preto quando usado como `<img>`) |
| `apps/app/public/brand/octopus-lockup.svg` | Lockup horizontal colorido (palavra em contornos, sem depender da fonte) |
| `apps/app/public/brand/octopus-lockup-mono.svg` | Lockup horizontal em `currentColor` |
| `apps/app/public/favicon.svg` | Símbolo colorido sobre o fundo `#0A0D16`, cantos de 7/32 |

No app a palavra é **texto real** (`translate="no"`), não imagem. O símbolo junto da palavra é decorativo (`aria-hidden`); sozinho tem `role="img"` e nome "Octopus".

## 4. Usos proibidos

- Distorcer, esticar, rotacionar ou espelhar o símbolo.
- Mudar as cores fora da paleta, ou trocar a cor da cabeça pela dos nós.
- Aplicar sombra, brilho, contorno, gradiente ou animação ao logo.
- Usar sobre fundo sem contraste (o símbolo colorido pede fundo escuro; em fundo claro use a versão mono).
- Recriar a palavra em outra fonte ou com outro tracking.
- Usar a mascote Palmeirinha como logo: ela é decoração (spec 0006), não marca.

## 5. Paleta "Fundo do mar" (tema escuro)

| Token | Valor | Nome | Uso | Contraste |
| --- | --- | --- | --- | --- |
| `background` | `#0A0D16` | Abismo | fundo da página, `theme-color` | — |
| `card` / `popover` | `#111522` | Fossa | superfícies | — |
| `secondary` / `muted` | `#181D2D` | Corrente | superfícies discretas | — |
| `accent` | `#20263A` | Maré | hover e seleção | — |
| `border` | `#272E44` | Rocha | divisores (decorativo) | — |
| `input` | `#5D6687` | Areia molhada | borda de campo | 3,43:1 no fundo |
| `foreground` | `#E8EAF4` | Espuma | texto | 16,18:1 no fundo |
| `muted-foreground` | `#959CB8` | Névoa | texto secundário | 7,14:1 no fundo, 6,69:1 no card |
| `primary` / `ring` | `#9B8CFF` | Tinta bioluminescente | ação principal, foco, símbolo | 7,01:1 no fundo |
| `primary-foreground` | `#140C38` | — | texto sobre `primary` | 6,66:1 |
| `destructive` | `#F2706A` | Coral | erro e remoção | matiz a 115° do `primary` |
| `destructive-foreground` | `#2A0A08` | — | texto sobre `destructive` | 6,37:1 |
| `warning` | `#F0B54A` | Âmbar | aviso | — |
| `warning-foreground` | `#2B1D04` | — | texto sobre `warning` | 8,92:1 |
| `success` | `#4FD18B` | Alga | sucesso | — |
| `success-foreground` | `#062413` | — | texto sobre `success` | 8,53:1 |

Regras: **um acento de ação** (`primary`); estado nunca só por cor; cor sempre pelo token, nunca por hex ou paleta crua do Tailwind. O teste `apps/app/src/theme.spec.ts` confere os valores, o contraste (texto ≥ 4,5:1, componentes ≥ 3:1) e a distância de matiz entre `primary` e `destructive`. A mascote tem tokens próprios (`--mascot-*`), fora desta paleta.

## 6. Tipografia

| Nível | Fonte | Tamanho / peso | Uso |
| --- | --- | --- | --- |
| Título de página | Sora (`font-display`) | `text-3xl` / 600 | `h1` das páginas |
| Título de seção | Sora (`font-display`) | `text-xl`–`text-lg` / 600 | `h2` de seção e estado vazio |
| Logotipo | Sora | `text-base` (cabeçalho) / 600 | `BrandLogo` |
| Corpo e interface | IBM Plex Sans | `text-sm`–`text-base` / 400–600 | texto, rótulos, botões |
| Legenda | IBM Plex Sans | `text-xs` / 400–500 | dicas e metadados |
| Dado literal | IBM Plex Mono | `text-[0.8125rem]` / 400 | modelo, id, endpoint, cron |

Fontes servidas pelo bundle via `@fontsource` (sem CDN): Sora 600/700, IBM Plex Sans 400/500/600 e IBM Plex Mono 400. Conteúdo do modelo renderizado em Markdown não usa a fonte display.
