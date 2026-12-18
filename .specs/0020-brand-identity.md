# 0020 — Identidade visual e tema escuro do Octopus

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída
- **Slug:** brand-identity
- **Data:** 2026-12-17
- **Atualizado em:** 2026-12-17
- **Owner:** a definir (produto/design Octopus)
- **Relacionados:** opções de símbolo para aprovação: https://claude.ai/artifact/9dVfx18zZpnYXA8dx1s8wQ, `.docs/DESIGN.md` (§2 direção visual, §4 pendência "marca/logo"), `.docs/DESIGN_SYSTEM.md`, `.adrs/0002-app-web-react-vite-tailwind-shadcn.md`, `.specs/0006-app-mascot.md` (a mascote não é marca), `.specs/0018-agents-3d-visualization.md` (cena 3D "inspirada no Octopus" deve usar esta identidade), `apps/app/src/index.css`, `apps/app/index.html`, `apps/app/public/favicon.svg`, `apps/app/src/components/app-header.tsx`, `apps/app/src/features/auth/components/auth-page.tsx`

## 1. Escopo

### Dentro do escopo

- **Marca do Octopus**: símbolo original (polvo estilizado), logotipo (palavra "Octopus") e as composições (lockups) horizontal e só-símbolo, em SVG, com versões colorida e monocromática.
- **Favicon** e ícone do app derivados do símbolo, legíveis a 16 px e 32 px.
- **Nova paleta do tema escuro**: substitui a paleta atual (acento teal `#46D9C0` e neutros azul-ardósia) por uma paleta de marca, expressa como os mesmos tokens semânticos do `index.css` (`background`, `foreground`, `card`, `primary`, `ring`, `destructive`, `border`, `input` e os outros).
- **Tokens semânticos de status** que faltam hoje (`warning` e `success`), para eliminar cores cruas do Tailwind no app (hoje `amber-*` em `allowed-tools-field.tsx`).
- **Tipografia de marca**: fonte display **Sora** (via `@fontsource`) para logotipo e títulos, mantendo IBM Plex Sans/Mono para texto e dado literal, e a escala tipográfica.
- **Remoção do `index.html` da raiz do repositório** (página "Academia de Preguiçosos", sem relação com o produto): feita em 2026-12-17, a pedido do owner.
- **Registro da identidade na spec 0018** (visualização 3D), para a cena usar os tokens e o símbolo daqui.
- **Cabeçalho padronizado** (pedido do owner na implementação, 2026-12-17): `AppHeader` em **todas** as páginas, inclusive `/chat` (que deixa o "Voltar" da spec 0019), e navegação pelo menu que não rola a página para baixo do cabeçalho (antes, ir para RAG descia 61 px por causa do foco no `main`).
- **Aplicação no app (`apps/app`)**: cabeçalho (`AppHeader`, presente em Agentes, Chat, RAG, Conta e 404), tela de login/cadastro (`auth-page`), página 404, `<meta name="theme-color">`, favicon e título, por meio de **um componente único de marca** que substitui os dois SVGs duplicados de hoje.
- **Guia de marca** em `.docs/BRAND.md` (conceito, construção do símbolo, área de proteção, tamanhos mínimos, usos proibidos, paleta e tipografia) e atualização de `DESIGN.md` e `DESIGN_SYSTEM.md`.

### Fora do escopo

- **Tema claro** e alternância de tema: o app continua dark-only (decisão do owner em 2026-12-17).
- **Site público/landing page**, materiais de marketing, redes sociais e apresentações.
- **Mascote Palmeirinha** (spec 0006): continua como está, com tokens `--mascot-*` próprios, e não vira marca.
- **Redesenho de layout**, fluxo ou componentes das telas: só cores, marca e tipografia mudam. Nenhum componente muda de estrutura ou comportamento.
- **Cena 3D** (spec 0018): ela só passa a consumir os tokens desta spec, e a implementação dela fica naquela spec.
- Qualquer mudança em `apps/api`, e-mails transacionais ou documentação externa.
- Registro de marca (INPI), pesquisa jurídica de anterioridade e domínio: não se aplicam, porque o projeto é de estudo (Q3).

## 2. Contexto

O produto já se chama **Octopus** (renomeado no commit `0882f75`), mas não tem identidade:

- A "marca" atual é um SVG genérico de dois círculos concêntricos com a palavra "Octopus" em texto. Ele está **duplicado** em `app-header.tsx` e em `auth-page.tsx` e repetido em `public/favicon.svg`. Nada remete a polvo.
- A paleta (`index.css`, `DESIGN_SYSTEM.md`) foi escolhida como "dark-first técnico" (spec 0002, ADR 0002), sem intenção de marca. `DESIGN.md` §4 registra "eventual marca/logo" como pendência.
- A spec 0018 já pede uma cena 3D "com identidade visual inspirada no Octopus (metáfora do polvo)" e esbarra na falta de uma referência.
- A metáfora do nome é forte e coerente com o produto: **um cérebro central coordenando vários braços** é o que a plataforma faz com agentes (execução, tools, cadeias de agentes, MCP).

Sem uma identidade definida, cada tela nova (3D, chat, conta) inventa a própria referência visual e a dívida de consistência cresce.

### Identidade definida (owner, 2026-12-17)

**Conceito: "Núcleo e braços".** O Octopus é um núcleo que pensa e coordena braços que agem. Cada braço termina num **nó**: um agente, uma tool, uma execução. O símbolo junta duas leituras, polvo e grafo de orquestração, e por isso fica longe dos polvos "fofos" de outras marcas.

**Símbolo:** **opção A, "Núcleo e braços"**, escolhida pelo owner em 2026-12-17 entre quatro opções (página de opções em Relacionados; Q5).

**Construção (grade 24 × 24):**

- **Cabeça:** cúpula arredondada (semicírculo de raio 7 sobre um retângulo curto de cantos arredondados), centrada no alto da grade e preenchida.
- **Olho/núcleo:** um círculo vazado (raio 1,75) no centro da cúpula, recortado do preenchimento. É o "cérebro" que coordena.
- **Braços:** **5 braços visíveis**, em traço de espessura 2 com pontas arredondadas, saindo da base da cúpula em leque simétrico (central reto para baixo; dois intermediários a ±30° com curva suave para fora; dois externos a ±60° com curva para cima na ponta).
- **Nós:** cada braço termina num círculo cheio de raio 1,5. São os agentes.
- **Monocromático por padrão:** tudo em uma cor. Na versão colorida, cabeça e braços usam `primary` e os nós usam `foreground`, para os nós "acenderem".
- **Leitura a 16 px:** a cúpula, o olho e 5 pontos têm de ser distinguíveis. Se não forem, no favicon os braços externos podem ser omitidos (3 braços), mas o desenho mestre continua com 5.

**Logotipo:** "Octopus" em **Sora SemiBold (600)**, caixa alta só no "O", com tracking −1%. No lockup horizontal, o símbolo tem a altura das maiúsculas × 1,4 e fica separado da palavra por 0,5 × altura do símbolo.

**Paleta "Fundo do mar" (contraste já calculado, ver R6):**

| Token | Valor | Nome | Uso |
| --- | --- | --- | --- |
| `background` | `#0A0D16` | Abismo | fundo da página, `theme-color` |
| `card` / `popover` | `#111522` | Fossa | superfícies |
| `secondary` / `muted` | `#181D2D` | Corrente | superfícies discretas |
| `accent` | `#20263A` | Maré | hover/seleção |
| `border` | `#272E44` | Rocha | divisores |
| `input` | `#5D6687` | Areia molhada | borda de campo (3,43:1 no fundo, 3,22:1 no card) |
| `foreground` | `#E8EAF4` | Espuma | texto (16,18:1 no fundo) |
| `muted-foreground` | `#959CB8` | Névoa | texto secundário (7,14:1 no fundo, 6,69:1 no card) |
| `primary` / `ring` | `#9B8CFF` | Tinta bioluminescente | ação principal, foco, símbolo (7,01:1 no fundo; matiz 248°) |
| `primary-foreground` | `#140C38` | — | texto sobre `primary` (6,66:1) |
| `destructive` | `#F2706A` | Coral | erro e remoção (matiz 3°, 115° de distância do `primary`) |
| `destructive-foreground` | `#2A0A08` | — | texto sobre `destructive` (6,37:1) |
| `warning` | `#F0B54A` | Âmbar | aviso (novo) |
| `warning-foreground` | `#2B1D04` | — | texto sobre `warning` (8,92:1) |
| `success` | `#4FD18B` | Alga | sucesso (novo; matiz 148°, distinto do verde da mascote em 96°) |
| `success-foreground` | `#062413` | — | texto sobre `success` (8,53:1) |

**Tipografia:** Sora (logotipo e títulos de página e de seção, pesos 600/700), IBM Plex Sans (texto e interface, 400/500/600) e IBM Plex Mono (dado literal, 400/500).

**Voz da marca (para microcopy e `BRAND.md`):** técnica, calma e direta. É um operador falando com outro, sem trocadilho de mar no texto da interface. A metáfora fica no visual.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador que usa o app (login, Agentes, RAG, Minha conta) e quem cria telas novas no `apps/app`. |
| Decisão ou ação que muda | Quem cria UI passa a ter uma referência única: logo, paleta e tipografia em tokens e um guia (`BRAND.md`), em vez de escolher cores e ícones caso a caso. O operador reconhece o produto (aba do navegador, login, cabeçalho). |
| Resultado esperado       | O Octopus tem símbolo, logotipo, favicon, paleta escura e tipografia próprios, aplicados de forma consistente em todas as telas do app e documentados. |
| Métrica de sucesso       | (1) 0 SVGs de marca duplicados (um componente só); (2) 0 cores cruas (hex ou paleta Tailwind) nos `.tsx` de produto fora dos tokens; (3) 100% dos pares texto/fundo dos tokens com contraste WCAG 2.2 AA; (4) aprovação do owner na revisão visual do logo e do tema. |

## 4. Requisitos

| ID  | Requisito | Prioridade | Critério de aceite |
| --- | --------- | ---------- | ------------------ |
| R1  | **Símbolo.** O polvo escolhido pelo owner entre as opções A–D (Q5), desenhado conforme a construção registrada em §2, original, geométrico e simples. Funciona em uma cor só, sem gradiente obrigatório, e é legível a 16 px. É desenhado em SVG com `viewBox` quadrado, sem texto embutido, sem imagem raster e sem fonte externa. Não pode imitar marca existente (ex.: o polvo do GitHub, Octocat, ou o de outros produtos). | Must | Given o SVG do símbolo, When é renderizado a 16, 32 e 64 px sobre `background`, Then a silhueta de polvo é reconhecível nas três escalas (revisão manual do owner com capturas); Given o arquivo, Then não contém `<text>`, `<image>` nem referência externa; Given o SVG final, Then corresponde à opção registrada em Q5. |
| R2  | **Logotipo e lockups.** Palavra "Octopus" em Sora SemiBold (R8; proporções em §2), mais dois lockups: **horizontal** (símbolo + palavra) e **só símbolo**. Cada um tem versão colorida (tokens de marca) e monocromática (`currentColor`). Nos **arquivos de ativo** (R14) a palavra vai em contornos (`<path>`), para não depender da fonte instalada. No **componente do app** (R3) a palavra é texto real em Sora, para ser lida, traduzida (não) e selecionável. | Must | Given o guia `BRAND.md`, Then há as quatro variações (2 lockups × 2 cores) com exemplo renderizado; Given os SVGs de lockup em ativos, Then não contêm `<text>`; Given a versão monocromática, When o `color` do pai muda, Then o logo acompanha. |
| R3  | **Componente único de marca.** Um só componente de marca no app, usado pelo cabeçalho, pela tela de login/cadastro e pela página 404, com variante de lockup e tamanho. Ele substitui os SVGs inline de `app-header.tsx` e `auth-page.tsx`. O símbolo é decorativo (`aria-hidden="true"`) quando acompanha a palavra. Quando aparece sozinho, tem nome acessível "Octopus". A palavra tem `translate="no"`. | Must | Given o código de `apps/app/src`, When se busca o SVG antigo (círculos `r="5"`/`r="10"`), Then não há ocorrência; Given o cabeçalho, o login e a 404, Then os três usam o mesmo componente; Given um leitor de tela, Then a marca é anunciada uma vez como "Octopus". |
| R4  | **Favicon e ícones.** `public/favicon.svg` passa a ser o símbolo sobre fundo da marca, legível a 16 px. `<meta name="theme-color">` acompanha o novo `background`. | Must | Given o app aberto, Then a aba mostra o novo favicon; Given `index.html`, Then `theme-color` é igual ao token `background`. |
| R5  | **Paleta escura de marca.** Novos valores para todos os tokens semânticos de `:root` em `index.css` (mantidos os mesmos nomes, para nenhum componente mudar). Regras: **um acento de ação** (`primary` = `ring`) com matiz claramente distinto de `destructive` (diferença de matiz ≥ 60°) e do verde da mascote (`--mascot-*`); neutros com leve tinta da marca (não cinza puro). Os tokens `--mascot-*` não mudam. | Must | Given `index.css`, Then todos os tokens de `:root` (exceto `--mascot-*` e `--radius`) têm os valores da tabela "Paleta Fundo do mar" de §2 (replicada em `BRAND.md`); Given o diff dos componentes, Then nenhum nome de classe utilitária de cor mudou por causa da troca de paleta; Given `primary` e `destructive`, Then a diferença de matiz HSL é ≥ 60°. |
| R6  | **Contraste.** Todos os pares de uso seguem WCAG 2.2 AA. Texto ≥ **4,5:1**: `foreground`/`background`, `foreground`/`card`, `muted-foreground`/`background`, `muted-foreground`/`card` e cada `*-foreground` sobre seu fundo (`primary`, `destructive`, `warning`, `success`, `secondary`, `accent`). Componentes de interface ≥ **3:1**: `primary`, `ring` e `input` contra `background` e `card`. (`border` é divisor decorativo e não entra na regra.) | Must | Given um teste automatizado que lê os tokens de `index.css` e calcula a razão de contraste, Then todos os pares listados passam nos limites (o teste roda no `bun run test` do app); Given um par abaixo do limite, Then o teste falha nomeando o par. |
| R7  | **Tokens de status.** Novos tokens `warning`/`warning-foreground` e `success`/`success-foreground`, expostos em `@theme inline`, e substituição das cores cruas `amber-*` de `allowed-tools-field.tsx` por `warning`. O estado continua nunca só por cor (ponto ou ícone + texto). | Must | Given `apps/app/src` sem arquivos `.spec.`, When se busca `(text|bg|border|fill|stroke|ring)-(slate|gray|zinc|red|orange|amber|yellow|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|pink|rose)-\d+` e por hex literal (`#[0-9a-fA-F]{3,8}`) em `.tsx`, Then não há ocorrência (o componente de marca também usa só tokens ou `currentColor`); Given os novos tokens, Then passam no teste de contraste de R6. |
| R8  | **Tipografia de marca.** Sora (via `@fontsource/sora`, só os pesos 600 e 700, servida pelo bundle, sem CDN) no logotipo e nos títulos de página e de seção, exposta como `--font-display` em `@theme inline`. IBM Plex Sans continua no texto e IBM Plex Mono no dado literal. `BRAND.md` traz a escala (tamanho, peso, fonte e uso para título de página, título de seção, corpo, legenda e dado mono). | Must | Given o `package.json` do app, Then a única fonte nova é `@fontsource/sora`; Given o cabeçalho e os títulos (`h1`/`h2`) das páginas, Then usam a fonte display; Given o corpo e os campos, Then continuam em Plex Sans; Given `BRAND.md`, Then a escala existe. |
| R9  | **Guia de marca.** `.docs/BRAND.md` com: conceito e metáfora; construção do símbolo; área de proteção (margem mínima em unidades do símbolo); tamanho mínimo (símbolo ≥ 16 px; lockup horizontal ≥ 96 px de largura); usos proibidos (distorcer, rotacionar, trocar cores fora da paleta, aplicar sombra/brilho, usar sobre fundo sem contraste); paleta com hex, nome, token e uso; tipografia (R8); relação com a mascote (não é marca). Os arquivos-fonte SVG ficam versionados no repositório. | Must | Given `.docs/BRAND.md`, Then todas as seções listadas existem e citam os caminhos dos SVGs; Given o `.docs/AGENTS.md`/índice de docs, Then `BRAND.md` está listado. |
| R10 | **Atualização dos docs.** (Só em `.docs/`; specs, planos e ADRs antigos são histórico e não mudam.) `DESIGN.md` §2 troca "um acento só: teal `#46D9C0`" pela nova direção, aponta para `BRAND.md` e remove "marca/logo" das pendências (§4). `DESIGN_SYSTEM.md` traz a nova tabela de tokens (incluindo `warning`/`success`) e o componente de marca. | Must | Given `.docs/`, Then nenhum arquivo cita `#46D9C0` nem `#0c1117` como valor vigente; Given `DESIGN.md` §4, Then "marca/logo" não está mais pendente. |
| R11 | **Sem regressão.** Lint, tipos, build e testes do app passam. Os testes que conferem título do documento (`… · Octopus`) continuam válidos. Nenhuma tela muda de layout nem de comportamento. | Must | Given `bun run lint`, `bun run check-types`, `bun run build` e `bun run test` no workspace `apps/app`, Then todos passam; Given capturas antes/depois de Login, Agentes, Chat, RAG, Conta e 404 em desktop e 375 px, Then só cores, marca e fonte dos títulos diferem (quebras de linha dos títulos podem mudar), sem overflow horizontal nem texto cortado. |
| R12 | **Ícones para instalação.** `apple-touch-icon` (180 px) e ícones PNG 192/512 gerados a partir do símbolo. | Could | Given `index.html`, Then há `<link rel="apple-touch-icon">` apontando para um PNG de 180 px derivado do símbolo. |
| R13 | **Estado de carregamento com a marca.** Skeletons e o carregamento do auth-gate usam os tokens novos (sem animação nova). Não há splash screen. | Should | Given o app carregando a sessão, Then o fundo e os skeletons usam `background`/`muted` novos, sem flash da paleta antiga. |
| R14 | **Exportação dos ativos.** Os SVGs de marca (lockups colorido e mono) ficam numa pasta própria e documentada, prontos para reuso pela cena 3D (spec 0018) e pelo README. | Should | Given a pasta de ativos citada em `BRAND.md`, Then contém os quatro SVGs de R2 e o favicon. |
| R16 | **Cabeçalho idêntico em todas as páginas.** Agentes, Chat, RAG, Conta e 404 usam o mesmo `AppHeader`, com os mesmos controles nas mesmas posições: marca, menu e, à direita, só as ações globais (mascote e usuário). Ação de página ("Novo agente") vai para o conteúdo, ao lado do título. `/chat` deixa o "Voltar". Ao navegar pelo menu a página começa no topo e o foco vai ao `main` sem rolar a janela. | Must | Given cada página, Then os links e botões do cabeçalho são os mesmos e na mesma ordem (teste) e na mesma posição em 1280 e 375 px (navegador); Given `/chat`, Then há a navegação "Principal" com Chat em `aria-current="page"`; Given a página Agentes no topo, When clico em RAG no menu, Then `window.scrollY` = 0 e o foco está em `#conteudo`. |
| R15 | Tema claro, alternância de tema, landing page, animação do logo. | Won't | — |

## 5. Fluxos e estados

- **Caminho feliz:**
  1. A pessoa abre o app.
  2. A aba mostra o novo favicon e o título `… · Octopus`.
  3. A tela de login exibe o lockup horizontal sobre o novo fundo.
  4. Depois do login, o cabeçalho mostra o lockup, o menu e as ações na nova paleta.
  5. Botões primários, foco e itens ativos usam o novo `primary`/`ring`.
  6. Avisos usam `warning` e erros usam `destructive`.
- **Vazio:** os estados vazios existentes (lista de agentes, fontes do RAG, chaves) mantêm texto e estrutura e só trocam as cores para os tokens novos.
- **Carregando:** os skeletons e o carregamento da sessão usam os tokens novos, sem flash da paleta antiga (R13). O favicon e o `theme-color` já vêm corretos no HTML inicial.
- **Erro:** os alertas de erro (`Alert` destrutivo, toasts) mantêm o comportamento e usam o novo `destructive`/`destructive-foreground` com contraste AA (R6).
- **Sucesso parcial:** não se aplica. É uma mudança visual sem operação assíncrona própria.
- **Cancelamento/retry:** não se aplica. A reversão é por git: a paleta fica toda em `index.css` e a marca em um componente e numa pasta de ativos.

## 6. Acceptance Criteria

- [ ] Given o owner escolheu uma opção de símbolo (Q5), Then o SVG implementado é o dessa opção.
- [ ] Given o app aberto em desktop e em 375 px, When navego por Login, Agentes, Chat, RAG, Conta e 404, Then o lockup de marca aparece no login, no cabeçalho e na 404, todas as telas usam a nova paleta e não há overflow horizontal.
- [ ] Given a aba do navegador, Then o favicon é o novo símbolo e é reconhecível a 16 px.
- [ ] Given `apps/app/src`, Then não existe mais o SVG de dois círculos e há um único componente de marca.
- [ ] Given o teste de contraste dos tokens, Then todos os pares de R6 e R7 passam.
- [ ] Given uma busca por cores cruas (hex ou paleta Tailwind) nos `.tsx` de produto, Then não há ocorrências.
- [ ] Given `.docs/BRAND.md`, Then ele descreve símbolo, lockups, área de proteção, tamanho mínimo, usos proibidos, paleta e tipografia, com caminho dos SVGs.
- [ ] Given `DESIGN.md` e `DESIGN_SYSTEM.md`, Then refletem a nova paleta e não listam mais "marca/logo" como pendência.
- [ ] Given a mascote Palmeirinha visível, Then continua com a paleta própria e se distingue do novo `primary`.
- [ ] Given lint, tipos, build e testes do app, Then todos passam.
- [ ] Given a revisão visual do owner (capturas do símbolo a 16/32/64 px, dos lockups e das telas), Then está aprovada.

## 7. O que fazer

1. Registrar em §2 e em Q5 a opção de símbolo escolhida pelo owner (A–D, página de opções). Refinar o desenho dela (traço, ângulos, legibilidade a 16 px) sem mudar o conceito, e mostrar de novo a 16/32/64 px antes de aplicar nas telas.
2. Finalizar logotipo, lockups (cor e mono) e favicon. Versionar os SVGs numa pasta de ativos.
3. Trocar os valores dos tokens em `index.css`, adicionar `warning`/`success` e criar o teste automatizado de contraste.
4. Criar o componente único de marca e aplicá-lo no cabeçalho, no login e na 404. Remover os SVGs inline antigos.
5. Trocar as cores cruas (`amber-*`) pelos tokens. Atualizar `theme-color` e o favicon em `index.html`.
6. Escrever `.docs/BRAND.md` e atualizar `DESIGN.md`, `DESIGN_SYSTEM.md` e o índice de docs.
7. Rodar lint, tipos, build e testes. Gerar capturas antes/depois (desktop e 375 px) para a revisão do owner.

## 8. O que não fazer

- Não renomear tokens nem classes utilitárias: a troca é de **valores**, para não mexer em componentes.
- Não criar tema claro, alternância de tema nem `prefers-color-scheme: light`.
- Não usar gradiente, brilho ou sombra como parte obrigatória do logo. O logo precisa funcionar em uma cor.
- Não usar imagem raster como fonte do logo. Não carregar fonte por CDN (Google Fonts). Não adicionar outra dependência além de `@fontsource/sora`.
- Não copiar nem aproximar marcas existentes de polvo (Octocat/GitHub, Octopus Deploy, Octopus Energy e outras): o símbolo deve ser original (ver risco).
- Não alterar a mascote, os tokens `--mascot-*` nem o comportamento dela.
- Não alterar a API.
- Não adicionar animação nova (o princípio "movimento só como resposta a uma ação" continua).

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Risco       | Semelhança com marcas existentes de polvo (Octocat/GitHub, Octopus Deploy, Octopus Energy), já que o nome "Octopus" é usado por outras empresas. | Símbolo geométrico próprio, revisado pelo owner contra as referências conhecidas. O registro e a pesquisa jurídica ficam fora do escopo e entram como pergunta (Q3). |
| Risco       | A nova paleta não ter contraste AA em algum par, especialmente `muted-foreground` sobre `card` e o texto sobre o `primary`. | Teste automatizado de contraste (R6) como gate. Ajustar a luminosidade antes de aprovar. |
| Risco       | Confusão de matiz entre `primary` e `destructive` ou o verde da mascote. | Regra de ≥ 60° de matiz (R5) e verificação visual com a mascote visível. |
| Risco       | Símbolo detalhado demais para 16 px (oito braços viram ruído). | Exigir teste a 16 px (R1). Aceitar braços sugeridos (ex.: 3–5 visíveis) em vez de oito literais. |
| Dependência | Aprovação visual do owner (conceito, paleta e telas finais). | Etapa explícita no §7 (passo 1 e passo 7). Sem aprovação, a spec não fecha. |
| Dependência | Spec 0018 (3D) em andamento pode fixar cores próprias. | A 0018 consome os tokens e os ativos desta spec. Combinar a ordem: esta spec antes, ou a 0018 ajustada depois. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:** `bun run lint`, `bun run check-types`, `bun run build` e `bun run test` no workspace `apps/app` (incluindo o teste de contraste); busca por cores cruas nos `.tsx`; revisão manual com o app rodando (`bun run dev`).
- **Evidência esperada:** todos os comandos passam; o teste de contraste lista os pares e passa; capturas antes/depois de Login, Agentes, Chat, RAG, Conta e 404 em desktop e 375 px; capturas do símbolo a 16/32/64 px; `BRAND.md` publicado.
- **Comportamento observável:** o Octopus tem logo de polvo no login, no cabeçalho e no favicon, paleta escura nova e consistente, e nenhuma tela mudou de estrutura nem de comportamento.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| **P1 (premissa).** Escopo = app `apps/app`, só tema escuro, paleta pode ser trocada (owner, 2026-12-17). | Define o escopo da spec. | Não (decidido) | Owner |
| **P2 (decidido).** Identidade "Núcleo e braços", paleta "Fundo do mar" e tipografia de §2, criadas pelo Claude a pedido do owner (2026-12-17). Contraste dos pares calculado e dentro de AA. | Define todo o visual. | Não | Owner |
| **Q1 (decidido).** Fonte display própria: sim, Sora (`@fontsource/sora`). | R8. | Não | Owner |
| **Q2 (decidido).** O `index.html` da raiz foi removido (`git rm`, 2026-12-17). | Higiene do repositório. | Não | Owner |
| **Q3 (decidido).** Sem registro de marca nem pesquisa de anterioridade: o Octopus é um projeto de estudo, sem uso público ou comercial (owner, 2026-12-17). Se isso mudar, reabrir esta questão antes de qualquer uso público. | Nenhum para uso de estudo. | Não | Owner |
| **Q5 (decidido).** Símbolo: **opção A, "Núcleo e braços"** (owner, 2026-12-17). Descartadas: B Rede radial, C Monograma O, D Tinta amigável. | Define R1, R2, R4, R14 e o desenho que a spec 0018 usa. | Não | Owner |
| **Q4 (decidido).** A spec 0018 usa esta identidade: registrada lá (§11 e R4). Ordem: 0020 antes da parte visual da 0018. | Evita retrabalho de cores na cena 3D. | Não | Owner |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-17 | Criação da spec. | Pedido do owner: criar tema e identidade para o Octopus (app, só escuro, paleta livre). |
| 2026-12-17 | Identidade definida em §2 (símbolo, logotipo, paleta com contraste calculado, Sora como display); Q1, Q2 e Q4 fechadas; `index.html` da raiz removido; status para "pronta". | Respostas do owner: fonte display sim, remover o index, "cria pra mim", anotar na 0018. |
| 2026-12-17 | refine-spec: símbolo passa a depender da escolha do owner entre 4 opções (Q5, bloqueante; status volta a rascunho); comando `check-types` corrigido (não existe `typecheck`); tela Chat incluída nas verificações; `warning`/`success` nos pares de contraste; palavra em contornos nos ativos e texto real no app; R10 restrito a `.docs/`. | Owner pediu opções de logo; auditoria encontrou script inexistente, tela nova (spec 0019) e ambiguidades. |
| 2026-12-17 | Q5 fechada: símbolo = opção A "Núcleo e braços"; status volta para "pronta". | Escolha do owner na página de opções. |
| 2026-12-17 | Q3 fechada: sem registro de marca (projeto de estudo). Nenhuma pergunta aberta. | Resposta do owner. |
| 2026-12-17 | Entrega (`implement-me`): R1–R11, R13, R14 e R16 implementados (R12 Could fora; R15 Won't). R16 adicionado na implementação a pedido do owner: cabeçalho idêntico em todas as páginas (Chat ganhou o cabeçalho, "Novo agente" foi para o conteúdo) e correção da rolagem ao navegar (RAG descia 61 px). ADR 0021. | Pedido do owner durante a implementação. |
