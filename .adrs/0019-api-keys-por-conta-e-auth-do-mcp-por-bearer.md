# 0019 — API keys por conta e autenticação do MCP por Bearer

- **Status:** aceito
- **Data:** 2026-12-17

## Contexto

A ADR 0018 expôs `POST /mcp` (Streamable HTTP, sem estado) como **público** enquanto a feature era validada, com `MCP_ENABLED` opt-in. O próprio ADR previa a evolução: "autenticação do MCP (token estático ou OAuth 2.1 pelo `auth` do pacote)". O usuário confirmou em 2026-12-17 os contornos dessa evolução (spec 0017):

- Um cliente MCP não mantém cookie de navegador; a sessão da ADR 0013 não serve para autenticá-lo.
- Quem alcança `/mcp` pode listar, criar e editar agentes (inclusive liberar tools sensíveis e trocar instruções). Com a flag ligada em ambiente exposto, isso é escrita sem autenticação.
- O app já tem conta e login, mas não havia meio de emitir uma credencial própria, nomeada e revogável por conta para integrações.
- Reuso de sessão em `/mcp` exigiria login pelo cliente e misturaria navegador e assistente; OAuth 2.1 é peso fora do pedido nesta fase.

## Decisão

1. **Chave de API por conta** (`api_keys`): `id` UUID, `userId` (FK), `name` (1..100 caracteres após `trim`), `prefix`, `secretHash`, `createdAt`, `revokedAt`, `lastUsedAt`. O segredo é gerado no servidor com `randomBytes` (prefixo estável `octo_` + parte URL-safe), exibido **apenas** na resposta de `POST /auth/api-keys`; o banco guarda só o hash sha256 e o prefixo. Índice por hash (lookup) e por `userId` (listagem/limite).
2. **Gestão por sessão:** `POST/GET/DELETE /auth/api-keys` exigem cookie de sessão, como o resto da REST. Criação devolve `201` com o segredo; listagem devolve `200` sem segredo nem hash; revogação devolve `204` (idempotente) e `404` para id inexistente ou de outra conta. Máximo de **10 chaves ativas por conta** (`409` acima disso; revogadas não contam). Sem expiração automática nesta versão.
3. **Autenticação do MCP por Bearer:** com `MCP_ENABLED=true`, o `AuthGuard` desvia `/mcp` para `AuthenticateApiKeyUseCase` e exige `Authorization: Bearer <chave>`. A key ativa, com hash conferido, resolve a conta dona como identidade da requisição. Sem header, `Basic`, `Bearer ` vazio, chave desconhecida/revogada ou **cookie de sessão sem Bearer** → `401` com a mensagem genérica `Chave de API inválida.` (sem enumerar "não existe" vs "revogada"). `@Public()` sai do módulo MCP; o aviso de boot passa a dizer que o endpoint exige API key Bearer.
4. **Escopo restrito:** a chave autentica **somente** `/mcp`. Ela não cria sessão, não autoriza `GET /agents`, `GET /auth/me`, `GET /auth/api-keys` nem o navegador. A checagem de `Origin` do guard continua valendo; requisições sem `Origin` (curl/servidor) seguem permitidas.
5. **UI:** rota `/conta` ("Minha conta", link "Conta" no `AppHeader`) com `features/api-keys` em TanStack Query: criar, copiar o segredo exibido uma vez, listar metadados e revogar com confirmação; estados de vazio/carregando/erro/sucesso. O segredo vive só no estado local da página e some ao navegar.
6. **Último uso best-effort:** `lastUsedAt` é atualizado após autenticação bem-sucedida; falha na escrita só gera `auth.api_key.last_used_failed` e não falha a chamada MCP.
7. **Observabilidade:** `auth.api_key.created`, `auth.api_key.revoked` e `auth.api_key.authenticated` registram só `userId`, `apiKeyId`, `prefix`, ação e resultado. Segredo, hash e valor do header `Authorization` nunca entram em log, migration, seed ou mensagem de erro.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| ----------- | ---- | ------- | ----------- |
| Manter `/mcp` público (ADR 0018) | Zero trabalho | Escrita sem autenticação em ambiente exposto; nenhuma autoria | Risco inaceitável; o próprio ADR 0018 previa a evolução |
| Reusar a sessão em cookie | Sem nova credencial | Cliente MCP não tem cookie de navegador; exigiria login no assistente | Não atende ao fluxo server-to-server do MCP |
| OAuth 2.1 pelo `auth` do `@nestjs/mcp` | Padrão do protocolo, suporta fluxos delegados | Mais peso (descoberta, JWKS, consentimento) para um cliente por conta | Fora do escopo pedido; fica para evolução futura |
| Token estático único por instalação | Muito simples | Sem dono, sem revogação por cliente, vazamento afeta todos | A conta precisa emitir e revogar a própria credencial |
| Chave com escopos/expiração/rotação | Mais controle | Mais superfície e decisões de produto | Explicitamente fora do escopo nesta versão |
| Aceitar a chave em toda a REST | Uma credencial para tudo | Amplia superfície de autenticação e confunde sessão com key | R8 da spec 0017: escopo só MCP |

## Consequências

- **Positivas:** um assistente recebe uma credencial nomeada, revogável e com dono, sem expor a senha da conta; uma key comprometida é revogada sem afetar as outras; nenhuma rota pública nova nasce; `MCP_ENABLED=false` continua com `/mcp` ausente (`404`).
- **Negativas:**
  - Com `MCP_ENABLED=true`, cada cliente precisa configurar o header `Bearer` — clientes antigos que chamavam `/mcp` sem autenticação param de funcionar (mudança intencional de contrato).
  - A autoria de agentes continua sem registro: a chave identifica a conta no request, mas `create_agent`/`update_agent` ainda não gravam `userId`.
  - Sem expiração automática: a segurança depende do operador revogar chaves não usadas; limite de 10 ativas mitiga a proliferação.
  - Hash sha256 com lookup determinístico exige comparação em tempo constante sobre o digest (não sobre o segredo em claro); o segredo em claro existe por um instante na resposta de criação e na memória do cliente.
- **Código e operação:** módulo `auth` ganha domínio/portas/casos de uso, repositório Drizzle e controller; migration `add-api-keys`; `apps/app/src/features/api-keys` e `/conta`; matrizes `auth-matrix`/`mcp-auth-matrix` e e2e de CRUD/autuação atualizados. Nenhuma variável de ambiente nova.
- **Evolução prevista:** escopos por chave, expiração/rotação, `get_agent`/`delete_agent` como tools, autoria de agente e, se necessário, OAuth 2.1 — cada uma em spec própria.
