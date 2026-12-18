# 0021 — Identidade visual: marca em componente único, tokens semânticos e Sora como fonte display

- **Status:** aceito
- **Data:** 2026-12-17

## Contexto

O Octopus não tinha marca: dois círculos genéricos duplicados no cabeçalho e no login, e uma paleta teal/ardósia sem intenção de marca (ADR 0002). A spec 0020 define a identidade "Núcleo e braços", a paleta "Fundo do mar" e uma fonte display para títulos e logotipo. Era preciso decidir onde a marca vive no código, como trocar a paleta sem mexer em componentes e de onde vem a fonte nova.

## Decisão

A marca é desenhada só pelo componente `BrandLogo`/`OctopusSymbol` (`apps/app/src/components/brand`, SVG inline em `currentColor` + tokens). A paleta muda apenas os **valores** dos tokens semânticos de `index.css` (mais `warning` e `success`), com um teste de contraste como gate. A fonte display é a **Sora** servida pelo bundle via `@fontsource/sora` (pesos 600 e 700), exposta como `font-display`.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| Logo como `<img src="/brand/...svg">` | Um arquivo só | Não herda tokens nem `currentColor`; palavra vira imagem (sem tradução/leitura) | O componente inline segue o tema e mantém a palavra como texto real |
| Renomear tokens para nomes de marca (`--ink`, `--abyss`) | Vocabulário da marca no código | Mexe em todos os componentes shadcn | Trocar valores mantém os componentes intactos |
| Manter IBM Plex Sans no logotipo | Zero dependência | Pouca personalidade de marca | O owner pediu fonte display própria (spec 0020, Q1) |
| Sora via Google Fonts (CDN) | Sem pacote | Requisição externa, privacidade, falha offline | O app já usa `@fontsource` para as fontes |

## Consequências

- Positivas: marca em um lugar só; troca de paleta testável (`src/theme.spec.ts`); nenhuma cor crua nos `.tsx`; ativos SVG prontos para a cena 3D (spec 0018).
- Negativas: mais ~40 kB de fonte (dois pesos da Sora); a geometria do símbolo existe no componente e nos SVGs de `public/brand/`, que precisam ser atualizados juntos.
- Impacto em código, operação e time: telas novas usam os tokens e `font-display` nos títulos; o logo só por `BrandLogo`; regras em `.docs/BRAND.md`.
