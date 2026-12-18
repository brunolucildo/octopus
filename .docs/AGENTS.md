# AGENTS.md — Guia operacional do repositório

> **Público:** agentes de código e pessoas que vão atuar no projeto.
> **Fonte de verdade:** este diretório (`.docs/`). O `README.md` da raiz é um resumo curto de entrada.
> **Verificado contra o código em:** 2026-12-09.

## 1. O que é o projeto

**Octopus** (antes "Octopus"; o repositório e identificadores técnicos continuam `octopus`) é uma plataforma para gerenciar agentes customizados, personalizados e privados. O objetivo é centralizar o ciclo de vida dos agentes em um só lugar: **criar, executar, atualizar e verificar** agentes.

**Estado atual (2026-12-16):** monorepo Turborepo + Bun com a API Nest.js (`apps/api`, porta 3002) e o app web React + Vite (`apps/app`, porta 5173), mais o pacote `packages/typescript-config`. Já existe o CRUD de agentes (criar, listar, ver, editar, remover) na API e na UI, a execução (RUN), as tools `get_temperature`, `ask_openai`, `run_command` e `web_search` (Tavily; ADR 0004/0005) o trigger `agent` (um agente dispara outro ao fim do run) e a memória dos agentes (hard no Postgres por `remember`/`forget` e injetada nos runs, soft como bloco de notas do run por `note`, API de leitura e remoção em `/agents/:id/memories`; spec 0010, ADR 0007). A base de conhecimento (spec 0011, ADR 0008): ingestão de texto e arquivos em `/rag`, vetores no Pinecone Local e a tool `search_knowledge`; o app ganhou um roteador mínimo e um menu (ADR 0009). O cache de duas camadas dos agentes (spec 0012, ADR 0010 e 0011): L1 Redis + L2 Postgres por decorators sobre o `ReasoningModel` e a busca da base, invalidação por época, `DELETE /cache` e o selo "Decisão do cache" no passo do run. O modo de aprovação (spec 0013, ADR 0012): agente com "Exigir aprovação" pausa o run (`awaiting_approval`) até o operador aprovar ou rejeitar (`POST /agents/:id/runs/:runId/approve|reject`), com painel "Revisar" no app. A segurança dos agentes (spec 0014, ADR 0013 a 0016): **login obrigatório** (cadastro por allowlist, sessão em cookie HttpOnly; só `POST /auth/register`, `POST /auth/login` e o webhook assinado `POST /webhooks/github` são públicos), **guardrails** de entrada e saída dos runs (segredo, injeção, dados pessoais, vazamento das instruções e juiz opcional), **limites** de tokens, tempo, concorrência e cadeia, e **evals** offline (no `test`) e ao vivo (`bun run --filter=api evals`, agendado no CI). O fluxo do GitHub (spec 0015, ADR 0017, `GITHUB.md`): tools `create_github_issue`, `comment_github_issue`, `get_github_pull_request` e `submit_github_pr_review` sobre o `gh` do servidor, receptor `POST /webhooks/github` (público, assinado por HMAC) e trigger `github` que dispara a triagem de issues e a revisão de PRs com agentes da plataforma. O servidor MCP (spec 0016, ADR 0018; autenticado na spec 0017, ADR 0019): `POST /mcp` (Streamable HTTP, sem estado) com `list_agents`, `create_agent` e `update_agent` sobre os mesmos casos de uso da API REST, **opt-in** por `MCP_ENABLED` (padrão desligado) e, quando ligado, **autenticado por `Authorization: Bearer <chave de API>`** — a chave pertence à conta, vale só para o MCP e é gerenciada em `/conta` ("Minha conta"); sem `MCP_ENABLED`, `/mcp` responde `404`. O chat (spec 0019, ADR 0020): `/chat` no app (a tela de Agentes passou para `/agents`; `/` redireciona) e `POST /chat` na API, que escolhe o agente pelo **Jev** da TypeSafe (`TYPESAFE_API_KEY`, só servidor), roda um run `manual` comum com o adaptador **AI SDK** do modelo e devolve a resposta por **SSE** depois dos guardrails de saída. A visualização 3D (spec 0018, ADR 0022): `/visualization` no app (item "3D" do menu) com a cena Three.js "Núcleo e braços" e o estado de cada agente ao vivo; a API publica o ciclo dos runs pelo `RunExecutor` num hub em memória, serve `GET /agents/visualization-state` e o WebSocket autenticado `/agents/telemetry`. **Não existem** verificação de agentes (além dos evals), papéis/isolamento por dono de agente nem observabilidade de produto. Não trate a arquitetura-alvo como se já estivesse implementada.

## 2. Leia antes de trabalhar

| Se você vai...                              | Leia                             |
| ------------------------------------------- | -------------------------------- |
| entender o produto e o vocabulário          | `BUSINESS.md`                    |
| entender a estrutura, stack e limites       | `ARCHITECTURE.md`                |
| criar ou alterar UI                         | `DESIGN.md` + `DESIGN_SYSTEM.md` + `BRAND.md` |
| escrever qualquer código                    | `DEVELOPMENT.md`                 |
| validar uma entrega                         | `QA.md`                          |
| iniciar uma tarefa ou finalizar uma entrega | `RULES.md`                       |

## 3. Comandos reais

Execute na raiz. Requer **Bun 1.4.4** e **Node.js >= 24**.

| Objetivo                 | Comando                                      |
| ------------------------ | -------------------------------------------- |
| instalar dependências    | `bun install`                                |
| subir todos os apps      | `bun run dev`                                |
| subir a API              | `bun run dev --filter=api`                   |
| subir o app web          | `bun run dev --filter=app`                   |
| lint (OXLint)            | `bun run lint`                               |
| formatar (OXFmt)         | `bun run format`                             |
| corrigir lint e formatar | `bun run code:fix`                           |
| checar tipos             | `bun run check-types` (alias: `types:check`) |
| build de produção        | `bun run build`                              |
| testes do app            | `bun run --filter=app test`                  |
| instalar hooks (requer git) | `bun run hooks:install`                   |

Comandos da API (`apps/api`, execute com `bun run --filter=api <script>` ou dentro de `apps/api`):

| Objetivo              | Comando              |
| --------------------- | -------------------- |
| dev (watch)           | `bun run dev` (alias de `start:dev`) |
| testes unitários      | `bun run test`       |
| testes e2e            | `bun run test:e2e`   |
| cobertura             | `bun run test:cov`   |
| evals ao vivo (gastam tokens, exigem `OPENAI_API_KEY`) | `bun run evals` |

Portas: `apps/api` → **3002**; `apps/app` (React + Vite) → **5173**. O app lê `VITE_API_URL` (default `http://localhost:3002`); a API libera CORS para `CORS_ORIGINS` (default `http://localhost:5173`). Para rodar tudo: Postgres + `DATABASE_URL` (ver `apps/api/.env.example`), depois `bun run dev`. A API lê `apps/api/.env` via `--env-file` nos scripts de dev; reinicie-a ao mudar o arquivo.

**Não existem** (não invente): scripts de ESLint/Prettier no monorepo, `bun codes:fix`, script `test` na raiz (use `bun run --filter=<workspace> test`), infra de produção. O único Docker versionado é o `docker-compose.yml` da raiz, com o **Pinecone Local** (spec 0011); o Postgres roda em container avulso (ver abaixo).

**Após a spec 0018 (2026-12-17):** `bun run lint` (0 avisos, 0 erros), `bun run check-types` e `bun run build` passam na raiz; API 835 unitários (81 arquivos) + 268 e2e (15 arquivos); app 383 (28 arquivos). Dependências novas: `@nestjs/websockets`, `@nestjs/platform-ws`, `ws` e `@types/ws` em `apps/api`; `three` e `@types/three` em `apps/app`. Sem migration. Conferido no navegador com API e WebSocket simulados (1280 e 375 px). **Não verificado:** run real chegando pela API real à cena, leitor de tela real e ~50 agentes (roteiro em `QA.md`). **Após a spec 0020 (2026-12-17):** identidade visual (marca "Núcleo e braços", paleta "Fundo do mar", Sora; `BRAND.md`). `bun run lint` (0 avisos, 0 erros), `bun run check-types` e `bun run build` passam na raiz; app 359 testes (24 arquivos), com o teste de contraste dos tokens (`src/theme.spec.ts`), o do `BrandLogo` e o do cabeçalho igual em todas as páginas; a API não foi alterada (testes da API não reexecutados). Dependência nova no app: `@fontsource/sora` 5.3.1. Conferido no navegador (Playwright, dev server): login em 1280 e 375 px, Agentes, Chat, RAG, Conta e 404 com sessão simulada em 1280 e 375 px (cabeçalho com os mesmos controles nas mesmas posições em todas; ir para RAG não rola mais a página) e o favicon/símbolo a 16, 32 e 64 px. **Não verificado:** as telas com sessão e dados reais (a sessão foi simulada no navegador) e leitor de tela real. **Após a spec 0019 (2026-12-17):** `bun run lint` (0 avisos, 0 erros), `bun run check-types` e `bun run build` passam na raiz; API 819 unitários (78 arquivos) + 263 e2e (14 arquivos, rodam sem Postgres, Jev e modelo simulados); app 293 (21 arquivos). Dependências novas em `apps/api`: `ai` 7 e `@ai-sdk/openai` 4. Sem migration. Conferido contra a API real (Postgres de desenvolvimento): `POST /chat` sem sessão `401`, corpo inválido `400` em pt-BR, segredo `422` e sem chave da TypeSafe `503`, sem run criado. **Não verificado:** o Jev e a OpenAI reais (sem `TYPESAFE_API_KEY` no ambiente), o stream SSE ponta a ponta contra a API real e a tela `/chat` no navegador (roteiro em `QA.md`). **Após a spec 0017 (2026-12-17):** `bun run lint` (0 avisos, 0 erros), `bun run check-types` e `bun run build` passam na raiz; API 795 unitários (75 arquivos) + 245 e2e (13 arquivos, rodam sem Postgres); app 272 (19 arquivos), com 12 testes de `/conta`. Migration `add-api-keys` gerada com `drizzle-kit`. **Não verificado:** cliente MCP real, endpoint contra Postgres real e fluxo `/conta` no navegador (roteiro em `QA.md`). **Após a spec 0016 (2026-12-16):** `bun run lint` (0 avisos), `bun run check-types` e `bun run build` passam na raiz; API 769 unitários + 236 e2e (rodam sem Postgres); o app não foi alterado (testes do app não reexecutados). Sem migration. **Não verificado:** um cliente MCP real e o endpoint contra o Postgres real (roteiro em `QA.md`). **Após a spec 0015 (2026-12-15):** `bun run lint` (0 avisos), `bun run check-types` e `bun run build` passam na raiz; API 740 unitários + 207 e2e; app 260. Sem migration. **Não verificado:** webhook, `gh` e OpenAI reais ponta a ponta e o app no navegador (roteiro em `GITHUB.md` §5). **Após a spec 0014 (2026-12-15):** `bun run lint` (0 avisos), `bun run check-types` e `bun run build` passam na raiz; API 637 unitários + 175 e2e (os e2e rodam sem Postgres nem Redis); app 256. As 4 migrations novas (`add-auth-tables`, `add-guardrail-stop-reasons`, `add-run-usage-and-guardrail-events`, `add-agent-guardrails`) foram validadas num banco descartável e aplicadas ao banco de desenvolvimento. **Não verificado:** os evals ao vivo contra a OpenAI (sem chave neste ambiente; a linha de base começa vazia) e o app no navegador em 375/768/1280. **Após a spec 0013 (2026-12-14):** `bun run lint` (0 avisos), `bun run check-types` e `bun run build` passam na raiz; API 531 unitários + 140 e2e; app 233 (mesma intermitência de `agents-page.spec.tsx`, 1 falha em 4 execuções). As 14 migrations foram aplicadas num banco descartável do Postgres 17 em Docker (do zero e como atualização com dados antigos); o banco de desenvolvimento precisa de `bun run --filter=api db:migrate`. **Não verificado:** um run real com a OpenAI em modo aprovação e o app no navegador. **Após a spec 0012 (2026-12-14):** `bun run lint` (0 avisos), `bun run check-types` e `bun run build` passam na raiz; API 463 unitários + 126 e2e; app 217 (o teste "mostra erro ao carregar o catálogo…" de `agents-page.spec.tsx` falhou 1 vez em 4 execuções completas, a intermitência já conhecida). Os testes rodam com `CACHE_ENABLED=false` (`test.env` dos Vitest); os e2e de cache ligam o cache e trocam as camadas por fakes. As 12 migrations (incluindo `add-cache-tables` e `add-run-step-decision-source`) foram aplicadas num Postgres 17 temporário em Docker e os adaptadores do L2 conferidos nele; **não verificado:** Redis real (a imagem não foi baixada), tempo de acerto no L1 (meta ≤ 50 ms) e um run real com a OpenAI. **Após a spec 0011 (2026-12-14):** `bun run lint` (0 avisos), `bun run check-types` e `bun run build` passam na raiz; API 365 unitários + 111 e2e; app 215. Base de conhecimento em `/rag` (menu "RAG"), `docker compose up -d` sobe o Pinecone Local (dados só em memória) e a tool `search_knowledge` consulta a base; exige `OPENAI_API_KEY` (embeddings), ainda não verificada com a OpenAI real. **Após a spec 0010 (2026-12-14):** `bun run lint`, `bun run check-types` e `bun run build` passam na raiz; API 277 unitários + 85 e2e passam (o app não foi alterado). As migrations (incluindo `add-agent-memories`) foram aplicadas num Postgres 17 em Docker local (container `octopus-postgres`, `docker run -p 5432:5432 -v octopus-pgdata:/var/lib/postgresql/data postgres:17-alpine` com as credenciais da `DATABASE_URL`; esse container e o volume foram removidos em 2026-12-15, o banco de desenvolvimento é o container `octopus-pg`), mas um run real com a OpenAI ainda não foi verificado. **Baseline em 2026-12-10:** `bun run lint`, `bun run check-types` e `bun run build` passam na raiz; testes: API 235 unitários + 72 e2e passam; app 170 (inclui o mascote Palmeirinha, spec 0006, e o painel de passos do run, spec 0009; 1 teste de `agents-page.spec.tsx`, "mostra erro ao carregar o catálogo…", é intermitente: falhou em 4 de 9 execuções, antes e depois da spec 0009). O run executa o loop do agente (spec 0008, ADR 0006). As migrations (incluindo `add-agent-temperature`, `add-agent-runs`, `add-agent-default-prompt`, `add-agent-allowed-tools`, `add-run-triggered-by-run-id`, `add-run-loop` e `add-agent-execution-mode`) ainda não foram aplicadas a um Postgres real; rodar agentes exige `OPENAI_API_KEY` em `apps/api/.env` (execução real ainda não verificada).

## 4. Regras não negociáveis

1. **Não invente comandos, scripts, dependências ou skills.** Confira `package.json` e o catálogo de skills antes de afirmar que algo existe.
2. **Não afirme que executou** lint, tipos, testes ou build sem ter executado e visto o resultado.
3. **UI:** siga `DESIGN.md` e `DESIGN_SYSTEM.md`; garanta acessibilidade, foco visível e responsividade (mobile → desktop).
4. **Toda tarefa de desenvolvimento** tem plano em `./.plans/`; decisões estruturais também geram ADR em `./.adrs/` (ver `RULES.md`). Tarefas triviais usam plano curto, mas não pulam o registro.
5. **Não altere** `turbo.json` nem comandos do Turborepo sem ler os docs da versão instalada (`node_modules/turbo/docs/README.md`) e respeitar o bloco gerenciado do `AGENTS.md` da raiz.
6. **Segredos** nunca entram no repositório. Só variáveis `VITE_*` vão para o bundle do browser e são públicas; segredos de banco, tokens e chaves de provedor ficam só no servidor.
7. **Se o código divergir destes docs, o código vence.** Atualize o `.docs` na mesma mudança.
8. **Não edite artefatos gerados** (`dist/`, `.turbo/`, `coverage/`, `node_modules/`) nem o bloco `turborepo-agent-rules` do `AGENTS.md` da raiz.

## 5. Skills

Consulte o catálogo disponível antes de começar. O projeto segue o fluxo de skills abaixo quando elas estiverem disponíveis:

| Skill             | Quando usar                                                         | O que produz                                             |
| ----------------- | ------------------------------------------------------------------- | -------------------------------------------------------- |
| `breakdown-specs` | prompt grande que junta várias capacidades                          | mapa em `.plans/<epic>-breakdown.md` + N specs           |
| `create-spec`     | prompt, ideia ou ticket que precisa virar spec                      | `.specs/<slug>.md` executável                            |
| `refine-spec`     | spec existente vaga, incompleta ou contraditória                    | a mesma spec refinada + histórico de mudanças            |
| `feature-concept` | ideia que exige interrogatório profundo **e** plano de execução     | `.specs/<slug>.md` + `.plans/<slug>-plan.md`             |
| `implement-me`    | spec/plano pronto para virar código (`implement-me <slug>`)         | implementação + QA + ADR + commit/push + relatório       |
| `orchestrate-me`  | várias specs de uma vez (`orchestrate-me 0001-0010`)                | 1 subagent por spec em worktree + integração + relatório |
| `commit-and-push` | fim de cada spec (chamada pelo `implement-me`) ou pedido do usuário | commit Conventional Commits com co-author + push         |

Fluxo padrão: `create-spec` (ou `feature-concept`) → `refine-spec` quando precisar de auditoria → `implement-me <slug>`. Quando o pedido juntar mais de uma capacidade, comece por `breakdown-specs`.

Se uma skill de terceiro esperada não estiver disponível, **não bloqueie a tarefa**: siga os documentos deste diretório e registre a ausência no relatório final.

## 6. Mapa deste diretório

- `BUSINESS.md` — problema, proposta de valor, conceitos, escopo e decisões abertas.
- `ARCHITECTURE.md` — estado atual, stack, portas, limites e estrutura-alvo.
- `DEVELOPMENT.md` — princípios, camadas, padrões de código e definição de pronto.
- `DESIGN.md` / `DESIGN_SYSTEM.md` — direção visual e tokens/componentes da UI.
- `BRAND.md` — marca do Octopus: símbolo, lockups, paleta "Fundo do mar" e tipografia (spec 0020).
- `TESTING.md` / `QA.md` / `QUALITY.md` — estratégia de testes, gates e evidências.
- `OBSERVABILITY.md` — logs, métricas e rastros (a definir).
- `RULES.md` — fluxo obrigatório, templates de plano/ADR/relatório e limites de atuação.

## 7. Estrutura do repositório

```text
apps/api                    # API (Nest.js) — porta 3002
apps/app                    # cliente web (React + Vite + Tailwind + shadcn/ui) — porta 5173
packages/typescript-config  # tsconfig base compartilhado
.docs/                      # documentação canônica do projeto
.specs/                     # specs executáveis (_template.md + <slug>.md)
.plans/                     # planos de implementação (<slug>-plan.md)
.adrs/                      # Architecture Decision Records
```
