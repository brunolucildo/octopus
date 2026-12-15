# 0002 — App web com React, Vite, Tailwind e shadcn/ui

- **Status:** aceito
- **Data:** 2026-12-09

## Contexto

A spec `0002-agents-web-app` pede um cliente web para o CRUD de agentes da API (porta 3002), com tema escuro como padrão, UI em pt-BR e acessibilidade. O repositório não tinha front-end, e a documentação deixava em aberto roteamento, dados remotos, biblioteca de componentes e direção visual.

## Decisão

Criar `apps/app` com:

- **Build e UI:** Vite 8 + React 19 + TypeScript, Tailwind CSS v4 (tokens em `@theme inline`) e shadcn/ui (estilo `new-york`, pacote unificado `radix-ui`). Os componentes shadcn ficam copiados em `src/components/ui` e podem ser alterados.
- **Dados remotos:** TanStack Query v5 (cache, loading/erro, mutations). A resposta da API é validada com Zod na fronteira (`lib/api-client.ts`).
- **Sem roteador:** é uma página única; detalhe e formulário abrem em `Sheet`, remoção em `AlertDialog`. Um roteador entra quando houver uma segunda tela.
- **Configuração:** `VITE_API_URL` (default `http://localhost:3002`). Só variáveis `VITE_*` chegam ao bundle e são públicas.
- **Direção visual:** dark-first, base azul-ardósia, **um único acento teal** (`#46D9C0`), IBM Plex Sans para texto e IBM Plex Mono só para dado literal (modelo, endpoint, cron, id). Lista em linhas, não em cartões; status como ponto + texto (nunca só cor). Tokens em `src/index.css`, detalhados em `.docs/DESIGN_SYSTEM.md`.
- **Testes:** Vitest 5 + Testing Library + jsdom. A página é testada de ponta a ponta com um `fetch` falso que se comporta como a API.
- **CORS na API:** `app.enableCors({ origin })`, com origens em `CORS_ORIGINS` (lista separada por vírgula; default `http://localhost:5173`). Sem isso o browser bloqueia o app (origens diferentes).

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| Next.js | SSR, roteamento pronto | Servidor extra e mais complexidade para uma SPA privada, sem SEO | A spec pede React + Vite |
| TanStack Router / React Router já agora | Deep link para detalhe/edição | Peso e conceitos sem segunda rota; decisão adiável | Página única no primeiro corte (premissa A) |
| Estado manual com `useEffect` + `fetch` | Zero dependência | Reimplementa cache, retry, invalidação e estados de erro | TanStack Query resolve com menos código |
| Proxy do Vite em vez de CORS | Não toca na API | Só funciona no dev; produção precisaria de proxy reverso | CORS configurável cobre dev e produção |
| Biblioteca pronta (MUI, Mantine) | Muitos componentes | Visual genérico, difícil de ajustar, mais peso | shadcn/ui dá código próprio e acessibilidade do Radix |

## Consequências

- Positivas: app pequeno, tipado, acessível e testado; componentes de UI sob controle do projeto; contrato validado em runtime.
- Negativas: o default de modelo (`gpt-4.1-mini`) e as regras de validação existem no front e na API (duplicação); URL não reflete o agente aberto (sem deep link); bundle de ~506 kB com aviso do Vite; sem autenticação.
- Impacto em código/operação: novo workspace `apps/app` (porta 5173); `CORS_ORIGINS` na API; o `shadcn` CLI gerou imports errados (`from "cn"`) e pacotes indevidos (`cn`, `next-themes`), corrigidos e removidos; os imports usam `@/lib/utils`.
- Revisitar quando: houver autenticação, mais de uma tela (roteador) ou necessidade de compartilhar contrato (pacote `@repo/contracts`).
