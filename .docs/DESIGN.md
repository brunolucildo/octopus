# Design

> **Público:** quem cria ou revisa UI.
> **Status:** direção visual definida e implementada em `apps/app` (ADR 0002); identidade da marca na spec 0020. Marca: `BRAND.md`. Tokens e componentes: `DESIGN_SYSTEM.md`.

## 1. Princípios

1. **Clareza** acima de enfeite — o produto é operacional (gerenciar agentes).
2. **Acessibilidade por padrão** (WCAG 2.2 AA).
3. **Consistência** via tokens/componentes compartilhados.
4. **Responsivo** (mobile → desktop).

## 2. Direção visual

- **Dark-first técnico:** tema escuro é o padrão (`color-scheme: dark`, `theme-color` igual ao fundo). Não há tema claro neste corte.
- **Marca "Núcleo e braços" (spec 0020, `BRAND.md`):** símbolo de polvo com núcleo e cinco braços que terminam em nós (os agentes), desenhado só pelo componente `BrandLogo`.
- **Paleta "Fundo do mar" e um acento só:** violeta bioluminescente `#9B8CFF` para ação principal, foco e itens ativos sobre neutros azul-tinta (fundo `#0A0D16`). Aviso e sucesso têm tokens próprios (`warning`, `success`).
- **Tipografia:** títulos de página e de seção em Sora (`font-display`); texto em IBM Plex Sans; dado literal (modelo, endpoint, cron e id) em IBM Plex Mono.
- **Lista em linhas, não em cartões:** o produto é operacional; cabeçalho de colunas em telas largas e linha empilhada no mobile.
- **Estado nunca só por cor:** status é ponto + texto (`Ativo`/`Inativo`).
- **Movimento só como resposta a uma ação** (abrir painel, confirmar), reduzido com `prefers-reduced-motion`. **Única exceção:** a Palmeirinha (abaixo), que anda sozinha por ser um mascote decorativo.
- **Mascote Palmeirinha (spec 0006):** porquinho verde humanoide (anda em pé, de camisa verde com folha de palmeira, short e tênis claros; desenho original, sem escudo nem marca de clube), pequeno e fofo, que anda na borda inferior da janela, acompanha o cursor com os olhos, reage a rodar/criar/remover agente e persegue o cursor quando o mouse fica mais de 10 s parado. É só decoração e não faz parte da marca:
  - nunca bloqueia clique, foco ou leitura (`pointer-events: none`, `aria-hidden`, abaixo de painéis e diálogos);
  - pode ser escondido pelo botão "Esconder a Palmeirinha" no cabeçalho (preferência em `localStorage`), o que atende ao critério WCAG 2.2.2 (pausar, parar, ocultar);
  - com `prefers-reduced-motion` ou sem mouse não anda nem persegue (os olhos ainda seguem o cursor, se houver mouse).

## 2.1 Navegação

- Cabeçalho comum (`AppHeader`) com a marca, o menu principal (`<nav aria-label="Principal">`: Agentes (`/agents`, rota canônica; `/` redireciona), Chat, RAG, 3D (`/visualization`, nome acessível "Visualização 3D") e Conta; página atual marcada com `aria-current="page"`, sublinhado e fundo, nunca só por cor) e, à direita, só as ações globais ("Esconder a Palmeirinha" e usuário/Sair). O cabeçalho é **idêntico em todas as páginas** (mesmos controles, mesma posição); ação de uma página (ex.: "Novo agente") fica no conteúdo dela, ao lado do título. No mobile o menu quebra para a linha de baixo.
- **Todas as páginas têm o mesmo `AppHeader`** (Agentes, Chat, RAG, 3D, Conta e 404; spec 0020). A única tela sem ele é a de login/cadastro, que mostra só a marca.
- Ao navegar, a página volta ao topo e o foco vai para o `<main id="conteudo">` **sem rolar a janela** (`focus({ preventScroll: true })`), e o título do documento muda (`Base de conhecimento · Octopus`).
- `/chat` (spec 0019; cabeçalho padronizado na spec 0020): `AppHeader` comum no topo, como as outras páginas, sem rodapé; abaixo, a conversa rolável (`role="log"`) e o formulário fixo embaixo (campo + "Enviar"). Mensagens do operador à direita em superfície `secondary`, rotuladas "Você"; do assistente à esquerda em `card`, rotuladas com o nome do agente (`translate="no"`) e renderizadas com o Markdown seguro. Estados: vazio orientativo; "Escolhendo agente…" → "Respondendo…" na própria mensagem (com `aria-busy`) e numa região `aria-live` única; erro na mensagem ("Falhou:", borda `destructive`, nunca só cor); recusa antes do stream aparece sob o campo e o texto digitado fica. Enter envia, Shift+Enter quebra linha; botão desabilitado com campo vazio ou durante a resposta. A Palmeirinha continua global (não é cabeçalho nem rodapé).
- Slash commands do `/chat` (spec 0021): com o foco no campo e o valor inteiro sendo `/` + caracteres sem espaço, abre um popup (`listbox`, acima do campo, `z-50`, `max-h-60` com rolagem) com os comandos locais `/agentes`, `/ajuda` e `/limpar` (catálogo em `features/chat/commands.ts`, ordem alfabética), filtrados por prefixo sem caixa/acento. ↑/↓ movem o destaque (circular), Enter ou Tab **completam** `/nome ` sem enviar, clique também completa, Esc fecha (reabre na próxima edição); sem correspondência mostra "Nenhum comando encontrado." e o Enter envia como texto comum. Com o popup fechado nada muda (Enter envia, Shift+Enter quebra linha, Tab move o foco); durante composição IME o popup não intercepta teclas. O campo é um `combobox` (`aria-expanded`, `aria-controls`, `aria-activedescendant`), o item ativo tem fundo `accent` + barra `primary` (nunca só cor) e uma região `aria-live` anuncia a contagem. Enviar exatamente `/<comando>` executa no navegador, **sem** `POST /chat` e mesmo durante uma resposta: `/limpar` esvazia a tela e aborta a leitura (o run segue no servidor), `/agentes` vai a `/agents`, `/ajuda` acrescenta uma mensagem local "Octopus" (borda tracejada) só em memória. Comando desconhecido ou com argumento vai ao Jev como mensagem comum.
- `/visualization` (spec 0018): `AppHeader` comum e, abaixo, a cena ocupando toda a área restante (`h-dvh`, sem rolagem). Sobre a cena: título "Visualização 3D" + "Voltar para a lista de agentes" (esquerda), indicador do tempo real em `role="status"` (direita: "Ao vivo", "Desconectado, reconectando…", "Sessão encerrada"; ponto + texto) e legenda dos estados (embaixo). Composição "Núcleo e braços": cúpula `primary` com o olho, um braço por agente e o nó do agente na ponta, na cor do estado (`foreground` ocioso, `primary` executando com pulso, `warning` aguardando aprovação, `success` concluído, `destructive` falhou, `muted-foreground` inativo com braço apagado). Cada nó tem um rótulo (botão real) com nome em `font-display`, estado em texto e o raciocínio em 2 linhas ("—" sem raciocínio; abaixo de 640 px o raciocínio fica só no painel e para o leitor de tela). Arrastar gira, roda do mouse/pinça aproxima; rotação automática lenta, desligada com `prefers-reduced-motion` e ao primeiro toque. Clique no nó ou no rótulo abre o painel somente leitura (`Sheet`); fechar devolve o foco ao rótulo. Estados: "Carregando os agentes…", vazio com "Ir para Agentes", erro com "Tentar novamente" e, sem WebGL, aviso + a mesma lista em texto.
- `/personal-ai` (spec 0022, ADR 0023) é um **produto à parte**: sem `AppHeader`, sem os tokens nem o `BRAND.md` da plataforma. Camada `position: fixed` (`.pai`, CSS escopado em `features/personal-ai/personal-ai.css`) com paleta "papel e tinta" (claro: fundo `#f6f1e7`, tinta `#1d1a16`, acento terracota `#a2461f`) e "tinta e brasa" (escuro, por `prefers-color-scheme`: `#14110e`, `#efe8da`, `#e39a5f`), títulos serifados (`Iowan Old Style`/Palatino/Georgia) e corpo em `system-ui`; contraste AA medido (texto ≥ 14:1, discreto ≥ 5,3:1, acento 5,4:1). Layout: topo com marca "Personal AI", botão "Memória" e o link discreto "Sair do Personal AI"; coluna de conversas à esquerda (gaveta em telas estreitas); conversa (`role="log"`) com status em `aria-live`; cartão de aprovação (borda `danger`, SQL em `pre`); compositor com texto (Enter envia, Shift+Enter quebra) e microfone (gravando: ponto, timer `m:ss / 2:00`, nível, "Cancelar" e "Parar e enviar"; atalhos Alt+M e Esc). Estados: vazio com saudação e 3 sugestões, esqueleto na lista, "Pensando…/Respondendo…/Transcrevendo e respondendo…", erro no formulário preservando texto e gravação ("Reenviar gravação"). Aviso de privacidade em diálogo no primeiro uso. `prefers-reduced-motion` desliga as animações. A Palmeirinha fica coberta pela tela.
- `/rag`: aviso de dados em memória, "Colar texto" e "Enviar arquivos" lado a lado em telas largas, lista de fontes (estados carregando, vazio, erro com dica do Docker no 503), remoção com confirmação e "Testar a busca".

## 3. Regras mínimas

- Validar contraste e navegação por teclado.
- `prefers-reduced-motion` respeitado.
- Não usar cor como único indicador de estado.
- Textos de interface em pt-BR (`lang="pt-BR"`), datas e números via `Intl`.
- Alvos de toque ≥ 36px; sem overflow horizontal em 375px; texto longo quebra (`wrap-anywhere`) ou trunca com intenção.
- Foco devolvido ao elemento de origem quando um painel ou diálogo fecha.
- Dado literal (modelo, id, endpoint) com `translate="no"`.
- Formulário alterado pede confirmação antes de descartar e avisa ao sair da página (`beforeunload`).

## 4. Pendências

- Tema claro (se necessário).
- Padrões para estados de execução/verificação (sucesso, falha, em andamento): sucesso/falha de run e de tool já usam ponto + texto (`OutcomeBadge`, spec 0009); falta o estado "em andamento" (o run é síncrono) e a verificação de agentes.
- Deep link para o agente aberto (hoje a URL não muda).
