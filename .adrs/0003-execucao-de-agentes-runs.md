# ADR 0003 — Execução de agentes (RUN): Mastra + OpenAI, run síncrono e histórico em Postgres

- **Status:** aceita
- **Data:** 2026-12-09
- **Spec:** `.specs/0003-agent-runs.md`

> **Nota (2026-12-10):** a decisão 1 (port `AgentRunner` com uma chamada `generate`) foi substituída pelo ADR 0006: o loop passou a ser nosso e a Mastra virou adaptador de uma chamada de modelo por iteração (port `ReasoningModel`). O restante deste ADR segue valendo.

## Contexto

Os agentes eram só cadastro (ADR 0001 manteve o Mastra como modelo de definição). A spec 0003 pede executar um agente a partir do detalhe, esperar o resultado e consultar o histórico de runs.

## Decisões

1. **Executor atrás de um port.** `AgentRunner` (`AGENT_RUNNER`) no `application/ports`; o adapter `MastraAgentRunner` cria um `Agent` do `@mastra/core` com `instructions` e `model: { providerId: 'openai', modelId, apiKey }` e chama `generate(input, { modelSettings: { temperature }, abortSignal })`. Os testes usam um executor falso: nenhum teste chama a OpenAI.
2. **Somente OpenAI**, chave em `OPENAI_API_KEY` lida só no servidor (`.env.example` traz o placeholder). Chave ausente vira run `failed` ("Chave da OpenAI não configurada no servidor"), sem chamar o provedor. Erros do provedor passam por `redactSecrets` (`sk-***`, `Bearer ***`, a chave conhecida) e são cortados em 300 caracteres.
3. **Run síncrono.** `POST /agents/:id/runs` segura a requisição até terminar (timeout de 60 s via `Promise.race` + `AbortController`) e responde `201` com o `Run`, `completed` **ou** `failed`. Só é gravado quando termina; não há status `running`. `GET /agents/:id/runs` devolve os 50 mais recentes.
4. **Agente inativo não executa** (`409`). A entrada é validada com Zod (1–10 000 caracteres, objeto estrito).
5. **Prompt padrão para cron.** `agents.default_prompt` (text, nullable): obrigatório quando o trigger é cron (Zod na criação/edição; o `UpdateAgentUseCase` confere o estado final no `PATCH`). O RUN de agente cron usa esse prompt e **recusa `input`** (`400`); cron sem prompt (cadastro antigo) responde `409`. Agente sem cron exige `input`.
6. **Persistência.** Tabela `agent_runs` (Drizzle): FK `ON DELETE CASCADE` para `agents`, índice por agente + data, enum de status, check de consistência (`completed` ⇒ saída; `failed` ⇒ erro), snapshot de `model` e `temperature` usados. Migrations `add-agent-temperature`, `add-agent-runs` e `add-agent-default-prompt`.
7. **App.** `features/runs` (types com Zod, api, hooks TanStack Query). O `onSuccess` do hook de execução atualiza o cache mesmo se o painel fechar durante a espera. O card trata três casos: sem cron (campo "Pergunta", Ctrl/Cmd+Enter), cron com prompt (mostra o prompt, sem campo) e cron sem prompt (bloqueado, pede para editar).

## Alternativas descartadas

- **Execução assíncrona com polling/fila:** mais robusta para runs longos, mas fora do pedido (síncrono) e com mais peças; fica como evolução.
- **Prefixo de provedor no `model` (`openai/gpt-4.1-mini`):** mudaria o significado do campo e dos agentes existentes.
- **Prompt padrão em campo livre dentro do trigger (JSON):** esconderia o dado no `jsonb` e dificultaria validar/consultar; uma coluna própria é mais simples.
- **Run com status `running` persistido:** exigiria recuperação de runs órfãos; sem worker, não compensa neste corte.

## Consequências

- Sem autenticação, quem alcança a API gasta a chave: uso local/privado (limitação registrada).
- Entrada e saída ficam gravadas até o agente ser removido; não há política de retenção.
- A requisição longa pode ser cortada por proxies; a API grava o run mesmo assim e o app mostra no histórico.
- Ainda **não verificado**: execução real contra a OpenAI e as migrations em Postgres real (dependem de chave e do banco do usuário).
