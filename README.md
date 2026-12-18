# Octopus

Plataforma para **criar, executar e acompanhar agentes de IA** customizados e privados: cada agente tem instruções, modelo, tools e memória próprios, roda num **loop** com limites e guardrails, pode **disparar outros agentes** (cadeia) e pode ser pausado para **aprovação humana**. Há também um chat roteado por um agente-roteador (Jev), uma visualização 3D ao vivo dos agentes e um **agente pessoal** com voz (`/personal-ai`).

Monorepo gerenciado com [Turborepo](https://turborepo.dev/) e [Bun](https://bun.sh/).

> Material de avaliação (critérios, evidências, arquitetura, exemplos e limitações): **[`.docs/ENTREGA.md`](./.docs/ENTREGA.md)**.

## O que tem

| Área | O que faz |
| ---- | --------- |
| **Agentes e runs** | CRUD de agentes; `POST /agents/:id/runs` executa o loop *Perceber → Raciocinar → Agir → Observar → Iterar* (máx. 5 iterações, 60 s ativos) e grava entrada, saída, status, passos e uso de tokens. |
| **Tools** | `get_temperature`, `ask_openai`, `web_search` (Tavily), `run_command` (allowlist), `search_knowledge` (RAG), `remember`/`forget`/`note` (memória) e quatro tools do GitHub. Cada agente só enxerga as que lhe foram liberadas. |
| **Memória e conhecimento** | Memória de longo prazo por agente (`agent_memories`), notas de curto prazo por run e RAG (Pinecone Local + embeddings OpenAI). |
| **Multi-agente** | Trigger `agent` (A termina → dispara B com a saída de A, profundidade ≤ 5, sem ciclos), trigger `github` (webhook assinado) e chat roteado pelo Jev. |
| **Governança** | Modo de aprovação (HITL), guardrails de entrada/saída (+ juiz opcional), limites de tokens/tempo/concorrência, autenticação por sessão, evals de segurança. |
| **Agente pessoal** | `/personal-ai`: chat em texto (SSE) e voz, banco isolado por role, aprendizado e `web_fetch` anti-SSRF. |
| **Visualização 3D** | `/visualization`: estado dos agentes ao vivo por WebSocket. |

## Estrutura

- `apps/api` — API NestJS (porta **3002**), PostgreSQL + Drizzle. Módulos: `agents`, `auth`, `rag`, `cache`, `chat`, `mcp`, `personal-ai`.
- `apps/app` — cliente web React + Vite + Tailwind (porta **5173**).
- `packages/` — configurações compartilhadas (`typescript-config`).
- `.docs/` — documentação canônica (arquitetura, design, QA…); `.specs/` e `.plans/` — specs e planos; `.adrs/` — decisões de arquitetura.

## Como rodar

Pré-requisitos: [Bun](https://bun.sh/), Docker e uma chave da OpenAI.

```sh
bun install
docker compose up -d                 # Pinecone Local (RAG) e Redis (cache L1)
# PostgreSQL: suba um Postgres 17 e aponte DATABASE_URL (ex.: postgresql://postgres:postgres@localhost:5432/octopus)

cp apps/api/.env.example apps/api/.env   # preencha OPENAI_API_KEY e DATABASE_URL; AUTH_SIGNUP_ALLOWLIST define quem pode criar conta
bun run --filter=api db:migrate

bun run dev                          # API em :3002 e app em :5173
```

1. Abra `http://localhost:5173` e crie uma conta (o e-mail precisa estar na `AUTH_SIGNUP_ALLOWLIST`).
2. Crie um agente em **Agentes**, libere as tools e rode; o histórico com os passos fica no detalhe do agente.
3. Opcional: `TAVILY_API_KEY` (web_search), `TYPESAFE_API_KEY` (chat/Jev), `GITHUB_*` (tools e webhook do GitHub — ver `.docs/GITHUB.md`).
4. Agente pessoal: `bun run scripts/provision-personal-ai-role.ts --write-env` em `apps/api` (cria a credencial do role do banco) e reinicie a API. Detalhes em `.docs/DEVELOPMENT.md` §5.1.

Sem `OPENAI_API_KEY` a API sobe, mas os runs falham com uma mensagem clara; sem Docker, só RAG e cache degradam.

## Comandos

```sh
bun run dev           # API + app
bun run build
bun run lint
bun run check-types
bun run --filter=api test        # unitários (inclui evals offline de guardrails)
bun run --filter=api test:e2e    # e2e (Postgres opcional: só o e2e de permissões do role o usa)
bun run --filter=app test
bun run --filter=api evals       # evals AO VIVO contra a OpenAI (gastam tokens)
```

## Exemplo rápido (API)

```sh
# login (guarda o cookie de sessão)
curl -c jar -H 'Content-Type: application/json' -d '{"email":"voce@example.com","password":"..."}' http://localhost:3002/auth/login

# cria um agente com uma tool liberada
curl -b jar -H 'Content-Type: application/json' -d '{"name":"Clima","instructions":"Responda com a temperatura atual.","allowedTools":["get_temperature"]}' http://localhost:3002/agents

# executa e lê os passos (a tool invocada, a entrada e a observação)
curl -b jar -H 'Content-Type: application/json' -d '{"input":"Qual a temperatura em Curitiba (-25.43, -49.27)?"}' http://localhost:3002/agents/<id>/runs
curl -b jar http://localhost:3002/agents/<id>/runs/<runId>
```

Mais exemplos (cadeia de agentes, aprovação, RAG, chat, voz) em [`.docs/ENTREGA.md`](./.docs/ENTREGA.md#4-exemplos-de-uso).

## Limitações (resumo honesto)

Estado em memória por instância da API (cadeias em andamento, aprovações pendentes e limites se perdem num restart); Pinecone Local não persiste; a aprovação é revisão humana, **não** fronteira de segurança; sem papéis (conta compartilhada). Lista completa e trade-offs em [`.docs/ENTREGA.md`](./.docs/ENTREGA.md#5-limitações-e-trade-offs).

## Documentação

A documentação canônica fica em [`.docs/`](./.docs/AGENTS.md). Em caso de divergência, o código e o `.docs/` prevalecem sobre este README.
