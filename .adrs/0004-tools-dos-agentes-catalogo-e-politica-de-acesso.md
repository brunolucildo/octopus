# 0004 — Tools dos agentes: catálogo no servidor e política de acesso por agente

- **Status:** aceito
- **Data:** 2026-12-09
- **Spec:** `.specs/0004-agent-tools.md`

## Contexto

O RUN (ADR 0003) só conversava com o modelo. A primeira tool pedida busca a temperatura atual de uma coordenada (latitude/longitude) no Open-Meteo. O pedido também fixa a regra de fundo: **todo agente lista todas as tools da plataforma e nós checamos qual ele pode ou não usar**. Decidido depois, com o usuário: a checagem é uma **lista de tools permitidas em cada agente**. O desenho mantém a política atrás de um port para poder mudar sem tocar no executor.

## Decisão

1. **Tool como port.** `AgentTool` (`application/ports/agent-tool.ts`): `id`, `description`, `inputSchema` (Zod) e `execute(input, { signal })`. Não depende do Mastra.
2. **Catálogo.** `ToolRegistry` (`TOOL_REGISTRY`) lista todas as tools; a implementação `StaticToolRegistry` é uma lista em código. Nova tool = nova classe + uma linha no registro.
3. **Política de acesso.** `ToolAccessPolicy` (`TOOL_ACCESS_POLICY`) responde `canUse(agent, toolId)`. O `RunAgentUseCase` lista **todas** as tools do catálogo e entrega ao executor só as que a política libera (`AgentRunRequest.tools`). A implementação, `AgentAllowedToolsPolicy`, libera só as tools cujo id está em `agent.allowedTools`.
4. **Executor.** `MastraAgentRunner` converte cada `AgentTool` com `createTool` (`@mastra/core/tools`) e passa em `tools` ao `Agent`; o `abortSignal` do Mastra cancela a tool junto com o run (timeout de 60 s).
5. **Tool `get_temperature`.** Entrada estrita `{ latitude: -90..90, longitude: -180..180 }`; chama `GET https://api.open-meteo.com/v1/forecast?latitude=…&longitude=…&current=temperature_2m` (sem chave) com timeout de 10 s; valida a resposta com Zod e devolve `{ latitude, longitude, temperature, unit, time }` (`time` em UTC, como o Open-Meteo devolve). Falhas (rede, status ≠ 2xx, corpo inesperado) viram `ToolExecutionError` com mensagem em pt-BR sem detalhe técnico; o Mastra devolve a mensagem ao modelo, que explica ao usuário. Entrada inválida é recusada pelo Mastra com a mensagem do schema.

6. **Lista no agente.** `agents.allowed_tools` (`text[] not null default '{}'`, migration `add-agent-allowed-tools`): ids do catálogo que o agente pode usar; **vazio = nenhuma tool**, inclusive nos agentes já cadastrados (eles passam a não ter acesso até alguém marcar). `POST/PATCH /agents` aceitam `allowedTools` (array de strings, máx. 50); os use cases removem repetidos e recusam ids fora do catálogo com `400` (`allowedTools: Tool desconhecida: "x".`). `GET /tools` devolve o catálogo `[{ id, description }]` para a tela. Id salvo que depois saiu do catálogo é ignorado no run e a UI o mostra como "indisponível" para ser desmarcado.
7. **App.** Campo "Tools permitidas" (checkboxes, lista vinda de `GET /tools`) no formulário e item "Tools permitidas" no detalhe; edição envia a lista só quando mudou (comparação sem ordem).

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| Libera todas as tools a todos os agentes (política provisória) | Zero cadastro | Nenhum controle | Substituída pela lista no agente (decisão do usuário) |
| Passar tools do Mastra direto ao runner | Menos código | Acopla application ao SDK e impede testar o filtro sem Mastra | Viola o limite de camadas (`DEVELOPMENT.md` §2.1) |
| Validar `allowedTools` só no Zod, sem consultar o catálogo | Sem dependência do registro na borda HTTP | Aceitaria ids que não existem | O use case valida contra o catálogo (única fonte de verdade) |

## Consequências

- Positivas: tools novas custam uma classe; o filtro de acesso é testado sem rede nem LLM; trocar a política não mexe no executor; acesso explícito por agente (padrão seguro: nenhuma).
- Negativas: agentes existentes perdem o acesso até ganharem a tool na lista; o catálogo fica em código (permissão por tool nova exige deploy); um agente cujo modelo não suporta tool calling falharia ao receber tools (todos os modelos padrão da OpenAI suportam). Dependência de um serviço público externo (sem SLA, limites de uso do Open-Meteo para uso não comercial).
- Não há registro das chamadas de tool no histórico de runs (só a resposta final).
- Ainda **não verificado**: run completo com a OpenAI chamando a tool (precisa de `OPENAI_API_KEY`) e a migration em Postgres real. Verificados: a tool contra o Open-Meteo real, o `createTool` do Mastra, e o formulário/detalhe no navegador com `fetch` simulado (PATCH só com `allowedTools`, sem overflow em 375 px).
