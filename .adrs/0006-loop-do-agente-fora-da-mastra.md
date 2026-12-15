# 0006 — Loop do agente fora da Mastra, com objetivo, estado e transições

- **Status:** aceito
- **Data:** 2026-12-10
- **Spec:** `.specs/0008-agent-loop-estado-objetivo.md`
- **Relacionados:** `.adrs/0003-execucao-de-agentes-runs.md` (port `AgentRunner`, substituído por este), `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md`, `.adrs/0005-tools-openai-comando-google-e-trigger-agente.md`

## Contexto

O run chamava `mastraAgent.generate(...)` uma vez; o laço "pensar, chamar tool, ler o resultado" acontecia dentro da Mastra, sem limite nosso, sem rastro e sem como testar o ciclo sem ela. O pedido foi tirar o loop da Mastra e dar a ele objetivo, estado atual e transições explícitos.

## Decisão

1. **O loop é nosso** (`application/agent-loop.ts`), em cinco fases por iteração: **Perceber** (monta o contexto: objetivo + pedidos anteriores do modelo + observações), **Raciocinar** (uma chamada de modelo), **Agir** (executa as tool calls em sequência), **Observar** (grava os resultados no passo e no contexto) e **Iterar** (resposta final → para; limite de iterações → para; senão nova iteração).
2. **Mastra só como adaptador de uma chamada de modelo por iteração.** O port `ReasoningModel` (`application/ports/reasoning-model.ts`) substitui o `AgentRunner`: recebe objetivo/mensagens, tools e `signal` e devolve `final_answer` ou `tool_calls`. `MastraReasoningModel` cria o `Agent` da Mastra com as tools **sem `execute`** e chama `generate(..., { maxSteps: 1 })`; a Mastra devolve só os pedidos (`toolCalls`) e quem executa, valida e decide é o loop.
   - **Verificado em execução (2026-12-10, Mastra 1.88.0, modelo de linguagem falso):** tool sem `execute` + `maxSteps: 1` ⇒ `finishReason: "tool-calls"`, 1 chamada ao modelo, tool não executada; o histórico `assistant: tool-call` + `tool: tool-result` é aceito; com `execute` a Mastra executaria a tool (por isso o adaptador não passa `execute`). Coberto por `mastra-reasoning-model.spec.ts`. **Não verificado contra a OpenAI real** (sem chave neste ambiente).
3. **Estado e transições no domínio, sem framework** (`domain/agent-loop-state.ts`, `domain/run-trace.ts`). Estados: `idle`, `perceiving`, `reasoning`, `acting`, `observing`, `completed`, `failed`; só as transições da tabela da spec (§4.2) são aceitas, qualquer outra lança `InvalidLoopTransitionError` sem mudar o estado. `RunTrace` guarda objetivo (fixo), estado atual, passos e desfecho; o tempo limite leva qualquer estado ativo a `failed`.
4. **Objetivo por run, igual à entrada** (no agente cron, o prompt padrão); sem campo novo no agente.
5. **Paradas:** `goal_achieved` (resposta final), `max_iterations` (5; run `failed`), `timeout` (60 s para o run inteiro; `failed`) e `error` (provedor/chave). O tempo limite fecha o `RunTrace` **antes** do abort, então os passos já feitos ficam registrados mesmo que o modelo ou a tool nunca retornem.
6. **Tools no loop:** a política (`ToolAccessPolicy`) continua filtrando o que o agente pode usar; o loop valida a entrada de cada pedido contra o `inputSchema` (a Mastra não executa mais), executa em sequência (máx. 5 por iteração) e transforma tool não liberada, entrada inválida ou erro em **observação** para o modelo. Só `ToolExecutionError` expõe a própria mensagem.
7. **Persistência:** `agent_runs` ganha `goal`, `iterations` e `stop_reason` (enum; check de coerência com `status`); nova tabela `agent_run_steps` (um por iteração, `unique(run_id, iteration)`, `ON DELETE CASCADE`, jsonb para tool calls, observações e transições). Run e passos são gravados **na mesma transação**. O id do run passa a ser gerado no servidor antes da gravação (para correlacionar logs). Migration `add-run-loop` com backfill dos runs antigos (`goal = input`, `iterations = 0`, `stop_reason` pelo status).
8. **API:** o `Run` ganha `goal`, `iterations`, `stopReason`; `steps` vem no `POST` e em `GET /agents/:id/runs/:runId` (novo), não na lista.
9. **Segredo e privacidade:** texto de passo (`thought`, entrada de tool call, observação) passa por `redactSecrets` e corte de 2 000 caracteres; a observação que o modelo recebe é o mesmo texto gravado. Log por transição (`agent.run.transition`: `runId`, `agentId`, `iteration`, `from`, `to`, `durationMs`, `stopReason` nas terminais) sem objetivo, entrada, saída nem conteúdo de tool.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| Manter `generate` com `maxSteps` maior e ler `steps` no fim | Menos código | Sem controle do ciclo, sem limite nosso, sem estado, rastro só depois | Não atende o pedido de loop fora da Mastra |
| Falar direto com a OpenAI e tirar a Mastra do caminho | Sem dependência na execução | Reescreve o adaptador, perde o `createTool`/providers já usados pelo projeto | Decisão do usuário: Mastra fica como adaptador de uma chamada |
| Estado `running` persistido a cada transição | Acompanha o run em andamento | Exige recuperar runs órfãos, polling e fila (fora do ADR 0003) | Fora de escopo; o estado atual existe só em memória durante o run |
| Passos em coluna jsonb dentro de `agent_runs` | Uma tabela só | Lista pesada, difícil consultar/limitar | Tabela própria e a lista sem os passos |

## Consequências

- Positivas: ciclo observável, limitado e testável sem a Mastra e sem rede; run que não converge falha de forma explícita; histórico dos passos para diagnóstico; a execução de tools passa por um único ponto (validação + política + observação).
- Negativas: até 5 chamadas de modelo por run (mais custo e latência que a chamada única); mais dado gravado (entrada/saída de tools até o agente ser removido, sem política de retenção); a Mastra ainda monta um `Agent` a cada iteração.
- Impacto: `RunAgentUseCase` delega ao `AgentLoop`; encadeamento por trigger `agent` (ADR 0005) e runs ignorados continuam no mesmo caso de uso e também gravam os campos novos (run ignorado: `iterations: 0`, `stopReason: "error"`, sem passos). O app web ignora os campos novos (a UI dos passos é outra spec).
- **Ainda não verificado:** a migration `add-run-loop` (incluindo o backfill) em Postgres real e um run real na OpenAI com chamada de tool (dependem do banco e de `OPENAI_API_KEY`).
