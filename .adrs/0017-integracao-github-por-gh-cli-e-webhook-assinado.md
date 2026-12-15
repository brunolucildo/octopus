# 0017 — Integração com o GitHub por `gh` CLI e webhook assinado

- **Status:** aceito
- **Data:** 2026-12-15
- **Spec:** `.specs/0015-github-multi-agent-flow.md`
- **Plano:** `.plans/0015-github-multi-agent-flow-plan.md`
- **Relacionados:** `.adrs/0004-*` (tools por agente), `.adrs/0013-autenticacao-sessao-cookie-allowlist.md`, `.adrs/0015-limites-de-tokens-tempo-e-concorrencia.md`

## Contexto

Queremos que uma issue aberta no repositório dispare a triagem por um agente, que um agente consiga criar issues e que um PR aberto dispare uma code review com comentários inline e veredito. O pedido original citava agentes da Cursor; o usuário trocou por **agentes da própria plataforma com OpenAI**, que já têm chave, loop, guardrails e limites (specs 0008, 0014). Falta ligar o GitHub: ler e escrever nele e receber os eventos, sem enfraquecer a regra de que toda rota exige login.

## Decisão

1. **Escrever e ler no GitHub com o `gh` instalado no servidor**, atrás do port `GithubGateway` e do `CommandExecutor` (sem shell, argumentos em array, `stdin` para conteúdo longo, timeout de 30 s). O repositório é fixo em `GITHUB_REPOSITORY`; nenhuma tool o recebe como parâmetro. O ambiente do processo leva só o necessário para o `gh` achar a configuração e `GH_TOKEN`.
2. **Quatro tools** (`create_github_issue`, `comment_github_issue`, `get_github_pull_request`, `submit_github_pr_review`). As regras ficam nas tools e no domínio (`domain/github/`), testáveis sem `gh`: formato Conventional Comments com o vocabulário do `review-lint.mjs`, **veredito calculado pela tool**, fallbacks (linha fora do diff; autor = revisor), rodapé de rastreio com a profundidade da cadeia e teto de 3 issues por run.
3. **Resultado maior por tool, opt-in:** `AgentTool.maxResultChars` (padrão 2 000, igual a hoje). A observação gravada no passo continua cortada em 2 000; o texto maior segue ao modelo por um mapa local do run. Só `get_github_pull_request` usa (12 000, diff paginado).
4. **Receptor `POST /webhooks/github`**, `@Public()` e autenticado por **HMAC-SHA256 do corpo bruto** (`GITHUB_WEBHOOK_SECRET`, comparação em tempo constante). O corpo bruto é lido por um middleware só nessa rota, antes do parser JSON, com teto de 1 MiB. Filtros de evento, repositório, autor, rascunho e fork; idempotência em memória por 24 h (entrega e objeto); freio de cadeia pela profundidade do rodapé; teto de 3 runs simultâneos de origem GitHub (`GITHUB_MAX_CONCURRENT_RUNS`, 503 sem registrar a entrega).
5. **Trigger `github`** (`{ event: 'issue_opened' | 'pull_request_opened' }`) e origem de run `github`: `agents.trigger` é `jsonb` e `agent_runs.origin` é `text`, então **sem migration**.
6. **Passam pelo caminho normal:** guardrails de entrada (segredo e injeção; run bloqueado fica `failed`/`guardrail_blocked`), limites de tokens e tempo, histórico e logs.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| Cursor CLI / Cloud Agents | Agente de código pronto | Outro provedor, outra chave e custo; fora da plataforma | Decisão do usuário: usar a OpenAI que já temos |
| Octokit / GitHub App | API tipada, sem processo externo, identidade própria | Dependência nova, chaves de App para guardar | O `gh` já está instalado e autenticado; App ficou para depois |
| `run_command` com `gh` liberado | Zero código novo | Argumentos livres, sem validação, sem veredito nem limites, qualquer repositório | Tools tipadas dão as regras e o repositório fixo |
| Polling dos eventos | Sem exposição pública | Latência, cota e estado | O webhook é o pedido da spec |
| `@nestjs/webhooks` | Pacote de primeira parte | Escopo maior que um HMAC simples; exigiria dependência nova | Uma função de 8 linhas com `node:crypto` cobre o caso |
| Fila (BullMQ) para os runs | Sobrevive a restart | Redis como dependência de execução | Mesmo modelo em processo das cadeias de agentes |

## Consequências

- Positivas: o fluxo completo usa a OpenAI e as defesas que já existem; nenhuma dependência nova; tools testadas sem rede nem `gh` real.
- Negativas e riscos: injeção de prompt indireta (título, corpo e diff são texto de terceiros; mitigada por filtro de autor, delimitação, veredito fora do modelo, teto de issues e freio de cadeia); idempotência e cadeias em memória (restart pode repetir um run ou perder um em andamento); quem publica é a conta ativa do `gh` (autoaprovação cai em `COMMENT`); a API precisa de um túnel público para receber o webhook.
- Não verificado: execução real com GitHub, `gh` e OpenAI (ver `.docs/GITHUB.md` §5).
- Impacto em código, operação e time: módulos em `agents` (`domain/github/`, `infrastructure/github/`, `infrastructure/tools/github/`, receptor), variáveis `GITHUB_*`, rota pública nova na matriz de autenticação, `.docs/GITHUB.md`.
