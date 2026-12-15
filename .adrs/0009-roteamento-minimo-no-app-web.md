# 0009 — Roteamento mínimo no app web (`/` e `/rag`)

- **Status:** aceito
- **Data:** 2026-12-14
- **Spec:** `.specs/0011-rag-knowledge-base.md`
- **Relacionados:** `.adrs/0002-app-web-react-vite-tailwind-shadcn.md` (página única), `.adrs/0008-base-de-conhecimento-rag-pinecone-local.md`

## Contexto

O app era uma página única (ADR 0002), sem roteador nem menu. A spec 0011 pede a tela `/rag` e "um novo link de menu", então o app passa a ter duas telas e precisa de navegação.

## Decisão

1. **Roteador próprio de ~60 linhas** (`src/lib/router.tsx`): `usePathname` (`useSyncExternalStore` sobre `popstate` e um evento interno), `navigate` (`history.pushState`) e `<Link>` (um `<a href>` real que só intercepta o clique simples; Ctrl/Cmd/Shift-clique, botão do meio e `target` mantêm o comportamento do navegador). Rotas: `/` (Agentes), `/rag` (Base de conhecimento) e qualquer outro caminho → "Página não encontrada". Barra final é ignorada (`/rag/`).
2. **Cabeçalho compartilhado** (`components/app-header.tsx`) com a marca, a navegação principal (`<nav aria-label="Principal">`, link da página atual com `aria-current="page"`) e um espaço para as ações de cada página. `App` (`src/app.tsx`) escolhe a página, atualiza `document.title` e leva o foco ao `<main id="conteudo">` ao navegar (não na carga inicial).
3. **Dev server e build:** o Vite já serve o `index.html` para caminhos desconhecidos em dev e `preview`; **hospedagem estática em produção precisa de fallback para `index.html`** (anotado em `.docs/DEVELOPMENT.md`).

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| React Router / TanStack Router | Parâmetros, aninhamento, loaders | Dependência e conceitos novos para duas rotas fixas | Sem necessidade hoje; trocar custa pouco (3 usos de `Link`/`usePathname`) |
| Troca de tela por estado (sem URL) | Zero código de roteamento | Sem deep link, sem botão voltar, sem link no menu | Contraria "nova página em /rag" |
| Hash routing (`#/rag`) | Sem fallback de servidor | URL fora do pedido (`/rag`) | O pedido é o caminho `/rag` |

## Consequências

- Positivas: deep link e botão voltar funcionam; sem dependência nova; testável em jsdom.
- Negativas: sem parâmetros de rota nem rotas aninhadas; se o app crescer (ex.: `/agents/:id`), adotar uma biblioteca e superar este ADR.
- Impacto: `main.tsx` renderiza `<App />` em vez de `<AgentsPage />`; `AgentsPage` usa `AppHeader` (visual do cabeçalho preservado). Os 170 testes anteriores do app continuam passando sem alteração.
