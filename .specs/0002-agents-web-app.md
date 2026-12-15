# 0002 — Aplicação web para gestão de agentes

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** implementada (pendências: validação com Postgres real; commit/push — diretório sem git)
- **Slug:** `agents-web-app`
- **Data:** 2026-12-09
- **Atualizado em:** 2026-12-09
- **Plano:** `.plans/0002-agents-web-app-plan.md` · **ADR:** `.adrs/0002-app-web-react-vite-tailwind-shadcn.md`
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0001-agents-crud.md`, `.plans/0001-agents-crud-plan.md`, `.docs/BUSINESS.md`, `.docs/ARCHITECTURE.md` (§3.2/§4.1/§4.3), `.docs/DEVELOPMENT.md`, `.docs/DESIGN.md`, `.docs/DESIGN_SYSTEM.md`, `.docs/QA.md`, `.docs/RULES.md`; ADRs a criar na implementação para: stack do app (`Vite + React + TS + Tailwind + shadcn/ui`) e direção visual/tokens iniciais

## 1. Escopo

### Dentro do escopo

- Criar o app web `apps/app` (React + Vite + TypeScript) no monorepo Turborepo/Bun.
- UI para o CRUD completo de agentes consumindo a API existente (`/agents`): listar, criar, visualizar detalhe, editar e remover.
- Gestão da definição do agente e do trigger (`webhook`, `cron` ou nenhum) conforme contrato real da API.
- Estados de interface: carregamento, vazio, erro, sucesso (feedback de ação), confirmação de remoção.
- Configuração da URL base da API por variável de ambiente (`VITE_API_URL`, default de desenvolvimento `http://localhost:3002`).
- Direção visual dark-first, técnica/profissional, com Tailwind CSS + shadcn/ui, responsiva (375/768/1280) e acessível (WCAG 2.2 AA).
- Atualização da documentação impactada (`.docs/ARCHITECTURE.md`, `.docs/AGENTS.md`, `.docs/DEVELOPMENT.md`, `.docs/DESIGN.md`, `.docs/DESIGN_SYSTEM.md`, `.docs/QA.md`) para refletir o app real.

### Fora do escopo

- Autenticação, autorização, sessão, multiusuário ou workspace.
- Execução de agente, chat, streaming, playground de prompt ou verificação/health-check.
- Disparo real de webhook, teste de endpoint webhook ou agendamento/execução de cron.
- Versionamento, histórico, rollback, publicação ou auditoria de alterações.
- Alterações de domínio na API de agentes (novos campos/endpoints) além de ajuste pontual estritamente necessário para o app funcionar localmente (ex.: CORS), registrado como dependência.
- Paginação server-side, busca/ordenação server-side, filtros avançados.
- Rascunho local, offline-first, PWA, internacionalização além de pt-BR.

## 2. Contexto

O repositório possui a API NestJS (`apps/api`) com CRUD de agentes implementado (spec 0001): `POST/GET/PATCH/DELETE /agents` com validação Zod, erros em pt-BR e Swagger em `/docs`. O cliente web `apps/app` estava planejado, mas não existia. Hoje o operador só consegue gerenciar agentes por chamadas HTTP diretas.

O contrato atual do recurso `Agent` (fonte: `apps/api/src/modules/agents/domain/agent.ts` e `apps/api/src/modules/agents/interface/http/agent.schemas.ts`) é:
- `id`: UUID (servidor, imutável)
- `name`: string obrigatória (trim, 1–120, única; normalizada por trim no servidor)
- `description`: string | null (opcional; string vazia após trim é inválida)
- `instructions`: string obrigatória (trim, mínimo 1)
- `model`: string opcional na entrada (trim, 1–120); a API assume `gpt-4.1-mini` quando omitido e sempre devolve o valor na resposta
- `trigger`: `{ type: "webhook", config: { endpoint: string } }` | `{ type: "cron", config: { schedule: string } }` | `null`
- `status`: `"active" | "inactive"` (default `active`)
- `createdAt`/`updatedAt`: ISO 8601 (servidor)

Regras de API relevantes:
- `POST /agents`: body JSON estrito; campos desconhecidos => `400`.
- `PATCH /agents/:id`: body JSON estrito; pelo menos 1 campo; campos desconhecidos => `400`; `trigger: null` limpa trigger.
- Erros: `400` validação/id inválido, `404` não encontrado, `409` nome duplicado, `500` erro interno (mensagem em pt-BR, sem stack trace).
- API escuta em `process.env.PORT ?? 3002`. Swagger em `/docs`. CORS não está habilitado no `main.ts` atualmente.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador único (uso privado/local) que mantém agentes personalizados. |
| Decisão ou ação que muda | O operador passa a criar, inspecionar, ajustar e remover agentes por uma interface visual, sem montar requests HTTP manualmente. |
| Resultado esperado       | Um app web local utilizável para operar o ciclo básico de gestão da definição de agentes (CRUD + trigger) sobre a API existente. |
| Métrica de sucesso       | Em ambiente local (API + app rodando), o operador consegue completar os 5 fluxos CRUD; erros de validação/conflito são compreensíveis; a UI é utilizável em 375/768/1280px e passa pelos gates do projeto. |

## 4. Requisitos

| ID  | Requisito | Prioridade (Must/Should/Could/Won't) | Critério de aceite |
| --- | --------- | ------------------------------------ | ------------------ |
| R1  | Scaffold do app no monorepo | Must | Given o monorepo, When `bun install` e `bun run dev --filter=app` são executados, Then `apps/app` sobe em Vite (porta padrão 5173, configurável) com React + TypeScript e é reconhecido pelo Turborepo (`build`, `lint`, `check-types`, `dev`). |
| R2  | Base visual dark-first com Tailwind + shadcn/ui | Must | Given o app carregado, When o usuário abre a interface, Then o tema padrão é escuro (`color-scheme: dark`, `meta theme-color` compatível), usa Tailwind e componentes base shadcn/ui (Button, Input, Label, Textarea, Badge, Card, Dialog, Sheet, Select, Alert e/ou Sonner/Toast conforme necessidade), com tokens de cor/tipografia/espaçamento/radius definidos em CSS/Tailwind e reutilizados (sem valores avulsos repetidos para a mesma decisão). |
| R3  | Listar agentes | Must | Given a API acessível, When a tela inicial carrega, Then chama `GET /agents` e exibe nome, status (badge), tipo de trigger (`Webhook`/`Cron`/`Sem trigger`) e data de atualização formatada em pt-BR (`Intl.DateTimeFormat`); During a carga exibe estado de loading (skeleton/spinner); Given lista vazia, Then exibe estado vazio com CTA “Criar agente”; Given falha de rede/API, Then exibe erro com ação “Tentar novamente” que refaz a consulta. |
| R4  | Visualizar detalhe do agente | Must | Given um agente na lista, When o usuário o seleciona, Then abre um painel lateral (Sheet/Drawer) na mesma página com `name`, `description` (ou indicação “Sem descrição”), `instructions`, `model`, `status`, `trigger` (tipo + endpoint/schedule ou “Sem trigger”) e metadados (`id`, `createdAt`, `updatedAt` formatados); o painel tem título, pode ser fechado por botão, Escape e clique fora; em 375px permanece utilizável (largura total ou quase total, sem overflow horizontal). |
| R5  | Criar agente | Must | Given o usuário no formulário de criação, When preenche campos válidos e confirma, Then o app chama `POST /agents`, mostra feedback de sucesso acessível, atualiza a lista e exibe/seleciona o agente criado; When a API retorna `400`, Then mostra erros compreensíveis sem limpar o formulário; When retorna `409`, Then mostra mensagem de nome duplicado associada ao campo `name`. |
| R6  | Editar agente | Must | Given um agente existente, When o usuário abre “Editar”, Then o formulário vem pré-preenchido; When altera campos válidos e salva, Then o app chama `PATCH /agents/:id` com payload parcial válido (apenas campos editáveis; `id/createdAt/updatedAt` nunca enviados), atualiza detalhe/lista e mostra sucesso; Given descrição limpa, Then envia `description: null`; Given trigger alterado para “Sem trigger”, Then envia `trigger: null`. |
| R7  | Remover agente | Must | Given um agente existente, When o usuário aciona “Remover”, Then a UI exige confirmação explícita (Dialog) com ação destrutiva clara; When confirma, Then chama `DELETE /agents/:id`, fecha o detalhe se necessário, remove da lista e mostra feedback; When cancela/fecha, Then nada é removido. |
| R8  | Formulário e validação de trigger | Must | Given o formulário de criação/edição, When o usuário escolhe tipo `Webhook`, Then exibe campo `endpoint` e valida URL absoluta `http/https` antes de enviar; When escolhe `Cron`, Then exibe campo `schedule` e valida formato de 5 campos (cliente) antes de enviar; When escolhe “Sem trigger”, Then não exibe campos de config e no submit envia `trigger: null` (edição) ou omite `trigger` (criação); campos do tipo não selecionado não são enviados. |
| R9  | Integração HTTP e configuração | Must | Given `VITE_API_URL` definida, When o app faz requests, Then usa essa base (sem barra duplicada problemática); Given ausência, Then usa `http://localhost:3002`. O client HTTP centraliza base URL, headers JSON, parse de resposta/erro e tratamento de rede; não expõe segredos (apenas variáveis `VITE_*`). |
| R10 | Acessibilidade e UX de formulário | Must | Given navegação por teclado, When o usuário usa Tab/Shift+Tab/Enter/Escape, Then opera lista, detalhe, criação, edição e confirmação de remoção; controles têm foco visível (`focus-visible`), inputs têm `<label>`/`htmlFor`, erros são visíveis e associados ao campo, botões icon-only têm `aria-label`, dialogs/sheets têm título/descrição, feedback de sucesso/erro assíncrono usa região anunciável (`aria-live="polite"` ou equivalente), submit fica desabilitado com indicador de carregamento durante request, e não há `outline` removido sem substituição. |
| R11 | Responsividade | Must | Given viewport 375px, 768px e 1280px, When o usuário executa criar/visualizar/editar/remover, Then não há overflow horizontal indesejado, texto longo quebra (`break-words`/wrap) ou trunca com intenção, e ações principais permanecem visíveis/acessíveis. |
| R12 | Estados e resiliência de UI | Must | Given respostas lentas/erro/vazio, When a tela renderiza, Then loading/empty/error são distintos e recuperáveis; erro de rede mostra ação “Tentar novamente”; 404 em detalhe/edição mostra mensagem clara e ação para atualizar lista; erros 500 mostram mensagem genérica em pt-BR sem detalhes técnicos sensíveis. |
| R13 | Alinhamento com web-design-guidelines | Should | A implementação segue as regras aplicáveis do `web-design-guidelines`: semântica HTML, labels/autocomplete adequado, `focus-visible`, `prefers-reduced-motion`, sem `transition: all`, sem bloqueio de paste, `touch-action`/alvos adequados onde aplicável, `Intl` para datas, textos longos tratados, sem arrays enormes sem estratégia (lista pequena neste corte, aceitável). |
| R14 | Documentação do app | Should | `.docs/` atualizados refletem que `apps/app` existe, como rodar, variáveis `VITE_*`, e limitações (CORS/auth ausente). |
| R15 | Busca/filtro local na lista | Won't (neste corte) | Não implementar busca/filtro/ordenação server-side ou local avançada; apenas lista simples. |

## 5. Fluxos e estados

- **Caminho feliz (listar):** usuário abre o app → app chama `GET /agents` → lista renderiza com nome, status, tipo de trigger e “Atualizado em”.
- **Caminho feliz (criar):** usuário clica “Novo agente” → preenche nome/instruções (e opcionais) → salva → `POST /agents` → feedback de sucesso → lista atualiza e agente criado fica selecionado/visível.
- **Caminho feliz (visualizar):** usuário clica em um agente na lista → Sheet de detalhe abre com dados completos e ações “Editar”/“Remover”.
- **Caminho feliz (editar):** usuário abre detalhe → clica “Editar” → formulário pré-preenchido → altera campos → salva → `PATCH /agents/:id` → feedback de sucesso → detalhe/lista atualizados.
- **Caminho feliz (remover):** usuário clica “Remover” → Dialog de confirmação → confirma → `DELETE /agents/:id` → feedback de sucesso → item some da lista e painel fecha.
- **Vazio:** `GET /agents` retorna `[]` → estado vazio com mensagem clara e CTA “Criar agente”.
- **Carregando:** skeleton/spinner na lista inicial; submit com loading/disabled durante request; remoção com loading durante request.
- **Erro de validação (400):** mensagens em pt-BR exibidas junto aos campos (ou resumo próximo ao form) sem limpar o que o usuário digitou.
- **Erro de conflito (409):** mensagem clara de nome duplicado associada ao campo `name`.
- **Erro de não encontrado (404):** mensagem “Agente não encontrado.” e ação para voltar/atualizar lista.
- **Erro de rede/API (5xx/fetch):** bloco de erro com texto claro e botão “Tentar novamente”; erro inesperado não quebra a tela inteira.
- **Cancelamento:** fechar formulário sem salvar não chama API; cancelar confirmação de remoção não chama API. Escape fecha Dialog/Sheet. Se houver alteração não salva, usar confirmação simples antes de descartar (Should; se não implementado, ao menos não perder dados por clique acidental fora em fluxo de edição).

## 6. Acceptance Criteria

- [x] Given `apps/app` criado, When o app sobe em modo dev, Then abre sem erro de build/configuração. _(verificado com `bun run --cwd apps/app dev`; `bun run dev --filter=app` não foi executado)_
- [x] Given API rodando em `http://localhost:3002`, When o app carrega, Then `GET /agents` é chamado usando `VITE_API_URL` (ou default) e a lista é renderizada.
- [x] Given nenhum agente, When a lista carrega, Then o usuário vê estado vazio e CTA para criar.
- [x] Given o formulário de criação preenchido com dados válidos, When salvar, Then `POST /agents` é chamado, o agente aparece na lista e um feedback de sucesso é exibido.
- [x] Given nome duplicado, When salvar criação/edição, Then o erro `409` é exibido de forma compreensível e o formulário permanece editável.
- [x] Given o formulário de criação com o campo `model` em branco, When salvar, Then o app omite `model` do payload (ou envia o default exibido como placeholder `gpt-4.1-mini`) e o agente criado mostra `gpt-4.1-mini`; Given `model` preenchido, Then o valor informado (após trim) é enviado e exibido.
- [x] Given um agente existente, When o usuário abre o detalhe, Then vê campos do contrato (`name`, `description`, `instructions`, `model`, `status`, `trigger`, `id`, datas) e o trigger é legível (tipo + endpoint/schedule).
- [x] Given edição válida, When salvar, Then `PATCH /agents/:id` é chamado e as mudanças refletem na UI.
- [x] Given trigger `webhook` selecionado, When endpoint é inválido, Then o formulário bloqueia envio e mostra erro; When válido (`http/https`), Then envia o payload correto.
- [x] Given trigger `cron` selecionado, When schedule inválido, Then o formulário bloqueia envio e mostra erro; When válido (5 campos), Then envia o payload correto.
- [x] Given trigger “Sem trigger” na edição de um agente com trigger, When salvar, Then o app envia `trigger: null` e o detalhe passa a mostrar “Sem trigger”.
- [x] Given ação de remover, When usuário confirma, Then `DELETE /agents/:id` é chamado e o agente some; When cancela, Then nada muda.
- [x] Given navegação por teclado, When o usuário usa Tab/Shift+Tab/Enter/Escape, Then é possível operar lista, abrir detalhe, criar, editar e cancelar/confirmar remoção com foco visível.
- [x] Given viewport 375px, When o usuário executa criar/editar/remover, Then não há overflow horizontal e controles permanecem utilizáveis.
- [ ] Given `prefers-reduced-motion`, When dialogs/sheets/toasts animam, Then animações são reduzidas ou desativadas. _(regra global em `index.css`; não emulada no browser)_
- [x] Given falha de rede no `GET /agents`, When a tela inicial carrega, Then mostra erro e botão “Tentar novamente” funcional.

## 7. O que fazer

1. Criar `apps/app` com Vite + React + TypeScript, integrado ao workspace Bun/Turborepo (scripts `dev`, `build`, `lint`, `check-types`).
2. Configurar Tailwind CSS e shadcn/ui no `apps/app` (tokens/base de tema dark-first, `components.json`, utilitário `cn`, componentes necessários).
3. Definir a direção visual inicial (dark-first técnico): paleta neutra escura com 1 acento técnico, tipografia legível/expressiva, espaçamento consistente, estados hover/focus/disabled claros; registrar tokens em `.docs/DESIGN_SYSTEM.md`.
4. Implementar camada de API client em `apps/app/src/lib/` (base URL via `VITE_API_URL`, fetch tipado, mapeamento de erros da API).
5. Implementar a feature `agents` (`apps/app/src/features/agents/`): listagem, detalhe em Sheet, formulário criar/editar, confirmação de remoção, hooks de query/mutation (TanStack Query recomendado, conforme `.docs/ARCHITECTURE.md` §4.3).
6. Implementar validação de formulário alinhada ao contrato da API (campos obrigatórios, limites, trigger discriminado) com mensagens em pt-BR; pré-preencher edição; mapear `description` vazia para `null` quando apropriado.
7. Tratar estados de loading/vazio/erro/sucesso e acessibilidade (labels, aria, foco, teclado, semântica, `lang="pt-BR"`, `aria-live` para feedback).
8. Registrar a dependência de CORS na API para desenvolvimento local (`http://localhost:5173`) como pré-condição de validação no browser; se a implementação tocar backend, limitar a ajuste mínimo e documentado (não faz parte do escopo principal do front).
9. Atualizar `.docs/` impactados (AGENTS/ARCHITECTURE/DEVELOPMENT/DESIGN/DESIGN_SYSTEM/QA) e criar ADR(s) da stack/direção visual quando implementado.
10. Validar com lint, check-types, build e testes (incluindo testes do app para comportamento crítico quando implementado).

## 8. O que não fazer

- Não implementar login/auth ou qualquer controle de acesso.
- Não criar endpoints/funcionalidades de execução/verificação de agente.
- Não acoplar o front a detalhes internos do backend além do contrato HTTP.
- Não usar `any`, `@ts-ignore` sem justificativa, ou `console.log` de debug em código final.
- Não armazenar segredos no front; não usar variáveis sem prefixo `VITE_` para config de browser.
- Não criar componentes especulativos fora do fluxo do CRUD de agentes.
- Não quebrar o contrato da spec 0001.
- Não usar `transition: all`, remover outline de foco sem substituição, nem bloquear paste em inputs.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | API de agentes disponível e funcional (spec 0001). | Validar com API local em `:3002`; manter contrato como fonte de verdade. |
| Dependência | CORS não está habilitado no `apps/api/src/main.ts` (origem Vite `5173` diferente de API `3002`). | Tratar como pré-condição/ajuste mínimo documentado (ex.: `enableCors` com origem configurável). Sem isso, o browser bloqueará requests. |
| Dependência | Pacotes de UI (Tailwind, shadcn/ui/Radix, TanStack Query etc.) ainda não instalados. | Instalar no workspace `apps/app` (ou onde fizer sentido), justificar no ADR/relatório; não instalar na raiz sem necessidade. |
| Risco | Divergência entre validação do front e da API. | Basear regras no contrato real (Zod/schemas da API) e exibir erros retornados pela API. |
| Risco | Direção visual “dark-first técnico” virar genérica. | Definir tokens e tipografia intencionais (não defaults genéricos), uma assinatura visual clara (acento técnico + hierarquia tipográfica), e revisar com `frontend-design`/`web-design-guidelines`. |
| Risco | Formulário de trigger ficar confuso. | Usar seleção explícita de tipo (Sem trigger/Webhook/Cron), mostrar apenas campos do tipo ativo e exemplos/placeholders claros. |
| Risco | Ausência de auth expõe operações se API for acessível fora do ambiente local. | Fora do escopo; documentar limitação e manter uso local/privado. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun install`
  - `bun run lint`
  - `bun run check-types`
  - `bun run build`
  - `bun run test` (e/ou testes do workspace `app` quando existirem)
  - `bun run dev --filter=api` e `bun run dev --filter=app` (verificação manual local)
- **Evidência esperada:**
  - `apps/app` existe e roda.
  - Tela lista agentes e executa criar/visualizar/editar/remover contra a API.
  - Captura/descrição de verificação manual em 375px, 768px e 1280px e navegação por teclado.
  - `.docs/` e ADR(s) atualizados conforme implementação.
- **Comportamento observável:**
  - Operador cria um agente (com e sem trigger), vê na lista, edita, limpa trigger e remove com confirmação.
  - Erros 400/404/409/rede aparecem com mensagem compreensível e ação de recuperação quando aplicável.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Premissa: escopo funcional é CRUD + gestão de definição/trigger já expostos pela API (opção A). | Evita depender de endpoints inexistentes (execução/verificação). | Não (confirmado pelo usuário) | Usuário/produto |
| Premissa: navegação em página única com detalhe/edição em Sheet/painel lateral (opção A). | Simplifica o primeiro corte e mantém contexto da lista. | Não (confirmado pelo usuário) | Usuário/produto |
| Premissa: direção visual dark-first com acento técnico (opção C), aplicada com `frontend-design` e `web-design-guidelines`. | Define identidade inicial do `DESIGN_SYSTEM.md`. | Não (confirmado pelo usuário) | Usuário/produto |
| Premissa: base da API `http://localhost:3002` via `VITE_API_URL` (opção A). | Define integração local; CORS pode precisar de ajuste na API. | Não (confirmado pelo usuário) | Usuário/engenharia |
| Premissa: sem extras de UI no primeiro corte (busca/filtro avançado, rascunho local) (opção A). | Mantém escopo pequeno. | Não (confirmado pelo usuário) | Usuário/produto |
| Premissa: textos em pt-BR e datas exibidas em formato legível pt-BR (usando `Intl` quando aplicável). | Consistência com API/docs. | Não | Engenharia |
| Premissa: uso local/privado, sem auth; API e app sem exposição pública neste corte. | Limita risco de segurança operacional. | Não | Usuário/produto |
| Dependência: CORS na API para origem do app (`http://localhost:5173` por padrão). | Sem isso, o CRUD não funciona no browser. | Resolvida: `enableCors` em `apps/api/src/main.ts` com `CORS_ORIGINS`. | Engenharia |
| Pergunta aberta: o nome de produto na UI deve ser “Multi-Agents” (nome do repo) ou outro? | Afeta título/logo/copy do header. | Não (default: “Multi-Agents”) | Usuário/produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-09 | Spec criada a partir do prompt + confirmação de escopo (respostas A,A,C,A,A,A). | Definir o primeiro corte do app web `apps/app` para CRUD de agentes com UI dark-first (Tailwind + shadcn/ui). |
| 2026-12-09 | Refinamento: detalhe fixado como Sheet/painel lateral com comportamento de fechamento; semântica de PATCH/trigger/description clarificada (payload parcial, `null` para limpar); acessibilidade detalhada (`lang="pt-BR"`, `aria-live`, labels/foco/teclado); estados 404/500 e formatação de data (`Intl`) explícitos; CORS tratado como pré-condição (não escopo principal); critérios de aceite mantidos e alinhados. | Remover ambiguidades de implementação/UX sem mudar escopo nem requisitos. |
| 2026-12-09 | Campo `model` (default `gpt-4.1-mini`) incluído no contrato, no detalhe, nos formulários de criar/editar (campo opcional com placeholder do default) e nos critérios de aceite. | A API passou a expor `model` por agente (spec 0001 / ADR 0001); o app precisa consumir o contrato atual. |
| 2026-12-09 | Implementação concluída: `apps/app` criado, CORS configurável na API, 42 testes no app, revisão com `web-design-guidelines` aplicada (skip link, `touch-action`, `overscroll-behavior`, `translate="no"`, aviso `beforeunload`). Critérios de aceite marcados após verificação no browser (375/768/1280, teclado, estados). | Execução da spec via `implement-me`. Pendências: validação contra Postgres real e commit/push. |
| 2026-12-09 | Campo `temperature` (0.1–2.0, passo 0.1, default 1.0) no contrato, no detalhe e nos formulários: campo numérico `step=0.1` pré-preenchido com 1.0, validação de faixa/passo, enviado na criação só quando difere do padrão e na edição só quando mudou. | A API passou a expor `temperature` por agente (spec 0001). |
| 2026-12-09 | Detalhe do agente ganhou "Rodar agente" e "Runs" (spec 0003) e o formulário ganhou o campo "Prompt padrão" (obrigatório quando o trigger é Cron; limpo ao sair do cron). | Specs 0003 e pedido do usuário sobre o prompt padrão do cron. |
