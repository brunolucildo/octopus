# 0007 — Memória dos agentes: hard por agente no Postgres, soft em RAM, escrita por tools

- **Status:** aceito
- **Data:** 2026-12-14

## Contexto

Cada run começava do zero: o `AgentLoop` só acumulava as `messages` do run e as descartava ao fim. O agente não lembrava de runs anteriores e não tinha onde guardar achados estáveis dentro do run (resultados de tool grandes chegam truncados em `STEP_TEXT_MAX_LENGTH`). A spec 0010 pede dois tipos de memória: **hard** (persistida, atravessa runs) e **soft** (só do run atual).

Restrições: o loop e a política de tools são nossos (ADR 0004 e 0006); domínio sem Nest/SDK/banco; segredos nunca em log nem no banco; o `Run` e o contrato de `POST /agents/:id/runs` não mudam.

## Decisão

1. **Memória hard** = fatos `{ key, content }` por agente, na tabela `agent_memories` (única por `(agent_id, key)`, `ON DELETE CASCADE` do agente). Quem escreve é o **agente**, pelas tools `remember` e `forget`, liberadas por `allowedTools` como as demais (ADR 0004). O operador só lê e remove pela API (`GET`/`DELETE /agents/:id/memories`).
2. **Injeção automática limitada:** o `RunAgentUseCase` lê as memórias **uma vez, antes do loop e do tempo limite**, e seleciona as mais recentemente atualizadas até 20 itens e 4 000 caracteres (prefixo por recência: para na primeira que não cabe, nunca corta uma memória no meio). Memória gravada ou removida durante o run só vale para os runs seguintes. Vale também em `single_shot` (só leitura) e nos runs encadeados (cada agente usa a sua).
3. **Memória soft** = bloco de notas `RunNotes` do run (RAM), escrito pela tool `note` (máx. 10 notas, 500 caracteres cada). O loop reentrega o bloco a **cada iteração**, substituindo a versão anterior, e o descarta com o run. Nada é persistido como entidade; as chamadas de `note` aparecem nos passos como qualquer tool call (retenção da spec 0008).
4. **Contexto sem mudar o port:** o `AgentLoop` monta a cada iteração `[objetivo, bloco de memória?, bloco de notas?, ...histórico]` como mensagens `user`. A primeira mensagem continua sendo exatamente o objetivo; os blocos são rotulados em pt-BR como **dado, não instrução**; o `ReasoningModel` e o adaptador Mastra não mudam.
5. **Contexto de tool:** `AgentToolContext` ganha `agentId`, `runId` e `notes`. As tools de memória agem **sempre sobre o agente dono do run** (não há parâmetro de agente). As tools antigas só usam `signal` e seguem compatíveis.
6. **Escrita imediata, fora da transação do run:** `remember`/`forget` gravam na hora; a memória sobrevive mesmo se o run falhar depois. Por isso `source_run_id` **não tem FK** para `agent_runs` (o run só é gravado ao final).
7. **Falha de leitura** da memória hard no início do run é falha de repositório (`500` genérico, nada gravado), não "run sem memória" e não run `failed`. Falha de escrita numa tool vira observação `ok: false`.
8. **Saneamento:** conteúdo e notas passam por `redactSecrets` antes de gravar; acima do limite é recusa (o loop valida o `inputSchema` antes de executar), nunca truncamento silencioso. Logs `agent.memory.injected` e `agent.memory.written` levam só ids, contagens, `kind` e `op`, nunca `key` nem `content`.
9. `StaticToolRegistry` passou a receber o `MemoriesRepository` por injeção (as tools de memória precisam dele); as demais tools continuam construídas dentro dele.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| Reinjetar os últimos N runs (entrada e saída) | Sem tabela nova; literal ao "histórico de runs" | O agente não escolhe o que lembrar; custa muitos tokens; mistura auditoria com memória | Decisão do usuário: fatos gravados pelo agente; o histórico segue só como auditoria |
| Extração automática por LLM ao fim do run | Memória sem o agente pedir | Chamada extra ao modelo por run, custo e risco de gravar lixo | Fora do escopo; pode vir depois |
| Recall sob demanda por tool, sem injeção | Menos contexto por run | Depende de o modelo decidir lembrar; `single_shot` (sem tools) ficaria sem memória | Decisão do usuário: injeção automática limitada |
| Busca semântica (pgvector) | Recupera o que é relevante | Nova dependência e infra; complexidade | Fora do escopo; recência basta neste corte |
| Memória soft persistida | Auditável | Dado sensível a mais, sem necessidade | As chamadas de `note` já ficam nos passos |
| FK de `source_run_id` para `agent_runs` | Integridade | Violaria a FK: a memória é gravada antes do run | Coluna sem FK; a remoção do agente já limpa tudo por `agent_id` |
| Memória como instruções do agente (system prompt) | Efeito forte | Eleva dado externo a instrução; piora injeção de prompt | Blocos separados e rotulados como dado |

## Consequências

- Positivas:
  - Agentes reaproveitam fatos entre runs e têm um bloco de trabalho estável dentro do run.
  - O operador vê e apaga o que o agente guardou.
  - Sem mudança no contrato de runs, no port do modelo nem no app web.
- Negativas e riscos:
  - **Injeção de prompt persistente:** conteúdo de tool externa (ex.: `web_search`) pode induzir o agente a gravar instruções que voltam em todo run futuro. Mitigação parcial: rótulo "dado, não instrução", itens em uma linha (quebras de linha viram espaço), limites de tamanho e quantidade, remoção pela API e tools liberadas só por agente. **Sem garantia total.**
  - **Reprodutibilidade menor:** o resultado do run passa a depender do estado da memória; o run não guarda quais memórias foram injetadas (só o log de contagem). Pergunta Q1 da spec.
  - Até 4 000 caracteres de memória + notas em todo iteração de todo run do agente (custo de tokens).
  - Memória sem TTL: fica até ser removida (pelo agente, pela API ou com o agente); dado pessoal gravado pelo agente persiste.
  - Corrida entre runs simultâneos: a última escrita da mesma chave vence, e o limite de 50 pode ser ultrapassado por poucas linhas.
  - Migration `add-agent-memories` validada em 2026-12-14 num Postgres 17 em Docker (upsert, ordenação e cascata); o fluxo com a OpenAI real ainda não foi exercitado.
- Impacto em código, operação e time:
  - Domínio: `memory.ts`. Aplicação: port `MemoriesRepository`, 3 casos de uso, `AgentLoop`, `RunAgentUseCase`. Infraestrutura: `DrizzleMemoriesRepository`, tools `remember`/`forget`/`note`, `StaticToolRegistry`. Interface: `AgentMemoriesController`.
  - Docs: `ARCHITECTURE.md`, `BUSINESS.md`, `AGENTS.md`, `QA.md`, `OBSERVABILITY.md` e `TESTING.md` atualizados.
