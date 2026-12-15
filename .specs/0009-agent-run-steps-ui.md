# 0009 — Interface dos passos do loop do agente (painel "Passos" no histórico de runs)

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída (verificação no browser contra a API real só de leitura; run com tool call na API real pendente, ver §10)
- **Slug:** `agent-run-steps-ui`
- **Data:** 2026-12-10
- **Atualizado em:** 2026-12-10 (refinada)
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0008-agent-loop-estado-objetivo.md` (cria `goal`, `iterations`, `stopReason`, `steps` e `GET /agents/:id/runs/:runId`; deixou a UI dos passos fora, §1 e §11), `.specs/0002-agents-web-app.md` (app e histórico de runs), `.specs/0003-agent-runs.md`, `.adrs/0002-app-web-react-vite-tailwind-shadcn.md`, `.adrs/0006-loop-do-agente-fora-da-mastra.md`, `.docs/DESIGN.md` (regras de UI e pendência "estados de execução"), `.docs/DESIGN_SYSTEM.md`, `.docs/QA.md`

## 1. Escopo

### Dentro do escopo

- **Painel "Passos"** (Sheet) aberto por um botão em cada run do histórico (`RunsList`), que mostra o que o agente fez em cada iteração do loop: decisão do modelo, texto do modelo, tools chamadas com a entrada pedida, observações (resultado ou erro de cada tool), transições de estado e duração.
- **Resumo do run** no histórico com o número de iterações e o motivo de parada (`stopReason`).
- **Cabeçalho do painel** com objetivo (`goal`), status, motivo de parada, iterações, duração e, se o run falhou, o erro.
- Consumo de `GET /agents/:id/runs/:runId` (sob demanda, ao abrir o painel) e dos campos novos do `Run` na lista e no `POST` (spec 0008).
- Estados de carregando, erro (com tentar de novo), vazio (run sem passos) e sucesso, acessíveis por teclado e leitor de tela, e responsivos (375/768/1280).
- Testes do app (sem rede real), atualização de `.docs/` (QA, DESIGN, ARCHITECTURE do app) e das fixtures de run nos testes existentes.

### Fora do escopo

- **Qualquer mudança na API, no banco ou no domínio**: o contrato é o da spec 0008, sem campo novo. Se faltar dado, vira pergunta, não mudança aqui.
- Streaming, polling, estado `running` e atualização ao vivo dos passos (o run continua síncrono, spec 0003).
- Gráfico, linha do tempo visual, máquina de estados desenhada, diff entre runs, filtro/busca por passo, copiar/exportar passos.
- Mostrar o horário (`at`) de cada transição e o `startedAt` de cada passo (a sequência de estados e a duração bastam neste corte).
- Editar ou cadastrar objetivo no agente (spec 0008, P2: o objetivo é por run).
- Renderizar texto do modelo ou resultado de tool como markdown, HTML ou link (ver R8).
- Custo/tokens, retenção de passos, autenticação e rate limit.
- Mudar a UI de criar/editar agente ou o card de rodar agente (`RunAgentCard`) além do necessário para os campos novos.

## 2. Contexto

A spec 0008 passou o loop do agente para o nosso código e passou a gravar, por run, `goal`, `iterations`, `stopReason` e um passo por iteração (decisão, texto do modelo, tool calls, observações e transições). A API já devolve isso (`POST /agents/:id/runs`, `GET /agents/:id/runs/:runId`; a lista `GET /agents/:id/runs` traz os três campos novos mas **não** os passos). O app web, porém, ignora tudo isso: `runSchema` (`apps/app/src/features/runs/types.ts`) não conhece os campos novos e `RunsList` mostra só status, origem, duração, modelo, entrada e saída/erro.

Resultado: o operador só vê os passos chamando a API à mão. Para um run que falhou por `max_iterations` ou `timeout`, o app mostra apenas a mensagem de erro, sem dizer o que o agente tentou. O histórico de runs vive dentro do painel de detalhe do agente (`AgentDetailSheet`, um Sheet), então o painel de passos abre **sobre** outro Sheet.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador único (uso privado/local) que roda agentes e diagnostica o resultado. |
| Decisão ou ação que muda | O operador passa a entender, sem chamar a API, por que um run terminou assim (qual tool o agente chamou, com que entrada, o que voltou, em qual iteração parou e por quê) e a ajustar instruções ou tools do agente com base nisso. |
| Resultado esperado       | Todo run do histórico mostra iterações e motivo de parada; um clique abre o passo a passo completo, legível e acessível; runs antigos (sem passos) continuam legíveis. |
| Métrica de sucesso       | 100% dos runs novos exibem iterações e motivo de parada; o painel mostra todos os campos do passo definidos na spec 0008 (R4); o operador identifica a tool, a entrada e o resultado de cada chamada sem abrir a API ou o banco. |

## 4. Requisitos

### 4.1 Vocabulário e rótulos (pt-BR)

| Valor da API | Rótulo na tela |
| --- | --- |
| `stopReason: goal_achieved` | Objetivo alcançado |
| `stopReason: max_iterations` | Limite de iterações |
| `stopReason: timeout` | Tempo esgotado |
| `stopReason: error` | Erro |
| `decision: final_answer` | Resposta final |
| `decision: tool_calls` | Chamou tools |
| `decision: error` | Erro |
| estados do loop (`idle`, `perceiving`, `reasoning`, `acting`, `observing`, `completed`, `failed`) | Ocioso, Perceber, Raciocinar, Agir, Observar, Concluído, Falhou |
| `iterations: n` | "1 iteração", "n iterações" (0: "Sem iterações") |

Valores desconhecidos (API mais nova que o app) aparecem como vêm, sem quebrar a tela.

### 4.2 Requisitos

| ID  | Requisito | Prioridade | Critério de aceite |
| --- | --------- | ---------- | ------------------ |
| R1  | O app valida os campos novos do `Run` | Must | Given a API da spec 0008, When o app lista, roda ou abre um run, Then `runSchema` exige `goal` (string), `iterations` (inteiro ≥ 0) e `stopReason` (string); existe um schema de detalhe com `steps`, cujos campos de rótulo (`decision`, `from`/`to` das transições, `stopReason`) também são strings, de modo que **valor desconhecido nunca derruba a lista nem o painel** (o rótulo cai no valor cru, §4.1); `status` continua `completed`/`failed`; resposta que não bate com o schema vira o erro de resposta inválida já usado pelo app (`invalidResponseError`). |
| R2  | Resumo do run mostra iterações e motivo de parada | Must | Given um run no histórico, Then o item mostra "N iteração(ões)" e o rótulo do `stopReason` junto de status/duração/modelo, sem usar só cor para diferenciar (texto sempre presente), e continua mostrando Entrada e Saída/Erro como hoje. |
| R3  | Botão "Ver passos" por run | Must | Given um run com `iterations ≥ 1`, Then o item tem um botão "Ver passos" cujo nome acessível é único por run ("Ver passos do run de <data e hora de `startedAt`>") e que abre o painel de passos desse run, um diálogo com título "Passos do run" e descrição (data de início e modelo); Given `iterations = 0`, Then o botão continua disponível e o painel mostra o estado vazio (R6) sem chamar a API. |
| R4  | Painel de passos carrega o detalhe sob demanda | Must | Given o painel aberto de um run com passos, When abre, Then o app faz **uma** requisição `GET /agents/:agentId/runs/:runId`, mostra "Carregando passos…" enquanto espera, reaproveita o resultado em cache ao reabrir o mesmo run **sem nova requisição** (os passos de um run gravado não mudam; o `staleTime` padrão do app é 0, então a query de detalhe define `staleTime` infinito) e não faz requisição enquanto o painel está fechado. |
| R5  | Conteúdo de cada passo | Must | Given um run com passos, Then o painel lista os passos em ordem de `iteration` e cada passo mostra: número da iteração, rótulo da decisão, duração formatada (`formatDuration`), o texto do modelo (`thought`) quando houver, cada tool chamada (`toolId` e entrada) com a observação correspondente (por `toolCallId`: indicador **Sucesso**/**Erro** em texto + conteúdo), observações sem chamada correspondente (ex.: excedente do limite) também aparecem identificadas pela tool, tool chamada **sem** observação (passo interrompido por tempo limite) mostra "Sem resultado registrado", e a sequência de transições do passo (`de → para`, com os rótulos da §4.1). A entrada da tool e o conteúdo da observação aparecem exatamente como a API os devolve (texto serializado, sem reformatar). Passo com `decision: error` não tem texto próprio: mostra o rótulo "Erro" e a causa fica no `error` do cabeçalho (R6). |
| R6  | Cabeçalho e estado vazio | Must | Given o painel aberto, Then o cabeçalho, montado com o resumo do run já em memória (aparece de imediato, antes do detalhe chegar), mostra o objetivo (`goal`), o status do run, o rótulo do motivo de parada, as iterações, a duração e, se `status = failed`, o `error`; Given um run sem passos (`iterations = 0`: runs anteriores à spec 0008 e runs encadeados ignorados), Then mostra "Sem passos registrados para este run." e **não** chama a API. |
| R7  | Estado de erro do detalhe | Must | Given falha ao buscar o detalhe, Then o painel mostra um alerta com a mensagem da API e o botão "Tentar novamente"; Given `404` (run ou agente removido), Then a mensagem é "Run não encontrado." e o botão fecha o painel em vez de repetir; resposta inválida usa a mensagem padrão do app. |
| R8  | Conteúdo não confiável como texto | Must | Given qualquer texto vindo do modelo, de tool ou do erro (`thought`, `toolCalls[].input`, `observations[].content`, `goal`, `error`), Then é renderizado só como texto (sem `dangerouslySetInnerHTML`, markdown ou links ativos), preservando quebras de linha; texto longo quebra (`wrap-anywhere`) e rola por teclado em área focável, como `RunText` hoje. O app não escreve esse conteúdo em `console`, `localStorage`, URL nem o envia a nenhum outro lugar. |
| R9  | Acessibilidade e responsividade | Must | Given teclado e leitor de tela, Then o painel tem título (`SheetTitle`) e descrição, o foco entra no painel ao abrir e volta ao botão "Ver passos" ao fechar, `Esc`, o botão Fechar e o clique no fundo do painel fecham **só** o painel de passos (o detalhe do agente por baixo continua aberto e interativo), sucesso/erro nunca dependem só de cor, dado literal (id de tool, entrada, estados) usa `translate="no"`, alvos de toque ≥ 36 px, sem overflow horizontal em 375 px, movimento respeita `prefers-reduced-motion`, contraste AA no tema escuro. |
| R10 | Run recém-executado não faz requisição extra | Should | Given um run que acabou de ser executado pelo app (a resposta do `POST` já traz `steps`), When o operador abre os passos, Then o painel usa esses passos e não faz a requisição do detalhe, **inclusive depois** de o app invalidar a lista de runs após o `POST` (a chave de cache do detalhe não pode ficar sob o prefixo invalidado da lista). |
| R11 | Retrocompatibilidade e testes | Must | Given as fixtures de run dos testes existentes do app, Then são atualizadas para o contrato novo (campos obrigatórios): `Run` de `agents-page.spec.tsx` (inclusive a API falsa, que passa a devolver os campos novos no `POST` e a atender `GET /agents/:id/runs/:runId`) e `makeRun` de `features/mascot/emission.spec.tsx`; todos os testes antigos continuam passando sem mudar o que verificam; os novos testes cobrem R1–R9 sem rede real (`fetch` simulado, como `agents-page.spec.tsx`). |
| R12 | Documentação | Should | `.docs/QA.md` (passos de QA manual do painel e novo baseline), `.docs/DESIGN.md` (padrão do painel de passos e atualização da pendência "estados de execução") e `.docs/ARCHITECTURE.md` (estrutura de `features/runs` no app) refletem a mudança; `.specs/0008` marca a pergunta da UI como resolvida por esta spec. |
| R13 | Streaming, polling, `running`, gráfico/timeline, exportar/copiar, horário das transições | Won't (neste corte) | Não implementar. |

## 5. Fluxos e estados

- **Caminho feliz:** o operador abre o detalhe de um agente, vê o histórico de runs com iterações e motivo de parada em cada item, clica em "Ver passos" de um run → abre o painel de passos sobre o detalhe → o painel mostra "Carregando passos…" e depois cabeçalho (objetivo, status, parada, iterações, duração) e a lista de passos; ele lê, por exemplo, "Iteração 1 · Chamou tools · 420 ms → `get_temperature` com `{latitude…}` → Sucesso: `{"temperature":21}` → Perceber → Raciocinar → Agir → Observar → Perceber" e "Iteração 2 · Resposta final"; fecha com `Esc` ou pelo botão e o foco volta ao "Ver passos".
- **Vazio:** run com `iterations = 0` (anterior à 0008 ou encadeamento ignorado): "Sem passos registrados para este run."; sem requisição.
- **Carregando:** `role="status"` com "Carregando passos…" e skeleton; o cabeçalho (dados do resumo, já em memória) aparece de imediato.
- **Erro:** alerta com a mensagem da API e "Tentar novamente"; `404` mostra "Run não encontrado." e oferece fechar.
- **Sucesso parcial:** passo cuja tool falhou mostra a observação com **Erro** e o conteúdo da mensagem segura; o run pode ter terminado como `completed`. Run `failed` (`max_iterations`, `timeout`, `error`) mostra todos os passos gravados, incluindo o último (decisão `error`, ou tool chamada sem resultado quando o tempo esgotou durante a execução), e o erro no cabeçalho.
- **Cancelamento/retry:** fechar o painel cancela a requisição em andamento (via `AbortSignal` do React Query); reabrir refaz a busca só se não houver cache.
- **Run em andamento:** não existe na UI; o run é síncrono (o app só vê runs já gravados).

## 6. Acceptance Criteria

- [x] Given a API devolvendo runs com `goal`, `iterations` e `stopReason`, When o histórico carrega, Then cada item mostra "N iteração(ões)" e o rótulo do motivo de parada e continua mostrando entrada e saída/erro.
- [x] Given `stopReason` desconhecido na lista, Then o item mostra o valor cru e a lista não quebra.
- [x] Given um run com 2 passos, When clico em "Ver passos", Then o painel abre, faz exatamente uma requisição `GET /agents/:agentId/runs/:runId` e lista as iterações 1 e 2 em ordem.
- [x] Given o passo 1 com uma tool chamada e a observação `ok: true`, Then o painel mostra o `toolId`, a entrada, "Sucesso" e o conteúdo; Given `ok: false`, Then mostra "Erro" em texto e o conteúdo.
- [x] Given uma observação sem tool call correspondente, Then ela aparece mesmo assim, identificada pela tool.
- [x] Given um passo com `thought`, Then o texto aparece; Given `thought: null`, Then a seção não aparece.
- [x] Given as transições de um passo, Then aparecem como sequência com rótulos em pt-BR (ex.: "Ocioso → Perceber → Raciocinar → Concluído").
- [x] Given o painel aberto, Then o cabeçalho mostra objetivo, status, motivo de parada, iterações, duração e, em run `failed`, o erro.
- [x] Given um run com `iterations = 0`, When abro os passos, Then vejo "Sem passos registrados para este run." e nenhuma requisição de detalhe é feita.
- [x] Given o detalhe retornando `500`, Then vejo o alerta com a mensagem e "Tentar novamente", e ao clicar a busca é refeita; Given `404`, Then vejo "Run não encontrado." e posso fechar o painel.
- [x] Given resposta do detalhe fora do schema, Then vejo a mensagem padrão de resposta inválida.
- [x] Given texto do modelo ou de tool contendo `<script>`, `<img onerror>` ou markdown/link, Then aparece literalmente como texto, sem executar nem virar link.
- [x] Given texto longo sem espaços, Then quebra dentro do painel, sem overflow horizontal em 375 px, e a área rola e recebe foco por teclado.
- [x] Given o painel aberto sobre o detalhe do agente, When pressiono `Esc` (ou uso o botão Fechar, ou clico no fundo do painel de passos), Then só o painel de passos fecha, o detalhe do agente continua aberto e o foco volta ao botão "Ver passos".
- [x] Given um passo com tool chamada e nenhuma observação para ela, Then o painel mostra "Sem resultado registrado" para essa chamada.
- [x] Given um passo com `decision: error`, Then o painel mostra o rótulo "Erro" e o `error` do run aparece no cabeçalho.
- [x] Given entrada de tool `{"a":1}` e conteúdo `{"ok":true}`, Then o painel mostra exatamente esses textos, sem reformatar.
- [x] Given que abri e fechei o painel de um run e o abro de novo, Then não há segunda requisição de detalhe.
- [x] Given um passo com `decision` ou transição de valor desconhecido, Then o painel mostra o valor cru e não quebra.
- [x] Given dois runs no histórico, Then os botões "Ver passos" têm nomes acessíveis distintos.
- [x] Given um run recém-executado pelo app com `steps` na resposta do `POST` e a lista de runs já revalidada após o `POST`, When abro os passos, Then não há requisição de detalhe (Should, R10).
- [x] Given a suíte do app, When `bun run --filter=app test` roda, Then os testes antigos (com fixtures atualizadas) e os novos passam, sem rede real.
- [x] Given `bun run lint`, `bun run check-types` e `bun run build`, Then passam na raiz.

## 7. O que fazer

1. **Contrato do app** (`apps/app/src/features/runs/types.ts`, `api.ts`): estender `runSchema` com `goal`, `iterations`, `stopReason`; criar o schema/tipo do passo (`RunStep`, tool call, observação, transição) e `runDetailSchema` (`Run` + `steps`); rótulos pt-BR da §4.1 (com fallback para valor desconhecido); `getRun(agentId, runId, signal)`; `runAgent` passa a validar com o schema de detalhe (o `POST` traz `steps`).
2. **Dados** (`hooks.ts`): `runKeys.detail(agentId, runId)` (fora do prefixo de `runKeys.list`, para a invalidação da lista não revalidar o detalhe) e `useRunDetailQuery(agentId, runId, { enabled })` com `staleTime` infinito; no `onSuccess` do `useRunAgent`, semear o cache do detalhe com a resposta do `POST` (R10) e manter a lista sem `steps`.
3. **Componentes** (`features/runs/components/`): `run-steps-sheet.tsx` (Sheet com cabeçalho e estados) e `run-step-item.tsx` (iteração, decisão, `thought`, chamadas + observações, transições), reutilizando `Sheet`, `Alert`, `Skeleton`, `Button`, `formatDuration` e o padrão de `RunText` (extraí-lo para ser reaproveitado, sem mudar o visual atual); atualizar `RunItem` com iterações, motivo de parada e o botão "Ver passos".
4. **Acessibilidade:** título e descrição do Sheet, foco de volta ao botão que abriu (`SheetTrigger` ou `onCloseAutoFocus`, conforme `.docs/DESIGN_SYSTEM.md`), `Esc` só no painel de cima (verificar o comportamento de Sheet sobre Sheet na biblioteca instalada), `translate="no"` em dado literal, texto de status junto de qualquer indicador de cor.
5. **Testes** (Vitest + Testing Library, como `agents-page.spec.tsx`): atualizar as fixtures de run (`agents-page.spec.tsx`, incluindo a API falsa, e `emission.spec.tsx`); casos da §6, incluindo `Esc` com Sheet sobre Sheet, texto malicioso, `404`/`500`, vazio sem requisição e semeadura do cache.
6. **Verificação manual** em navegador (375/768/1280, teclado, foco, contraste, console). Com Postgres e `OPENAI_API_KEY`, contra a API local e um agente que use `get_temperature`; sem eles, contra um mock fiel ao contrato da spec 0008 (como nas specs 0002 e 0003), declarando no relatório que não foi contra a API real.
7. **Documentação:** `.docs/QA.md`, `.docs/DESIGN.md`, `.docs/ARCHITECTURE.md`, `.docs/AGENTS.md` (baseline); marcar a pergunta da UI como resolvida na spec 0008.

## 8. O que não fazer

- Não alterar API, banco, domínio, migrations nem o contrato da spec 0008.
- Não renderizar conteúdo do modelo/tool como HTML, markdown ou link; não usar `dangerouslySetInnerHTML`.
- Não logar nem guardar `goal`, `thought`, entradas ou resultados de tool em `console`, `localStorage`, URL ou telemetria.
- Não buscar o detalhe de todos os runs da lista (N+1); só do run cujo painel está aberto.
- Não adicionar polling, streaming, status "em andamento" nem dependência nova (biblioteca de gráfico, markdown, etc.).
- Não depender só de cor para sucesso/erro; não esconder informação só em `title`/tooltip.
- Não quebrar os testes atuais nem mudar o que eles verificam.
- Não refatorar além do necessário (extração de `RunText` é permitida se o visual atual não mudar).

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | API da spec 0008 (`goal`, `iterations`, `stopReason`, `steps`, `GET /agents/:id/runs/:runId`) implementada e verificada em testes; **não** verificada contra Postgres real nem contra a OpenAI. | Testes do app com `fetch` simulado; verificação manual com a API local registrada como pendência se o banco/chave faltarem. |
| Risco       | Sheet sobre Sheet (detalhe do agente + passos): foco preso, `Esc` fechando os dois, scroll duplo ou `z-index`. | R9 e teste dedicado; se a biblioteca não tratar aninhamento, a decisão é levada ao usuário (ex.: trocar o detalhe pelo painel de passos) em vez de improvisar. |
| Risco       | Passos trazem entrada/saída de tools (dado externo ou sensível) e texto livre do modelo (injeção via conteúdo). | Só texto (R8), sem links ativos, sem persistir/logar no app; a API já redige segredos (spec 0008 R14). |
| Risco       | Texto grande (até 2 000 caracteres por campo, 5 iterações, até 5 tool calls cada) torna o painel longo e pesado em 375 px. | Áreas de texto com altura máxima e rolagem, como `RunText`; painel rola por inteiro. |
| Risco       | Contrato do app mais estrito que a API quebra a lista inteira se a API mudar um enum. | `stopReason` e rótulos com fallback para valor desconhecido (R1); demais campos seguem o schema da spec 0008. |
| Risco       | Invalidar `runKeys.list` após o `POST` revalida também chaves de detalhe sob o mesmo prefixo, o que causaria requisição extra e quebraria R10. | Chave de detalhe fora do prefixo da lista (§7.2) e critério dedicado na §6. |
| Risco       | Muitas áreas de texto focáveis por teclado (até 5 passos × várias chamadas) deixam a navegação longa. | Seguir o padrão atual de `RunText` (altura máxima, rolagem, foco); revisar no QA manual e, se ruim, tornar focável só quem transborda. |
| Dependência | Fixtures de run em vários testes do app (ex.: `agents-page.spec.tsx`, que já tem 1 teste intermitente do catálogo de tools, fora desta spec). | Atualizar as fixtures no mesmo corte; registrar o intermitente como pré-existente, sem mascarar. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun run lint`, `bun run check-types`, `bun run build` (raiz)
  - `bun run --filter=app test` (e `bun run --filter=api test` / `test:e2e` para confirmar que nada da API mudou)
  - `bun run dev` com a API local (Postgres e `OPENAI_API_KEY`): rodar um agente com `get_temperature` liberada e abrir os passos pelo app; sem banco/chave, o app é verificado contra um mock fiel ao contrato da spec 0008 e isso é declarado como limite da verificação.
- **Evidência esperada:**
  - Testes do app cobrindo R1–R9 e R11 passando; nenhum arquivo de `apps/api` alterado.
  - Verificação manual em 375/768/1280 com teclado e leitor de tela, console sem erros.
- **Comportamento observável:** cada run do histórico mostra iterações e motivo de parada; "Ver passos" abre um painel com o passo a passo (decisão, tools com entrada, observações, transições, duração), `Esc` fecha só o painel e o foco volta ao botão; run antigo mostra "Sem passos registrados para este run."; falha de rede mostra erro com "Tentar novamente".

**Resultado da verificação (2026-12-10):** `bun run lint`, `bun run check-types` e `bun run build` passam; `bun run --filter=app test` 170 passam (1 teste intermitente do catálogo de tools, fora desta spec, falha em cerca de metade das execuções); API sem mudança (235 unitários e 72 e2e passam). Browser (1280/768/375 px, console sem erros, sem overflow) contra a API local já em execução, só com `GET`: painel de um run com 1 iteração, estado vazio de run antigo, `Esc`/Fechar fechando só o painel com o foco de volta ao botão. **Não verificado:** painel com tool call na API real (os runs reais existentes não chamaram tools; coberto só por testes), contraste medido por ferramenta e leitor de tela real. A pergunta do Sheet sobre Sheet foi respondida: funciona (testes e browser), sem necessidade de trocar o padrão.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Decisão (usuário, 2026-12-10): os passos aparecem num **painel lateral (Sheet)** aberto por "Ver passos", e não inline no item do histórico. | Define R3/R9 e o risco do Sheet sobre Sheet. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-10): o cabeçalho do painel **mostra o "Objetivo" (`goal`)**, mesmo hoje igual à entrada. | Pequena repetição com o campo "Entrada" do histórico; prepara a tela para quando o objetivo divergir da entrada. | Não (confirmada) | Usuário/produto |
| Premissa: o detalhe é buscado só ao abrir o painel (sem prefetch na lista); o cache do React Query evita nova busca ao reabrir porque os passos de um run gravado são imutáveis (`staleTime` infinito; o padrão do app é 0). | Evita N+1; primeira abertura mostra "Carregando passos…"; se a API passar a alterar passos, o cache precisa de invalidação. | Não | Engenharia |
| Premissa: o run da API é sempre completo (`goal`, `iterations`, `stopReason` presentes desde a spec 0008); o app não trata resposta de API anterior à 0008. | Fixtures e schemas exigem os campos; app e API são publicados juntos (uso local). | Não | Engenharia |
| Premissa: run com `iterations = 0` não chama a API (a lista já diz que não há passos). | Evita requisição inútil; vale para runs anteriores à 0008 e encadeamentos ignorados. | Não | Engenharia |
| Premissa: o app não mostra `startedAt` dos passos nem `at` das transições; só a ordem e a duração por passo. | Menos ruído; pode virar melhoria se for útil no diagnóstico. | Não | Produto |
| Premissa: a ordem de exibição dos passos é a da API (`iteration` crescente), sem reordenar no app. | Mantém a API como fonte de verdade. | Não | Engenharia |
| Premissa: textos da interface em pt-BR; rótulos da §4.1 definidos aqui. | Consistência com a UI atual. | Não | Produto |
| Resolvida (2026-12-10): o Sheet sobre Sheet funcionou (testes de `Esc`, Fechar, clique no fundo e foco; browser), então o padrão fica. | Nenhum. | Não | Usuário/produto |
| Pergunta: manter entrada/saída de tools gravadas e visíveis para sempre ou ter política de retenção? | Privacidade e tamanho do banco (mesma pergunta das specs 0003 e 0008). | Não (default: até o agente ser removido) | Usuário/produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-10 | Implementada (status `concluída`); critérios da §6 marcados; resultado da verificação registrado na §10; pergunta do Sheet sobre Sheet resolvida. | Entrega da spec. |
| 2026-12-10 | Spec criada a partir do pedido do usuário (UI dos passos do loop do agente), com as decisões "painel lateral (Sheet)" e "mostrar o Objetivo". | A spec 0008 deixou a interface dos passos fora do corte (§1 e §11). |
| 2026-12-10 | Refinamento (patch) contra o código do app: R1 passa a validar `stopReason`/`decision`/estados como string (o enum contradizia "valor desconhecido não derruba"); R4 troca "`staleTime` padrão" (que é 0 no app) por `staleTime` infinito do detalhe; R5 cobre tool sem observação, passo `error` e texto sem reformatar; R3 define nome acessível único e título do painel; R6 diz de onde vem o cabeçalho; R9 inclui Fechar e clique no fundo; R10 exige chave de cache fora do prefixo invalidado; R11 lista as fixtures a atualizar (`agents-page.spec.tsx` com API falsa e `emission.spec.tsx`); novos critérios na §6; riscos e verificação manual realista (§9, §10); status `pronta`. | Auditoria: critério factualmente errado, contradição interna, lacunas de estado e armadilha de invalidação de cache que quebraria o R10. |
