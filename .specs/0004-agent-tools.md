# 0004 — Tools dos agentes e tool de temperatura

> Spec executável. Use `refine-spec` para auditar e `implement-me` para executar.

- **Status:** implementada (API e app; run real com a OpenAI chamando a tool e migration em Postgres real pendentes de verificação)
- **Slug:** `agent-tools`
- **Data:** 2026-12-09
- **Atualizado em:** 2026-12-09
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0003-agent-runs.md`, `.adrs/0003-execucao-de-agentes-runs.md`, `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md`, `.docs/ARCHITECTURE.md`

## 1. Escopo

### Dentro do escopo

- Mecanismo de **tools**: catálogo de todas as tools da plataforma e **política de acesso** consultada a cada run, que decide quais tools o agente pode usar.
- **Lista de tools permitidas no agente** (`allowedTools`): coluna, `POST/PATCH /agents`, `GET /tools` (catálogo) e, no app, campo no formulário e item no detalhe.
- Primeira tool, `get_temperature`: recebe `latitude` e `longitude` e devolve a temperatura atual via Open-Meteo (exemplo do pedido, São Paulo: `latitude=-23.5505&longitude=-46.6333&current=temperature_2m`).
- Execução do agente com as tools liberadas pela política (Mastra `createTool`).
- Testes (sem rede e sem OpenAI) e documentação.

### Fora do escopo

- Permissões por usuário/papel ou por run; cadastro de tools novas pela UI (o catálogo é código).
- Histórico das chamadas de tool no run, cache de clima, outras tools, geocodificação (nome da cidade → coordenadas).

## 2. Contexto

O RUN (spec 0003) executa o agente só com texto. Para o agente responder com dados externos, ele precisa de tools. A regra definida pelo usuário: todo agente lista todas as tools e nós checamos qual ele pode usar.

## 3. Necessidade de negócio

| Item | Descrição |
| --- | --- |
| Usuário/papel afetado | Operador que roda agentes. |
| Decisão ou ação que muda | O agente passa a responder com dado real (ex.: "quantos graus faz em São Paulo?") em vez de inventar. |
| Resultado esperado | Run em que o modelo chama `get_temperature` e responde com a temperatura retornada. |
| Métrica de sucesso | A tool devolve a temperatura real do Open-Meteo e falhas viram mensagem legível, sem derrubar o run. |

## 4. Requisitos

| ID | Requisito | Prioridade | Critério de aceite |
| --- | --- | --- | --- |
| R1 | Catálogo de tools | Must | Given o servidor, Then `ToolRegistry.list()` devolve todas as tools (hoje `get_temperature`). |
| R2 | Política de acesso por run | Must | Given um run, When o `RunAgentUseCase` executa, Then consulta `canUse(agent, tool.id)` para **cada** tool do catálogo e entrega ao executor só as liberadas; Given nenhuma liberada, Then `tools: []`. |
| R3 | Tool `get_temperature` | Must | Given `{ latitude: -23.5505, longitude: -46.6333 }`, When executada, Then chama `https://api.open-meteo.com/v1/forecast` com `latitude`, `longitude` e `current=temperature_2m` e devolve `{ latitude, longitude, temperature, unit, time }`. |
| R4 | Validação da entrada | Must | Given latitude fora de −90..90, longitude fora de −180..180, valor não numérico, campo ausente ou campo desconhecido, Then a entrada é recusada com mensagem em pt-BR e o Open-Meteo não é chamado. |
| R5 | Falhas da tool | Must | Given erro de rede, status ≠ 2xx, corpo que não é JSON ou formato inesperado, Then `ToolExecutionError` em pt-BR sem detalhe técnico; a chamada tem timeout de 10 s e é cancelada com o run. |
| R6 | Executor com tools | Must | Given tools liberadas, Then o `MastraAgentRunner` as expõe ao agente (id, descrição, schema) e executa a tool com o `abortSignal` do run. |
| R7 | Política por agente | Must | `AgentAllowedToolsPolicy.canUse(agent, id)` é verdadeiro só se `id` está em `agent.allowedTools`; agente sem lista (`[]`) não recebe tool alguma. |
| R8 | `allowedTools` na API | Must | Given `POST/PATCH /agents` com `allowedTools`, Then grava sem repetidos e devolve a lista; sem o campo, a criação grava `[]` e a edição preserva; id fora do catálogo, não-texto, vazio ou mais de 50 itens => `400` e nada é gravado; `[]` limpa. |
| R9 | `GET /tools` | Must | Then `200` com `[{ id, description }]` do catálogo. |
| R10 | Formulário | Must | Given o formulário (criar/editar), Then "Tools permitidas" lista o catálogo com checkboxes (nome, descrição, foco visível, alvo ≥ 40 px), começa vazio na criação, vem preenchido na edição, mostra carregando/erro com "Tentar novamente" e não bloqueia o resto do formulário; tool salva fora do catálogo aparece como "indisponível" para ser desmarcada; a edição envia `allowedTools` só se a lista mudou. |
| R11 | Detalhe | Should | Then o detalhe mostra "Tools permitidas" (ids) ou "Nenhuma". |

## 5. Fluxos e estados

- **Caminho feliz:** o operador marca `get_temperature` no agente; `POST /agents/:id/runs` com "Quanto está fazendo em São Paulo?" → o use case resolve as tools → o modelo chama `get_temperature(-23.5505, -46.6333)` → o Open-Meteo responde → o modelo escreve a resposta → o run `completed`.
- **Erro da tool:** a mensagem volta ao modelo, que informa a indisponibilidade; o run segue `completed` com essa resposta.
- **Cancelamento:** o timeout de 60 s do run aborta a chamada à tool.

## 6. Acceptance Criteria

- [x] R1/R2/R7: testes do `RunAgentUseCase` e da política; e2e: executor recebe `get_temperature` só se o agente a permite e `[]` caso contrário.
- [x] R8/R9: specs do normalizador, do use case de criação e do schema Zod; e2e de `GET /tools` e do CRUD de `allowedTools` (incluindo `400`).
- [x] R10/R11: testes do app (`form.spec.ts`, `agents-page.spec.tsx`) e verificação no navegador com `fetch` simulado.
- [x] R3/R4/R5: `get-temperature.tool.spec.ts` (URL e parâmetros, saída, validação, erro de rede/status/JSON/formato, abort do sinal).
- [x] R3 e R6 verificados com script descartável: tool contra o Open-Meteo real e `createTool` do Mastra executando e validando a entrada.
- [ ] Run real na OpenAI em que o modelo chama a tool e migration `add-agent-allowed-tools` em Postgres real — dependem de `OPENAI_API_KEY` e do banco (não verificados).

## 7. O que fazer / 8. O que não fazer

- Agentes já cadastrados ficam com `allowedTools = []` (sem tools) até serem editados.
- Novas tools: classe em `infrastructure/tools/` + entrada no `StaticToolRegistry`; `id` só com letras, números, `_` e `-`.
- Não colocar segredo na mensagem de erro de uma tool (ela é devolvida ao modelo).
- Não chamar a rede nos testes automatizados (injetar `fetch` falso).
