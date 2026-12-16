# 0018 — Servidor MCP da plataforma: HTTP opt-in, sem autenticação nesta fase

- **Status:** aceito
- **Data:** 2026-12-16

## Contexto

A spec 0016 expõe `list_agents`, `create_agent` e `update_agent` como tools MCP (Model Context Protocol), para que um cliente MCP gerencie agentes conversando. O usuário decidiu **não tratar segurança nem autenticação nesta fase**.

Restrições do repositório:

- O `AuthGuard` é `APP_GUARD` e nega por padrão: toda rota exige o cookie de sessão, exceto `@Public()` em `POST /auth/register`, `POST /auth/login` e `POST /webhooks/github` (ADR 0013). `BUSINESS.md` §9 diz "nenhuma rota é pública, exceto cadastro e login; rota nova nasce privada", e o `auth-matrix.e2e-spec.ts` falha se uma rota nascer pública fora da lista.
- Um cliente MCP não usa cookie de sessão. Sem autenticação própria, o endpoint só funciona se for público.
- Quem alcançar o endpoint pode criar e editar agentes (por exemplo, liberar `run_command` em `allowedTools`, trocar as `instructions` dos agentes de revisão do GitHub ou desligar `requiresApproval`) e ler todos eles.

## Decisão

1. Servidor MCP **dentro de `apps/api`**, por **Streamable HTTP em `POST /mcp`**, **sem estado entre requisições**, com o pacote oficial `@nestjs/mcp` (1.0.0) e `@modelcontextprotocol/server` (2.5.0).
2. **Opt-in:** `MCP_ENABLED=true` liga; ausente ou `false`, o `AgentsMcpModule` é vazio e `/mcp` responde `404`. Valor inválido impede a API de subir, citando a variável. O valor é lido uma vez, na montagem do `AppModule`.
3. **Exceção deliberada e contida** à regra "rota nova nasce privada": com a flag ligada, o endpoint `/mcp` (um `@All()`, que o SDK limita a `POST`; `GET` e `DELETE` voltam `405`) é `@Public()`. É a única rota pública além das três atuais, vale só com a flag ligada, a API registra um aviso na subida e o teste de matriz cobre os dois estados (`auth-matrix.e2e-spec.ts` desligado, `mcp-auth-matrix.e2e-spec.ts` ligado).
4. As tools **não duplicam regra**: chamam `CreateAgentUseCase`, `ListAgentsUseCase` e `UpdateAgentUseCase`, usam os mesmos schemas Zod da API REST (`createAgentSchema`; `updateAgentShape` + `id` para `update_agent`) e o mesmo formato de resposta (`toAgentResponse`, extraído do controller).
5. **Erros:** o pacote só entrega mensagem ao cliente para `HttpException`; qualquer outro erro vira "Internal server error" em inglês. As tools traduzem erro de domínio para `BadRequest`/`Conflict`/`NotFound` com as mensagens da API e erro inesperado para `InternalServerError` com mensagem genérica em pt-BR (nunca a original, que pode trazer SQL com o conteúdo do agente). Falhas do `inputSchema` o próprio pacote devolve como `isError: true`.
6. **Logs:** um por chamada (`agents.mcp.tool`) com tool, desfecho, `agentId` e duração; nunca o conteúdo do agente nem a mensagem de erro inesperado (só o tipo).

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| ----------- | ---- | ------- | ----------- |
| HTTP público, sempre ligado | Mais simples | Abre escrita sem autenticação em todo ambiente, inclusive produção | Risco sem necessidade; o opt-in custa uma variável |
| `stdio` (processo local sem rota HTTP) | Não toca na regra de rota privada | Cliente e servidor na mesma máquina; processo próprio com `DATABASE_URL` | O usuário escolheu HTTP |
| Reusar a sessão em cookie | Sem exceção à regra | Clientes MCP não mantêm cookie de navegador; exigiria login pelo cliente | Não atende ao fluxo de um assistente |
| Token estático / OAuth 2.1 (o pacote suporta `auth`) | Resolve a exposição | É decisão de autenticação e fora do escopo pedido | Fica para a spec futura de autenticação do MCP |
| SDK `@modelcontextprotocol/server` direto, sem `@nestjs/mcp` | Menos uma dependência | Reescrever transporte, guards, filtros e descoberta de tools | O pacote first-party do Nest já cobre isso e roda os guards globais |
| Validar a entrada dentro da tool | Controle total da mensagem | Duplicaria o que o SDK já faz com o mesmo schema Zod | O SDK devolve `isError: true` com a mensagem do schema |

## Consequências

- **Positivas:** um assistente gerencia agentes com as mesmas regras da API; nenhuma regra nova; tudo desligado por padrão.
- **Negativas:**
  - Com a flag ligada, qualquer cliente que alcance a API cria, edita e lê agentes sem autenticar. Ligar **só em ambiente local ou de confiança**; nunca em ambiente exposto.
  - Agentes não registram autoria (já não registravam): criar ou editar pelo MCP não deixa rastro de quem fez.
  - Dependência nova em fase 1.0 (`@nestjs/mcp`).
  - A checagem de `Origin` do `AuthGuard` continua valendo (verificado: origem não permitida recebe `403`); o pacote tem a sua (`allowedOrigins`, padrão localhost) e `allowedHosts` (proteção contra DNS rebinding) está **desligado**, pois a spec deixa segurança de fora.
  - O prefixo "Input validation error: Invalid arguments for tool …" e "Unrecognized key" vêm do SDK e do Zod em inglês; as mensagens por campo seguem em pt-BR.
- **Código e operação:** módulo `apps/api/src/modules/mcp` (config no domínio, tools e mapeamento de erros na interface); `AgentsModule` exporta os três casos de uso e o catálogo de tools. A mensagem de tool desconhecida lista os ids válidos do catálogo, porque o cliente MCP não tem acesso ao `GET /tools`.
- **Evolução prevista:** spec futura de autenticação do MCP (token estático ou OAuth 2.1 pelo `auth` do pacote), `get_agent`/`delete_agent`, e talvez resposta enxuta no `list_agents`. Ao autenticar, `@Public()` sai e a exceção deste ADR deixa de existir.
