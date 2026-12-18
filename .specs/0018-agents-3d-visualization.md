# 0018 — Visualização 3D de agentes (Octopus)

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída
- **Slug:** agents-3d-visualization
- **Data:** 2026-12-17
- **Atualizado em:** 2026-12-17
- **Owner:** a definir (produto/engenharia Octopus)
- **Relacionados:** `.specs/0001-agents-crud.md`, `.specs/0002-agents-web-app.md`, `.specs/0003-agent-runs.md`, `.specs/0008-agent-loop-estado-objetivo.md`, `.specs/0009-agent-run-steps-ui.md`, `apps/app/src/routes/agents-page.tsx`, `apps/app/src/features/agents/*`, `apps/app/src/features/runs/*`, `apps/api/src/modules/agents/domain/agent.ts`, `apps/api/src/modules/agents/domain/run.ts`, `apps/api/src/modules/agents/interface/http/agents.controller.ts`, `apps/api/src/modules/agents/interface/http/agent-runs.controller.ts`, `.specs/0020-brand-identity.md` (identidade visual que a cena usa)

## 1. Escopo

### Dentro do escopo

- Nova rota `/visualization` no app (`apps/app`) com entrada visível a partir da tela de Agentes (link/botão no header, ex.: “Visualização 3D”).
- Cena 3D full screen (viewport inteira) renderizada com Three.js, com ação clara para voltar à tela anterior/lista.
- Endpoint read-only de estado da visualização para carga inicial e reconciliação (ex.: `GET /agents/visualization-state`), retornando por agente os dados do agente + resumo do último run + reasoning do último passo quando houver.
- Carregamento inicial do estado da cena ao abrir `/visualization` (usando o endpoint de estado da visualização).
- Representação visual de todos os agentes carregados, com identidade visual inspirada no Octopus (metáfora do polvo; layout 3D livre desde que remeta claramente à identidade “Octopus”).
- Exibição por agente, na própria cena, de: nome, estado em tempo real e reasoning atual.
- Canal de telemetria em tempo real via WebSocket autenticado, com eventos escopados por `agentId` (canal/tópico lógico por agente).
- Atualização em tempo real da cena para runs de qualquer origem (`manual`, `agent`, `cron`, `webhook`, `github`), incluindo progresso por passo durante a execução.
- Painel de detalhes read-only ao clicar em um agente.
- Estados de UI da cena: carregando, vazio, erro ao carregar, WebSocket desconectado/reconectando, fallback quando WebGL/Three.js não estiver disponível.
- Emissão/consumo de telemetria sem expor segredos ou conteúdo não redigido.

### Fora do escopo

- Criar, editar, remover, ativar/desativar ou executar agentes pela cena 3D (ações de escrita).
- Aprovar/rejeitar runs pela cena 3D (v1 read-only; usar UI existente).
- Replay histórico completo da execução ou player de timeline.
- Streaming token a token do modelo.
- CRUD de agentes em tempo real via WS (v1 pode atualizar por reload/reentrada/botão atualizar).
- VR/AR, controles mobile avançados, multiplayer/colaboração em tempo real entre operadores.
- Mudança nas regras de negócio de execução, aprovação, guardrails, limites ou persistência de runs (além de emitir telemetria observacional).
- Fullscreen API do browser (v1 usa viewport cheia; não exige modo fullscreen nativo).

## 2. Contexto

O Octopus já possui CRUD de agentes (`/agents`) e execução de runs com passos (`RunStep`) que registram `thought`, `decision`, `toolCalls`, `observations`, transições e status (`completed`, `failed`, `awaiting_approval`). A UI atual (`apps/app`, React + Vite + TanStack Query) exibe agentes em lista e permite inspecionar detalhes/runs em sheets. Não há WebSocket no backend hoje; o `POST /agents/:id/runs` aguarda a execução terminar na requisição HTTP.

O pedido é criar uma visualização 3D full screen para dar percepção imediata do estado dos agentes e do que estão “pensando/fazendo”, mantendo a cena atualizada em tempo real. A metáfora sugerida é um polvo (Octopus) com agentes representados como tentáculos/entidades ligadas a essa identidade.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador autenticado que monitora e inspeciona agentes. |
| Decisão ou ação que muda | O operador consegue identificar rapidamente qual agente está ocioso, executando, aguardando aprovação ou falhou, e abrir o detalhe certo sem depender de refresh manual. |
| Resultado esperado       | Uma cena 3D em `/visualization` mostra todos os agentes e reflete, em tempo real, mudanças de estado e reasoning por `agentId`. |
| Métrica de sucesso       | Em QA manual, ao disparar um run (manual ou background), o agente correspondente muda de estado na cena sem refresh e exibe o reasoning do último passo; ao clicar, o painel mostra dados consistentes com a API. |

## 4. Requisitos

| ID  | Requisito | Prioridade (Must/Should/Could/Won't) | Critério de aceite       |
| --- | --------- | ------------------------------------ | ------------------------ |
| R1  | Entrada da visualização | Must | Given operador autenticado na tela de Agentes, When clica em “Visualização 3D” (ou equivalente), Then navega para `/visualization` e vê a cena ocupando a viewport inteira com ação visível para voltar. |
| R2  | Carregar estado inicial da cena | Must | Given a cena `/visualization` montada, When a carga inicia, Then o frontend busca o estado da visualização (endpoint read-only de visualização, ex.: `GET /agents/visualization-state`) e renderiza um elemento visual por agente retornado; enquanto aguarda mostra estado de carregamento. |
| R3  | Endpoint de estado da visualização | Must | Given operador autenticado, When chama o endpoint de estado da visualização, Then recebe por agente: dados do agente (ao menos `id`, `name`, `description`, `status`, `model`, `trigger`, `allowedTools`) + resumo do último run conhecido (ao menos `runId`, `status`, `startedAt`, `durationMs`, `stopReason`, `origin`) quando houver + `lastReasoning` (último `thought`/resumo de decisão do último passo conhecido) quando houver; quando não houver run, campos de último run/reasoning vêm nulos/ausentes de forma explícita. |
| R4  | Identidade visual Octopus (spec 0020) | Must | Given agentes renderizados, When o operador observa a cena, Then a composição segue o símbolo "Núcleo e braços" (opção A) da spec 0020: um núcleo central (cúpula com olho/núcleo) do qual saem braços, e cada agente é o **nó** na ponta de um braço; cores vêm só dos tokens da paleta "Fundo do mar" (`background` `#0A0D16` como fundo da cena, `primary` `#9B8CFF` para núcleo, braços e agente em execução, `foreground` `#E8EAF4` para nós e rótulos, `muted-foreground` para inativo, `warning` para aguardando aprovação, `success` para concluído, `destructive` para falha), lidas das variáveis CSS e não fixadas em hex no código 3D; rótulos e títulos usam a tipografia da 0020 (Sora em títulos, Plex Sans em texto, Plex Mono em dado literal); estado nunca só por cor (rótulo de texto junto). |
| R5  | Exibir nome, estado e reasoning | Must | Given um agente na cena, When ele é renderizado, Then seu nome é visível; seu estado atual é visível; seu reasoning atual é visível ou acessível no mesmo contexto visual do agente (com “—” quando ausente). |
| R6  | Mapeamento de estado em tempo real | Must | Given `agent.status` e eventos/estado de run, When o estado muda, Then o agente exibe um destes estados: `inactive` (agente inativo), `idle` (ativo sem run em andamento), `running` (run em andamento), `awaiting_approval` (pausado aguardando aprovação), `completed` (último run concluído), `failed` (último run falhou/interrompido por erro/bloqueio/rejeição conforme evento terminal). |
| R7  | Definição de reasoning | Must | Given um run em andamento, When um evento de passo chega com `thought`/decisão, Then o reasoning exibido passa a ser o `thought` do último passo recebido; se `thought` estiver ausente, usa resumo da decisão do passo; Given agente ocioso, Then exibe o `lastReasoning` do estado base ou “—” se não houver. |
| R8  | WebSocket autenticado | Must | Given um usuário sem sessão válida, When tenta conectar ao canal de telemetria, Then a conexão é recusada/não recebe eventos; Given usuário autenticado, Then a conexão é aceita. |
| R9  | Contrato de canal por `agentId` | Must | Given uma conexão WS autenticada, When eventos de telemetria são emitidos, Then cada evento é escopado por `agentId` (canal/tópico lógico por agente) e segue envelope mínimo `{ agentId: string, type: string, occurredAt: ISO-8601 string, runId?: string, payload: object }`; a conexão é única por cliente e o servidor publica eventos dos agentes para clientes autenticados (cliente filtra pelos agentes carregados). |
| R10 | Tipos mínimos de evento | Must | Given o ciclo de um run, When ocorrem mudanças, Then são emitidos eventos com significado equivalente a: `run.started` (run iniciou), `run.step` (passo/decisão/thought disponível), `run.awaiting_approval` (run pausado para aprovação), `run.completed` (terminou com sucesso), `run.failed` (terminou com falha/bloqueio/rejeição/interrupção). Os nomes podem variar na implementação, mas os significados e campos mínimos devem ser preservados e testados. |
| R11 | Telemetria para qualquer origem | Must | Given um run de origem `manual`, `agent`, `cron`, `webhook` ou `github`, When o run progride, Then o agente correspondente recebe telemetria no mesmo contrato; a cena atualiza sem refresh. |
| R12 | Sem vazamento de dados sensíveis | Must | Given um evento de telemetria ou resposta de estado da visualização, When serializado/enviado, Then não contém segredos, tokens, credenciais ou conteúdo bloqueado por guardrail; campos textuais (`thought`/reasoning/resumo) seguem o padrão de redaction/truncamento já aplicado ao domínio de runs/steps. |
| R13 | Painel de detalhes ao clicar | Must | Given um agente na cena, When o operador clica/seleciona o agente, Then abre painel read-only com nome, descrição, status ativo/inativo, estado em tempo real, modelo, trigger, tools permitidas, reasoning atual e resumo do último run conhecido (status, início, duração, stopReason, origem) e ação “Abrir detalhes do agente”. |
| R14 | Ação “Abrir detalhes do agente” | Must | Given o painel de detalhes aberto, When o operador aciona “Abrir detalhes do agente”, Then o app navega para `/` com `agentId=<id>` (query string) e a tela de Agentes abre automaticamente o detalhe/sheet desse agente; se o agente não for encontrado, a lista carrega normalmente com feedback não bloqueante. |
| R15 | Estados de carregamento/vazio/erro | Must | Given a cena em diferentes condições, When não há agentes Then mostra estado vazio com orientação/CTA; When falha ao carregar Then mostra erro com “Tentar novamente”; When carrega Then mostra indicador de carregamento. |
| R16 | Estado de conexão WS e reconciliação | Must | Given perda de conexão WS, When a cena está aberta, Then a UI indica “desconectado/reconectando” e o cliente tenta reconectar automaticamente com backoff; Given reconexão bem-sucedida, Then o cliente refaz a carga do estado base (`GET /agents/visualization-state`) para reconciliar estado/reasoning e volta a consumir eventos em tempo real. |
| R17 | Fallback sem WebGL | Must | Given um ambiente sem suporte WebGL/Three.js ou falha de inicialização 3D, When a cena abre, Then mostra mensagem clara de fallback e link para voltar à lista de agentes, sem quebrar o restante do app. |
| R18 | Acessibilidade básica | Should | Given navegação por teclado/leitor de tela, When o operador usa a cena, Then o link de entrada, o botão voltar, o indicador de conexão, o estado vazio/erro e o painel de detalhes são focáveis e nomeados; fechar painel restaura foco para o elemento do agente selecionado (ou controle equivalente). |
| R19 | Atualização de cadastro de agentes | Could | Given um agente criado/editado/removido em outra aba, When a cena está aberta, Then a cena pode exigir reload manual/reentrada para refletir o cadastro; sincronização de CRUD por WS não é obrigatória na v1. |
| R20 | Ações operacionais no painel 3D | Won't | Given o painel da cena 3D, When o operador precisa executar/aprovar/rejeitar, Then ele usa a UI existente; a v1 não expõe ações de escrita no painel 3D. |

## 5. Fluxos e estados

- **Caminho feliz:** Operador autenticado abre `/visualization` pelo link na tela de Agentes → cena mostra carregamento → frontend busca estado da visualização → cena renderiza o organismo Octopus com um elemento por agente (nome + estado/reasoning base) → WS conecta → operador dispara um run (na UI existente ou por trigger background) → backend emite `run.started` para o `agentId` → cena marca agente como `running` → a cada `run.step` a cena atualiza o reasoning → se pausar, recebe `run.awaiting_approval` → run termina → cena marca `completed` ou `failed` e mantém o último reasoning/resumo.
- **Vazio:** Estado da visualização retorna lista vazia → cena exibe estado vazio explicando que não há agentes e oferece ação para voltar/criar agente na tela existente.
- **Carregando:** Ao montar a cena e ao reconciliar após reconexão, exibir carregamento/estado de sincronização sem travar a navegação de saída.
- **Erro:** Falha ao buscar estado da visualização → mensagem de erro com ação “Tentar novamente”. Falha na inicialização 3D/WebGL → fallback textual com saída. Erro no WS → indicador de desconexão e tentativa de reconexão.
- **Sucesso parcial:** Estado base carrega, mas WS falha → cena mostra agentes e estados/reasoning base, com indicador de tempo real indisponível/reconectando. Evento chega sem `thought` → manter último reasoning conhecido e atualizar apenas estado/decisão resumida.
- **Cancelamento/retry:** Usuário pode sair da cena a qualquer momento (voltar). WS reconecta automaticamente com backoff razoável; ao sair da cena, a conexão/assinaturas são encerradas. Ao reconectar, o cliente refaz a carga base para evitar estado preso.

## 6. Acceptance Criteria

- [x] Given operador autenticado, When acessa `/visualization` pela UI de Agentes, Then a rota abre em viewport cheia e há controle visível para voltar.
- [x] Given a cena aberta, When a página carrega, Then é feita uma chamada para o endpoint de estado da visualização e cada agente retornado aparece na visualização com nome.
- [x] Given agente sem último run e ativo, When renderizado no estado base, Then seu estado é `idle` e reasoning é “—” (ou equivalente vazio).
- [x] Given agente inativo, When renderizado, Then seu estado é `inactive`.
- [x] Given um run iniciado para um agente (manual, cron, webhook, github ou encadeado), When o evento `run.started` (ou equivalente) chega, Then o agente correspondente muda para `running` sem refresh.
- [x] Given um run em andamento com passos, When um evento `run.step` chega com `thought`/decisão, Then o reasoning exibido muda para o conteúdo mais recente daquele agente.
- [x] Given um run que pede aprovação, When o evento `run.awaiting_approval` chega, Then o estado muda para `awaiting_approval`.
- [x] Given um run terminal, When o evento `run.completed`/`run.failed` chega, Then o estado muda para `completed` ou `failed` conforme o desfecho.
- [x] Given dois agentes diferentes, When eventos chegam para `agentId` distintos, Then apenas o agente do evento é atualizado.
- [x] Given usuário não autenticado, When tenta conectar ao WS de telemetria, Then não recebe eventos.
- [x] Given evento WS válido, When inspecionado, Then contém ao menos `agentId`, `type`, `occurredAt` e payload compatível com o tipo.
- [x] Given um agente na cena, When o operador clica nele, Then abre painel com nome, descrição, status, estado em tempo real, modelo, trigger, tools permitidas, reasoning atual, resumo do último run e ação para abrir detalhes existentes.
- [x] Given ação “Abrir detalhes do agente”, When acionada, Then o app navega para `/?agentId=<id>` e o detalhe do agente abre automaticamente.
- [x] Given ausência de agentes, When o estado da visualização retorna vazio, Then a cena mostra estado vazio com orientação.
- [x] Given falha ao buscar estado da visualização, When a requisição falha, Then a cena mostra erro e permite tentar novamente.
- [x] Given perda de conexão WS, When a cena está aberta, Then a UI indica desconexão/reconexão; Given reconexão, Then o cliente refaz a carga base e retoma atualizações.
- [x] Given ambiente sem WebGL, When a cena abre, Then aparece fallback claro com caminho de volta para a lista.
- [x] Given payload de telemetria/estado, When inspecionado em teste, Then não inclui segredos/credenciais e campos textuais sensíveis seguem redaction/truncamento.

## 7. O que fazer

1. **Frontend (apps/app):** adicionar rota `/visualization` no roteador atual (`apps/app/src/lib/router.tsx`/`app.tsx`) e um ponto de entrada na UI de Agentes; criar página de cena full screen.
2. **Estado inicial:** criar/consumir endpoint read-only de estado da visualização (`GET /agents/visualization-state` ou equivalente) com agente + último run + último reasoning.
3. **Cena 3D:** implementar composição com Three.js que renderize uma entidade por agente com identidade inspirada em Octopus; exibir nome, estado e reasoning.
4. **Estado de UI:** implementar loading, empty, error, disconnected/reconnecting e fallback WebGL.
5. **Painel de detalhes:** ao clicar/selecionar agente, abrir painel read-only com os campos definidos (R13) e ação de navegação para `/?agentId=<id>`.
6. **Deep-link de detalhe:** ajustar tela de Agentes para abrir automaticamente o detalhe quando receber `agentId` na query.
7. **Contrato de telemetria (backend):** implementar endpoint WS autenticado e eventos escopados por `agentId` (envelope R9, tipos R10), emitidos no ciclo do run para qualquer origem.
8. **Integração frontend:** cliente WS com reconexão e reconciliação por recarga do estado base; ao receber evento, atualizar somente o agente correspondente.
9. **Testes:** cobrir contrato/auth do WS, envelope/tipos, emissão de eventos por ciclo de run, endpoint de estado da visualização, mapeamento de estado/reasoning no frontend, deep-link `agentId` e cenários de erro/fallback.

## 8. O que não fazer

- Não adicionar dependência de streaming token a token nesta v1.
- Não expor ações de execução/aprovação no painel 3D.
- Não criar um segundo modelo de autenticação paralelo; reutilizar a autenticação existente.
- Não enviar payload bruto de prompt/segredo/tool input sem redaction.
- Não transformar a cena em substituta completa da gestão de agentes.
- Não acoplar a visualização a um único trigger; qualquer origem de run deve refletir.
- Não depender apenas de eventos WS para estado inicial (usar endpoint de estado base).

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | Backend não possui WebSocket hoje; será necessário gateway/canal em NestJS. | Usar suporte nativo de WebSockets do NestJS (`@nestjs/websockets`) e contrato mínimo versionado na spec. |
| Dependência | Execução atual do run é síncrona no endpoint HTTP (`POST /agents/:id/runs` aguarda concluir). | Emitir telemetria durante o ciclo de execução (início/passos/fim) independentemente de o gatilho ser HTTP; validar com run manual e background. |
| Dependência | Lista `GET /agents` não traz último run/reasoning. | Criar endpoint read-only de estado da visualização (R3) usado no load e na reconciliação. |
| Risco | Reasoning/thought pode conter dado sensível. | Reusar redaction/truncamento existentes; payload mínimo; testes de não vazamento. |
| Risco | Muitos agentes/eventos degradam FPS. | Limitar v1 a ~50 agentes, atualizar por diff por `agentId`, evitar re-render completo; registrar limite como premissa. |
| Risco | Ambientes sem WebGL. | Fallback obrigatório e caminho de volta para lista. |
| Risco | Desconexão WS causa visão desatualizada ou estado preso. | Indicador de conexão + reconexão automática + recarga do estado base ao reconectar. |
| Risco | Eventos fora de ordem/duplicados no reconnect. | Cliente aplica atualização por `occurredAt`/`runId` de forma idempotente; estado base na reconexão corrige divergências. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:** `bun run test` (ou testes direcionados do app/api); testes de integração/unitários do gateway WS e do mapeamento de estado no frontend; QA manual no app.
- **Evidência esperada:** testes passando para auth WS, envelope/tipos por `agentId`, emissão por ciclo de run, endpoint de estado da visualização, deep-link `?agentId=`, reconciliação pós-reconexão e fallback/erro da cena.
- **Comportamento observável:** abrir `/visualization`, ver agentes carregados com estado/reasoning base; iniciar run (manual ou trigger background) e observar mudança de estado/reasoning em tempo real; clicar no agente e ver painel; acionar “Abrir detalhes do agente” e ver sheet aberto em `/`; simular queda de WS e ver reconexão com reconciliação; abrir em ambiente sem WebGL e ver fallback.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Premissa: rota será `/visualization` com link no header da tela de Agentes (confirmado no quiz, opção 1A). | Navegação/roteamento. | Não | Produto/Frontend |
| Premissa: “estado” mapeia para `inactive`, `idle`, `running`, `awaiting_approval`, `completed`, `failed` (confirmado 2A). | Contrato de telemetria e UI. | Não | Produto/Engenharia |
| Premissa: “reasoning” é o `thought`/resumo da decisão do último passo recebido; ocioso mostra último passo do último run ou “—” (confirmado 3A). | Payload WS e UI. | Não | Produto/Engenharia |
| Premissa: painel é read-only com campos da R13 e ação “Abrir detalhes do agente” (confirmado 4A). | Escopo UI. | Não | Produto |
| Premissa: metáfora do polvo é direção de identidade, layout 3D livre desde que remeta a Octopus (confirmado 5B). **Atualizada em 2026-12-17:** a identidade passa a ser a da spec 0020 ("Núcleo e braços", paleta "Fundo do mar", Sora + IBM Plex); a disposição 3D dos braços continua livre. | Direção visual. | Não | Produto/Design |
| Premissa: a spec 0020 (identidade) é implementada antes da parte visual desta spec, que consome os tokens (`index.css`) e os SVGs de marca dela (decisão do owner, 2026-12-17). | Ordem de implementação; evita retrabalho de cores. | Não | Owner |
| Premissa: telemetria por etapa (`run.started`, progresso de passo, awaiting_approval, terminal) para qualquer origem de run (confirmado 1A/2A). | Esforço backend. | Não | Engenharia |
| Premissa: CRUD de agentes não precisa ser em tempo real na v1 (confirmado 4A da rodada 2). | Escopo. | Não | Produto |
| Premissa: auth WS reutiliza sessão existente; eventos sem segredos e com redaction (confirmado 3A/1A/3A). | Segurança. | Não | Engenharia/Segurança |
| Premissa: v1 dimensionada para ~50 agentes; acima disso pode exigir otimização. | Performance. | Não | Engenharia |
| Premissa (refinamento): carga inicial e reconciliação usam endpoint read-only de estado da visualização com último run/reasoning (confirmado 1A). | Consistência de estado. | Não | Engenharia |
| Premissa (refinamento): “Abrir detalhes do agente” navega para `/?agentId=<id>` e a tela de Agentes abre o detalhe automaticamente (confirmado 2A). | Navegação/UX. | Não | Produto/Frontend |
| Premissa (refinamento): uma conexão WS autenticada; servidor publica eventos para clientes autenticados e cada evento traz `agentId` (cliente filtra) (confirmado 3A). | Contrato WS. | Não | Engenharia |
| Premissa (refinamento): envelope mínimo `{agentId,type,occurredAt,runId?,payload}` e tipos mínimos `run.started|run.step|run.awaiting_approval|run.completed|run.failed` (confirmado 4A). | Testabilidade. | Não | Engenharia |
| Pergunta: o nome final do item de menu/rota deve ser “Visualização 3D”, “Octopus 3D” ou outro? **Decidido na implementação (reversível):** item "3D" no menu do cabeçalho comum, com nome acessível "Visualização 3D" (cabe na linha do menu em 375 px); título da página "Visualização 3D". | Copy/UX. | Não | Produto/Design |
| Premissa (implementação): a cena mantém o `AppHeader` comum (regra da spec 0020: cabeçalho igual em todas as páginas) e ocupa toda a área abaixo dele, sem rolagem; o "voltar" é o item Agentes do menu e o link "Voltar para a lista de agentes" sobre a cena. | Leitura de "viewport inteira" (R1). | Não | Owner |
| Premissa (implementação): endpoint `GET /agents/visualization-state` e WebSocket em `ws(s)://<api>/agents/telemetry` (mesma porta da API); sem sessão fecha com `4401`, origem fora do `CORS_ORIGINS` com `4403` (ADR 0022). | Contrato. | Não | Engenharia |
| Limite conhecido: os triggers `cron` e `webhook` ainda não disparam runs sozinhos (só manual, encadeado, GitHub e chat existem como origem); quando existirem, passam pelo mesmo `RunExecutor` e já publicam telemetria. O hub é em memória: com várias instâncias da API, cada uma só vê os próprios runs. | R11. | Não | Engenharia |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-17 | Spec criada (rascunho) a partir do prompt e quiz de confirmação. | Definir escopo, contrato de telemetria e aceite antes de planejar/implementar. |
| 2026-12-17 | Refinada: adicionados endpoint de estado da visualização (R3), contrato/envelope WS (R9/R10), reconciliação pós-reconexão (R16), deep-link `/?agentId=` (R14), acessibilidade básica (R18), esclarecimentos de viewport/fallback e premissas de refinamento. | Remover ambiguidades bloqueantes (estado inicial/reconciliação/contrato WS/navegação) sem alterar escopo. |
| 2026-12-17 | Implementada (`implement-me`): telemetria no `RunExecutor` + hub em memória, `GET /agents/visualization-state`, WebSocket `/agents/telemetry` autenticado, rota `/visualization` com Three.js, painel e deep-link `/?agentId=`; decisões de copy, cabeçalho e contrato registradas nas premissas; ADR 0022. | Execução da spec. |
| 2026-12-17 | R4 e premissas passam a usar a identidade da spec 0020 (conceito "Núcleo e braços", tokens da paleta "Fundo do mar" por estado, tipografia); 0020 antes da parte visual. | Pedido do owner: anotar na 0018 a identidade criada na 0020. |
