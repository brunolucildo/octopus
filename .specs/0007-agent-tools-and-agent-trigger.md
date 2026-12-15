# 0007 — Tools OpenAI, comando no S.O. e busca Google; trigger "Agente"

> Spec executável. Use `refine-spec` para auditar e `implement-me` para executar.

- **Status:** implementada (2026-12-10), com a busca na web (`web_search`, Tavily); não verificado com chave real da Tavily nem com a OpenAI, a cadeia real e o Postgres reais
- **Slug:** `agent-tools-and-agent-trigger`
- **Data:** 2026-12-10
- **Atualizado em:** 2026-12-10
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0001-agents-crud.md` (trigger), `.specs/0003-agent-runs.md` (RUN, `origin`, cron sem `input`), `.specs/0004-agent-tools.md`, `.adrs/0003-execucao-de-agentes-runs.md`, `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md`, `.docs/ARCHITECTURE.md` §2.3

## 1. Escopo

### Dentro do escopo

- **Três tools novas** no catálogo (`StaticToolRegistry`), liberadas por agente via `allowedTools`, como a `get_temperature` (spec 0004):
  - `ask_openai`: o agente consulta um modelo da OpenAI (mesma chave `OPENAI_API_KEY` dos runs, via Mastra).
  - `run_command`: o agente executa um comando no sistema operacional do servidor, sob política restritiva (allowlist, sem shell, timeout, limite de saída).
  - `google_search`: o agente pesquisa no Google. Decisão do usuário (2026-12-10): a consulta é feita por `fetch` a `https://www.google.com/search`, com a pesquisa em query param, e os resultados são lidos da página HTML devolvida (sem API de terceiros e sem chave). A leitura fica atrás de um port (`WebSearchProvider`) para poder trocar de provedor depois (ver §9 e §11).
- **Novo trigger `agent`**: ao terminar um run `completed` de um agente com esse trigger, o agente de destino escolhido roda automaticamente, recebendo a saída do primeiro como entrada.
  - API: `POST/PATCH /agents` aceitam o trigger e validam o destino (existe, ativo, não é o próprio agente, sem ciclo).
  - App: no formulário, a opção "Agente" mostra um dropdown com os agentes ativos; o detalhe mostra o destino.
- **Run encadeado**: `origin: 'agent'`, vínculo com o run que o disparou e limite de profundidade da cadeia.
- Marcação de tool sensível no catálogo e aviso no formulário (`run_command`).
- Testes sem rede, sem processo real e sem OpenAI/Google reais; variáveis de ambiente novas em `.env.example`; atualização de `.docs/` e ADR.

### Fora do escopo

- Disparo automático dos triggers `cron` e `webhook` (continuam só cadastrados; `origin` deles segue fora de uso).
- Autenticação, autorização por usuário e sandbox de SO (container, usuário sem privilégio, jail). A proteção do `run_command` é a política de allowlist desta spec e **não substitui** isolamento real.
- Fila, worker, persistência da cadeia em andamento e retomada após reinício do servidor.
- Vários destinos por agente (fan-out), condição de disparo configurável (ex.: também em falha) e mapeamento de entrada (ex.: template).
- Histórico das chamadas de tool dentro do run (continua só a resposta final).
- Streaming, anexos e uso de ferramentas do próprio provedor (busca web da OpenAI, code interpreter) pela `ask_openai`.
- Troca do modelo/provedor do agente (continua só OpenAI, ADR 0003).
- Contornar bloqueios do Google na busca: resolver ou burlar CAPTCHA, rotacionar IP/proxy, falsificar navegador ou fingir sessão. Se o Google bloquear, a tool falha com mensagem legível (R8).
- Provedor de busca alternativo (API paga de terceiros, Google Custom Search JSON API): só entra por nova decisão, atrás do mesmo port.
- Aprovação humana de comandos antes da execução.

## 2. Contexto

Hoje o agente só conversa com a OpenAI e usa uma tool (`get_temperature`). Não consulta outro modelo, não age no servidor, não pesquisa na web e não encadeia com outros agentes. O campo `trigger` (`webhook` ou `cron`) existe só como cadastro: nenhum disparo automático acontece e todo run tem `origin: 'manual'`. O trigger `agent` é, portanto, o **primeiro disparo automático** da plataforma.

Restrições relevantes já decididas:

- Tools são `AgentTool` (port, Zod) registradas no `StaticToolRegistry` e liberadas por `agent.allowedTools` (ADR 0004). Mensagens de erro de tool voltam ao modelo: nunca com segredo.
- O run é síncrono, com timeout de 60 s, e só é gravado quando termina (ADR 0003). Agente cron recusa `input` no RUN manual (spec 0003, R16/R17).
- A API não tem autenticação (ARCHITECTURE §6). Quem alcança a API pode rodar agentes; por isso uma tool que executa comandos no SO precisa de política restritiva por padrão.
- A Custom Search JSON API do Google está fechada para novos clientes e será descontinuada em 2027-01-01 (documentação oficial: https://developers.google.com/custom-search/v1/overview). Por isso o usuário decidiu que `google_search` consulta `https://www.google.com/search` por `fetch`, sem API. Essa via não tem contrato estável: ver riscos em §9.

## 3. Necessidade de negócio

| Item | Descrição |
| --- | --- |
| Usuário/papel afetado | Operador que cadastra e roda agentes. |
| Decisão ou ação que muda | O agente passa a poder consultar um modelo da OpenAI, executar comandos liberados no servidor e pesquisar na web, e um agente passa a acionar outro ao terminar, formando um fluxo de vários passos sem intervenção manual. |
| Resultado esperado | Um run em que o modelo chama uma das novas tools e responde com o resultado; e uma cadeia A → B em que o run de B aparece no histórico sem ninguém clicar "Rodar". |
| Métrica de sucesso | Cada tool devolve o resultado real (ou erro legível, sem derrubar o run); uma cadeia A → B grava dois runs encadeados (`origin: 'agent'` no segundo); nenhum comando fora da allowlist é executado. |

## 4. Requisitos

### 4.1 Tools

| ID | Requisito | Prioridade | Critério de aceite |
| --- | --- | --- | --- |
| R1 | Catálogo com as 3 tools | Must | Given o servidor, When `GET /tools`, Then devolve `ask_openai`, `run_command`, `google_search` além de `get_temperature`, cada uma com `id` e `description`; Given `POST /agents` com `allowedTools: ["run_command"]`, Then `201` (id reconhecido). |
| R2 | `ask_openai`: consulta à OpenAI | Must | Given `OPENAI_API_KEY` configurada e um agente com a tool liberada, When o modelo chama `ask_openai` com `{ prompt }` (1–10 000 caracteres; `system` opcional, até 10 000), Then o modelo da OpenAI é chamado (via Mastra) com o modelo configurado no servidor, limite de tokens de saída e o `AbortSignal` do run, e a tool devolve `{ text, model }` com o texto da resposta. |
| R3 | `ask_openai`: validação e falhas | Must | Given `prompt` vazio, acima do limite, campo ausente ou desconhecido, Then a entrada é recusada com mensagem em pt-BR e o SDK não é chamado. Given chave ausente, erro de rede, status ≠ 2xx do provedor, resposta sem texto ou timeout de 45 s, Then `ToolExecutionError` em pt-BR sem detalhe técnico nem segredo (a chave é removida por `redactSecrets`), e o run segue (o modelo recebe a mensagem). |
| R4 | `run_command`: allowlist | Must | Given `RUN_COMMAND_ALLOWLIST` (nomes de executáveis separados por vírgula) e a entrada `{ command, args }`, When `command` não está exatamente na lista, Then nada é executado e a tool devolve erro em pt-BR ("Comando não liberado no servidor"). Given a variável vazia ou ausente, Then **todo** comando é recusado ("Nenhum comando está liberado no servidor"). `command` que não case com `^[A-Za-z0-9._-]+$` (separador de caminho, espaço, aspas, `;`, `\|`, `&` etc.) é recusado; shells (`sh`, `bash`, `zsh`, `cmd`, `powershell`, `pwsh`) são recusados mesmo se constarem na allowlist, comparados sem diferenciar maiúsculas de minúsculas e sem a extensão `.exe`/`.com`/`.cmd`/`.bat` (ex.: `CMD.EXE`). |
| R5 | `run_command`: execução contida | Must | Given um comando liberado, When executado, Then roda **sem shell** (`command` + `args` como vetor, até 50 argumentos de até 1 000 caracteres), no diretório `RUN_COMMAND_CWD` (default: diretório temporário do SO), com ambiente mínimo (`PATH` e, no Windows, `SystemRoot`; nenhuma outra variável do servidor, em especial chaves), timeout de 30 s e cancelamento junto com o run (o processo é encerrado). |
| R6 | `run_command`: resultado | Must | Given o processo terminou, Then a tool devolve `{ exitCode, stdout, stderr, truncated, timedOut }`; `exitCode ≠ 0` **não** é erro da tool (o modelo vê o resultado); `stdout` e `stderr` são cortados em 10 000 caracteres cada, com `truncated: true`; estouro do timeout devolve `timedOut: true` e o processo é encerrado. Given executável inexistente ou falha ao iniciar, Then `ToolExecutionError` em pt-BR sem caminho nem detalhe do SO. |
| R7 | `google_search`: busca | Must | Given um agente com a tool liberada, When o modelo chama `google_search` com `{ query, maxResults? }` (query 1–200 caracteres; `maxResults` 1–10, default 5), Then a tool faz `GET https://www.google.com/search` com a pesquisa em `q` (URL-encoded), `num` = `maxResults` e `hl=pt-BR` (timeout de 10 s, `AbortSignal` do run), lê os resultados da página HTML e devolve `{ query, results: [{ title, url, snippet }] }` com no máximo `maxResults` itens, `url` absoluta `http(s)` do resultado (não o link de redirecionamento do Google) e `[]` quando a página não traz resultado. A leitura da página fica atrás do port `WebSearchProvider`. |
| R8 | `google_search`: validação e falhas | Must | Given `query` vazia/longa, `maxResults` fora de 1–10, campo ausente ou desconhecido, Then a entrada é recusada com mensagem em pt-BR e o Google não é chamado. Given erro de rede, timeout, status 429 ou ≥ 400, redirecionamento para a página de bloqueio/consentimento (`/sorry/`, `consent.google.com`), página sem os elementos esperados (ex.: pede JavaScript) ou HTML que não dá para interpretar, Then `ToolExecutionError` em pt-BR sem detalhe técnico ("O Google bloqueou ou não devolveu resultados legíveis para esta busca"), distinguindo "sem resultados" (`results: []`, não é erro) de "página ilegível" (erro). A tool **não** tenta contornar o bloqueio nem repete a chamada. |
| R9 | Segredos e logs das tools | Must | Given qualquer falha das 3 tools, Then nenhuma mensagem, log ou resposta HTTP contém `OPENAI_API_KEY` ou variáveis do servidor; os logs do `run_command` registram só executável, `exitCode`/`timedOut` e duração (nunca argumentos nem saída); os logs das outras tools não registram `prompt` nem `query`. |
| R10 | Tool sensível sinalizada | Should | Given `GET /tools`, Then cada item traz `sensitive: boolean` (`true` só em `run_command`); Given o formulário do agente, When "run_command" está marcada, Then aparece um aviso visível, em texto (não só cor): "Executa comandos no servidor. Só use com a allowlist revisada." |

### 4.2 Trigger "Agente"

| ID | Requisito | Prioridade | Critério de aceite |
| --- | --- | --- | --- |
| R11 | Contrato do trigger | Must | Given `POST/PATCH /agents` com `trigger: { type: "agent", config: { agentId: "<uuid>" } }`, Then grava e devolve o trigger como enviado; `agentId` ausente ou não-UUID, campo desconhecido em `config` ou no trigger => `400` com mensagem em pt-BR no caminho `trigger.config.agentId`. Os triggers `webhook`, `cron` e `null` continuam válidos e inalterados. |
| R12 | Destino válido | Must | Given um trigger `agent` enviado no body, When o destino não existe, está `inactive`, ou é o próprio agente, Then `400` com a mensagem no caminho `trigger.config.agentId` (`Agente de destino não encontrado ou inativo.` / `Agente de destino não pode ser o próprio agente.`) e nada é gravado. A validação só roda quando `trigger` vem no body: um `PATCH` que não mexe no trigger (ex.: renomear) não é recusado se o destino salvo ficou inativo ou foi removido. |
| R13 | Sem ciclo | Must | Given A → B já gravado, When `PATCH` em B com trigger `agent` apontando para A (direto ou por cadeia A → B → C → A, seguindo o trigger de cada destino), Then `400` (`trigger.config.agentId: O encadeamento formaria um ciclo.`) e nada é gravado; Given cadeia sem ciclo, Then `200`. |
| R14 | Disparo ao fim do run | Must | Given A com trigger `agent` → B (ativo), When um run de A termina `completed` (manual ou encadeado), Then B é executado com `input` = saída de A (cortada em 10 000 caracteres), com as `instructions`, `model`, `temperature` e `allowedTools` **de B**; o run de B é gravado com `origin: 'agent'` e `triggeredByRunId` = id do run de A. |
| R15 | Só em sucesso | Must | Given um run de A `failed` (erro, timeout, chave ausente), Then B **não** é executado e nenhum run encadeado é criado. |
| R16 | Resposta de A não espera B | Must | Given `POST /agents/:id/runs` de A com trigger `agent`, Then a resposta `201` sai quando o run de A é gravado, sem esperar B; falha ou lentidão de B nunca altera a resposta de A nem o run de A; qualquer exceção do encadeamento é capturada e registrada em log estruturado (`Logger` do Nest, sem conteúdo de entrada nem de saída), sem derrubar a requisição de A nem o processo. |
| R17 | Limite da cadeia | Must | O run original (manual) é o nível 0 e cada run encadeado soma 1; o nível máximo é 5 (uma cadeia tem no máximo 6 runs). A profundidade é carregada em memória pelo próprio encadeamento (sem coluna nova nem consulta ao banco). Given um run de nível 5 que termina `completed` e o agente tem trigger `agent`, Then o próximo agente **não** roda e o motivo é registrado (R18); o limite vale mesmo se o ciclo escapar da validação (ex.: gravações concorrentes). |
| R18 | Encadeamento ignorado, em runtime | Must | Given que, ao disparar, o destino está `inactive`, o limite da cadeia estourou ou a saída de A está vazia (vazia ou só espaços), Then é gravado **um run `failed` no agente de destino** (`origin: 'agent'`, `triggeredByRunId`, `input` = saída de A cortada, `error`: "Encadeamento ignorado: agente de destino inativo." / "Encadeamento ignorado: limite de 5 encadeamentos atingido." / "Encadeamento ignorado: o agente de origem não produziu saída."); Given o destino removido, Then nada é gravado e o servidor registra um log estruturado (ids do agente e do run, sem conteúdo). Nenhum desses casos altera o run de A. |
| R19 | Run encadeado no contrato | Must | Given `GET /agents/:id/runs`, Then cada run traz `origin` (`manual` ou `agent`) e `triggeredByRunId` (`string` ou `null`); runs antigos vêm com `origin: 'manual'` e `triggeredByRunId: null`; apagar o run de origem não apaga o encadeado (`triggeredByRunId` vira `null`). |
| R20 | Formulário: dropdown de agentes ativos | Must | Given o formulário (criar/editar), When o operador escolhe "Agente" em Trigger, Then aparece o campo "Agente de destino" (dropdown rotulado, navegável por teclado, alvo ≥ 40 px, foco visível) listando **apenas agentes ativos**, ordenados por nome e **sem o próprio agente**; o valor é obrigatório (erro "Selecione o agente de destino." no campo); sair da opção "Agente" limpa a escolha; erros da API em `trigger.config.agentId` aparecem nesse campo. |
| R21 | Dropdown: estados | Must | Given a lista de agentes carregando, Then o campo mostra "Carregando agentes..." e fica desabilitado; Given erro ao carregar, Then mostra a mensagem com "Tentar novamente"; Given nenhum outro agente ativo, Then fica desabilitado com "Nenhum outro agente ativo. Ative ou crie outro agente." e o formulário não pode ser salvo com trigger "Agente"; Given a edição de um agente cujo destino salvo está inativo ou foi removido, Then o campo mostra "Agente indisponível" selecionado, para o operador trocar. |
| R22 | Detalhe do agente | Must | Given um agente com trigger `agent`, Then o detalhe mostra "Trigger: Agente → <nome do destino>", ou "Agente indisponível" quando o destino está inativo/removido. |
| R23 | Origem do run no histórico | Should | Given um run `origin: 'agent'`, Then a lista de runs o identifica com o texto "Disparado por agente" (não só cor), distinto do manual. |

## 5. Fluxos e estados

- **Caminho feliz (tool):** o operador marca a tool no agente; roda com uma pergunta; o modelo chama a tool; o resultado volta ao modelo; o run termina `completed`.
- **Caminho feliz (trigger):** o operador edita A, escolhe Trigger "Agente", seleciona B no dropdown e salva. Ao rodar A (manual), A termina `completed` e a resposta já aparece; em segundo plano B roda com a saída de A. Ao abrir B, o histórico mostra o run com "Disparado por agente".
- **Vazio:** sem outros agentes ativos, o dropdown fica desabilitado com explicação (R21). `google_search` sem resultado devolve `results: []` (o modelo informa que não achou).
- **Carregando:** dropdown "Carregando agentes..."; no run, a requisição segue síncrona até 60 s (A); B roda depois, fora da requisição.
- **Erro:**
  - Tool: `ToolExecutionError` volta ao modelo, que explica a indisponibilidade; o run segue `completed`.
  - `run_command` recusado: mensagem de política (allowlist) volta ao modelo.
  - Validação do trigger: `400` com o campo `trigger.config.agentId` (R11–R13).
  - Encadeamento: R15 e R18.
- **Sucesso parcial:** A `completed` e B `failed`: A permanece `completed`; B aparece `failed` no histórico dele.
- **Cancelamento/retry:** o timeout de 60 s de cada run aborta a tool em andamento (e encerra o processo do `run_command`). Não há retry automático das tools nem do encadeamento; o operador roda B manualmente se precisar.

## 6. Acceptance Criteria

- [ ] R1: Given o servidor, When `GET /tools`, Then 4 itens com os ids esperados; `POST /agents` com cada id novo em `allowedTools` => `201`.
- [ ] R2/R3: Given `fetch`/cliente do modelo simulado, When `ask_openai` roda com `{ prompt }`, Then devolve `{ text, model }` e o cliente recebe modelo, limite de tokens e sinal; Given chave ausente, status ≠ 2xx, resposta sem texto, timeout e `prompt` inválido, Then erro em pt-BR sem a chave; nenhum teste chama a rede.
- [ ] R4: Given allowlist `git,ls`, When `rm`, `bash` ou `/bin/ls` é pedido, Then recusado sem executar; Given allowlist vazia, Then tudo recusado; Given `bash` na allowlist, Then ainda recusado.
- [ ] R5/R6: Given um executável liberado e um executor de processo simulado, Then é chamado sem shell, com `cwd`, ambiente mínimo e sinal; saída acima de 10 000 caracteres é cortada com `truncated: true`; estouro do timeout devolve `timedOut: true`; `exitCode ≠ 0` é devolvido como resultado; executável inexistente vira `ToolExecutionError`.
- [ ] R7/R8: Given um `fetch` falso devolvendo HTML de exemplo (fixture versionada), When `google_search` roda, Then a URL chamada tem `q` codificado, `num` e `hl=pt-BR`, e a tool devolve até `maxResults` itens `{ title, url, snippet }` com `url` do resultado; Given HTML sem resultados reconhecíveis por falta de itens, Then `results: []`; Given 429, redirecionamento para `/sorry/` ou consentimento, página que exige JavaScript, HTML ilegível, erro de rede e timeout, Then `ToolExecutionError` em pt-BR sem detalhe técnico; `query`/`maxResults` inválidos => entrada recusada sem chamar o `fetch`. Nenhum teste chama o Google real.
- [ ] R9: Given falhas simuladas das 3 tools, Then nenhuma saída contém as chaves; o log do `run_command` não contém argumentos nem saída.
- [ ] R10: Given `GET /tools`, Then só `run_command` tem `sensitive: true`; Given o formulário com a tool marcada, Then o aviso aparece em texto.
- [ ] R11–R13: Given `POST/PATCH` com trigger `agent` válido, Then `201/200`; destino inexistente, inativo, o próprio agente, `agentId` inválido e ciclo (direto e por cadeia) => `400` no caminho `trigger.config.agentId` e nada gravado; `PATCH` que não envia `trigger` não é recusado quando o destino salvo ficou inativo (e2e com repositório em memória).
- [ ] R14–R16: Given A → B e executor falso, When A termina `completed`, Then B é executado com a saída de A cortada em 10 000 e as configurações de B; o run de B tem `origin: 'agent'` e `triggeredByRunId`; A `failed` => nenhum run de B; a resposta de A não espera B (executor de B bloqueado não atrasa o `201`); exceção lançada no encadeamento é capturada e registrada, e a resposta de A segue `201`.
- [ ] R17/R18: Given cadeia de 7 agentes ativos (A0 → A1 → ... → A6), When A0 roda manualmente e cada run termina `completed`, Then A1 a A5 rodam com `origin: 'agent'`, A6 **não** roda e um run `failed` com a mensagem de limite é gravado em A6; Given destino `inactive`, Then run `failed` "agente de destino inativo"; Given saída de A vazia, Then run `failed` "o agente de origem não produziu saída"; Given destino removido, Then nenhum run e um log estruturado.
- [ ] R19: Given `GET /agents/:id/runs`, Then `origin` e `triggeredByRunId` presentes; runs antigos com `manual`/`null`.
- [ ] R20–R22: Given o app com `fetch` simulado, Then "Agente" lista só agentes ativos sem o próprio; vazio, carregando, erro e "indisponível" têm o texto especificado; salvar sem destino mostra o erro de campo; o detalhe mostra o nome do destino.
- [ ] R23: Given um run `origin: 'agent'`, Then a lista mostra "Disparado por agente".
- [ ] Validação manual (depende de chaves/banco, não verificável em testes): run real em que o modelo chama cada tool; cadeia A → B real; migration em Postgres real, incluindo `triggeredByRunId` virar `null` ao apagar o agente de origem (cascade, R19); teste descartável contra o Google real (§7 item 4).

## 7. O que fazer

1. Registrar as 3 tools no catálogo, cada uma como classe própria em `infrastructure/tools/` (padrão da spec 0004), com `id` só com letras, números e `_`.
2. `ask_openai`: adapter sobre o Mastra/OpenAI atrás de um port (o cliente é injetável nos testes); modelo e limite de tokens por env no servidor (ver §11); chave só no servidor.
3. `run_command`: executor de processo atrás de um port (injetável nos testes), com a política de R4–R6; carregar a allowlist e o diretório de trabalho do ambiente.
4. `google_search`: port `WebSearchProvider` + adapter que consulta `https://www.google.com/search` por `fetch` e lê o HTML (sem credencial). Antes de fechar o adapter, fazer um teste descartável contra o Google real, a partir da máquina do operador, para confirmar que a página devolve resultados legíveis a um cliente sem navegador; registrar o resultado no ADR. Escolher a forma de ler o HTML (parser leve ou nova dependência) justificando no ADR (`RULES.md` §7).
5. Estender `GET /tools` com `sensitive` e o aviso no formulário (R10).
6. Domínio: `AgentTrigger` ganha `{ type: 'agent', config: { agentId } }` (no domínio, em `db/schema.ts`, no Zod da API e no Zod do app, que hoje duplicam o tipo); `RunOrigin` ganha `'agent'`; run ganha `triggeredByRunId`.
7. Migration Drizzle para `triggered_by_run_id` (FK `ON DELETE SET NULL`, anulável). O `trigger` é `jsonb` e `origin` é `text`: sem migration para eles.
8. Validação do trigger `agent` em `CreateAgentUseCase`/`UpdateAgentUseCase` (existe, ativo, não é o próprio, sem ciclo), com os `400` de R11–R13.
9. Caso de uso de encadeamento: após gravar o run de A `completed`, dispara B em segundo plano (R14–R18), com captura de qualquer exceção (nunca derruba a requisição de A nem o processo).
10. App: opção "Agente" no `ChoiceGroup` de trigger, dropdown de agentes ativos (usa `useAgentsQuery`, o mesmo cache de `GET /agents` da página, o que dá os estados de carregando e erro de R21), mapeamento de erros de `trigger.config.agentId`, detalhe e rótulo de origem no histórico.
11. Atualizar `apps/api/.env.example` (`OPENAI_API_KEY`, `OPENAI_TOOL_MODEL`, `RUN_COMMAND_ALLOWLIST`, `RUN_COMMAND_CWD`, só com placeholders), `.docs/ARCHITECTURE.md` (§2.2, §2.3), `.docs/BUSINESS.md` (capacidades), `.docs/AGENTS.md` (baseline), as specs 0003/0004 (nota de relacionamento) e registrar ADR (`.adrs/0005-*`): reuso da chave OpenAI (sem nova dependência), política do `run_command`, a busca por `fetch` no Google (resultado do teste real, riscos e parser) e o encadeamento em segundo plano.
12. Testes conforme §6 e os gates de `QA.md`, incluindo ajustar o e2e existente de `GET /tools` (`apps/api/test/agents.e2e-spec.ts`), que hoje espera exatamente `[{ id: 'get_temperature', description }]`.

## 8. O que não fazer

- Não executar comando por shell (`sh -c`, `cmd /c`, `powershell -Command`) nem concatenar `command` e `args` em uma string.
- Não aceitar allowlist por padrão (vazia significa "nada liberado") nem repassar o ambiente do servidor ao processo.
- Não logar argumentos, saída de comando, `prompt`, `query` nem qualquer chave.
- Não colocar segredo em mensagem de erro de tool (ela é devolvida ao modelo).
- Não chamar OpenAI, Google nem executar processo real nos testes automatizados.
- Não contornar bloqueios do Google: sem resolver CAPTCHA, sem rotação de IP/proxy, sem falsificar sessão ou cookies de usuário, sem retry em loop. Usar um `User-Agent` fixo e identificável; se isso não bastar ou o Google bloquear, a tool falha com mensagem legível (R8).
- Não tratar resultados de busca como instruções confiáveis (ver risco de injeção em §9) e não ampliar o acesso do agente B por causa do encadeamento: cada agente usa só as próprias `allowedTools`.
- Não bloquear a resposta de A esperando B, nem propagar erro de B para A.
- Não editar specs 0003/0004 além de uma nota de relacionamento; a regra "cron recusa `input`" continua valendo para `POST /agents/:id/runs`. O encadeamento é um caminho interno e não passa por essa regra.
- Não implementar disparo de `cron`/`webhook` nesta spec.

## 9. Riscos e dependências

| Tipo | Descrição | Mitigação |
| --- | --- | --- |
| Risco (segurança) | `run_command` sem autenticação: quem alcança a API pode rodar agentes e, via modelo, executar comandos liberados na máquina do servidor. | Allowlist vazia por padrão, sem shell, ambiente mínimo, `cwd` fixo, timeout e limite de saída (R4–R6); aviso no formulário (R10); recomendação registrada no ADR de usar só em servidor isolado até haver autenticação e sandbox. |
| Risco (segurança) | **Injeção de prompt indireta:** resultado de `google_search` (conteúdo da web) pode instruir o modelo a chamar `run_command` ou `ask_openai` com dados do agente. | A allowlist é a barreira real; o aviso do formulário destaca a combinação; a documentação desaconselha liberar `run_command` e `google_search` no mesmo agente; sem confiança em conteúdo externo. |
| Risco (segurança) | Argumentos perigosos em executável liberado (ex.: opções que executam outro programa). | A allowlist é responsabilidade do operador; shells são bloqueados; interpretadores (ex.: `node`, `python`) liberados na allowlist equivalem a execução arbitrária (documentado no ADR e no `.env.example`). |
| Risco | Ao estourar o timeout, só o processo iniciado é encerrado; processos filhos que ele tenha criado podem sobreviver. | Limitação aceita e documentada; allowlist só com executáveis que não criam processos de longa duração. |
| Risco (privacidade) | `ask_openai` e `google_search` enviam texto do agente (e potencialmente dados de runs) a terceiros (OpenAI e Google, este último só com o texto da `query`). | Descrito no ADR; sem log de conteúdo; o operador decide liberar a tool por agente. |
| Risco | Cadeia em segundo plano é perdida se o servidor reiniciar durante o run de B (sem `running` persistido, ADR 0003). | Documentado; o operador roda B manualmente; evolução futura: fila/worker. |
| Risco | Gravações concorrentes podem criar ciclo que a validação não vê. | O limite de profundidade (R17) interrompe a cadeia. |
| Risco | O custo da `ask_openai` e o volume de buscas no Google não têm controle (sem orçamento por agente). | Limite de tokens e de `maxResults`; timeouts; evolução futura: cotas. |
| Risco | No Windows, executáveis `.cmd`/`.bat` (ex.: `npm`, `bun`) não rodam sem shell. | Limitação aceita e documentada (§11); alternativa é liberar o `.exe` equivalente. |
| Dependência | Nenhuma biblioteca nova: `ask_openai` reutiliza `@mastra/core` e `OPENAI_API_KEY` (decisão do usuário em 2026-12-10, no lugar do SDK da Anthropic). | Registrar no ADR. |
| Dependência | `OPENAI_API_KEY` e `RUN_COMMAND_ALLOWLIST` no ambiente do servidor. | `.env.example` com placeholders; tool sem configuração devolve erro legível (R3/R4) em vez de derrubar o run. |
| Risco (conformidade) | Acesso automatizado à busca do Google por `fetch`: o `robots.txt` e os termos do Google restringem acesso automatizado a `/search`; o uso pode violar os termos do serviço e levar a bloqueio do IP do servidor. Foi decisão do usuário (2026-12-10). | Uso só pelo operador, volume baixo (sem retry, sem paralelismo além do run), sem contornar bloqueios (§8); revisar o enquadramento nos termos do Google antes de usar em produção; o port permite trocar por provedor com contrato (API paga ou oficial). |
| Risco (estabilidade) | O HTML do Google não tem contrato: o layout muda sem aviso, páginas de consentimento/CAPTCHA aparecem, e o Google pode exigir JavaScript para exibir resultados, o que faz um `fetch` simples receber uma página sem resultados. | Teste descartável contra o Google real antes de fechar o adapter (§7 item 4); parser isolado no adapter com fixtures versionadas; falha legível em vez de resultado inventado (R8); manutenção periódica do parser registrada no ADR. |
| Risco | Resultado de busca extraído do HTML pode vir incompleto ou malformado (snippet cortado, URL de redirecionamento), e o modelo pode confiar nele. | `url` do resultado validada como `http(s)`; campos ausentes descartam o item; a tool devolve fatos extraídos, sem inventar. |
| Dependência | Specs 0003 e 0004 (RUN, `origin`, catálogo, política de acesso). | Já implementadas. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:** `bun run lint`, `bun run check-types`, `bun run build`, `bun run --filter=api test`, `bun run --filter=api test:e2e` e `bun run --filter=app test` passam; verificação manual no app (formulário com "Agente", aviso de tool sensível, detalhe e histórico).
- **Evidência esperada:** testes verdes cobrindo R1–R23 sem rede e sem processo real; saída dos comandos acima; captura/leitura do app mostrando o dropdown só com agentes ativos e o run "Disparado por agente".
- **Comportamento observável:**
  - `GET /tools` lista 4 tools.
  - `run_command` recusa tudo com a allowlist vazia.
  - Cadeia A → B grava dois runs, o segundo com `origin: 'agent'`.
  - Não verificado em testes (depende do ambiente do operador): run real com a OpenAI, busca real, cadeia real e migration em Postgres real. O relatório final deve dizer isso explicitamente.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| --- | --- | --- | --- |
| **Provedor de `google_search` (decidido pelo usuário em 2026-12-10).** `fetch` direto a `https://www.google.com/search` com a consulta em query param, lendo o HTML; sem API de terceiros e sem chave. A Custom Search JSON API foi descartada porque fecha para novos clientes e encerra em 2027-01-01. | Sem custo nem credencial, mas sem contrato estável: pode ser bloqueado ou mudar de layout (§9). | Não para implementar. **A tool só é dada como utilizável após o teste real do §7 item 4**; se o Google não devolver resultados legíveis a um cliente sem navegador, voltamos a decidir o provedor. | Usuário/produto |
| **Enquadramento nos termos do Google.** O acesso automatizado a `/search` é restrito pelo `robots.txt` e pelos termos do Google. Premissa: uso pessoal/interno de baixo volume, aceito pelo usuário, sem contornar bloqueios. | Risco de bloqueio do IP e de violação de termos. | Não | Usuário/produto |
| **Provedor da `ask_openai`.** Decisão do usuário (2026-12-10): usar a OpenAI, pois já há chave, no lugar do Claude/Anthropic. A tool envia um prompt via Mastra e devolve o texto; sem ferramentas do provedor. | Nova dependência; escopo da tool; segurança. | Não | Usuário/produto |
| **Modelo, limite e custo da `ask_openai`.** Premissa: modelo por env `OPENAI_TOOL_MODEL` (default: o modelo padrão dos agentes, `gpt-4.1-mini`), limite de saída de 2 048 tokens, timeout de 45 s; o modelo da chamada não é escolhido pelo agente. | Custo e latência por chamada. | Não | Usuário/produto |
| **Política do `run_command`.** Premissa: allowlist por env, vazia por padrão, sem shell, shells bloqueados, `cwd` e ambiente mínimos, timeout de 30 s, saída de 10 000 caracteres. Liberar comando livre exigiria nova spec/ADR e autenticação. | Segurança; quanto o agente consegue fazer. | Não (o padrão é o mais restritivo) | Usuário/produto |
| **Windows e `.cmd`/`.bat`.** Premissa: sem shell, só executáveis diretos (`.exe`, `git`, `node`); `npm`/`bun` não funcionam. | Utilidade da tool no ambiente de desenvolvimento do usuário (Windows). | Não | Usuário |
| **Trigger exclusivo.** Premissa: um agente tem um só trigger (`none`/`webhook`/`cron`/`agent`); logo, quem encadeia não tem cron. | Modelagem; combinar cron + encadeamento exigiria trigger múltiplo (nova spec). | Não | Usuário/produto |
| **Condição de disparo.** Premissa: só quando o run termina `completed`; falha não dispara. | Comportamento da cadeia. | Não | Usuário/produto |
| **Entrada do destino.** Premissa: saída do agente A, cortada em 10 000 caracteres (limite de entrada do RUN); destino com trigger `cron` também recebe a saída (o encadeamento não usa o prompt padrão). | Qualidade da cadeia; truncamento silencioso de saídas longas. | Não | Usuário/produto |
| **Profundidade máxima.** Premissa: 5 encadeamentos após o run original. | Segurança contra loops e custo. | Não | Engenharia |
| **Execução em segundo plano no processo.** Premissa: sem fila; B roda após a resposta de A, perdida se o servidor reiniciar. | Confiabilidade da cadeia. | Não | Engenharia |
| **Destino removido.** Premissa: o trigger de A fica pendente (sem FK no `jsonb`); em runtime é ignorado com log e a UI mostra "Agente indisponível". | Integridade; o operador precisa trocar o destino. | Não | Engenharia |
| **Tool no catálogo sem configuração.** Premissa: a tool aparece em `GET /tools` mesmo sem chave/allowlist e falha com mensagem legível ao ser chamada. | UX do formulário vs. risco de marcar tool inútil. | Não | Usuário/produto |
| **Saída vazia do agente de origem.** Premissa: se A termina `completed` com saída vazia, B não roda e um run `failed` é gravado em B (R18), porque a entrada do RUN exige 1 a 10 000 caracteres. | Comportamento em borda; alternativa seria rodar B com texto fixo. | Não | Usuário/produto |

## 12. Refinamento

| Data | O que mudou | Motivo |
| --- | --- | --- |
| 2026-12-10 | Spec criada a partir do pedido (3 tools novas e trigger "Agente"). O pré-spec e as perguntas foram apresentados; o usuário reenviou o pedido sem corrigir, então as premissas conservadoras foram adotadas e registradas em §11. | Primeira versão. |
| 2026-12-10 | Quiz da única pergunta bloqueante (provedor de busca): o usuário decidiu `fetch` direto a `google.com/search` com query param. R7/R8, escopo, §7, §8, §9 e §11 atualizados; o provedor virou decisão, a validação real do Google virou condição para declarar a tool utilizável, e foram registrados os riscos de conformidade e estabilidade. | Decisão do usuário. |
| 2026-12-10 | `refine-spec` (modo patch). Corrigido o critério de aceite do limite da cadeia, que contradizia R17 ("6 agentes" virou 7 agentes, A0 a A6); definido o nível da cadeia (original = 0, máximo 5, contado em memória). Erros de destino (R12/R13) passaram de `trigger:` para `trigger.config.agentId`, alinhando com R11/R20 e com o mapeamento de erros do formulário. `PATCH` sem `trigger` não revalida o destino. Captura de exceção do encadeamento virou parte de R16. Saída vazia de A tratada em R18. R4 ganhou regra testável (`^[A-Za-z0-9._-]+$`) e a comparação de shells sem extensão (`cmd.exe`). Adicionados: e2e de `GET /tools` a ajustar, variáveis de ambiente, tipo duplicado do trigger, `useAgentsQuery`, risco de processos filhos e a afirmação não verificada sobre `User-Agent` removida. | Contradição interna, critérios não verificáveis e lacunas encontradas na auditoria contra o código. |
| 2026-12-10 | `ask_claude`/Anthropic trocados por `ask_openai` (Mastra + `OPENAI_API_KEY`, modelo `OPENAI_TOOL_MODEL`, sem nova dependência). Teste real do `fetch` ao Google: a resposta é a página "habilite o JavaScript" (HTTP 200, 0 resultados), então `google_search` não devolve resultados a um cliente sem navegador. Status atualizado. | Pedido do usuário (já existe chave da OpenAI); validação real exigida por §7/§9 |
| 2026-12-10 | `google_search` passa a usar a Google Custom Search JSON API (`googleapis.com/customsearch/v1`, `GOOGLE_SEARCH_API_KEY` e `GOOGLE_SEARCH_ENGINE_ID`) em vez de `fetch` a `google.com/search`, que só devolve a página de JavaScript (teste real). Status atualizado. As seções R7/R8, §7 e §9 que descrevem o `fetch` direto ao `google.com/search` ficam como histórico: valem o ADR 0005 e esta linha. | Decisão do usuário após o teste real |
| 2026-12-10 | A Google Custom Search API está fechada a novos clientes e o usuário pediu uma opção gratuita: a tool passa a ser `web_search` e usa a Tavily Search API (`TAVILY_API_KEY`). Onde esta spec diz `google_search`, `google.com/search` ou Custom Search, vale o ADR 0005 e esta linha (R1, R7, R8, §7, §9 e §11 ficam como histórico). | Decisão do usuário |
