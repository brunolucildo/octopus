# 0005 — Tools `ask_openai`, `run_command`, `web_search` e trigger `agent`

- **Status:** aceito
- **Data:** 2026-12-10
- **Spec:** `.specs/0007-agent-tools-and-agent-trigger.md`

## Contexto

Três tools novas (consultar um modelo, executar comando no S.O., buscar no Google) e um trigger que faz um agente disparar outro ao fim do run. O pedido original falava em Claude via SDK; o usuário decidiu usar a OpenAI porque já existe chave.

## Decisão

1. **`ask_openai`**: port `ModelClient` + adapter `OpenAiModelClient` sobre o Mastra (`Agent.generate`) com `OPENAI_API_KEY` e `OPENAI_TOOL_MODEL` (padrão: modelo padrão dos agentes). **Nenhuma dependência nova.** 2 048 tokens, timeout 45 s, sem retry; erros do provedor viram mensagens genéricas (chave nunca vai ao modelo nem ao log).
2. **`run_command`** (marcada `sensitive` no catálogo): allowlist por nome em `RUN_COMMAND_ALLOWLIST` (vazia = nada roda), sem shell (`spawn`, `shell:false`), shells sempre negados, nome validado por `^[A-Za-z0-9._-]+$`, ambiente mínimo, `RUN_COMMAND_CWD`, timeout 30 s, 10 000 caracteres por stream; log só com executável, `exitCode`, `timedOut` e duração. **Não é sandbox**: liberar interpretadores (`node`, `python`) equivale a execução arbitrária; a allowlist é responsabilidade do operador. A UI avisa ao marcar a tool.
3. **`web_search`** (era `google_search`): port `WebSearchProvider` + adapter `TavilySearchProvider`, que chama a Tavily Search API por `fetch` (`POST https://api.tavily.com/search`, `Authorization: Bearer`, plano gratuito de 1 000 créditos/mês), com `TAVILY_API_KEY` só no servidor, timeout 10 s e sem retry; 429/432/433 viram "limite de uso atingido", 401/403 viram "chave recusada" e sem a variável a tool diz que não está configurada. Nenhuma mensagem, log ou resposta contém a chave nem o corpo do provedor. **Histórico:** a spec previa `fetch` direto a `google.com/search`; o teste real (2026-12-10) devolveu HTTP 200 com a página "habilite o JavaScript" e 0 resultados, e contornar isso foi vetado. A Google Custom Search API (escolhida em seguida) está fechada a novos clientes (desativação em 2027-01-01), e o usuário pediu uma opção gratuita: a Tavily. Como os resultados não vêm do Google, a tool foi renomeada para `web_search`. **Não verificado contra a API real** (depende de `TAVILY_API_KEY`); códigos 432/433 não confirmados na documentação pública.
4. **Trigger `agent`**: `{ type:'agent', config:{ agentId } }`, exclusivo com os outros triggers (coluna `trigger` jsonb, sem migration). Valida ao salvar (destino existe, ativo, não é o próprio, sem ciclo). Ao fim de run `completed`, o `RunAgentUseCase` dispara o destino **em segundo plano, em processo**, com a saída (até 10 000 caracteres) como entrada. Profundidade máxima 5. Casos ignorados (destino inativo, limite, saída vazia) gravam run `failed` no destino com o motivo; destino removido só gera log. Nova coluna `agent_runs.triggered_by_run_id` (FK, `on delete set null`; migration `add-run-triggered-by-run-id`) e `origin = 'agent'`.

## Alternativas consideradas

| Alternativa | Por que não |
| --- | --- |
| `@anthropic-ai/sdk` (Claude) | Pedido trocado para OpenAI; evita dependência e chave novas |
| Fila/worker para o encadeamento | Excesso para o volume atual; fica em processo (ADR 0003) |
| Sandbox/container para `run_command` | Fora de escopo; allowlist + sem shell é a barreira mínima |
| Raspar `google.com/search` (com ou sem técnicas anti-bloqueio) | Sem navegador só devolve a página de JavaScript; contornar viola os termos e foi vetado na spec |
| Google Custom Search API | Fechada a novos clientes; desativada em 2027-01-01 |
| Brave, Firecrawl, SerpApi | Plano gratuito incerto ou ausente em 2026; a Tavily tem 1 000 créditos/mês sem cartão |

## Consequências

- Encadeamento em memória: restart do servidor perde cadeias em andamento; sem retry.
- `web_search` depende de `TAVILY_API_KEY` e da cota gratuita (1 000 créditos/mês); sem configuração, a tool responde que não está configurada e o run segue. Trocar de provedor é trocar só o adapter.
- `GET /tools` ganha `sensitive`; `Run` ganha `triggeredByRunId`.
- Risco: injeção de prompt indireta (resultado de busca instruindo `run_command`); a allowlist é a barreira real.
