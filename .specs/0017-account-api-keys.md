# 0017 — API keys por conta e autenticação do MCP

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída (2026-12-17: R1–R14 implementados, gates verdes, docs e ADR 0019 entregues; verificação manual com cliente MCP/Postgres reais e no navegador pendente — roteiro em `.docs/QA.md`)
- **Slug:** `account-api-keys`
- **Data:** 2026-12-17
- **Atualizado em:** 2026-12-17
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** spec `0016-agents-mcp` (servidor MCP hoje público quando ligado, a ser autenticado aqui), `0014-agent-security-hardening` (sessão/cookie, guard global, matriz de auth), `.docs/BUSINESS.md` (§3/§9), `.docs/ARCHITECTURE.md` (§2.2, §2.2.8), `.docs/DEVELOPMENT.md` (§4), `.docs/QA.md`, `.docs/RULES.md`, ADR 0018 (exposição do MCP) e um ADR novo (a criar na implementação) para a decisão de autenticação do MCP por API key de conta.

## 1. Escopo

### Dentro do escopo

- **API keys por conta (usuário):** cada conta autenticada pode **criar** e **revogar** suas próprias API keys na plataforma.
- **Modelo da chave:** nome/rótulo obrigatório; segredo opaco gerado pelo servidor, criptograficamente seguro, exibido **uma única vez** na criação; o servidor persiste apenas o **hash** do segredo (nunca o valor em claro) e um **prefixo** identificável para exibição (ex.: `octo_...abcd`); metadados visíveis: nome, prefixo, data de criação, último uso (quando houver) e estado (ativa/revogada).
- **Limites e ciclo de vida:** máximo de **10** keys ativas por conta; revogação imediata e irreversível; sem expiração automática nesta versão; uma conta pode ter várias keys e revogar uma não afeta as outras.
- **API de gerenciamento (sessão):** endpoints REST autenticados por sessão (cookie) para listar, criar e revogar as keys da **própria** conta. A chave em claro só aparece na resposta da criação.
- **Autenticação do MCP por API key:** quando `MCP_ENABLED=true`, o endpoint `POST /mcp` (Streamable HTTP, spec 0016) passa a exigir `Authorization: Bearer <api-key>` válida; sem chave, chave inválida ou revogada → `401`. A key representa a conta que a criou. O MCP deixa de ser rota pública.
- **UI:** página `/conta` (acessível pelo shell do app) com seção "Chaves de API" para listar, criar (com exibição única do segredo e ação de copiar) e revogar (com confirmação) as keys da conta logada.
- **Segurança e privacidade:** segredo nunca logado, nunca devolvido depois da criação, nunca armazenado em claro; erros sem vazar se a key existe; rate/abuso tratado no mínimo pelos limites já existentes do endpoint/infra (sem novo mecanismo de billing).
- **Documentação/testes:** atualizar `.docs/BUSINESS.md`, `.docs/ARCHITECTURE.md`, `.docs/DEVELOPMENT.md`, `.docs/QA.md`, `apps/api/.env.example` (se necessário), ADR, matriz de autenticação e testes automatizados (unit + e2e API + testes do app).

### Fora do escopo

- Usar API key como autenticação alternativa na **API REST** (fora do `/mcp`) — nesta versão a key vale **somente** para o MCP; a API REST continua só com sessão por cookie.
- Escopos/permissões por key, papéis, donos de agente ou multi-tenancy.
- Expiração automática, rotação automática, renovação, "rollover" ou compartilhamento de key entre contas.
- Billing, cota por plano ou limite de uso por key além do que já existe.
- Login no app por API key (o navegador continua usando sessão/cookie).
- SSO/OAuth, chaves de organização/workspace, ou chaves gerenciadas por administrador para outra conta.
- Alterar o contrato das tools MCP (`list_agents`, `create_agent`, `update_agent`) ou as regras de negócio dos agentes.

## 2. Contexto

Estado atual verificado no código:

- **Contas/sessão (spec 0014, ADR 0013):** usuários em `users` (id, email, name, passwordHash) com sessão em cookie `HttpOnly` (`sessions`, hash do token). O `AuthGuard` global (`apps/api/src/modules/auth/interface/http/auth.guard.ts`) nega por padrão: exige sessão válida, exceto rotas marcadas com `@Public()`. O guard também aplica checagem de `Origin` para métodos que alteram estado (`origin-check.ts`), permitindo requisições sem `Origin` (servidor/curl).
- **MCP (spec 0016, ADR 0018):** `AgentsMcpModule.forRoot()` (`apps/api/src/modules/mcp/agents-mcp.module.ts`) monta `POST /mcp` (Streamable HTTP, sem estado) quando `MCP_ENABLED=true` (default `false`), com `decorators: [Public()]`. O endpoint é **público de propósito** nesta fase; ao subir ligado, a API loga aviso de que está sem autenticação. A matriz `apps/api/test/mcp-auth-matrix.e2e-spec.ts` exige que `/mcp` seja exatamente a exceção pública quando ligado; `apps/api/test/auth-matrix.e2e-spec.ts` cobre o estado desligado.
- **Regras de produto:** `BUSINESS.md` §9 diz "Nenhuma rota é pública..." com exceção do webhook GitHub e, quando `MCP_ENABLED=true`, do `/mcp` sem autenticação — "uma spec futura deve autenticá-lo". `ARCHITECTURE.md` §2.2.8 e `DEVELOPMENT.md` §4 repetem essa exceção. Esta spec é essa evolução prevista.
- **UI:** o app (`apps/app`) tem `/` (Agentes) e `/rag` (Base de conhecimento) e autenticação por sessão (`features/auth`); não existe página de conta/configurações. O roteador (`apps/app/src/lib/router.tsx`) faz match exato por caminho e `apps/app/src/app.tsx` mapeia títulos/rotas manualmente.

Decisão do usuário (2026-12-17): adotar os padrões recomendados — API key vale **só para o MCP** (não para a API REST), header `Authorization: Bearer <api-key>`, página `/conta` para gerenciamento, nome obrigatório, segredo exibido uma vez, revogação imediata, sem expiração, limite de 10 keys ativas por conta, key representa a própria conta.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Usuário autenticado (dono da conta) que precisa conectar um cliente MCP (ex.: Claude Desktop/outro agente) à plataforma; operador que administra as próprias integrações. |
| Decisão ou ação que muda | O usuário passa a poder emitir um segredo próprio para integrar o MCP sem expor credenciais de login e sem depender de sessão de navegador; pode revogar o acesso de um cliente específico sem afetar os demais. |
| Resultado esperado       | Uma conta cria uma API key nomeada, copia o segredo no ato da criação, usa o segredo como `Bearer` para chamar `POST /mcp` com sucesso e revoga a key quando quiser (o acesso cai imediatamente). |
| Métrica de sucesso       | Criar/listar/revogar funcionam no app e na API; o segredo só aparece na criação; `POST /mcp` com key válida executa as tools MCP; sem key/inválida/revogada retorna `401`; com `MCP_ENABLED=false` `/mcp` segue `404`; limites e privacidade atendidos; lint/tipos/build/testes passam. |

## 4. Requisitos

| ID  | Requisito | Prioridade (Must/Should/Could/Won't) | Critério de aceite |
| --- | --------- | ------------------------------------ | ------------------ |
| R1  | **Propriedade e isolamento.** Uma API key pertence a exatamente uma conta (`userId`). A conta só enxerga e gerencia as próprias keys. Não existe key sem dono. | Must | Given a conta A com uma key e a conta B autenticada, When B lista/revoga keys, Then não vê nem altera a key de A (resposta não revela existência; revogar id de outro retorna `404`). |
| R2  | **Criação (API).** `POST /auth/api-keys` (sessão obrigatória) cria uma key para a conta logada. Entrada JSON: `name` obrigatório (string, trim, 1..100 caracteres). Saída `201`: `{ id, name, prefix, createdAt, lastUsedAt: null, revokedAt: null, secret }` — `secret` em claro **somente nesta resposta**. O segredo é gerado pelo servidor com aleatoriedade criptográfica, é opaco e tem prefixo identificável estável (ex.: `octo_`) para suportar exibição. Nomes duplicados na mesma conta são permitidos (rótulo humano; identificação é por `id`). | Must | Given conta autenticada, When `POST /auth/api-keys` com `{ "name": "Claude local" }`, Then `201` com `id` (UUID), `name`, `prefix`, `createdAt`, `lastUsedAt=null`, `revokedAt=null`, `secret` não vazio e **sem** hash; When lista depois, Then o item correspondente não contém `secret` nem hash e o `prefix` identifica a key. Given nome vazio/ausente/>100, Then `400` com mensagem clara e nenhuma key criada. |
| R3  | **Armazenamento seguro.** O servidor persiste apenas o hash do segredo (nunca o segredo em claro) e metadados (id, userId, name, prefix, createdAt, revokedAt, lastUsedAt). O hash é comparado de forma resistente a timing (comparação em tempo constante sobre o digest/hash esperado). O segredo e o header `Authorization` nunca são logados. | Must | Given uma key criada, When o registro é inspecionado no banco, Then não há coluna/valor com o segredo em claro; Then existe hash e prefixo. Given segredo correto vs incorreto, Then a autenticação usa comparação de hash em tempo constante (não igualdade direta sobre segredo persistido). |
| R4  | **Listagem (API).** `GET /auth/api-keys` (sessão obrigatória) lista as keys da conta logada, ordenadas por `createdAt` desc. Saída `200`: array de `{ id, name, prefix, createdAt, lastUsedAt, revokedAt }` (sem `secret`, sem hash). | Must | Given conta com 2 keys (1 revogada), When `GET /auth/api-keys`, Then `200` com as 2 da própria conta, campos permitidos apenas, ordenadas por criação desc. Given conta sem keys, Then `200` com array vazio. |
| R5  | **Revogação (API).** `DELETE /auth/api-keys/:id` (sessão obrigatória) revoga uma key da própria conta. Revogação é imediata, irreversível e idempotente no efeito: revogar key ativa ou já revogada da própria conta retorna `204` e a key permanece revogada. Revogar id inexistente ou de outra conta retorna `404`. | Must | Given key ativa da conta, When `DELETE /auth/api-keys/:id`, Then `204`, `revokedAt` preenchido e chamadas MCP com ela retornam `401`. When repete o DELETE, Then `204` e a key continua revogada. Given id de outra conta/inexistente, Then `404` e nenhuma alteração. |
| R6  | **Limite por conta.** Máximo de **10** keys ativas por conta. Criar acima do limite falha com `409` e mensagem acionável em pt-BR; nenhuma key é criada. Keys revogadas não contam no limite. | Must | Given 10 keys ativas na conta, When `POST /auth/api-keys`, Then `409` com mensagem indicando limite atingido e nenhuma key nova persistida. Given 9 ativas + 1 revogada, When cria, Then `201`. |
| R7  | **Autenticação do MCP por Bearer API key.** Com `MCP_ENABLED=true`, toda requisição ao endpoint MCP (`/mcp`, qualquer método aceito pelo transporte) exige `Authorization: Bearer <api-key>` com key **ativa** (não revogada), existente e cujo hash confere. Key válida autentica como a conta dona da key (identidade disponível para auditoria/log). Sem header, header malformado, Bearer vazio, key inexistente, hash não correspondente ou key revogada → `401` com resposta genérica (sem distinguir "não existe" de "revogada"). | Must | Given `MCP_ENABLED=true` e key ativa, When `POST /mcp` (`initialize`/`tools/list`) com `Authorization: Bearer <secret>`, Then `200` e operação MCP normal. Given sem header, `Authorization` vazio, `Basic ...`, `Bearer ` vazio, segredo aleatório, key revogada, Then `401`. |
| R8  | **Escopo da API key (somente MCP).** A API key **não** autentica a API REST fora do `/mcp`. Endpoints existentes continuam exigindo sessão por cookie. A key não cria sessão de navegador. | Must | Given key ativa válida, When chamada a endpoint REST privado (ex.: `GET /agents`, `GET /auth/me`, `GET /auth/api-keys`) só com `Authorization: Bearer <key>` e sem cookie de sessão, Then `401`. Given cookie de sessão válido sem Bearer, When `GET /agents`, Then funciona como hoje. |
| R9  | **Comportamento com `MCP_ENABLED`.** `MCP_ENABLED=false` (default/ausente) continua significando endpoint MCP inexistente (`404`), sem registro das rotas MCP. `MCP_ENABLED=true` registra o MCP autenticado por API key. Valor inválido impede a API de subir, nomeando a variável (comportamento atual). O valor é lido na montagem; mudar exige reiniciar. | Must | Given `MCP_ENABLED` ausente/false, When `POST /mcp` com Bearer válido, Then `404`. Given `MCP_ENABLED=true`, Then `/mcp` exige Bearer (R7). Given `MCP_ENABLED=talvez`, Then a API falha no boot citando `MCP_ENABLED`. |
| R10 | **Matriz de autenticação e exceção pública.** O MCP deixa de ser exceção pública por sessão. Com `MCP_ENABLED=true`, as rotas `/mcp` **não** entram na lista de rotas públicas por sessão; elas exigem API key Bearer (R7), não cookie de sessão. A lista de rotas públicas por sessão permanece exatamente `POST /auth/login`, `POST /auth/register`, `POST /webhooks/github` (independente do MCP). Os testes de matriz são atualizados para cobrir: (a) MCP desligado = matriz padrão intacta e `/mcp` ausente/404 (como hoje em `auth-matrix.e2e-spec.ts`); (b) MCP ligado = `/mcp` existe, não é público por sessão, aceita Bearer válido, rejeita ausente/inválido/revogado e também rejeita cookie de sessão sem Bearer; (c) nenhuma outra rota nasce pública. O `apps/api/test/mcp-auth-matrix.e2e-spec.ts` deve ser reescrito para refletir o novo contrato (deixa de afirmar que `/mcp` é público). | Must | Given `MCP_ENABLED=true`, When matriz roda, Then rotas públicas por sessão são só login/register/webhook; request a `/mcp` sem credencial → `401`; com cookie de sessão apenas (sem Bearer) → `401`; com Bearer de key ativa → sucesso MCP; com Bearer revogado/inválido → `401`. Given `MCP_ENABLED=false`, Then matriz atual de rotas públicas permanece igual e `/mcp` não existe. |
| R11 | **UI `/conta` — gerenciamento de keys.** O app expõe a rota `/conta` (protegida pelo gate de autenticação, como as demais) com seção "Chaves de API" que permite: ver a lista das próprias keys (nome, prefixo, criada em, último uso, estado/revogada), criar uma key informando o nome (ao criar, exibir o segredo **uma vez** com ação de copiar e aviso claro de que não será mostrado de novo), revogar uma key ativa com confirmação explícita (mostrando o nome/prefixo da key). Estados de vazio, carregando, erro e sucesso tratados. Textos em pt-BR. A rota ganha entrada de navegação no shell/header (`AppHeader`) e título no mapa de títulos do app. | Must | Given usuário logado sem keys, When abre `/conta`, Then vê estado vazio e ação de criar. When cria key com nome, Then vê o segredo uma vez e pode copiar; ao fechar/navegar/recarregar, o segredo não reaparece na lista. When revoga, Then confirmação é exigida e a key aparece como revogada. Erros de API (limite, validação, rede) são mostrados em texto. Given navegação pelo shell, Then o link para `/conta` é visível e acessível por teclado. |
| R12 | **Observabilidade e privacidade.** Logs de criação/revogação/uso de API key registram apenas metadados seguros (userId, apiKeyId, prefixo, ação, resultado, duração; IP quando já for padrão existente) — **nunca** o segredo, o hash nem o valor do header `Authorization`. O log de boot com MCP ligado deixa de afirmar "sem autenticação" e passa a refletir que o MCP exige API key Bearer. | Must | Given criação e uso de key, When logs são inspecionados em teste, Then não contêm o segredo nem o valor do header Authorization; Then contêm identificação segura da key (id/prefixo) e ação/resultado. |
| R13 | **Documentação e ADR.** Atualizar `BUSINESS.md` (conceito de Conta/sessão e §9) para refletir que `/mcp` autenticado por API key é a exceção condicionada por `MCP_ENABLED` (não mais público); atualizar `ARCHITECTURE.md` (módulo/tabela de env/estado do MCP, novo recurso de API keys); atualizar `DEVELOPMENT.md` (regra sobre rotas públicas/exceção MCP); atualizar `QA.md` com verificação manual; atualizar `.env.example` se houver variável nova (não há por padrão). Criar ADR registrando: autenticação do MCP por API key de conta (Bearer), escopo só MCP, armazenamento por hash, trade-offs e evolução futura (escopos/expiração/auth na REST). | Must | Given a entrega, Then docs citados refletem o novo comportamento e não afirmam que o MCP é público; ADR existe com contexto/decisão/alternativas/consequências. |
| R14 | **Último uso (best effort).** `lastUsedAt` é atualizado quando a key é usada com sucesso para autenticar o MCP. Atualização pode ser assíncrona/best-effort, sem bloquear a chamada MCP nem falhar a autenticação se a escrita do timestamp falhar. | Should | Given key usada com sucesso no MCP, When listada depois, Then `lastUsedAt` está preenchido (ou permanece nulo apenas se a atualização best-effort falhou, sem afetar a chamada). |

## 5. Fluxos e estados

- **Caminho feliz (gerenciar key):**
  1. Usuário logado abre `/conta`.
  2. Clica em "Criar chave de API", informa o nome e confirma.
  3. A API cria a key, devolve o segredo uma vez; a UI mostra o segredo com aviso "copie agora, não será mostrado novamente" e botão de copiar.
  4. O usuário copia e fecha; a lista mostra a key (nome, prefixo, criada em, último uso `—`).
  5. O usuário revoga a key; a UI pede confirmação; após confirmar, a key aparece como revogada.
- **Caminho feliz (usar no MCP):**
  1. `MCP_ENABLED=true` e a API sobe registrando que o MCP exige API key Bearer.
  2. Cliente MCP envia `POST /mcp` com `Authorization: Bearer <secret>` e payload JSON-RPC válido.
  3. A API autentica a key (ativa, hash confere), resolve a conta dona e processa a chamada MCP normalmente.
- **Vazio:** conta sem keys → lista vazia com orientação para criar a primeira chave.
- **Carregando:** lista em carregamento; criação/revogação em andamento desabilitam a ação duplicada e mostram feedback.
- **Erro:**
  - Nome ausente/inválido/>100 → `400` com mensagem clara.
  - Limite de 10 ativas atingido → `409` com mensagem acionável.
  - Tentar gerenciar key de outra conta / id inexistente → `404`.
  - MCP sem Bearer / Bearer malformado / key inválida / key revogada → `401` genérico (sem enumeração).
  - MCP com cookie de sessão mas sem Bearer válido → `401`.
  - `MCP_ENABLED=false` → `404` no `/mcp` (comportamento atual).
  - Falha de rede/servidor na UI → mensagem de erro com possibilidade de tentar novamente.
- **Sucesso parcial:** não se aplica (criação/revogação são atômicas). Atualização de `lastUsedAt` é best-effort e não caracteriza falha da autenticação.
- **Cancelamento/retry:** criação não é idempotente por nome (dois creates com mesmo nome geram duas keys distintas, por P2) — o usuário pode revogar a indesejada. Revogação é idempotente no efeito. Requisições MCP podem ser repetidas com a mesma key ativa.

## 6. Acceptance Criteria

- [x] Given conta autenticada, When `POST /auth/api-keys` com nome válido, Then recebe `201` com `secret` uma única vez e metadados (id, name, prefix, createdAt, lastUsedAt=null, revokedAt=null) sem hash; o segredo não aparece em listagens posteriores.
- [x] Given key criada, When inspecionado o armazenamento, Then só o hash do segredo está persistido (sem plaintext).
- [x] Given conta com keys, When `GET /auth/api-keys`, Then vê apenas as próprias keys (nome, prefixo, createdAt, revokedAt, lastUsedAt) ordenadas por criação desc, sem segredo/hash.
- [x] Given key ativa, When `DELETE /auth/api-keys/:id`, Then `204`, `revokedAt` preenchido e a key não autentica mais no MCP; repetir DELETE retorna `204` e não reativa.
- [x] Given 10 keys ativas, When cria outra, Then recebe `409` claro e nenhuma key a mais é criada; revogadas não contam.
- [x] Given `MCP_ENABLED=true` e key ativa, When `POST /mcp` (`initialize`/`tools/list`/`tools/call`) com `Authorization: Bearer <secret>`, Then responde com sucesso como antes da spec (funcionalidade MCP preservada).
- [x] Given `MCP_ENABLED=true`, When `POST /mcp` sem Bearer, com Bearer vazio/malformado, com key inválida ou com key revogada, Then `401` genérico.
- [x] Given `MCP_ENABLED=true`, When `POST /mcp` apenas com cookie de sessão (sem Bearer), Then `401` (sessão não autentica MCP).
- [x] Given key ativa válida, When chamada a endpoint REST privado fora do `/mcp` só com Bearer (sem cookie), Then `401`; a API REST continua exigindo sessão cookie.
- [x] Given `MCP_ENABLED=false`/ausente, When `POST /mcp`, Then `404`.
- [x] Given matriz de auth com `MCP_ENABLED=true`, Then `/mcp` não é rota pública por sessão; rotas públicas por sessão permanecem `POST /auth/login`, `POST /auth/register`, `POST /webhooks/github`; nenhuma outra rota nasce pública.
- [x] Given usuário no app em `/conta`, When cria/revoga keys, Then vê estados vazio/carregando/erro/sucesso, copia o segredo no ato da criação e precisa confirmar revogação.
- [x] Given logs de criação/uso/revogação, Then não contêm segredo nem hash nem valor do `Authorization`; contêm metadados seguros (id/prefixo/userId/ação/resultado).
- [x] Lint, check-types, build e testes (API unit/e2e, app) passam.

## 7. O que fazer

1. **Modelagem de dados (API):** criar tabela de API keys (Drizzle + migration) com dono (`userId` FK para `users`, cascade coerente com a conta), `name`, `prefix`, `secretHash` (ou nome equivalente), `createdAt`, `revokedAt` (nullable), `lastUsedAt` (nullable). Índices para lookup por hash (autenticação) e por `userId` (listagem/limite). Sem armazenar segredo em claro.
2. **Domínio/aplicação (API):** casos de uso para criar (gerar segredo com entropia criptográfica, calcular prefixo, hashear, persistir respeitando limite de 10 ativas), listar (da conta) e revogar (da conta, idempotente). Porta de repositório; validação de entrada na borda (Zod) com mensagens em pt-BR.
3. **Autenticação MCP:** evoluir a autenticação para que `/mcp` exija `Authorization: Bearer <api-key>` válida quando `MCP_ENABLED=true`. Garantir que key **não** autentique rotas REST comuns (escopo só MCP) e que sessão cookie **não** autentique `/mcp`. Manter checagem de `Origin`/CORS conforme padrão existente (requisições sem `Origin` continuam permitidas). Atualizar o log de boot do MCP para modo autenticado.
4. **Endpoints de gerenciamento:** expor rotas sob autenticação de sessão para criar/listar/revogar keys da conta logada (`POST/GET/DELETE` em `/auth/api-keys` ou recurso equivalente coerente com o módulo auth). Contratos: criação retorna segredo uma vez; listagem nunca retorna segredo/hash; revogação retorna `204`.
5. **UI (`apps/app`):** adicionar rota `/conta` no roteador/app (`App.tsx`, `TITLES`), entrada de navegação no `AppHeader`; implementar seção "Chaves de API" consumindo a API (TanStack Query), com formulário de criação (nome), exibição única do segredo com copiar/aviso, lista com metadados/estado, revogação com confirmação e tratamento de vazio/carregando/erro.
6. **Testes:** unitários para geração/hash/prefixo/limite/revogação/lookup; e2e API para CRUD de keys (isolamento por conta), auth do MCP (válida/inválida/revogada/ausente/cookie-only/malformada), `MCP_ENABLED` off/on, e atualização das matrizes de auth (`auth-matrix.e2e-spec.ts` e `mcp-auth-matrix.e2e-spec.ts`); testes do app para a página `/conta` (estados, criação com exibição única, revogação). Cobrir que segredo não vaza em logs/respostas.
7. **Docs/ADR:** atualizar `BUSINESS.md`, `ARCHITECTURE.md`, `DEVELOPMENT.md`, `QA.md` (e `.env.example` se aplicável) e criar ADR da decisão.

## 8. O que não fazer

- Não aceitar API key como auth da API REST geral nem como sessão de navegador.
- Não armazenar nem logar o segredo da API key em claro (nem em migration, seed, teste com valor realista sensível, ou log).
- Não expor endpoints de gerenciamento de key sem sessão.
- Não tornar o `/mcp` público quando `MCP_ENABLED=true` (regressão da spec 0016).
- Não adicionar escopos, expiração, billing, rotação automática ou administração cross-conta.
- Não alterar o contrato das tools MCP nem as regras dos casos de uso de agentes.
- Não depender de rede externa nos testes.
- Não colocar segredo/PII em logs ou mensagens de erro.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Risco       | Vazar segredo da API key (log, resposta, banco em claro) compromete a conta até revogação. | Hash-only no banco; segredo só na resposta de criação; redação/omissão em logs; testes que afirmam ausência do segredo. |
| Risco       | Confusão de escopo: key acabar autenticando REST inteira por engano. | R8 explícito; testes e2e garantindo 401 em rota REST com Bearer-only; revisão do guard. |
| Risco       | Regressão na matriz de auth/MCP (endpoint voltar a público ou quebrar clientes). | Reescrever `mcp-auth-matrix.e2e-spec.ts`; manter matriz padrão para MCP off; cobrir on/off, válida/inválida/revogada/cookie-only. |
| Risco       | Enumeração de keys por mensagens diferentes (existe vs revogada). | Resposta `401` genérica no MCP; `404` ao revogar/consultar id de outra conta. |
| Risco       | Limite/DoS por criação massiva de keys. | Limite de 10 ativas por conta; endpoint atrás de sessão + rate limit existente de auth/infra quando aplicável. |
| Risco       | Implementação tratar `/mcp` como rota de sessão e quebrar clientes MCP server-to-server. | R7/R10 deixam explícito: `/mcp` usa Bearer API key, não cookie; requisições sem `Origin` continuam permitidas (origin-check atual). |
| Dependência | Spec 0014 (auth/sessão/guard) e spec 0016 (MCP/`MCP_ENABLED`) como base. | Reusar padrões de sessão/hash/guard e a montagem condicional do MCP. |
| Dependência | Migração de banco (Drizzle/Postgres). | Migration versionada; compatível com banco existente. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:** `bun run lint`; `bun run check-types`; `bun run build`; `bun run --filter=api test`; `bun run --filter=api test:e2e`; `bun run --filter=app test`.
- **Evidência esperada:** todos passam; e2e cobre criação/lista/revogação/isolamento, MCP com Bearer válido vs inválido/revogada/ausente/cookie-only/malformado, e `MCP_ENABLED` off/on; testes do app cobrem `/conta`.
- **Evidência obtida (2026-12-17):** os seis comandos passaram — API 795 unitários (75 arquivos), 245 e2e (13 arquivos), app 272 (19 arquivos, 12 de `/conta`), lint 0/0, check-types e build. Os itens observáveis abaixo foram verificados por e2e/Testing Library; o passo a passo manual com cliente MCP real, Postgres real e navegador segue em `.docs/QA.md`.
- **Comportamento observável:**
  1. Com API+app rodando, logar, abrir `/conta`, criar uma key nomeada, copiar o segredo exibido uma vez; a lista mostra só metadados.
  2. Com `MCP_ENABLED=true`, chamar `POST /mcp` (`tools/list`) com `Authorization: Bearer <secret>` → sucesso; sem/errada/revogada → `401`.
  3. Chamar `GET /agents` apenas com o mesmo Bearer (sem cookie) → `401`.
  4. Revogar a key na UI e repetir a chamada MCP → `401`.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| **P1 (confirmada pelo usuário):** API key autentica **somente o MCP** (`/mcp`), não a API REST. | Define guard/matriz/risco; evita ampliar superfície de auth. | Não (decidida) | Usuário/produto (confirmado em 2026-12-17) |
| **P2 (premissa):** nomes de key podem se repetir na mesma conta (identificação é pelo `id`); o nome serve só como rótulo humano. | Simplicidade; sem constraint de unicidade de nome. | Não | Produto/engenharia |
| **P3 (premissa):** formato do segredo é opaco com prefixo fixo `octo_` + parte aleatória URL-safe (base64url ou equivalente) com >=32 bytes de entropia. O `prefix` exibido guarda apenas um trecho identificável (ex.: `octo_` + 4–6 chars), sem revelar o segredo completo. | UX de identificação; não afeta segurança se entropia/hash corretos. | Não | Engenharia |
| **P4 (premissa):** revogação usa `DELETE /auth/api-keys/:id` e retorna `204`; é idempotente no efeito (revogar key já revogada da própria conta também retorna `204`). | Contrato do endpoint. | Não | Engenharia |
| **P5 (premissa):** `lastUsedAt` é best-effort (R14): falha ao atualizar não falha a autenticação MCP. | Confiabilidade do MCP vs precisão do metadado. | Não | Engenharia |
| **P6 (premissa):** não há expiração automática; rotação é manual (criar nova + revogar antiga). | Ciclo de vida; pode virar spec futura. | Não | Produto |
| **P7 (premissa):** a UI `/conta` fica acessível por link no shell/header (`AppHeader`) e é protegida pelo mesmo gate de auth. | Descoberta da feature. | Não | Produto/design |
| **P8 (premissa):** `name` tem máximo de 100 caracteres após trim; espaços em branco no início/fim são normalizados por trim antes da validação/persistência. | Validação previsível. | Não | Engenharia |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-17 | Spec criada (rascunho) com escopo confirmado pelo usuário (1A,2A,3A,4 ok,5A,6A). | Transformar pedido em spec executável antes de planejar/implementar. |
| 2026-12-17 | Refinamento: contratos de API explicitados (paths/métodos/request/response/status), critérios de aceite tornados verificáveis (401/404/409/204/201), matriz de auth detalhada (reescrita esperada de `mcp-auth-matrix.e2e-spec.ts`; cookie não autentica `/mcp`), limites de nome (1..100, trim), observabilidade/segurança reforçadas (sem `Authorization` em log), risco de confusão sessão-vs-key no MCP registrado, P8 adicionada. | Remover ambiguidade de implementação/validação sem mudar escopo nem decisões confirmadas. |
| 2026-12-17 | Entrega: R1–R14 implementados; migration `add-api-keys`; ADR 0019 criada; docs e `.env.example` atualizados. Gates: lint 0 avisos/0 erros, check-types e build OK, API 795 unitários + 245 e2e, app 272 (12 de `/conta`). | Registrar a execução e o estado dos critérios de aceite. |
