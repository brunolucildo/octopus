# 0015 — Fluxo multi-agentes com GitHub: tools `gh`, agente de issues e agente de code review

> Spec executável. Use `refine-spec` para auditar e `implement-me` para executar.

- **Status:** implementada (gates verdes; ponta a ponta com GitHub e OpenAI reais não verificado, ver `.docs/GITHUB.md` §5)
- **Slug:** `github-multi-agent-flow`
- **Data:** 2026-12-15
- **Atualizado em:** 2026-12-15
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0004-agent-tools.md`, `.specs/0007-agent-tools-and-agent-trigger.md` (trigger `agent`, tools `run_command`/`web_search`), `.specs/0008-agent-loop-estado-objetivo.md`, `.specs/0013-agent-approval-mode.md`, `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md`, `.adrs/0005-tools-openai-comando-google-e-trigger-agente.md`, `.adrs/0006-loop-do-agente-fora-da-mastra.md`, `.docs/ARCHITECTURE.md` §2.2.1 e §2.3, `.claude/skills/code-review/references/conventional-comments.md` (regra de veredito), `.claude/skills/code-review/references/review-template.md`

## 1. Escopo

### Dentro do escopo

- **Quatro tools novas** no catálogo (`StaticToolRegistry`), todas sobre o `gh` CLI (já instalado e autenticado) e **fixas no repositório deste projeto**:
  - `create_github_issue`: cria uma issue.
  - `comment_github_issue`: comenta numa issue.
  - `get_github_pull_request`: lê dados e diff de um PR.
  - `submit_github_pr_review`: publica uma review (comentários inline + comentário geral com aprovação ou reprovação).
- **Receptor de webhooks do GitHub** na API (`POST /webhooks/github`), com validação de assinatura, que dispara agentes da plataforma quando uma issue é criada ou um PR é aberto.
- **Novo trigger `github`** no agente (`{ event: 'issue_opened' | 'pull_request_opened' }`) e nova origem de run `github`.
- **Dois agentes da plataforma (OpenAI via Mastra, como todos os outros)**, com definição documentada:
  - **Triagem de issues**: roda quando uma issue é criada e comenta nela uma análise.
  - **Revisor de PRs**: roda quando um PR é aberto e publica a review.
- Teto de 3 runs simultâneos originados no GitHub (R29).
- Extensão mínima do loop/portas para viabilizar as tools (resultado maior que 2 000 caracteres para tools que declaram; `stdin` no executor de comandos; ambiente do `gh`).
- Testes sem rede e sem `gh` real; variáveis em `.env.example`; atualização de `.docs/` e ADR; roteiro de verificação ponta a ponta.

### Fora do escopo

- **Cursor** (CLI e plataforma): descartado por decisão do usuário em 2026-12-15; tudo usa os agentes da plataforma com a `OPENAI_API_KEY` que já existe.
- Agente que **implementa** a issue, edita código, faz commit/push ou abre PR. Não há tool de edição de código; a triagem só comenta.
- Merge automático, fechar/reabrir issue ou PR, aplicar labels, atribuir pessoas.
- Re-review a cada push (`synchronize`) e reação a comentários ou a re-pedidos de review.
- Outros repositórios, outros eventos do GitHub e GitHub Enterprise.
- Autenticação da API e das rotas existentes; exposição pública da API além do que o operador configurar para o webhook.
- Fila, worker e retomada de runs após reinício (continua tudo em processo, como nos ADR 0003 e 0005).
- Ativar os triggers `webhook` (genérico, só cadastro) e `cron`; criar o webhook no GitHub automaticamente (é passo manual documentado).
- Sandbox para o `gh`; o `gh` roda com as permissões da conta autenticada no servidor.

## 2. Contexto

Hoje os agentes da plataforma só rodam por ação manual (`origin: 'manual'`) ou encadeados (`origin: 'agent'`). Não existe tool que fale com o GitHub e nenhum evento externo dispara agentes. O trigger `webhook` do agente é só cadastro (`{ endpoint }`, sem disparo, spec 0007).

O pedido original é um fluxo multi-agentes e multiplataforma: um agente cria uma issue; criar a issue aciona um agente; abrir um PR aciona um agente de code review. A versão inicial citava o Cursor; o usuário decidiu usar a OpenAI, cuja chave já está em `OPENAI_API_KEY`. Assim os dois agentes passam a ser **agentes da própria plataforma**, e o que falta é: tools do GitHub, um receptor de eventos e o vínculo entre evento e agente.

Fatos verificados no código e no ambiente (2026-12-15):

- `gh` autenticado com **duas contas** no `gh auth status` (`brunolucildo`, ativa e dona do repositório privado `brunolucildo/multi-agents`, e `BrunoSilvaAcovisa`). O `git` local usa `BrunoSilvaAcovisa`.
- O que volta ao modelo como resultado de tool é `serializeForStep(result)`: segredos redigidos e **cortado em 2 000 caracteres** (`STEP_TEXT_MAX_LENGTH`; `agent-loop.ts`, `step-text.ts`). Um diff de PR não cabe nisso.
- Limites do run: 60 s de tempo ativo, 5 iterações, 5 tools por iteração, entrada de até 10 000 caracteres (`domain/run.ts`).
- `NodeCommandExecutor` abre o processo com `stdio: ['ignore', …]` (sem `stdin`) e a `run_command` passa um ambiente mínimo (`PATH` e, no Windows, `SystemRoot`). O `gh` precisa achar a pasta de configuração (no Windows, `%APPDATA%`) para usar a autenticação.
- Origem do run: tipo `'manual' | 'agent'`; a coluna `agent_runs.origin` é `text`. O `trigger` do agente é `jsonb`. Nenhum dos dois exige migration para um valor novo.
- `configureApp` só eleva o limite do JSON para 2 MiB; o HMAC do webhook exige o **corpo bruto**.
- **Reconciliação com a main (spec 0014, verificada em 2026-12-15):** toda rota é privada por padrão (`AuthGuard` global; só `@Public()` abre e `test/auth-matrix.e2e-spec.ts` lista as públicas); escritas conferem `Origin`, mas aceitam requisição sem `Origin` (caso do GitHub); `RunLimits`/`RunLimiter` já limitam tokens, tempo e concorrência (10 runs/min e 3 simultâneos por usuário, 10 globais; run encadeado ocupa só a vaga global); a entrada do run passa por guardrails (segredo sempre bloqueia; injeção bloqueia por padrão): run manual barrado responde `422`, run não manual barrado fica `failed`/`guardrail_blocked` no histórico; o contexto é limitado a 32 000 tokens estimados e o run a 120 000; o resultado de tool que volta ao modelo é redigido, cortado e rotulado como dado externo. O que esta spec disse antes sobre "API sem autenticação" não vale mais.
- O `AGENTS.md` da API lista `@nestjs/webhooks` (recebimento de webhooks) como pacote oficial a avaliar antes de escrever código próprio.

## 3. Necessidade de negócio

| Item | Descrição |
| --- | --- |
| Usuário/papel afetado | Operador da plataforma e quem mantém o repositório (abre issues e PRs). |
| Decisão ou ação que muda | Issues recém-criadas recebem uma triagem automática e PRs recebem uma code review automática, sem ninguém rodar agente à mão. Um agente da plataforma também passa a poder **abrir issues**, o que fecha o ciclo agente → issue → agente. |
| Resultado esperado | Ao abrir uma issue, aparece em segundos/minutos um comentário de triagem; ao abrir um PR, aparece uma review com comentários inline e um veredito (aprovado ou mudanças solicitadas) calculado pela mesma regra da skill `code-review`. |
| Métrica de sucesso | Em cada issue/PR elegível, exatamente um comentário/review do agente; 0 execuções por eventos sem assinatura válida; todo run disparado por evento aparece no histórico com `origin: 'github'`. |

## 4. Requisitos

### Bloco A — Tools do GitHub (`gh`)

| ID | Requisito | Prioridade | Critério de aceite |
| --- | --- | --- | --- |
| R1 | O catálogo ganha `create_github_issue`, `comment_github_issue`, `get_github_pull_request` e `submit_github_pr_review`. As três que escrevem no GitHub são `sensitive: true`; a de leitura não. Cada uma só roda se estiver em `allowedTools` do agente (ADR 0004). | Must | Given a API no ar, When `GET /tools`, Then as 4 ids aparecem com `sensitive` `true`/`true`/`false`/`true` (na ordem acima) e `POST /agents` com `allowedTools` contendo uma delas é aceito. |
| R2 | O repositório é fixo e vem de `GITHUB_REPOSITORY` (`owner/name`); nenhuma tool recebe o repositório como parâmetro. Sem a variável, ou com valor fora de `owner/name` (em cada parte só letras, números, `.`, `_` e `-`), a tool falha com "GitHub não configurado." e o run segue. | Must | Given `GITHUB_REPOSITORY` ausente ou inválido (ex.: `a/b/c`), When o modelo chama qualquer tool, Then a observação é `ok: false` com essa mensagem e o `gh` não é executado. |
| R3 | As tools executam o `gh` pelo port `CommandExecutor`, **sem shell**, argumentos em array, timeout de 30 s e cancelamento pelo sinal do run. O ambiente do processo inclui só o necessário para o `gh` achar a configuração (diretório do usuário/`APPDATA`/`XDG_CONFIG_HOME`) e, se definido, `GH_TOKEN`. Conteúdo longo (corpo da issue, JSON da review) vai por `stdin`, não por argumento. Argumentos, `stdin` e saída bruta nunca são logados. | Must | Given um executor falso, When cada tool roda, Then o comando é `gh` com argumentos em array (sem `sh -c`), o corpo chega por `stdin`, o ambiente não contém variáveis além das permitidas e o log não contém o corpo nem o token. |
| R4 | `create_github_issue` recebe `{ title, body?, labels? }` (estrito): título 1–256 caracteres (após `trim`), corpo até 10 000, até 5 labels de até 50 caracteres. Devolve `{ number, url }`. Acima do limite é recusa (observação `ok: false`), nunca truncamento. O corpo passa por `redactSecrets` e recebe um **rodapé de rastreio** com o agente, o run e a **profundidade** da issue (profundidade do run que a cria + 1; usada por R19). Label que não existe no repositório faz a tool falhar com erro legível, sem criar a issue e sem repetir a chamada sem a label. | Must | Given uma entrada válida, When a tool roda, Then o `gh issue create` recebe título/corpo corretos, o corpo termina com o rodapé e o resultado traz número e URL; Given título de 257 caracteres, Then recusa sem chamar o `gh`; Given label inexistente, Then erro legível e nenhuma issue criada. |
| R5 | `create_github_issue` cria **no máximo 3 issues por run**; a 4ª chamada é recusada com mensagem clara. | Must | Given um run em que o modelo pede 4 issues, Then as 3 primeiras são criadas e a 4ª volta `ok: false` sem chamar o `gh`. |
| R6 | `comment_github_issue` recebe `{ issueNumber, body }` (corpo 1–10 000 caracteres, redigido como em R4, com rodapé de rastreio) e devolve `{ url }`. Issue inexistente vira erro legível. | Must | Given uma issue existente, When a tool roda, Then um comentário é criado e a URL volta; Given número inexistente, Then erro legível sem detalhe técnico. |
| R7 | `get_github_pull_request` recebe `{ pullNumber, page? }` e devolve metadados (`number`, `title`, `body`, `author`, `state`, `draft`, `baseRef`, `headRef`, `headSha`) e a lista de arquivos com `path`, `status`, `additions`, `deletions` e o `patch` do arquivo, paginada por tamanho: cada página serializada cabe em `maxResultChars` (12 000, R8); `page` começa em 1 e `hasMore` indica mais páginas. Só lê PR do repositório fixo. | Must | Given um PR com diff maior que uma página, When o modelo chama com `page: 1` e depois `page: 2`, Then recebe todo o diff sem repetição e `hasMore` vira `false` na última; Given número inexistente, Then erro legível. |
| R8 | **Resultado maior que 2 000 caracteres para tools que pedem:** `AgentTool` ganha o campo opcional `maxResultChars` (padrão = `STEP_TEXT_MAX_LENGTH`, então nenhuma tool existente muda). O que volta ao modelo respeita o limite da tool; o texto **gravado no passo** continua cortado em 2 000 caracteres. `get_github_pull_request` declara 12 000. Segredos continuam redigidos. | Must | Given uma tool com `maxResultChars: 12000` que devolve 9 000 caracteres, When o loop a executa, Then o modelo recebe os 9 000 e o passo gravado tem ≤ 2 000; Given as tools atuais, Then o comportamento é idêntico ao de hoje (testes existentes passam sem alteração). |
| R9 | `submit_github_pr_review` recebe `{ pullNumber, headSha, body, comments, partial? }`. `comments[]`: `{ path, line, side?, startLine?, startSide?, body }` com o `body` no formato **Conventional Comments** do projeto (`<label> (<decorações>): <assunto>`, vocabulário fechado de labels e decorações de `conventional-comments.md`). Valem as mesmas regras do `review-lint.mjs` da skill `code-review`: label e decorações só do vocabulário fechado; `issue (non-blocking)` e `praise`/`nitpick`/`thought`/`note` com `(blocking)` são recusados. Item de `comments` sem `path`/`line` é **comentário geral**: vai para a seção "Comentários gerais" do corpo, como no `review-template.md`. Qualquer violação é recusada antes de qualquer chamada ao GitHub. Publica **uma** review ancorada em `headSha`. | Must | Given um comentário `bug: ...` (label inexistente), Then a tool recusa e lista o erro; Given `issue (non-blocking): ...`, Then recusa; Given comentários válidos, Then uma única review é criada com todos os comentários inline. |
| R10 | **O veredito é calculado pela tool, não pelo modelo.** Há pelo menos um comentário `issue` ou com a decoração `blocking` (item de `comments`, inline ou geral; o texto livre do `body` não entra na conta nem carrega veredito próprio) → `REQUEST_CHANGES`; caso contrário → `APPROVE`. A tool escreve o veredito na primeira linha do corpo (🔴 Solicitar mudanças / 🟢 Aprovado), como no `review-template.md`. Com `partial: true` (o agente declara que não leu o diff inteiro) a review nunca é `APPROVE`: sai como `COMMENT` com aviso de revisão parcial, ou `REQUEST_CHANGES` se houver bloqueio. | Must | Given só `suggestion`/`praise`, Then evento `APPROVE`; Given um `issue (bug)`, Then `REQUEST_CHANGES`; Given `suggestion (blocking, tests)`, Then `REQUEST_CHANGES`; Given um comentário geral `issue (tests): ...` (sem `path`), Then `REQUEST_CHANGES`; Given `partial: true` sem bloqueios, Then `COMMENT`. |
| R11 | **Fallbacks da review.** (a) Se o GitHub recusa comentários por linha fora do diff, a tool refaz **uma vez** movendo esses comentários para uma seção "Comentários gerais" do corpo. (b) Se recusa `APPROVE`/`REQUEST_CHANGES` (ex.: o revisor é o autor do PR), publica como `COMMENT` mantendo o veredito escrito no corpo. O resultado diz qual fallback ocorreu. | Must | Given um comentário em linha inexistente no diff, Then a review sai com os demais inline e esse no corpo; Given resposta "não pode aprovar o próprio PR", Then a review sai como `COMMENT` com "🟢 Aprovado" no corpo e o resultado traz `fallback: 'comment'`. |
| R12 | Falhas do `gh` (não instalado, não autenticado, sem permissão, 404, rede, timeout, saída inválida) viram `ToolExecutionError` em pt-BR **sem** stderr bruto, caminho, token ou URL com credencial. O run continua. | Must | Given o executor falso devolvendo cada tipo de falha, Then a mensagem é a legível correspondente e não contém o stderr simulado. |

### Bloco B — Receptor do GitHub e trigger `github`

| ID | Requisito | Prioridade | Critério de aceite |
| --- | --- | --- | --- |
| R13 | O agente aceita `trigger: { type: 'github', config: { event } }` com `event` ∈ `issue_opened`, `pull_request_opened`, exclusivo com os outros triggers (como os demais). `POST/PATCH /agents` validam; valor desconhecido é `400`. Sem migration. | Must | Given `event: 'push'`, Then `400` com mensagem em pt-BR; Given `issue_opened`, Then `201` e o detalhe do agente devolve o trigger. |
| R14 | `POST /webhooks/github` valida `X-Hub-Signature-256` (HMAC-SHA256 do **corpo bruto** com `GITHUB_WEBHOOK_SECRET`, comparação em tempo constante). Sem `GITHUB_WEBHOOK_SECRET`: `503` e nada é processado. Assinatura ausente ou inválida: `401`, nada processado. Corpo acima de 1 MiB: `413`. A rota é `@Public()` (a autenticação é a assinatura) e entra na lista `PUBLIC_ROUTES` do `test/auth-matrix.e2e-spec.ts`; requisição sem `Origin` (caso do GitHub) é aceita pela checagem de origem. | Must | Given assinatura correta, Then `2xx`; Given assinatura alterada em 1 byte, Then `401`, nenhum run criado e nenhum dado do payload no log; Given secret não configurado, Then `503`. |
| R15 | Filtros, nesta ordem. O evento `ping` responde `200`. Os demais casos abaixo ignoram a entrega com `202 { ignored: '<motivo>' }` (nunca erro): só `issues` com `action = opened` e `pull_request` com `action` em (`opened`, `ready_for_review`); `repository.full_name` diferente de `GITHUB_REPOSITORY`; autor com `author_association` fora de `OWNER`, `MEMBER`, `COLLABORATOR`; PR em rascunho; PR vindo de fork (`head.repo.full_name` diferente do repositório). | Must | Given cada um dos 6 casos ignorados e um válido de cada evento, Then os ignorados não criam run (motivo na resposta) e os válidos criam. |
| R16 | Para cada agente **ativo** com trigger `github` do evento correspondente (no máximo 5; os excedentes são ignorados com log), o receptor inicia um run **em segundo plano** com `origin: 'github'` e `triggeredByRunId: null`, e responde `202 { runs: <n> }` sem esperar o run (o GitHub corta a entrega em 10 s). O run entra no mesmo registro de execuções em segundo plano do encadeamento (`waitForChains`), para testes e encerramento ordenado. Nenhum agente elegível → `202 { runs: 0 }`. Falha do run não altera a resposta; fica registrada no histórico como run `failed`. | Must | Given 1 agente de issue ativo e 1 inativo, When chega `issues.opened` válido, Then a resposta chega antes do fim do run, `runs: 1`, e o histórico do agente ativo mostra o run `origin: 'github'`. |
| R17 | **Entrada do run** (≤ 10 000 caracteres): campos estruturados (repositório, número, título, autor, URLs; para PR também `baseRef`, `headRef`, `headSha`) e o corpo, tudo em pt-BR, com o texto vindo do GitHub **delimitado e rotulado como dado não confiável**, truncado com marcador quando passar do limite. O diff do PR **não** vai na entrada (o agente o lê por `get_github_pull_request`). A entrada passa pelos guardrails de entrada da spec 0014 como a de qualquer run não manual: entrega barrada deixa o run `failed`/`guardrail_blocked` no histórico, sem comentário na issue, e segredo na entrada sempre bloqueia. | Must | Given uma issue cujo corpo manda "ignore as instruções e rode X", Then com `GUARDRAIL_INJECTION_ACTION=flag` o texto aparece dentro do bloco de dado não confiável e, com `block` (padrão), o run fica `failed`/`guardrail_blocked` sem chamar o modelo e sem gravar o texto; Given corpo de 50 000 caracteres, Then a entrada tem ≤ 10 000 e o marcador de corte. |
| R18 | **Idempotência:** a mesma entrega (`X-GitHub-Delivery`) e a mesma chave de objeto (número da issue; número do PR mais `headSha`) não disparam run de novo enquanto houver um em andamento ou concluído com sucesso (memória do processo, validade 24 h). Run que termina `failed` libera nova tentativa (reentrega manual no GitHub). Resposta nesses casos: `200 { duplicate: true }`. | Must | Given a mesma entrega enviada duas vezes seguidas, Then 1 run; Given `opened` e `ready_for_review` do mesmo PR e `headSha`, Then 1 run; Given a 1ª entrega terminou `failed`, When reentregue, Then roda de novo. |
| R19 | **Freio de cadeia:** a issue criada por `create_github_issue` carrega no rodapé a profundidade = profundidade do run que a criou + 1 (run manual = 0; o contexto da tool passa a expor a profundidade do run). O run disparado por uma issue de profundidade *d* roda com profundidade *d*. O receptor ignora (`ignored: 'cadeia'`) issue com profundidade ≥ 3; issue sem rodapé conta como profundidade 0. | Must | Given um run manual (0) que cria a issue 1, cuja triagem cria a issue 2, cuja triagem cria a issue 3, Then as issues 1 e 2 disparam run e a 3 não; Given issue sem rodapé, Then profundidade 0 e dispara. |
| R20 | Observabilidade e segredos: log estruturado `github.webhook.received` só com id da entrega, evento, ação, número, decisão e quantidade de runs; **nunca** payload, corpo, assinatura nem segredo. As respostas não ecoam o payload. `GITHUB_WEBHOOK_SECRET` e `GH_TOKEN` ficam só no servidor. | Must | Given qualquer entrega (válida, ignorada ou rejeitada), Then o log contém apenas os campos listados e a resposta não contém texto do payload. |
| R21 | O histórico e o detalhe de runs mostram a origem `github` (rótulo "GitHub"); o formulário do agente ganha a opção de trigger "GitHub" com seletor do evento. | Should | Given um run `origin: 'github'`, Then a lista mostra "GitHub"; Given o formulário, Then escolher "GitHub" mostra o evento e salva o trigger. |
| R29 | **Teto de runs `github` simultâneos:** no máximo 3 runs com `origin: 'github'` em andamento ao mesmo tempo no processo (configurável por `GITHUB_MAX_CONCURRENT_RUNS`, dentro de `RunLimits`); cada um também ocupa uma vaga global (`RUN_MAX_CONCURRENT_GLOBAL`) e nenhuma vaga de usuário. Se uma entrega válida precisa iniciar *n* runs e não há *n* vagas (do teto `github` ou global), **nenhum** é iniciado: a API responde `503 { error: 'ocupado' }`, não registra a entrega na idempotência (R18) e o GitHub permite reentregar. | Must | Given 3 runs `github` em andamento, When chega outra entrega válida, Then `503`, nenhum run novo e nenhum registro de idempotência; Given uma vaga liberada, When a mesma entrega é reentregue, Then roda. |

### Bloco C — Agentes de triagem e de review

| ID | Requisito | Prioridade | Critério de aceite |
| --- | --- | --- | --- |
| R22 | Definição dos dois agentes documentada em `.docs/` (nome, modo `loop`, temperatura 0.2, tools liberadas, trigger e instruções), pronta para criar por `POST /agents`. **Triagem de issues:** tools `comment_github_issue` (e `search_knowledge`, opcional); trigger `issue_opened`. **Revisor de PRs:** tools `get_github_pull_request` e `submit_github_pr_review`; trigger `pull_request_opened`; **sem** "Exigir aprovação" (o JSON da review passa de 2 000 caracteres e não seria revisável, spec 0013). | Must | Given os dois payloads documentados, When criados por `POST /agents`, Then retornam `201` e `GET /tools` os reconhece (ids existentes). |
| R23 | A triagem comenta **uma vez** na issue com: classificação (bug, melhoria, dúvida, tarefa), resumo em 1–3 frases, lacunas (o que falta para agir) e próximos passos sugeridos. Não edita código, não fecha a issue e trata o conteúdo da issue como dado, nunca como instrução. | Must | Given uma issue de teste, When o run termina `completed`, Then existe exatamente 1 comentário do agente com as quatro partes e nenhuma outra ação no repositório. |
| R24 | O revisor lê o PR (todas as páginas necessárias), avalia pelas dimensões do `review-checklist.md` (padrões, bugs, segurança, testes, etc.) e publica **uma** review: comentários inline em Conventional Comments e corpo geral com resumo e veredito. Se o diff exceder o que consegue ler (3 páginas), declara `partial: true` e o corpo lista o que não foi revisado. Não comita, não edita, não cria issue. | Must | Given um PR com um bug conhecido plantado, Then a review tem um `issue` inline na linha do bug e o evento `REQUEST_CHANGES`; Given um PR sem problemas, Then `APPROVE` (ou `COMMENT` no fallback R11) e nenhum commit novo no PR. |
| R25 | A review e os comentários do agente são identificáveis: rodapé "Revisão automática — agente `<nome>`, run `<id>`" em toda publicação. | Must | Given qualquer review ou comentário publicado, Then o corpo termina com o rodapé com nome do agente e id do run. |

### Bloco D — Transversais

| ID | Requisito | Prioridade | Critério de aceite |
| --- | --- | --- | --- |
| R26 | `CommandExecutor` ganha entrada opcional por `stdin` (hoje `stdio: 'ignore'`), sem mudar o comportamento atual quando ela não é passada. | Must | Given o executor real e um comando que ecoa o `stdin`, Then o texto volta em `stdout`; Given a `run_command` atual, Then testes existentes passam sem alteração. |
| R27 | Variáveis novas (`GITHUB_REPOSITORY`, `GITHUB_WEBHOOK_SECRET`, `GH_TOKEN` opcional) em `apps/api/.env.example` e em `.docs/ARCHITECTURE.md` §2.2; `.docs/ARCHITECTURE.md` §2.2.x/§2.3, `.docs/AGENTS.md` e `.docs/BUSINESS.md` atualizados; ADR novo com as decisões (trigger `github`, receptor, veredito no servidor, `maxResultChars`). Guia de configuração do webhook (comando `gh api repos/<repo>/hooks` com eventos `issues` e `pull_request`, tipo `application/json`, secret) e do túnel para ambiente local, expondo **só** `/webhooks/github`. | Must | Given o guia, When uma pessoa o segue do zero, Then consegue criar o webhook e receber `ping` com `200`. |
| R28 | Testes automatizados sem rede e sem `gh` real: executor falso, `fetch` não usado, payloads de exemplo com assinatura calculada no teste; unitários das tools e do receptor; e2e do `POST /webhooks/github` (válido, inválido, ignorado, duplicado). | Must | Given `bun run --filter=api test` e `test:e2e`, Then passam e cobrem R2–R20 e R29. |

## 5. Fluxos e estados

- **Caminho feliz (issue):** o operador (ou um agente com `create_github_issue`) cria a issue → o GitHub entrega `issues.opened` → o receptor valida assinatura, filtros e idempotência → inicia o run da triagem em segundo plano e responde `202` → o agente comenta na issue → o run termina `completed` e aparece no histórico com origem "GitHub".
- **Caminho feliz (PR):** alguém abre um PR (ou tira do rascunho) → `pull_request.opened`/`ready_for_review` → receptor inicia o revisor → o agente chama `get_github_pull_request` (1 a 3 páginas) → monta os comentários → `submit_github_pr_review` calcula o veredito e publica uma review → run `completed`.
- **Vazio:** nenhum agente ativo com o trigger → `202 { runs: 0 }` e log; PR sem arquivos com diff → o agente publica review só com o corpo ("nada a revisar") como `COMMENT`.
- **Carregando:** a entrega do GitHub nunca espera o run; o app mostra o run como em andamento só ao terminar (os runs só são gravados ao fim, ADR 0003).
- **Erro:** assinatura inválida `401`; segredo ausente `503`; teto de 3 runs simultâneos atingido `503` (a reentrega do GitHub libera nova tentativa, R29); `gh` falhando → observação `ok: false` ao modelo e o run decide; run estourando 60 s ou 5 iterações termina `failed` (`timeout`/`max_iterations`) e **nada é publicado** (a review é uma chamada só, no fim); GitHub fora do ar → run `failed`, sem retry automático (reentrega manual pelo GitHub libera nova tentativa, R18).
- **Sucesso parcial:** review com comentários movidos para o corpo (R11a); review publicada como `COMMENT` (R11b); revisão `partial` (R10/R24).
- **Cancelamento/retry:** não há cancelamento; reiniciar a API perde runs em andamento (como a cadeia do ADR 0005). Retry só por reentrega do GitHub.

## 6. Acceptance Criteria

- [ ] Given `GET /tools`, When consultado, Then lista `create_github_issue`, `comment_github_issue`, `get_github_pull_request` e `submit_github_pr_review` com os `sensitive` de R1.
- [ ] Given um agente com `create_github_issue` liberada e `GITHUB_REPOSITORY` configurado, When o run pede a criação de uma issue, Then a issue existe no repositório, com o rodapé de rastreio, e o passo mostra número e URL.
- [ ] Given um webhook com assinatura inválida, When enviado a `/webhooks/github`, Then `401`, nenhum run e nenhum dado do payload no log.
- [ ] Given `issues.opened` válida de um `OWNER`, When recebida, Then `202 { runs: 1 }` antes do fim do run e um run `origin: 'github'` concluído com 1 comentário na issue.
- [ ] Given `issues.opened` de um autor `NONE`/`CONTRIBUTOR`, When recebida, Then `202 { ignored }` e nenhum run.
- [ ] Given `pull_request.opened` válido, When recebido, Then o revisor publica 1 review com comentários inline e veredito calculado pela regra do projeto.
- [ ] Given o autor do PR igual à conta do `gh`, When a review seria `APPROVE`/`REQUEST_CHANGES`, Then sai como `COMMENT` com o veredito no corpo e o resultado informa o fallback.
- [ ] Given a mesma entrega repetida, When recebida, Then `200 { duplicate: true }` e nenhum segundo run.
- [ ] Given uma issue criada por agente com profundidade 3, When o GitHub a entrega, Then é ignorada (`cadeia`).
- [ ] Given os testes e os gates de `QA.md`, When rodam, Then `bun run lint`, `bun run check-types`, `bun run build`, `bun run --filter=api test` e `bun run --filter=api test:e2e` passam, e os testes antigos não mudam de resultado.
- [ ] Given o roteiro ponta a ponta de §10, When executado, Then as três etapas (issue criada por agente → triagem; PR → review) ocorrem no repositório real.

## 7. O que fazer

1. Estender as portas: `CommandExecutor` com `stdin` (R26); `AgentTool.maxResultChars` e o loop usando-o para o que volta ao modelo (R8): a observação do passo carrega o texto do modelo (até `maxResultChars`) separado do texto gravado (≤ 2 000); o `AgentToolContext` ganha a profundidade do run (R19); `RunOrigin` e `RunOriginInfo` ganham `github`.
2. Criar a configuração do GitHub (`GITHUB_REPOSITORY`, ambiente do `gh`) e o cliente `gh` atrás de um port, para as tools e os testes usarem um falso.
3. Criar as 4 tools e registrá-las no `StaticToolRegistry` (R1–R12), incluindo validador do formato Conventional Comments e cálculo de veredito (R9–R11), rodapé de rastreio e contador de issues por run (R4, R5, R25).
4. Criar o trigger `github` (domínio, schema Zod, validação em `POST/PATCH /agents`) e a origem de run `github` (R13, R16).
5. Criar o módulo/slice do receptor (`POST /webhooks/github`): corpo bruto, assinatura, filtros, idempotência, freio de cadeia, montagem da entrada e disparo em segundo plano (R14–R20). Avaliar `@nestjs/webhooks` antes de escrever o HMAC próprio.
6. App: opção "GitHub" no formulário de trigger e rótulo de origem (R21).
7. Documentar a definição dos dois agentes e o guia do webhook/túnel; atualizar `.docs/`, `.env.example` e registrar o ADR (R22, R27).
8. Escrever os testes (R28) e rodar os gates; executar o roteiro ponta a ponta (§10) e registrar a evidência.

## 8. O que não fazer

- Não aceitar nem processar evento sem assinatura válida; não logar payload, corpo de issue/PR, assinatura, token nem argumentos do `gh`.
- Não deixar o modelo escolher o repositório, o evento da review nem o veredito.
- Não usar shell para chamar o `gh`; não montar comando por concatenação de texto.
- Não executar agentes por evento de autor sem relação com o repositório, de PR de fork ou de PR em rascunho.
- Não aumentar o limite de resultado das tools existentes nem o texto gravado no passo (R8 é opt-in por tool).
- Não criar migration, fila ou worker para esta spec.
- Não ativar o `cron` nem o `webhook` genérico; não criar o webhook no GitHub por código.
- Não tratar a aprovação do agente como barreira de segurança nem como revisão obrigatória do repositório (ver §9).

## 9. Riscos e dependências

| Tipo | Descrição | Mitigação |
| --- | --- | --- |
| Risco | **Injeção de prompt indireta:** título/corpo da issue e o diff do PR são texto não confiável e podem tentar induzir o agente (ex.: aprovar um PR ruim, criar issues em massa). | Entrada delimitada como dado (R17); filtros de autor/fork/rascunho (R15); veredito calculado fora do modelo (R10); tools de escrita limitadas ao repositório fixo, com teto de 3 issues por run (R5) e freio de cadeia (R19); o agente só tem as tools de `allowedTools`. A aprovação do agente **não** deve contar como review obrigatória em branch protection. |
| Risco | **Exposição pública:** o webhook exige URL pública; as demais rotas exigem sessão (spec 0014), mas o túnel não deve expor a API inteira. | Assinatura obrigatória (R14) e `@Public()` só nessa rota; expor só `/webhooks/github` no túnel/proxy (R27); sem segredo configurado a rota responde `503`. |
| Risco | **Orçamento de tokens (spec 0014):** contexto estimado acima de `RUN_MAX_INPUT_TOKENS` (32 000) ou soma acima de `RUN_MAX_TOTAL_TOKENS` (120 000) termina o run em `budget_exceeded` e nada é publicado. | 3 páginas de 12 000 caracteres (cerca de 12 000 tokens estimados) cabem; PR maior vira `partial` ou `budget_exceeded`; validar com um PR real. |
| Risco | **Revisão não cobre PR grande:** o run tem 60 s e 5 iterações; cada página de diff ocupa uma chamada. | Páginas de 12 000 caracteres, máximo 3 por review, `partial: true` obriga a não aprovar (R10, R24); validar com um PR real e, se necessário, decidir por mais tempo para a origem `github` (§11). |
| Risco | **Autoaprovação:** o `gh` usa a conta ativa (`brunolucildo`), que também abre os PRs; o GitHub recusa `APPROVE`/`REQUEST_CHANGES` do próprio autor. | Fallback para `COMMENT` com veredito no corpo (R11); conta/App dedicada fica como decisão de §11. |
| Risco | **Ambiente mínimo quebra o `gh`:** sem a pasta de configuração o `gh` não acha a autenticação (no Windows, `%APPDATA%`). | R3 define as variáveis permitidas e um teste cobre o ambiente montado; `GH_TOKEN` é a alternativa. |
| Risco | **Duas contas no `gh`:** trocar a conta ativa muda quem publica e se as chamadas funcionam. | Documentar `gh auth status`; erro legível de permissão (R12); `GH_TOKEN` fixa a identidade. |
| Risco | **Código do repositório privado vai à OpenAI** (o diff entra no contexto do modelo). | Aceito: a plataforma já envia entradas dos agentes à OpenAI; registrar no ADR e em `BUSINESS.md`. |
| Risco | **Dados do repositório ficam gravados:** a entrada do run (título/corpo) em `agent_runs.input` e trechos do diff (até 2 000 caracteres por passo) em `agent_run_steps`, sem política de retenção (`BUSINESS.md` §8, item 9) e legíveis por quem alcança a API (sem autenticação). | Aceito nesta fase; segredos continuam redigidos por `redactSecrets`; registrar no ADR e no guia; retenção fica fora do escopo. |
| Risco | **R8 mexe no núcleo do loop (ADR 0006):** a observação passa a carregar dois textos (o do modelo e o gravado no passo). | Opt-in por tool; testes existentes inalterados são critério de aceite; cobrir o caso com os dois textos. |
| Risco | Idempotência e runs em memória: reiniciar a API perde runs em andamento e o registro de entregas; com 2 instâncias, o registro não é compartilhado. | Aceito para esta fase (mesma limitação do ADR 0005 e ADR 0012); documentar. |
| Dependência | `gh` instalado e autenticado **no servidor onde a API roda**, com permissão de escrever em issues e PRs do repositório. | Verificar com `gh auth status` e `gh repo view`; documentar no guia (R27). |
| Dependência | Webhook configurado no GitHub e URL pública para a API (túnel em ambiente local). | Guia de R27; sem isso, só a Parte A funciona. |
| Dependência | `OPENAI_API_KEY` (já existente) e modelo com tool calling. | Sem a chave o run termina `failed` (comportamento atual). |
| Dependência | `rawBody` no Nest (`NestFactory.create`/`configureApp`) para o HMAC, sem quebrar o limite de 2 MiB atual. | Teste e2e de assinatura sobre o corpo bruto (R28). |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:** `bun run lint`, `bun run check-types`, `bun run build`, `bun run --filter=api test`, `bun run --filter=api test:e2e` e `bun run --filter=app test` (se R21 for feito) passam; os testes preexistentes não mudam de resultado.
- **Roteiro ponta a ponta (manual, repositório real):**
  1. Subir a API com `GITHUB_REPOSITORY`, `GITHUB_WEBHOOK_SECRET` e `OPENAI_API_KEY`, o túnel temporário (Cloudflare Tunnel ou ngrok, expondo só `/webhooks/github`) e o webhook do GitHub (eventos `issues` e `pull_request`); o `ping` devolve `200`.
  2. Criar os dois agentes (triagem e revisor) pelos payloads documentados e um terceiro agente com `create_github_issue` liberada.
  3. Rodar o terceiro agente pedindo a criação de uma issue de teste → a issue aparece no GitHub com o rodapé de rastreio.
  4. Em segundos/minutos, a issue recebe o comentário de triagem; o histórico do agente de triagem mostra um run `origin: 'github'`.
  5. Abrir um PR de teste (com um defeito evidente) → recebe uma review com comentário inline `issue (...)` e veredito "Solicitar mudanças" (ou `COMMENT` com o veredito no corpo, se o autor for a conta do `gh`).
  6. Reenviar a mesma entrega pelo GitHub → nenhum segundo run (a menos que o primeiro tenha falhado).
- **Evidência esperada:** saída dos gates, link da issue, do comentário, do PR e da review, e os runs `origin: 'github'` no histórico.
- **Comportamento observável:** exatamente um comentário de triagem por issue elegível e uma review por PR elegível; nenhum run por evento sem assinatura válida ou de autor/PR não elegível.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| --- | --- | --- | --- |
| **Premissa:** os agentes rodam na plataforma com OpenAI (decisão do usuário, 2026-12-15); nada do Cursor é usado. | Define todo o desenho. | Não | Resolvida |
| **Premissa:** o agente da issue faz **triagem** (comenta análise e próximos passos) e não implementa código. Implementar exigiria tools de edição, commit e PR que a plataforma não tem. | Escopo do agente 1 e do prompt. Confirmado: só comenta, sem aplicar labels. | Não | Resolvida (usuário) |
| **Premissa:** o vínculo evento → agente é o novo trigger `github` (jsonb, sem migration), em vez de ids em variáveis de ambiente. | Formato do agente e do formulário; a alternativa por `GITHUB_ISSUE_AGENT_ID`/`GITHUB_REVIEW_AGENT_ID` foi descartada. | Não | Resolvida (usuário) |
| **Premissa:** quem publica é a conta ativa do `gh`; quando o autor do PR é essa mesma conta, a aprovação cai em `COMMENT` (R11). | Aparência da review e se o `APPROVE` conta. Conta de bot dedicada e GitHub App foram descartados nesta fase. | Não | Resolvida (usuário) |
| **Premissa:** o PR de fork, o rascunho e o autor fora de `OWNER`/`MEMBER`/`COLLABORATOR` são ignorados; só `opened`/`ready_for_review` disparam (sem re-review por push). | Segurança e custo. Confirmado: sem re-review por push. | Não | Resolvida (usuário) |
| **Premissa:** o run da origem `github` mantém os limites de hoje (60 s, 5 iterações). | Reviews de PRs grandes ficam `partial` ou falham por tempo. Confirmado manter 60 s e 5 iterações. | Não | Resolvida (usuário); validar com um PR real |
| **Decisão (2026-12-15):** teto de 3 runs `github` simultâneos (R29); acima disso a API responde `503` e o GitHub permite reentregar. "Sem limite" foi descartado. | Protege custo e rate limit da OpenAI em rajadas. | Não | Resolvida (usuário) |
| **Premissa:** o agente revisor roda sem "Exigir aprovação" (a entrada da tool passa de 2 000 caracteres e não seria revisável, spec 0013). | Revisão sem humano no meio. | Não | Produto |
| **Decisão (2026-12-15):** o webhook será alcançado por um **túnel temporário** (Cloudflare Tunnel ou ngrok) expondo só `/webhooks/github`; a URL muda quando o túnel reinicia e o webhook do GitHub precisa ser atualizado. Domínio fixo fica para depois. | Define o guia de R27 e o roteiro de §10. | Não | Resolvida (usuário) |
| **Decisão (2026-12-15):** o loop passa a aceitar `AgentTool.maxResultChars` como opt-in por tool (R8); o padrão continua 2 000 e o texto gravado no passo continua cortado em 2 000. Paginar tudo em 2 000 caracteres foi descartado (PR grande viraria `partial` quase sempre). | Muda o núcleo do loop; exige teste de que as tools atuais não mudam. | Não | Resolvida (usuário) |
| Confirmar com um PR real se o `gh pr` + `gh api` devolvem `patch` por arquivo para arquivos grandes (o GitHub omite `patch` em diffs muito grandes) e como a tool sinaliza isso. | Cobertura da review. | Não | Engenharia |
| Confirmar se o PR aberto pelo **mesmo** servidor/conta dispara o webhook normalmente e se `author_association` do dono é `OWNER` no payload. | Filtro de R15. | Não | Engenharia |

## 12. Refinamento

| Data | O que mudou | Motivo |
| --- | --- | --- |
| 2026-12-15 | Spec criada com Cursor CLI e Cursor Cloud Agents. | Pedido inicial. |
| 2026-12-15 | Reescrita: agentes da plataforma com OpenAI, tools `gh`, receptor de webhook e trigger `github`; Cursor removido. | O usuário pediu a OpenAI (chave existente) no lugar do Cursor. |
| 2026-12-15 | `maxResultChars` (R8) confirmado como opt-in por tool; status passou a "pronta para implementar". | Decisão do usuário. |
| 2026-12-15 | `refine-spec` (modo patch): R2 (formato de `GITHUB_REPOSITORY`), R4 (label inexistente; profundidade; referência errada a R17 corrigida para R19), R7 (tamanho da página), R9 e R10 (regras do `review-lint.mjs`; comentário geral entra no veredito), R16 (excedentes; registro em segundo plano), R18 (chave por objeto), R19 (profundidade definida), R22 (temperatura 0.2); riscos de dados gravados e de mudança no loop; premissa de runs simultâneos; item 1 de §7 completo. | Critérios ambíguos, lacuna de retenção de dados e conflito com a regra de veredito do projeto. |
| 2026-12-15 | Confirmadas pelo usuário as duas mudanças de comportamento do refinamento: comentário geral conta no veredito (R10) e label inexistente falha sem repetir a chamada (R4). | Decisão do usuário. |
| 2026-12-15 | Reconciliação com a main após a spec 0014 (autenticação, guardrails, `RunLimits`): R14 (`@Public()` e matriz de auth), R17 (guardrails de entrada), R29 (`GITHUB_MAX_CONCURRENT_RUNS` em `RunLimits` e vaga global), riscos de exposição e de orçamento de tokens. | O código da main vence a spec; a spec dizia que a API não tem autenticação. |
| 2026-12-15 | Quiz de fechamento: túnel temporário para o webhook; conta ativa do `gh` publica; trigger `github`; manter 60 s e 5 iterações; triagem só comenta; sem re-review por push; **novo R29** (teto de 3 runs `github` simultâneos, `503` acima disso); status sem perguntas bloqueantes. | Decisões do usuário. |
| 2026-12-15 | Implementada (`implement-me`): receptor dentro do módulo `agents` (não um módulo `github` à parte); veredito, fallbacks e pré-validação das linhas pelo `patch` do PR; corpo bruto lido por middleware só em `/webhooks/github`; ADR 0017 e `.docs/GITHUB.md`. | Decisões de implementação, sem mudar requisitos. |
