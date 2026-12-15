# 0006 — Mascote porquinho verde no app web

> Spec executável. Use `refine-spec` para auditar e `implement-me` para executar.

- **Status:** implementada (app; lint, tipos, build e 135 testes do app passam; verificada no browser em desktop e 375 px; movimento reduzido só por teste automatizado; commit/push pendentes por não haver repositório git)
- **Slug:** `app-mascot`
- **Data:** 2026-12-09
- **Atualizado em:** 2026-12-09
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0002-agents-web-app.md`, `.adrs/0002-app-web-react-vite-tailwind-shadcn.md`, `.docs/DESIGN.md`, `.docs/DESIGN_SYSTEM.md`, `.plans/0005-agent-status-toggle-plan.md` (o número 0005 já está ocupado por esse plano sem spec; por isso esta spec é a 0006)

## 1. Escopo

### Dentro do escopo

- Um **mascote**: a Palmeirinha, um porquinho **verde**, **humanoide** (anda em pé, com braços e pernas, de camisa, short e tênis), **pequeno** (até 48 px de altura) e **fofinho**, desenhado em SVG inline + CSS, sem imagem binária e sem nova dependência.
- O porquinho **anda pela borda inferior da janela** do app (`apps/app`), vira ao chegar nas bordas e para de vez em quando.
- Os **olhos acompanham o cursor** do mouse enquanto ele se move.
- **Reações** de vez em quando a ações do operador no app: rodar agente (início, concluído, falha), criar agente e remover agente.
- **Perseguir e "pegar" o cursor** quando o mouse fica **mais de 10 segundos parado**: corre até o cursor, pula na direção dele e volta a andar.
- Controle para **ocultar/mostrar** o mascote, com a preferência salva no navegador.
- Respeito a `prefers-reduced-motion` e a dispositivos sem mouse.
- Testes do app e atualização de `DESIGN.md` e `DESIGN_SYSTEM.md`.

### Fora do escopo

- Mascote fora da janela do navegador (desktop do sistema operacional): o navegador não permite.
- Mover o **cursor real** do usuário: "pegar" é só animação do porquinho.
- Som, falas longas, texto ou diálogo (só ícones/emoções curtos), personalização (nome, cor, acessórios), múltiplos mascotes.
- Sincronizar preferência entre dispositivos ou salvá-la na API; qualquer mudança em `apps/api`.
- Ligação com a execução dos agentes de IA (o mascote só reage a eventos da UI).
- Tema claro (o app é dark-only neste corte).
- Logo ou marca do produto (o mascote é decorativo, não é identidade da plataforma).

## 2. Contexto

O app web (`apps/app`, React 19 + Vite + Tailwind v4 + shadcn/ui) é uma página única de CRUD de agentes com execução (RUN), histórico e tools. A direção visual (`DESIGN.md`) é operacional, dark-first e com "um acento só" (teal `#46D9C0`); não há marca nem personalidade. O pedido é dar um toque de carinho ao produto com um mascote que "vive" na tela e reage ao que a pessoa faz.

Pontos de atrito já identificados com a documentação:

- `DESIGN.md` diz "Movimento só como resposta a uma ação" e "Clareza acima de enfeite". O mascote anda sozinho, então esta spec registra uma **exceção explícita e controlada** (decorativo, ocultável, respeita movimento reduzido) e atualiza o `DESIGN.md`.
- `DESIGN_SYSTEM.md` diz "não criar cor nova para a mesma decisão". A paleta do mascote é uma decisão nova (personagem), então ganha tokens próprios, sem reaproveitar nem alterar o teal do app.
- WCAG 2.2 AA (critério 2.2.2, Pausar, parar, ocultar): movimento automático com mais de 5 s ao lado de outro conteúdo precisa de um mecanismo para ocultar. Por isso o controle de ocultar é **Must**.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador que usa o app para criar, rodar e editar agentes. |
| Decisão ou ação que muda | Nenhuma decisão operacional muda. A pessoa ganha uma companhia simpática e um retorno visual leve ao rodar, criar e remover agentes. |
| Resultado esperado       | Um porquinho verde, pequeno e fofo, que anda na base da tela, olha para o cursor, reage a ações do app e tenta pegar o cursor quando o mouse fica parado. |
| Métrica de sucesso       | Qualitativa: o mascote aparece e se comporta como descrito, sem bloquear nenhum clique, foco ou leitura (0 interferências nos fluxos existentes) e pode ser ocultado em 1 ação. |

## 4. Requisitos

| ID  | Requisito | Prioridade | Critério de aceite |
| --- | --------- | ---------- | ------------------ |
| R1  | **Aparência.** Porquinho verde **humanoide** em proporção "chibi" (cabeça grande): anda em duas pernas, tem dois braços, orelhas pequenas, focinho com duas narinas, olhos grandes, camisa verde-escura com um emblema próprio (folha de palmeira, sem escudo nem marca de clube), short claro e tênis claros, com altura de até 48 px (alvo 44 px; 36 px abaixo de 640 px de largura). A paleta usa tokens `--mascot-*` em `index.css`, com matiz de verde distinto do teal `primary` e legível sobre o fundo `#0c1117`. É um desenho original, sem dependência nova. | Must | Given o app aberto em desktop, When a página carrega, Then há um porquinho verde visível na borda inferior com altura ≤ 48 px, desenhado por SVG inline; Given `package.json`, Then nenhuma dependência foi adicionada; Given `index.css`, Then os tokens `--mascot-*` existem; Given capturas em desktop e em 375 px, Then o owner aprova o visual ("fofinho e pequeno") na revisão manual. |
| R2  | **Andar.** O porquinho anda na horizontal, rente à borda inferior da janela, alternando 2 quadros de passo, a ~24 px/s (valor inicial ajustável). Vira ao chegar nas bordas (sem sair da janela) e para a cada 2–6 s aleatórios por 1–3 s em pose parada (piscando a cada 3–6 s). O corpo se inclina levemente para o lado em que anda e as pernas e os braços balançam em fases opostas. A fonte de aleatoriedade e o relógio são injetáveis para os testes serem determinísticos. | Must | Given o app aberto e o mouse fora da janela, When passam 30 s (relógio simulado), Then a posição horizontal do porquinho variou, ficou sempre dentro de `[0, largura da janela − largura do mascote]`, houve ao menos uma virada e ao menos uma parada. |
| R3  | **Olhar o cursor.** Enquanto há posição do cursor conhecida, as pupilas se deslocam na direção do cursor, limitadas ao interior dos olhos; a posição acompanha o movimento do mouse. A posição do cursor só é conhecida após o primeiro movimento do ponteiro e deixa de ser conhecida quando ele sai da janela (`mouseleave` do documento) ou em dispositivo de toque; sem posição conhecida, as pupilas olham para a frente. O corpo continua inclinado para o lado em que anda. | Must | Given o cursor à direita do porquinho, When o mouse se move, Then as pupilas se deslocam para a direita e ficam dentro do olho; Given o cursor à esquerda e acima, Then deslocam-se para a esquerda e para cima; Given `pointerleave` da janela, Then voltam ao centro; Given a página recém-carregada e nenhum movimento do mouse, Then as pupilas olham para a frente. |
| R4  | **Perseguir e pegar o cursor.** Quando o ponteiro fica **mais de 10 s** (10 000 ms) sem se mover, o porquinho para o passeio, olha para o cursor, **corre** (~3× a velocidade de andar) até o x do cursor (centro do porquinho alinhado ao cursor, limitado à janela), pula na direção dele (salto de até 96 px de altura, ~0,6 s) e mostra a reação de "peguei" por ~2 s (rosto feliz e coraçãozinho se o cursor estava ao alcance do pulo; cabeça balançando, "não alcancei", se estava mais alto; ao alcance = distância do cursor à borda inferior da janela ≤ altura do mascote + 96 px). Depois volta a andar. Movimentos do ponteiro de até 4 px em relação à última posição de referência não reiniciam a contagem (tremor da mão). A contagem só começa depois do primeiro movimento do ponteiro (posição conhecida). | Must | Given o ponteiro parado por 9,9 s, Then o porquinho segue andando; Given parado por 10,1 s, Then entra no estado "perseguindo", chega ao x do cursor (limitado à janela) e executa o pulo; Given nenhum movimento do ponteiro desde o carregamento, Then nunca persegue; Given movimento maior que 4 px aos 5 s, Then a contagem recomeça do zero. |
| R5  | **Cancelar e não repetir.** Se o ponteiro se mover (mais de 4 px) durante a perseguição, o porquinho desiste, olha para o cursor por ~1 s e volta a andar. Após uma captura, só persegue de novo depois de o ponteiro se mover e ficar parado outros 10 s. A perseguição não ocorre com a aba oculta, com o mouse fora da janela, em dispositivo de toque (`pointer: coarse` / sem hover) nem com movimento reduzido. | Must | Given perseguição em curso, When o ponteiro se move 20 px, Then o estado volta a "andando" em até 1,5 s; Given captura concluída e ponteiro ainda parado, When passam 30 s, Then não houve nova perseguição; Given `document.visibilityState = "hidden"`, Then não persegue. |
| R6  | **Reações às ações do app.** Os fluxos existentes de rodar agente e de criar/remover agente notificam o mascote com eventos nomeados: `run-started` (início da mutação de RUN), `run-completed` (resposta com `status = "completed"`), `run-failed` (resposta com `status = "failed"` **ou** erro da requisição do RUN), `agent-created` e `agent-removed` (sucesso da criação/remoção). A API devolve run que falhou como resposta de sucesso com `status = "failed"`; por isso o evento não pode depender só do erro da mutação. O porquinho para, se vira para a tela e faz uma reação curta (~2 s): `run-started` → curioso (olha para cima, "!"); `run-completed` e `agent-created` → feliz (pulinho, braços para o alto e coração); `run-failed` → triste (orelhas caídas e gota); `agent-removed` → tchau (acena com o braço). Reações duram ~2 s e há **intervalo mínimo de 8 s** entre elas: eventos dentro do intervalo são descartados (é o "de vez em quando"). **Exceção (resultado do run tem prioridade):** `run-completed` e `run-failed` ignoram o intervalo e substituem uma reação `run-started` em andamento; não interrompem captura (R4) nem outra reação de resultado em andamento. Um evento de reação não interrompe uma captura em curso (R4). Os eventos não alteram o comportamento, o contrato da API nem as mensagens dos fluxos existentes. | Must | Given o mascote parado ou andando, When `run-completed` é emitido, Then entra em "feliz" por ~2 s e depois volta a andar; Given dois eventos `agent-created` com 3 s de diferença, Then só o primeiro gera reação; Given `run-started` seguido de `run-completed` 2 s depois, Then o mascote mostra a reação de concluído (substitui a de início); Given a API devolver run com `status = "failed"` (HTTP 2xx), Then `run-failed` é emitido; Given a falha de um run no app, Then o mascote mostra "triste", e o toast e o histórico continuam como antes. |
| R7  | **Ocultar/mostrar.** Há um botão acessível no cabeçalho da página (rótulo que muda entre "Esconder a Palmeirinha" e "Mostrar a Palmeirinha", **sem** `aria-pressed`, para o estado não ser anunciado duas vezes; alvo ≥ 36 px, foco visível). Ocultar remove o mascote do DOM e **para todos os timers/laços de animação**. O botão (na página) e o mascote (montado no ponto de entrada) compartilham o mesmo estado e reagem na hora. A preferência persiste em `localStorage` (chave `multi-agents:mascot`); o padrão é visível. Se o `localStorage` falhar (modo privativo, cota), o botão funciona na sessão e não quebra a página. | Must | Given o mascote visível, When aciono o botão, Then ele some, o botão passa a "Mostrar a Palmeirinha" (sem `aria-pressed`) e nenhum timer do mascote continua ativo; Given a página recarregada, Then continua oculto; Given `localStorage` que lança erro, Then a página não quebra. |
| R8  | **Movimento reduzido.** Com `prefers-reduced-motion: reduce`, o porquinho **não anda, não persegue e não pula**: fica parado no canto inferior direito, em pose de repouso. As pupilas ainda seguem o cursor e as reações viram troca de expressão/ícone sem movimento. A mudança da preferência do sistema vale sem recarregar a página. O bloco global `prefers-reduced-motion` de `index.css` já neutraliza animações CSS, mas não o movimento por `requestAnimationFrame`/JS: o laço de movimento deve consultar `matchMedia` por conta própria. | Must | Given `matchMedia("(prefers-reduced-motion: reduce)")` verdadeiro, Then a posição horizontal do porquinho é constante e nenhuma animação de deslocamento/pulo é aplicada; Given `run-completed`, Then a expressão muda sem deslocamento; Given a preferência alternada em runtime, Then o comportamento acompanha. |
| R9  | **Não interferir.** O mascote tem `pointer-events: none`, não recebe foco (não está na ordem de tabulação), é `aria-hidden="true"` e não gera anúncios para leitores de tela. Fica abaixo de Sheet/AlertDialog (`z-50` hoje; usar `z-40`) e dos toasts do Sonner. Posição `fixed`, sem causar overflow horizontal em 375 px nem deslocamento de layout. O contêiner de conteúdo da página (`main` em `agents-page.tsx`) ganha espaço inferior (≥ altura do mascote + 16 px) para que o fim da lista não fique escondido pelo porquinho. Respeita `env(safe-area-inset-bottom)`. | Must | Given o mascote sobre um botão, When clico no botão, Then o clique chega ao botão; Given navegação por Tab, Then o mascote nunca recebe foco; Given 375 px de largura, Then não há barra de rolagem horizontal; Given a página rolada até o fim, Then o último agente da lista não fica coberto. |
| R10 | **Desempenho.** O movimento usa `transform` e `requestAnimationFrame` (ou animação CSS), sem re-render do React por quadro; o laço para com a aba oculta e quando o mascote é ocultado; listeners de ponteiro são passivos e removidos no unmount. | Must | Given o mascote visível, When 5 s de caminhada são simulados (relógio simulado), Then o contador de renders do componente raiz não cresce com o número de quadros (no máximo 1 render por mudança de estado do mascote); Given o unmount, Then não restam listeners nem timers. |
| R11 | **Dispositivos de toque.** Sem mouse (`hover: none`/`pointer: coarse`), o porquinho anda e reage a eventos (R2, R6), mas não persegue (R5) e as pupilas olham para a frente. | Should | Given `matchMedia("(hover: none)")` verdadeiro, When passam 30 s, Then nunca entra em "perseguindo". |
| R12 | **Janela redimensionada.** Ao redimensionar a janela, a posição é limitada à nova largura sem saltos nem saída da tela. | Should | Given o porquinho a 800 px e a janela reduzida para 400 px, Then o x ≤ 400 − tamanho no quadro seguinte. |
| R13 | **Documentação.** `DESIGN.md` registra a exceção do mascote ao princípio de movimento; `DESIGN_SYSTEM.md` lista o componente e os tokens `--mascot-*`; `ARCHITECTURE.md`/`AGENTS.md` atualizam a descrição e a contagem de testes do app. | Must | Given o diff, Then os três docs descrevem o mascote e a contagem de testes bate com a execução real. |
| R14 | **Respirar.** Leve movimento de respiração na pose parada (a piscada já é do R2). | Could | Given a pose parada por 3 s, Then o corpo tem animação de respiração (e nenhuma com movimento reduzido). |

## 5. Fluxos e estados

- **Caminho feliz:** o app abre; o porquinho aparece na base e anda; as pupilas seguem o mouse; ao rodar um agente que conclui, ele dá um pulinho feliz; se o mouse fica parado 10 s, ele corre até o cursor, pula e "pega"; volta a andar.
- **Estados do mascote:** `andando`, `parado` (piscando), `perseguindo`, `capturando` (pulo + reação), `reagindo` (R6), `desistindo` (R5), `oculto` (R7) e `repouso` (movimento reduzido ou sem posição).
- **Prioridade:** `capturando` e `perseguindo` > `reagindo` > `andando`/`parado`. Eventos de reação durante a captura são descartados. Entre reações, `run-completed`/`run-failed` > as demais (ver R6).
- **Vazio:** não se aplica (o mascote não depende de dados). Sem agentes na lista, ele aparece igual.
- **Carregando:** o mascote aparece após a primeira renderização do app, sem esperar a API; não há spinner próprio. O `run-started` reage ao início do RUN (a API é síncrona; o run pode durar até o timeout de 60 s).
- **Erro:** erro do app (API fora do ar, run com falha) não afeta o mascote além da reação triste (R6). Falha no `localStorage` (R7) ou ausência de `matchMedia` não pode derrubar a página: usar o padrão (visível, movimento conforme a mídia, ou repouso se não for possível saber).
- **Sucesso parcial:** não se aplica.
- **Cancelamento/retry:** movimento do ponteiro cancela a perseguição (R5); ocultar o mascote cancela tudo. Sem retry.

## 6. Acceptance Criteria

- [ ] Given o app aberto em desktop, When carrega, Then há um porquinho verde de até 48 px de altura na borda inferior, `aria-hidden`, sem dependência nova no `package.json`. (R1, R9)
- [ ] Given o mouse fora da janela, When passam 30 s, Then o porquinho andou, virou nas bordas e parou, sempre dentro da janela. (R2)
- [ ] Given o cursor em qualquer ponto, When o mouse se move, Then as pupilas olham na direção do cursor, limitadas ao olho. (R3)
- [ ] Given o ponteiro parado por 10,1 s, Then o porquinho corre ao x do cursor, pula e mostra "peguei"; com 9,9 s não. (R4)
- [ ] Given perseguição em curso, When o ponteiro se move mais de 4 px, Then ele desiste e volta a andar; não persegue de novo até nova movimentação seguida de 10 s parado. (R5)
- [ ] Given `run-completed`, `run-failed`, `agent-created`, `agent-removed` e `run-started`, Then cada um dispara a reação descrita, com intervalo mínimo de 8 s entre reações, exceto o resultado do run, que tem prioridade; um run que a API devolve com `status = "failed"` gera `run-failed`. (R6)
- [ ] Given o botão "Esconder a Palmeirinha", When aciono, Then o mascote some, os timers param, o rótulo vira "Mostrar a Palmeirinha" (sem `aria-pressed`) e a preferência persiste após recarregar. (R7)
- [ ] Given movimento reduzido, Then o porquinho fica parado, sem pulo nem perseguição, e continua olhando o cursor. (R8)
- [ ] Given cliques, Tab e 375 px de largura, Then o mascote não bloqueia clique, não recebe foco e não cria overflow horizontal. (R9)
- [ ] Given Sheet ou AlertDialog abertos, Then o mascote fica atrás do overlay. (R9)
- [ ] Given dispositivo sem hover, Then não persegue. (R11)
- [ ] Given `bun run lint`, `bun run check-types`, `bun run build` e `bun run --filter=app test`, Then todos passam. (R13)
- [ ] Given o diff, Then `DESIGN.md`, `DESIGN_SYSTEM.md` e `ARCHITECTURE.md`/`AGENTS.md` estão atualizados. (R13)

## 7. O que fazer

1. Criar `apps/app/src/features/mascot/` com: o componente do porquinho (SVG inline, estados por classe/atributo `data-state`), a lógica de comportamento como **funções puras testáveis** (máquina de estados: andar, parar, perseguir, capturar, reagir, desistir), o canal de eventos (`run-started`, `run-completed`, `run-failed`, `agent-created`, `agent-removed`) e o hook de preferência (ocultar/mostrar, `localStorage`).
2. Definir os tokens `--mascot-*` e os quadros de animação em `index.css`, com bloco `prefers-reduced-motion`.
3. Montar o mascote no ponto de entrada do app (`main.tsx`, fora das páginas), com `z-index` abaixo de 50 e `pointer-events: none`.
4. Adicionar o botão "Esconder/Mostrar a Palmeirinha" ao cabeçalho da página de agentes (`routes/agents-page.tsx`), com estado compartilhado com o mascote, e o espaço inferior do conteúdo.
5. Fazer os fluxos existentes emitirem os eventos (R6) em `useRunAgent` (`features/runs/hooks.ts`: início, `onSuccess` conforme `run.status`, `onError`), `useCreateAgent` e `useDeleteAgent` (`features/agents/hooks.ts`), sem alterar o comportamento nem o contrato da API.
6. Escrever testes (Vitest + Testing Library, relógio simulado): máquina de estados (10 s parado, tremor ≤ 4 px, cancelamento, sem repetir, intervalo de 8 s), pupilas seguindo o cursor, movimento reduzido, sem hover, ocultar/mostrar e persistência, e `aria-hidden`/`pointer-events`.
7. Atualizar `DESIGN.md`, `DESIGN_SYSTEM.md` e `ARCHITECTURE.md`/`AGENTS.md` (contagem de testes real).
8. Verificar no navegador (desktop e 375 px), conferindo o visual "fofinho e pequeno", a perseguição, as reações e que nada fica bloqueado.

## 8. O que não fazer

- Não alterar `apps/api`, a API, o contrato HTTP, `turbo.json` nem os scripts do monorepo.
- Não adicionar dependências (bibliotecas de animação, sprites, Lottie) nem imagens binárias; o desenho é SVG/CSS próprio.
- Não usar o teal `primary` como cor do porquinho nem alterar tokens existentes.
- Não renderizar por quadro no React nem deixar laços ativos com a aba oculta ou o mascote escondido.
- Não bloquear cliques, foco, seleção de texto ou leitura (nada de `pointer-events` ativo, nada de anúncios `aria-live` do mascote).
- Não tentar mover o cursor real nem capturar o ponteiro do usuário.
- Não persistir nada além da preferência de ocultar (sem telemetria, sem dado pessoal, sem log do movimento do mouse).
- Não inventar comandos, scripts ou skills.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Risco       | O mascote conflita com o princípio "movimento só como resposta a uma ação" do `DESIGN.md`. | Registrar a exceção no `DESIGN.md` (decorativo, ocultável, respeita movimento reduzido) como parte desta spec. |
| Risco       | Acessibilidade: movimento automático (WCAG 2.2.2) e distração. | Botão de ocultar (R7), `prefers-reduced-motion` (R8), `aria-hidden`, sem anúncios. |
| Risco       | O porquinho cobre conteúdo na base da tela. | `pointer-events: none`, espaço inferior no conteúdo (R9), altura ≤ 48 px. |
| Risco       | Perseguição pode irritar quem digita com o mouse parado. | Só uma perseguição por período de mouse parado (R5), cancelável com qualquer movimento, ocultável (R7). |
| Risco       | Custo de desempenho por animação contínua. | `transform` + `requestAnimationFrame`, parada com aba oculta/ocultado (R10). |
| Risco       | jsdom não tem layout nem `matchMedia`/`PointerEvent` completos nos testes. | Lógica em funções puras com largura, posição, relógio e aleatoriedade injetados; o stub de `matchMedia` de `test-setup.ts` devolve sempre `matches: false` e não dispara eventos, então os testes de movimento reduzido e de toque o substituem por um simulado controlável. |
| Dependência | Fluxos existentes de rodar, criar e remover agente (`features/agents`, `features/runs`) precisam emitir os eventos. | Mudança mínima nos hooks/handlers de sucesso e falha, sem alterar o comportamento. |
| Dependência | Aprovação do visual (fofinho, pequeno). | Verificação no navegador e ajuste fino na revisão. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:** `bun run lint`, `bun run check-types`, `bun run build` na raiz e `bun run --filter=app test`; depois `bun run dev --filter=app` e verificação manual em `http://localhost:5173` (desktop e 375 px).
- **Evidência esperada:** os quatro comandos passam, com a nova contagem de testes registrada nos docs; captura de tela do porquinho verde na base da janela em desktop e em 375 px.
- **Comportamento observável:** o porquinho anda, olha o cursor, reage a rodar/criar/remover agente, persegue o cursor após 10 s de mouse parado, some com o botão e fica parado com movimento reduzido, sem nunca bloquear a interface.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| **Premissa:** "pegar o cursor" é só animação (correr, pular e voltar a andar); o cursor real não se move. | Define R4. | Não | Produto |
| **Premissa:** o mascote vive só dentro da janela do app (navegador), não no desktop do sistema. | Escopo. | Não | Produto |
| **Premissa:** o botão de ocultar fica no cabeçalho da página de agentes e a preferência vai para `localStorage` (`multi-agents:mascot`); padrão visível. | R7. | Não | Produto/Design |
| **Premissa:** só movimento do ponteiro conta como "mouse mexendo"; digitar ou rolar não reinicia os 10 s. Tremor de até 4 px é ignorado. | R4, R5. | Não | Produto |
| **Premissa:** reações têm intervalo mínimo de 8 s e duração de ~2 s; velocidades e tempos são valores iniciais ajustáveis (exceto os 10 s da perseguição). | R2, R4, R6. | Não | Design |
| **Premissa:** o mascote fica abaixo de Sheet/AlertDialog (z-index < 50) e dos toasts. | R9. | Não | Design |
| **Premissa:** o mascote aparece em todas as telas do app (hoje só existe a página de agentes). | Escopo. | Não | Produto |
| **Premissa:** a exceção ao princípio de movimento do `DESIGN.md` é aceita por ser pedido explícito do usuário. | R13, riscos. | Não | Owner |
| **Premissa:** com Sheet/AlertDialog aberto, o mascote segue o mesmo comportamento (inclusive perseguir), atrás do overlay; sem tratamento especial. | R4, R9. | Não | Design |
| **Premissa:** "ao alcance do pulo" = cursor a até altura do mascote + 96 px da borda inferior (valor ajustável). | R4. | Não | Design |
| **Premissa:** a feature não exige ADR (sem dependência, contrato ou estrutura nova); exige plano `.plans/0006-app-mascot-plan.md`. | Processo (`RULES.md`). | Não | Engenharia |
| **Decisão (usuário, 2026-12-09):** o porquinho se chama **Palmeirinha**; o nome aparece só no rótulo do botão de ocultar/mostrar (nada de falas ou texto na tela). | R7. | Não | Produto |
| **Decisão (usuário, 2026-12-09):** a captura é **apenas lúdica** (correr, pular e voltar a andar); sem ícone de cursor carregado e sem função além do visual. | R4. | Não | Produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-09 | Criação da spec (rascunho) | Pedido do usuário via `create-spec`; pré-spec confirmado. |
| 2026-12-09 | `refine-spec`: R1 (revisão visual), R2/R3/R4 (largura, posição conhecida, "ao alcance", x alvo, aleatoriedade injetável), R6 (origem de `run-failed` pelo `status` do run; prioridade do resultado do run sobre o intervalo de 8 s), R7 (botão sem `aria-pressed`, estado compartilhado), R8 (laço JS consulta `matchMedia`), R9 (`z-40` e espaço inferior no `main`), R10 (critério testável), R14 (só respiração), §5, §6, §7, §9 e novas premissas | Critérios ambíguos, run rápido perderia a reação de resultado, anti-padrão de acessibilidade no botão e lacunas de teste (confirmados pelo usuário nos pontos que alteram requisito). |
| 2026-12-09 | Nome do mascote (Palmeirinha) no rótulo do botão (R7) e captura confirmada como apenas lúdica (R4) | Respostas do usuário às duas perguntas abertas. |
| 2026-12-09 | R1, R3 e R6: visual **humanoide** (em pé, braços e pernas, camisa, short e tênis, sem escudo nem marca de clube); altura alvo 44 px (36 px no mobile); "vira para o lado" virou inclinação leve | Pedido do usuário depois da primeira versão, com uma imagem de referência (usada só como inspiração de proporção e figurino; desenho original). |
| 2026-12-09 | Implementada: `apps/app/src/features/mascot/`, tokens `--mascot-*`, botão no cabeçalho, eventos nos hooks de agentes e runs; passo máximo de animação subiu de 100 ms para 1 s | Verificação no browser mostrou `requestAnimationFrame` estrangulado (~3 quadros/s), o que esticava os 10 s de mouse parado e a desistência; agora os tempos valem em tempo real. |
