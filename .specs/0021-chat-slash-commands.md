# 0021 — Slash commands no chat

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída
- **Slug:** chat-slash-commands
- **Data:** 2026-12-17
- **Atualizado em:** 2026-12-17
- **Owner:** a definir (produto/engenharia Octopus)
- **Relacionados:** `.specs/0019-chat-jev-routing.md`, `.adrs/0009-roteamento-minimo-no-app-web.md`, `.adrs/0020-chat-roteado-pelo-jev-com-adaptador-ai-sdk-e-sse.md`, `.docs/DESIGN.md`, `.docs/DESIGN_SYSTEM.md`, `apps/app/src/routes/chat-page.tsx`, `apps/app/src/features/chat/use-chat.ts`, `apps/app/src/lib/router.tsx`

## 1. Escopo

### Dentro do escopo

- Popup de comandos no campo de mensagem do `/chat`: aparece ao digitar `/` como primeiro caractere do campo.
- Filtro da lista conforme a digitação (prefixo do nome do comando, sem diferenciar maiúsculas/minúsculas nem acentos).
- Navegação por ↑/↓ (com volta ao início/fim), seleção por Enter ou Tab e por clique; Esc fecha o popup.
- Selecionar **completa** o comando no campo (`/nome `) sem enviar a mensagem.
- Catálogo inicial **local ao app**, com nome e descrição, de três comandos: `/limpar`, `/agentes` e `/ajuda`.
- Execução local (no navegador) de um comando completo quando o operador envia a mensagem que é exatamente `/<comando>`: o texto **não** vai à API nem ao Jev.
- Acessibilidade do popup (combobox/listbox, `aria-activedescendant`, região `aria-live` com a quantidade de resultados), estado “nenhum comando encontrado”, tema e contraste do design system.
- Testes automatizados do app e atualização de `.docs/DESIGN.md`.

### Fora do escopo

- Alterações na API, no contrato SSE (spec 0019), no Jev ou em qualquer endpoint.
- Comandos com argumentos e autocomplete de argumentos (ex.: `/agente <nome>`), menção explícita de agente e comandos vindos do servidor ou configuráveis pelo usuário.
- Persistência de histórico, de favoritos ou de uso de comandos.
- Abrir o popup com `/` no meio do texto, ou reconhecer comandos em qualquer posição.
- Atalho de teclado global para abrir o popup fora do campo de mensagem.
- Mudar o comportamento do chat sem comando (Enter envia, Shift+Enter quebra linha, mensagem independente a cada envio).
- Cancelar no servidor um run em andamento (o `/limpar` só afeta a tela; ver R7).

## 2. Contexto

O `/chat` (spec 0019) tem um `Textarea` simples em `apps/app/src/routes/chat-page.tsx`: Enter envia (`handleKeyDown`), Shift+Enter quebra linha, e **toda** mensagem vai para `POST /chat`, onde o Jev escolhe o agente. Não há atalhos para ações da própria tela, como limpar a conversa na tela ou voltar à lista de agentes, e quem digita `/qualquer-coisa` hoje consome uma vaga de run e uma chamada ao TypeSafe.

Slash commands são um padrão conhecido de campos de chat: digitar `/` abre uma lista pesquisável de ações. Esta spec entrega o mecanismo (popup, filtro, teclado, completar) e um catálogo inicial pequeno e **somente de ações locais**, para que o popup tenha utilidade real sem tocar na API. O estado da conversa vive em `useChat` (`messages` em `useState`), e a navegação usa o roteador mínimo (`navigate`, `AGENTS_PATH` em `apps/app/src/lib/router.tsx`, ADR 0009). Não existe componente de popup/combobox em `apps/app/src/components/ui`, então ele será um componente novo seguindo os tokens do design system.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador autenticado do Octopus (sem papéis nesta fase). |
| Decisão ou ação que muda | O operador descobre e aciona ações do chat digitando `/`, sem tirar a mão do teclado e sem gastar roteamento do Jev com comandos. |
| Resultado esperado       | Digitar `/` mostra os comandos disponíveis, filtrados em tempo real; ↑/↓ + Enter completam; um comando completo é executado localmente. |
| Métrica de sucesso       | Em QA manual, o operador completa e executa `/limpar` usando apenas o teclado, e nenhuma mensagem de comando local gera chamada a `POST /chat`. |

## 4. Requisitos

| ID  | Requisito | Prioridade (Must/Should/Could/Won't) | Critério de aceite |
| --- | --------- | ------------------------------------ | ------------------ |
| R1  | Abrir o popup ao digitar `/` | Must | O popup está aberto somente enquanto o valor inteiro do campo é `/` seguido de zero ou mais caracteres **sem espaço, tabulação ou quebra de linha** (o “token de comando”). Given o campo vazio, When o operador digita `/`, Then o popup abre com todos os comandos em ordem alfabética, o primeiro destacado e o foco permanece no campo; Given o campo com `olá /`, ` /` (espaço antes) ou `/limpar ` (espaço depois), Then o popup **não** abre/fecha; Given o campo com texto que não começa com `/`, Then o popup fica fechado. |
| R2  | Filtrar enquanto digita | Must | Given o popup aberto, When o operador digita `/li`, Then a lista mostra só comandos cujo nome começa com `li` (ex.: `/limpar`), sem diferenciar maiúsculas/minúsculas nem acentos; When apaga até `/`, Then todos voltam; o destaque volta ao primeiro item a cada mudança do filtro. |
| R3  | Navegar por ↑/↓ | Must | Given o popup aberto com N ≥ 2 itens, When pressiona ↓, Then o destaque avança um item e, no último, volta ao primeiro; ↑ faz o inverso; o item destacado rola para dentro da área visível; o cursor do campo não se move e a página não rola. |
| R4  | Enter/Tab completa o comando | Must | Given o popup aberto com um item destacado, When o operador pressiona Enter ou Tab, Then o valor do campo é **substituído** (era só o token de comando) por `/<nome> ` (com espaço final), respeitando o `maxLength` do campo, o popup fecha, o cursor fica no fim, o foco continua no campo e **nenhuma** mensagem é enviada; isso vale mesmo que o texto já seja exatamente `/<nome>` (completa para `/<nome> `; é o Enter seguinte que executa, R7); Given o popup fechado, Then Enter segue enviando, Shift+Enter segue quebrando linha e Tab segue movendo o foco normalmente. |
| R5  | Selecionar por clique | Must | Given o popup aberto, When o operador clica num item, Then o efeito é o mesmo de R4 e o foco volta ao campo; o clique no item não pode fechar o popup por perda de foco antes de a seleção acontecer. |
| R6  | Fechar o popup | Must | Given o popup aberto, When pressiona Esc, Then o popup fecha, o texto digitado permanece e o foco continua no campo; When o campo perde o foco por clique fora ou o texto deixa de começar com `/`, Then o popup fecha; após Esc o popup permanece fechado até o próximo caractere digitado ou apagado e, então, reabre se o texto ainda for um token de comando (R1). |
| R7  | Executar comandos locais | Must | Given o campo com exatamente `/<comando>` (espaços nas pontas ignorados, nome sem diferenciar maiúsculas/minúsculas) de um comando do catálogo e o popup fechado, When o operador envia, Then o comando é executado no navegador, o campo é limpo, **nenhuma** chamada a `POST /chat` é feita e nenhuma mensagem vai à conversa; `/limpar` esvazia as mensagens da tela e o `formError`; se houver resposta em andamento, ela é abortada no cliente **e `busy` volta a `false`** (hoje, após abortar, `useChat` não o restaura; o run no servidor segue sem cancelamento), de modo que o operador pode enviar de novo logo em seguida; `/agentes` navega para `/agents` (a resposta em andamento é abortada no cliente pelo desmonte); `/ajuda` acrescenta à conversa a lista de comandos com descrições como mensagem local do sistema, apenas em memória na aba, sem persistência. |
| R8  | Texto que parece comando mas não é | Must | Given o campo com `/inexistente` ou `/limpar algo` (comando desconhecido ou com argumento), When o operador envia, Then o texto é enviado como mensagem comum ao `POST /chat`, sem tratamento especial (nesta fase, comandos não têm argumentos). |
| R9  | Estado “nenhum comando encontrado” | Must | Given o popup aberto, When o filtro não casa com nenhum comando (ex.: `/xyz`), Then o popup mostra “Nenhum comando encontrado.” (não selecionável), Enter **envia** a mensagem como texto comum (R8) e ↑/↓ não fazem nada. |
| R10 | Acessibilidade do popup | Must | Given o popup, Then o `Textarea` expõe `role="combobox"`, `aria-expanded`, `aria-controls` e `aria-activedescendant` apontando para o item destacado; a lista usa `role="listbox"` e os itens `role="option"` com `aria-selected`; uma região `aria-live="polite"` anuncia a quantidade de resultados (“3 comandos disponíveis” / “Nenhum comando encontrado”); o destaque nunca depende só de cor (fundo + marcador); é operável 100% por teclado; usa tokens do design system (teal só para o item ativo/foco). |
| R11 | Convivência com o estado do chat | Must | Given resposta em andamento (`busy`), When o operador digita `/`, Then o popup abre e completa normalmente; When o campo contém exatamente um comando do catálogo, Then o botão “Enviar” e o Enter ficam **habilitados mesmo com `busy`** (hoje `canSend` exige `!busy`) e `/ajuda`, `/agentes` e `/limpar` funcionam (R7); a mensagem local de `/ajuda` não altera o status nem o texto da resposta em andamento; Given o texto digitado fora de comando, Then o envio continua bloqueado durante `busy` como hoje. |
| R12 | Composição de texto (IME) | Must | Given composição de texto ativa (`isComposing`), When o operador pressiona Enter/Tab/↑/↓, Then o popup **não** intercepta a tecla. |
| R13 | Responsividade | Should | Given viewport de 360 px de largura (verificação manual), Then o popup abre acima do campo, tem largura ≤ à do formulário (sem rolagem horizontal), altura máxima com rolagem interna e fica acima da Palmeirinha (mascote, `z-40`); fechado, não ocupa espaço nem cobre o botão “Enviar”. |
| R14 | Catálogo extensível | Should | Given um comando adicionado ao arquivo de catálogo (nome, descrição, ação), When o teste unitário monta o popup e o `/ajuda` com o catálogo, Then o comando aparece no popup, no filtro e em `/ajuda` sem alteração no componente do popup. |
| R15 | Documentação | Must | Given a entrega, Then `.docs/DESIGN.md` descreve o popup (gatilho, teclado, estados, a11y) e o catálogo inicial; o ADR 0020 e a spec 0019 não são alterados. |

## 5. Fluxos e estados

- **Caminho feliz:** operador foca o campo, digita `/` → popup com `/agentes`, `/ajuda`, `/limpar` (ordem alfabética), primeiro destacado → digita `li` → só `/limpar` → Enter completa `/limpar ` → Enter envia → executa localmente, conversa esvaziada, campo limpo.
- **Vazio:** lista com algum comando nunca fica vazia sem filtro; com filtro sem correspondência mostra “Nenhum comando encontrado.” (R9). Sem `/`, o popup não existe.
- **Carregando:** não se aplica ao popup (catálogo local e síncrono). O estado `busy` do chat não bloqueia a digitação nem o popup (R11).
- **Erro:** comando local não tem falha de rede. Se a navegação de `/agentes` falhar, vale o tratamento do roteador (nada novo). Texto desconhecido segue o fluxo normal do chat, inclusive seus erros (spec 0019).
- **Sucesso parcial:** `/limpar` com resposta em curso: a tela é limpa e a resposta abortada no cliente; o run no servidor termina sozinho e permanece registrado.
- **Cancelamento/retry:** Esc fecha o popup sem apagar o texto; limpar o campo fecha o popup; sem retry (não há operação de rede).

## 6. Acceptance Criteria

- [ ] Given o campo vazio, When digita `/`, Then o popup abre com todos os comandos e o primeiro destacado.
- [ ] Given `olá /` no campo, When digita, Then o popup não abre.
- [ ] Given o popup aberto, When digita `/LI` (maiúsculas) ou `/lím` (acento), Then `/limpar` é listado.
- [ ] Given o último item destacado, When pressiona ↓, Then o primeiro item é destacado; com ↑ no primeiro, o último.
- [ ] Given o popup aberto, When pressiona Enter, Then o campo contém `/<nome> `, o popup fecha e `POST /chat` não é chamado.
- [ ] Given o popup aberto, When pressiona Tab, Then o efeito é o mesmo do Enter.
- [ ] Given o popup aberto, When clica num item, Then o comando é completado e o foco volta ao campo.
- [ ] Given o popup aberto, When pressiona Esc, Then o popup fecha e o texto permanece.
- [ ] Given `/xyz`, Then aparece “Nenhum comando encontrado.” e Enter envia a mensagem como texto comum.
- [ ] Given `/limpar ` (com espaço final) e popup fechado, When envia, Then a conversa é esvaziada, o campo é limpo e não há chamada a `POST /chat`.
- [ ] Given `/agentes`, When envia, Then a rota passa a `/agents` sem recarregar a página.
- [ ] Given `/ajuda`, When envia, Then a conversa mostra a lista de comandos e descrições como mensagem local, sem chamada de rede.
- [ ] Given `/limpar algo`, When envia, Then o texto é enviado ao `POST /chat` como mensagem comum.
- [ ] Given composição IME ativa, When pressiona Enter/↑/↓, Then o popup não intercepta.
- [ ] Given o popup aberto, Then o campo tem `role="combobox"` com `aria-activedescendant` correto, a lista tem `role="listbox"` e a região `aria-live` anuncia a contagem.
- [ ] Given o popup fechado, When pressiona Enter com texto comum, Then a mensagem é enviada e Shift+Enter quebra linha (regressão).
- [ ] Given `/limpar` e `/ajuda` ou `/agentes` com resposta em andamento (`busy`), When envia, Then o botão “Enviar” está habilitado e o comando executa; após `/limpar`, `busy` é `false` e uma nova mensagem comum pode ser enviada.
- [ ] Given `/ajuda` executado, Then a mensagem local aparece rotulada “Octopus”, sem nome de agente, e a região de status do chat não anuncia “Resposta concluída” por causa dela.
- [ ] Given `/limpar` digitado completo (popup aberto), When pressiona Enter, Then o campo vira `/limpar ` sem executar; When pressiona Enter de novo, Then executa.
- [ ] Given o popup aberto, When pressiona Esc e depois digita um caractere, Then o popup reabre se o texto ainda for um token de comando.
- [ ] Given o popup fechado e o foco no campo, When pressiona Tab, Then o foco sai do campo normalmente (sem completar).
- [ ] Given um comando novo adicionado ao catálogo num teste, Then ele aparece no popup, no filtro e em `/ajuda` (R14).
- [ ] `bun run lint`, `bun run check-types` e `bun run test` passam (inclui `chat-page.spec.tsx` existente); `bun run build` passa.

## 7. O que fazer

1. Criar o catálogo local de comandos do chat (nome, descrição, ação) em `apps/app/src/features/chat/`, com função pura de filtro (prefixo, sem caixa/acento) e de interpretação do texto enviado (`/<comando>` exato → comando; caso contrário, mensagem comum), com testes unitários.
2. Criar o componente do popup (listbox) com tokens do design system e a lógica de destaque por teclado, incluindo ARIA e região `aria-live`.
3. Integrar ao `ChatPage`: abrir/fechar conforme R1/R6, interceptar ↑/↓/Enter/Tab/Esc só com popup aberto e fora de IME (R12), preservar `handleKeyDown` atual com popup fechado.
4. Expor em `useChat` a ação de limpar a conversa (abortar a resposta em curso no cliente, restaurar `busy` e `formError` e esvaziar `messages`) e uma forma de acrescentar mensagem local do sistema para `/ajuda` (novo tipo em `ChatMessage`, tratado em `MessageItem` e em `liveStatus`, que hoje só considera a última mensagem de assistente), sem alterar o contrato de `send`.
5. Tratar o envio de comando local antes de `send` (R7/R8), sem chamada de rede, e ajustar `canSend` para permitir comando local durante `busy` (R11).
6. Escrever testes de componente/integração em `chat-page.spec.tsx` (ou spec irmã) cobrindo os Acceptance Criteria.
7. Atualizar `.docs/DESIGN.md` (R15).

## 8. O que não fazer

- Não alterar a API, o contrato SSE, o Jev nem o endpoint `POST /chat`.
- Não enviar comandos locais ao servidor nem registrar o texto deles em log.
- Não adicionar dependência de biblioteca de combobox/command palette sem justificar em ADR; preferir o que já existe (React, Tailwind, tokens do design system).
- Não interceptar Enter/Tab/setas com o popup fechado ou durante composição IME.
- Não executar comando só por selecionar no popup: selecionar apenas completa (execução é um envio explícito).
- Não renderizar HTML cru nas descrições; os textos do catálogo são constantes do app.
- Não usar cor como único indicador do item destacado.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | Roteador mínimo (`navigate`, `AGENTS_PATH`) e `useChat` (spec 0019) já existentes. | Reutilizar; mudanças em `useChat` limitadas a limpar e a mensagem local. |
| Risco       | Conflito de teclas: Enter hoje envia; com popup aberto passa a completar. | Interceptar só com popup aberto e item destacado; teste de regressão do envio com popup fechado. |
| Risco       | Um `/` legítimo no início de uma mensagem comum (ex.: caminho de arquivo) abrir o popup. | R9/R8: sem correspondência, Enter envia como texto comum; Esc fecha. |
| Risco       | `useChat` não restaura `busy` após abortar (o `finally` só o faz se não abortado), e `canSend` exige `!busy`; sem ajuste, `/limpar` travaria o chat e comandos seriam bloqueados durante a resposta. | R7 e R11 exigem restaurar `busy` e permitir comando local; AC dedicados. |
| Risco       | A Palmeirinha (`position: fixed`, `z-40`) pode sobrepor o popup. | R13 exige o popup acima dela. |
| Risco       | Região `aria-live` do chat já existe; mensagens duplicadas para leitores de tela. | Região própria e `polite` para a contagem de comandos, separada do status do chat. |
| Risco       | Mensagem local do `/ajuda` poderia ser confundida com resposta de agente. | Rótulo próprio (“Octopus”, estilo distinto do agente, sem nome de agente) e sem entrar em nenhuma chamada de API. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:** `bun run lint`, `bun run check-types`, `bun run test` e `bun run build` (`.docs/DEVELOPMENT.md`; no `apps/app` o typecheck é `check-types`), incluindo os novos testes e o `chat-page.spec.tsx`; QA manual em `/chat` com teclado e leitor de tela.
- **Evidência esperada:** suíte verde; nenhuma requisição a `POST /chat` ao executar `/limpar`, `/agentes` e `/ajuda` (aba Network).
- **Comportamento observável:** `/` abre o popup, filtrar e ↑/↓ + Enter completam o comando, o segundo Enter executa-o localmente, e mensagens comuns continuam indo ao Jev.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| **Premissa:** catálogo inicial é `/agentes`, `/ajuda` e `/limpar`, todos locais. O pedido original só descreveu o mecanismo do popup. | Define o catálogo e R7; trocar comandos muda R7, os testes e o texto do `/ajuda`, não o mecanismo. | Não | Produto |
| **Premissa:** completar com Enter/Tab insere `/<nome> ` e **não** executa; um segundo Enter executa se o texto for exatamente o comando. | Define R4 e R7. Alternativa: executar direto ao selecionar. | Não | Produto |
| **Premissa:** o popup só abre com `/` como primeiro caractere do campo. | Define R1. | Não | Produto |
| **Premissa:** filtro por prefixo do nome, sem caixa e sem acento (não busca na descrição). | Define R2; busca por descrição seria uma melhoria futura. | Não | Produto |
| **Premissa:** `/limpar` não cancela o run no servidor (continua fora do escopo da spec 0019). | Define R7; run em andamento termina e fica registrado. | Não | Produto/engenharia |
| **Premissa:** Tab também completa (além de Enter); o pedido citou só Enter. | Define R4. | Não | Produto |
| **Pergunta:** comandos futuros terão argumentos (ex.: `/agente <nome>` forçando um agente, ignorando o Jev)? | Mudaria o contrato com a API e o modelo de comandos; fora desta spec. | Não | Produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-17 | Criação do rascunho. | Pedido de slash commands no `/chat`. |
| 2026-12-17 | R1 (definição de “token de comando” e ordem), R4 (substituição do valor, Tab fechado, comando já completo), R5 (clique sem perder foco), R6 (regra de reabertura após Esc), R7 (restaurar `busy`, `formError`, `/agentes` aborta, `/ajuda` só em memória), R11 (comando local habilitado durante `busy`), R13/R14 (critérios verificáveis); novos AC; comandos de validação corrigidos para `check-types`; riscos de `busy`, `canSend` e z-index; passos 4–5; status `pronta`. | Contradição entre R7/R11 e o código (`canSend` exige `!busy`; `useChat` não restaura `busy` ao abortar), ambiguidades de teclado e critérios não verificáveis. |
| 2026-12-17 | Implementação concluída; `.docs/DESIGN.md` e `.docs/QA.md` atualizados. | Entrega da spec. |
