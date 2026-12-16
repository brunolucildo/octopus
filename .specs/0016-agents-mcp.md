# 0016 — MCP da plataforma: listar, criar e atualizar agentes

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída
- **Slug:** `agents-mcp`
- **Data:** 2026-12-16
- **Atualizado em:** 2026-12-16
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** spec `0001-agents-crud` (contrato do agente), `0004-agent-tools` (catálogo de tools), `0014-agent-security-hardening` (autenticação global), `.adrs/0013-autenticacao-sessao-cookie-allowlist.md`, `.docs/BUSINESS.md` §9, `.docs/ARCHITECTURE.md` §2.2.6; ADR 0018 (próximo número livre, a criar na implementação): "Servidor MCP da plataforma: exposição HTTP opt-in sem autenticação". Documentação do pacote: <https://docs.nestjs.com/mcp/overview.md>.

## 1. Escopo

### Dentro do escopo

- Um **servidor MCP** (Model Context Protocol) dentro de `apps/api`, no transporte **Streamable HTTP**, em `POST /mcp`, **sem estado entre requisições** (cada requisição é independente).
- **Três tools**, e somente elas:
  - `list_agents`: lista os agentes.
  - `create_agent`: cria um agente.
  - `update_agent`: atualiza parcialmente um agente existente, identificado por `id`.
- As tools **reaproveitam** os casos de uso e as regras já existentes (`ListAgentsUseCase`, `CreateAgentUseCase`, `UpdateAgentUseCase`) e os mesmos schemas Zod de entrada da API REST. Nenhuma regra de agente é reescrita para o MCP.
- Os mesmos campos do agente aceitos por `POST/PATCH /agents`: `name`, `description`, `instructions`, `model`, `temperature`, `executionMode`, `defaultPrompt`, `allowedTools`, `requiresApproval`, `guardrails`, `trigger`, `status`.
- **Interruptor de ambiente** `MCP_ENABLED` (padrão `false`): com ele desligado, o endpoint não existe.
- Erros de domínio (validação, nome duplicado, agente inexistente) devolvidos como **erro de tool** com mensagem acionável em pt-BR.
- Testes automatizados, atualização dos docs (`ARCHITECTURE.md`, `BUSINESS.md`, `.env.example`) e ADR.

### Fora do escopo

- **Autenticação, autorização, papéis, limite de taxa e qualquer outro controle de acesso ao MCP** (decisão do usuário nesta fase). O risco que isso cria está em §9. Uma spec futura, ainda sem número, deve tratar a autenticação do MCP.
- Consultar um agente por id e remover agente (`get_agent`, `delete_agent`): ficam para uma spec futura.
- Executar runs, aprovar ou rejeitar, memórias, base de conhecimento (RAG), cache, GitHub e catálogo de tools como tools MCP.
- Resources e prompts do MCP; transporte `stdio`; sessões com estado e pedidos de informação ao usuário (elicitation).
- Paginação, busca e filtros na listagem.
- Mudanças no app web (`apps/app`).
- Mudar o contrato, as regras ou os endpoints REST de `/agents`.

## 2. Contexto

Os agentes só podem ser gerenciados pela API REST (`/agents`) e pelo app web. Um cliente MCP, como o Claude ou outro agente, não consegue listá-los, criá-los nem editá-los. O objetivo é expor esse ciclo mínimo como tools MCP, para que um assistente configure agentes da plataforma conversando.

Estado atual relevante (verificado no código):

- `AgentsController` já delega a `CreateAgentUseCase`, `ListAgentsUseCase` e `UpdateAgentUseCase`. A validação de entrada está em `agent.schemas.ts` (Zod 4, `z.strictObject`) e as regras de negócio nos casos de uso (nome único, trigger válido, `defaultPrompt` obrigatório em cron, `allowedTools` contra o catálogo).
- O `AuthGuard` é `APP_GUARD` e **nega por padrão**: todo endpoint exige o cookie de sessão, exceto `@Public()` em `POST /auth/register`, `POST /auth/login` e `POST /webhooks/github`. O teste `test/auth-matrix.e2e-spec.ts` falha se uma rota nascer pública fora dessa lista fixa. Um cliente MCP não usa cookie de sessão.
- `BUSINESS.md` §9 diz: "Nenhuma rota é pública, exceto cadastro e login; rota nova nasce privada."
- `@nestjs/mcp` (pacote oficial do Nest) **não está instalado**. Segundo a documentação, ele serve Streamable HTTP em `/mcp`, aceita schemas Zod 4 como `inputSchema`, roda os guards globais do Nest nas chamadas e converte exceção em resultado com `isError: true`. Para exceções que não sejam `HttpException`, a mensagem seria genérica (`Internal server error`), então os erros de domínio precisam ser mapeados para mensagens úteis.

**Decisão do usuário (2026-12-16):** expor o MCP por **HTTP, sem autenticação nesta fase, atrás de um interruptor desligado por padrão**. Isso abre uma **exceção deliberada** às regras do item acima; ela é registrada aqui, no ADR e no `BUSINESS.md`.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador da plataforma que usa um cliente MCP (por exemplo, um assistente de IA) para gerenciar agentes. Não há papéis nem donos de agente no produto. |
| Decisão ou ação que muda | Em vez de abrir o app ou chamar `/agents` à mão, o operador pede ao assistente para listar, criar ou ajustar agentes, e a plataforma aplica as mesmas regras de sempre. |
| Resultado esperado       | Um cliente MCP conectado a `/mcp` descobre as 3 tools e consegue listar agentes, criar um agente válido e alterar campos de um agente existente, com os mesmos resultados que a API REST daria. |
| Métrica de sucesso       | Os três fluxos funcionam ponta a ponta contra um cliente MCP real e nos testes e2e; nenhuma regra de validação diverge da API REST; com `MCP_ENABLED` ausente ou `false`, `POST /mcp` responde `404`; `lint`, `check-types`, `build` e testes passam. |

## 4. Requisitos

| ID  | Requisito | Prioridade (Must/Should/Could/Won't) | Critério de aceite |
| --- | --------- | ------------------------------------ | ------------------ |
| R1  | **Interruptor.** `MCP_ENABLED` aceita `true` ou `false`; ausente = `false`. Valor inválido impede a API de subir, nomeando a variável (como as demais variáveis de ambiente do projeto). O valor é lido uma vez, na subida: mudá-lo exige reiniciar a API. | Must | Given `MCP_ENABLED` ausente ou `false`, When `POST /mcp` é chamado, Then responde `404` e nenhuma tool existe. Given `MCP_ENABLED=talvez`, When a API sobe, Then falha com mensagem que cita `MCP_ENABLED`. |
| R2  | **Endpoint.** Com `MCP_ENABLED=true`, `POST /mcp` fala MCP por Streamable HTTP, sem estado: aceita `initialize`, `tools/list` e `tools/call` sem sessão prévia e sem exigir o cookie de sessão. | Must | Given `MCP_ENABLED=true`, When um cliente MCP envia `initialize` e depois `tools/list` sem cookie, Then recebe respostas válidas e nenhuma exige sessão. |
| R3  | **Catálogo fechado de tools.** `tools/list` devolve exatamente `list_agents`, `create_agent` e `update_agent`, cada uma com título, descrição em pt-BR, `inputSchema` e `annotations` (`readOnlyHint: true` em `list_agents`; `readOnlyHint: false` em `create_agent` e `update_agent`). | Must | Given o servidor ligado, When `tools/list` é chamado, Then a resposta tem 3 tools com esses nomes, cada uma com `description` e `inputSchema`, `list_agents` com `readOnlyHint: true` e as outras duas com `readOnlyHint: false`. |
| R4  | **Listar.** `list_agents` não recebe argumentos e devolve todos os agentes com o **mesmo contrato de recurso** do `GET /agents`. Sem agentes, devolve lista vazia (não é erro). | Must | Given 2 agentes cadastrados, When `tools/call list_agents`, Then o resultado contém 2 agentes com os campos do recurso (`id`, `name`, `description`, `instructions`, `model`, `temperature`, `executionMode`, `defaultPrompt`, `allowedTools`, `requiresApproval`, `guardrails`, `trigger`, `status`, `createdAt`, `updatedAt`). Given nenhum agente, Then a lista é vazia e `isError` é falso. |
| R5  | **Criar.** `create_agent` recebe os campos de `POST /agents` (`name` e `instructions` obrigatórios) e devolve o agente criado, com os mesmos padrões da API (`status=active`, `model=gpt-4.1-mini`, `temperature=1`, `executionMode=loop`, `allowedTools=[]`, `requiresApproval=false`, `guardrails={judge:false,pii:'flag'}`, `trigger=null`). | Must | Given `{ name: "Triagem", instructions: "..." }`, When `tools/call create_agent`, Then o resultado traz o agente com `id` UUID gerado pelo servidor, esses padrões e `createdAt`/`updatedAt`, e `GET /agents/:id` (com sessão) o encontra. |
| R6  | **Atualizar.** `update_agent` recebe `id` (UUID) e **ao menos um** campo atualizável; só os campos enviados mudam; `null` limpa `description`, `defaultPrompt` e `trigger`; `updatedAt` muda; `id` e `createdAt` não mudam. | Must | Given um agente existente, When `tools/call update_agent` com `{ id, status: "inactive" }`, Then o resultado traz o agente com `status=inactive` e os demais campos intactos. Given `{ id, trigger: null }` em agente com trigger, Then `trigger` volta `null`. Given só `{ id }`, Then é erro de tool pedindo ao menos um campo. |
| R7  | **Paridade de regras com a API REST.** O MCP aplica as mesmas validações e regras, sem cópia: tamanhos e normalização (trim), temperatura de 0.1 a 2.0 em passos de 0.1, nome único (também sob concorrência: a restrição única do banco já vira conflito no repositório), trigger válido (webhook, cron de 5 campos, agent sem ciclo, github), `defaultPrompt` obrigatório com cron, `allowedTools` só com ids do catálogo, segredo recusado em `description`, `instructions` e `defaultPrompt`, campos desconhecidos recusados. | Must | Given `create_agent` com nome já existente, Then erro de tool com a mensagem de conflito da API. Given `temperature: 0.15`, trigger cron sem `defaultPrompt`, tool fora do catálogo, texto com chave de API ou campo desconhecido, Then erro de tool e **nada é gravado**. Given uma regra alterada em `agent.schemas.ts` ou nos casos de uso, Then o MCP reflete a mudança sem outra alteração. |
| R8  | **Erros acionáveis.** Falha de validação, nome duplicado e agente inexistente voltam como resultado com `isError: true` e mensagem em pt-BR que diz o que corrigir (campo e motivo): validação lista cada item de `details` (ex.: `allowedTools: Tool desconhecida: "x".`); nome duplicado usa `Já existe um agente com o nome "<nome>".`; agente inexistente usa `Agente não encontrado: <id>`. Erro inesperado volta com mensagem genérica em pt-BR, sem stack trace, SQL ou segredo, e é registrado no log do servidor. | Must | Given `update_agent` com `id` UUID inexistente, Then `isError: true` e a mensagem `Agente não encontrado: <id>`. Given falha simulada do banco, Then mensagem genérica sem detalhes internos e erro registrado no log. |
| R9  | **Mesmo formato de recurso que o REST.** Datas em ISO 8601 e os mesmos nomes de campo do `GET /agents`; o resultado traz o dado estruturado e uma versão em texto para clientes que só leem texto. | Must | Given qualquer tool que devolve agente, When o resultado é comparado ao da resposta REST do mesmo agente, Then os campos e valores são iguais. |
| R10 | **Sem efeitos colaterais além do CRUD.** As tools não executam runs, não chamam o modelo, não disparam triggers e não fazem chamada externa. | Must | Given `create_agent` com trigger `webhook` ou `github`, When a tool termina, Then nenhuma chamada HTTP externa ocorreu e nenhum run foi criado. |
| R11 | **Exceção à autenticação registrada e contida.** Com `MCP_ENABLED=true`, as rotas HTTP do endpoint `/mcp` (os verbos que o pacote registrar; no mínimo `POST /mcp`) são as **únicas** rotas públicas além das três atuais; o teste de matriz de autenticação cobre os dois estados (desligado: lista atual intacta; ligado: lista atual + exatamente essas rotas de `/mcp`) e falha se o endpoint existir fora da lista ou se outra rota nascer pública. Ao subir com o MCP ligado, a API registra um aviso de que o endpoint está **sem autenticação**. | Must | Given `MCP_ENABLED` ausente, When o teste de matriz roda, Then as rotas públicas são exatamente `POST /auth/login`, `POST /auth/register` e `POST /webhooks/github`. Given `MCP_ENABLED=true`, Then são essas três mais as rotas de `/mcp` declaradas na lista do teste, e `POST /mcp` responde sem cookie. Given a subida com a flag ligada, Then há um log de aviso sem dados sensíveis. |
| R12 | **Privacidade nos logs.** O log de cada chamada registra só tool, resultado (`ok` ou código do erro), `agentId` quando houver e duração. Nunca registra `instructions`, `description`, `defaultPrompt` nem o corpo da requisição. | Must | Given uma chamada de `create_agent` com texto no `instructions`, When o log é inspecionado em teste, Then não contém esse texto. |
| R13 | **Documentação e decisão.** ADR da exposição HTTP opt-in sem autenticação e da adoção do pacote MCP; `ARCHITECTURE.md` (estado atual e tabela de variáveis), `BUSINESS.md` §9 (exceção) e `apps/api/.env.example` atualizados na mesma mudança. | Must | Given o PR da implementação, Then os quatro arquivos citados têm a mudança e o ADR descreve a exceção, o risco e a evolução prevista (autenticação do MCP). |
| R14 | **Descrições úteis às IAs.** A descrição de cada tool e de seus campos (via schema) explica o uso em pt-BR: por exemplo, que `allowedTools` recebe ids do catálogo, que `trigger` é exclusivo e que `update_agent` é parcial. | Should | Given `tools/list`, When as descrições são lidas, Then cada tool diz o que faz e o que devolve, e os campos não óbvios têm descrição. |
| R15 | **Cobertura de teste.** Testes unitários do mapeamento de erros e e2e por JSON-RPC sobre HTTP (sem rede externa), com repositórios e catálogo falsos como nos e2e existentes. | Must | Given `bun run --filter=api test` e `bun run --filter=api test:e2e`, Then passam e cobrem R1 a R12. |

## 5. Fluxos e estados

- **Caminho feliz:**
  1. O operador liga `MCP_ENABLED=true` e reinicia a API (que registra o aviso de endpoint sem autenticação).
  2. O cliente MCP conecta em `POST /mcp`, executa `initialize` e `tools/list` e recebe as 3 tools.
  3. `list_agents` devolve os agentes; `create_agent` devolve o agente criado; `update_agent` devolve o agente atualizado.
- **Vazio:** `list_agents` sem agentes devolve lista vazia, sem erro.
- **Carregando:** não se aplica a interface. Cada chamada é síncrona e responde quando o caso de uso termina.
- **Erro:**
  - Desligado: `POST /mcp` responde `404`.
  - Validação, nome duplicado e agente inexistente: resultado com `isError: true` e mensagem pt-BR.
  - Chamada MCP malformada ou tool desconhecida: erro de protocolo do próprio MCP.
  - Falha do banco ou erro inesperado: mensagem genérica, detalhe só no log.
  - Corpo acima do limite da aplicação (2 MiB) ou `Origin` não permitido em escrita: a resposta HTTP do guard e do parser, como nas demais rotas.
- **Sucesso parcial:** não se aplica; cada tool é uma operação atômica de um agente.
- **Cancelamento/retry:** sem estado e sem fila. Repetir `create_agent` com o mesmo nome falha com o erro de conflito, então não duplica. Repetir `update_agent` com os mesmos campos é seguro. Repetir `list_agents` é seguro.

## 6. Acceptance Criteria

- [ ] Given `MCP_ENABLED` ausente ou `false`, When `POST /mcp`, Then `404`.
- [ ] Given `MCP_ENABLED` com valor inválido, When a API sobe, Then falha citando a variável.
- [ ] Given `MCP_ENABLED=true` e nenhum cookie, When `initialize` e `tools/list`, Then 3 tools (`list_agents`, `create_agent`, `update_agent`) com descrição e schema.
- [ ] Given agentes cadastrados, When `list_agents`, Then todos voltam com o contrato do recurso; sem agentes, lista vazia sem erro.
- [ ] Given `{ name, instructions }`, When `create_agent`, Then o agente é criado com os padrões da API e passa a existir para `GET /agents` (com sessão).
- [ ] Given `create_agent` com nome duplicado, `temperature` fora do passo, cron sem `defaultPrompt`, tool fora do catálogo, segredo em texto ou campo desconhecido, Then `isError: true`, mensagem pt-BR com o motivo e nada gravado.
- [ ] Given `{ id, ...campos }`, When `update_agent`, Then só os campos enviados mudam, `updatedAt` avança e `id`/`createdAt` ficam iguais; `null` limpa `description`, `defaultPrompt` e `trigger`.
- [ ] Given `update_agent` só com `id`, Then `isError: true` pedindo ao menos um campo; com `id` inexistente, `isError: true` "não encontrado"; com `id` que não é UUID, `isError: true`.
- [ ] Given falha inesperada do repositório, Then mensagem genérica sem stack, SQL ou segredo, e erro no log.
- [ ] Given qualquer chamada, Then o log não contém `instructions`, `description`, `defaultPrompt` nem o corpo da requisição.
- [ ] Given `create_agent` com trigger `webhook`, `cron` ou `github`, Then nenhuma chamada externa, nenhum run e nenhum agendamento ocorrem.
- [ ] Given o teste de matriz de autenticação, Then com a flag desligada a lista pública é a de hoje e com a flag ligada acrescenta apenas as rotas de `/mcp` declaradas (no mínimo `POST /mcp`).
- [ ] Given a API subindo com `MCP_ENABLED=true`, Then há um log de aviso de endpoint sem autenticação.
- [ ] Given o PR de implementação, Then ADR, `ARCHITECTURE.md`, `BUSINESS.md` §9 e `apps/api/.env.example` estão atualizados.
- [ ] Given os endpoints REST `/agents`, Then seu comportamento e seus testes existentes seguem inalterados.

## 7. O que fazer

1. Registrar o ADR 0018 (decisão: MCP por Streamable HTTP sem estado; exposição opt-in sem autenticação; escolha e versão do pacote MCP; evolução prevista para autenticação).
2. Adicionar a dependência do servidor MCP à `apps/api` (a escolha preferida é `@nestjs/mcp`, com Zod 4, que o projeto já usa), justificando alternativa e custo no ADR, conforme `RULES.md` §7.
3. Criar o módulo MCP em camadas, sem acoplar o domínio ao pacote MCP: as tools ficam na camada de interface e chamam os casos de uso de `agents` por injeção. Os schemas de entrada são os de `agent.schemas.ts`, exportados para reuso.
4. Ler `MCP_ENABLED` no boot (valor inválido impede a subida) e registrar o módulo e o endpoint só quando ligado.
5. Declarar as três tools com título, descrição em pt-BR, `inputSchema` e `annotations`.
6. Mapear erros de domínio (`AgentValidationError`, `AgentNameConflictError`, `AgentNotFoundError`) para erro de tool com mensagem acionável; mapear o resto para mensagem genérica e registrar no log.
7. Marcar o endpoint como público (exceção documentada) e garantir que a checagem de `Origin` do guard continue valendo.
8. Registrar o aviso de endpoint sem autenticação na subida com a flag ligada e o log estruturado por chamada (tool, resultado, `agentId`, duração).
9. Escrever testes unitários e e2e (R15) e estender o teste de matriz de autenticação para os dois estados da flag.
10. Atualizar `ARCHITECTURE.md` (estado atual e variáveis), `BUSINESS.md` §9, `apps/api/.env.example`, e `AGENTS.md`/`DEVELOPMENT.md` se o contrato ou os comandos mudarem.

## 8. O que não fazer

- Não implementar autenticação, autorização, limite de taxa nem restrição de rede para o MCP nesta spec; também não "improvisar" um segredo compartilhado.
- Não ligar o MCP por padrão e não registrar o endpoint com a flag desligada.
- Não duplicar regra de agente (schemas, normalização, unicidade, trigger) dentro das tools; chamar os casos de uso existentes.
- Não adicionar tools além das três, nem resources ou prompts.
- Não alterar o contrato, as regras ou os testes existentes de `/agents`.
- Não colocar regra de negócio na camada de interface do MCP; ela só valida, chama o caso de uso e mapeia saída e erro.
- Não logar `instructions`, `description`, `defaultPrompt`, corpo da requisição nem segredos; não devolver stack trace ou SQL.
- Não editar artefatos gerados (`dist/`, `.turbo/`, `coverage/`, `node_modules/`, `tsconfig.build.tsbuildinfo`) nem o lockfile à mão.
- Não usar `any` nem desabilitar lint ou tipos sem justificativa.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Risco       | **Endpoint que altera agentes sem autenticação.** Quem alcançar `POST /mcp` pode criar ou editar agentes: liberar tools sensíveis como `run_command` em `allowedTools`, trocar `instructions` (por exemplo, dos agentes de revisão do GitHub), ligar o trigger `github` ou desligar `requiresApproval`. Fere `BUSINESS.md` §9 ("nenhuma rota é pública"). | Decisão consciente do usuário, **só nesta fase**: padrão desligado (`MCP_ENABLED=false`), aviso no log ao ligar, exceção registrada em ADR e `BUSINESS.md`, teste de matriz para os dois estados. Operação: ligar apenas em ambiente local ou rede de confiança, nunca em ambiente exposto. A autenticação do MCP é a próxima spec. |
| Risco       | **Leitura sem autenticação.** `list_agents` entrega a quem alcançar o endpoint todas as `instructions`, `description`, `defaultPrompt` e endpoints de webhook configurados. | Mesma mitigação da linha anterior. O dano é limitado porque esses textos não podem conter segredo (spec 0014), mas continuam sendo propriedade intelectual e configuração interna. |
| Risco       | O pacote MCP valida o `inputSchema` **antes** de chamar a tool; essa falha pode voltar como erro de protocolo (JSON-RPC) em vez de `isError: true`, quebrando o critério de R7 e R8. | Confirmar o comportamento em teste na implementação; se for erro de protocolo, validar dentro da tool com o mesmo schema para manter `isError` e a mensagem em pt-BR. Registrar no ADR. **Verificado na implementação:** o pacote devolve `isError: true` com a mensagem por campo (prefixo do SDK em inglês); não foi preciso validar dentro da tool. |
| Risco       | O pacote pode registrar mais de um verbo em `/mcp` (por exemplo `GET`/`DELETE`) ou montar o endpoint fora do guard global. | R11 e o teste de matriz declaram as rotas reais; o que escapar do guard (inclusive a checagem de `Origin`) é registrado no ADR como risco adicional. |
| Risco       | A exceção enfraquece a garantia "rota nova nasce privada". | O teste de matriz continua falhando para qualquer outra rota pública; só `POST /mcp` é acrescentada, e só com a flag ligada. |
| Risco       | `list_agents` devolve `instructions` completas (até 20 000 caracteres por agente) e pode gerar respostas grandes para o cliente. | Igual ao `GET /agents` nesta fase; resposta enxuta ou paginada fica como pergunta aberta (§11), sem bloquear. |
| Risco       | Mensagens de erro do pacote MCP para exceções comuns são genéricas, escondendo o motivo ao cliente. | R8 exige mapeamento explícito dos erros de domínio e teste para cada caso. |
| Risco       | Divergência futura entre REST e MCP se as regras forem copiadas. | R7 e a seção "O que não fazer": mesmos schemas e casos de uso; teste de paridade nos casos de erro. |
| Dependência | `@nestjs/mcp` e `@modelcontextprotocol/server` (e Zod 4.2+, já presente via `zod ^4.6.7`), ainda não instalados; a documentação lida não informa a versão do pacote. | Confirmar a versão e a compatibilidade com Nest 12 e ESM na implementação e registrar no ADR; alternativa: SDK MCP oficial direto, com mais código próprio. |
| Dependência | Nenhuma migration nem infraestrutura nova: usa o Postgres e os repositórios existentes. | Não se aplica. |
| Dependência | Cliente MCP com suporte a Streamable HTTP para a verificação manual. | Qualquer cliente compatível (por exemplo, o MCP Inspector, ferramenta externa e opcional). Os testes e2e usam JSON-RPC direto, sem cliente. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun run --filter=api test` (unitários)
  - `bun run --filter=api test:e2e` (inclui o teste de matriz nos dois estados da flag e o e2e do MCP)
  - `bun run lint`
  - `bun run check-types`
  - `bun run build`
  - Verificação manual: subir a API com `MCP_ENABLED=true` (e Postgres), conectar um cliente MCP em `http://localhost:3002/mcp`, listar as tools e executar `list_agents`, `create_agent` e `update_agent`; conferir o resultado no app web ou em `GET /agents` com sessão.
- **Evidência esperada:**
  - Testes verdes cobrindo R1 a R12, incluindo erros, paridade com a API e ausência de conteúdo nos logs.
  - Saída do teste de matriz mostrando a lista pública esperada em cada estado da flag.
  - Log de aviso na subida com a flag ligada.
- **Comportamento observável:**
  - Com a flag desligada, `POST /mcp` dá `404`.
  - Com ela ligada, um cliente MCP vê exatamente 3 tools e as usa sem login.
  - Um agente criado por `create_agent` aparece no app; um agente editado por `update_agent` reflete a mudança.
  - Entradas inválidas voltam como erro de tool legível, sem gravar nada.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Decisão: MCP por **HTTP, sem autenticação, atrás de `MCP_ENABLED` (padrão `false`)**, em vez de `stdio`. Registra exceção a `BUSINESS.md` §9 e ao teste de matriz. | Define o desenho de exposição e a exceção às regras de segurança. | Não (decidido pelo usuário em 2026-12-16) | Usuário/produto |
| Pergunta: como e quando autenticar o MCP (token estático, OAuth 2.1 que o pacote suporta, reuso da sessão)? | Define a spec futura de autenticação; até lá o endpoint segue o risco da §9. | Não | Produto/engenharia |
| Premissa: caminho do endpoint `/mcp`, no mesmo servidor e porta da API (3002), sem prefixo global. | Define o contrato de conexão do cliente. | Não | Engenharia |
| Premissa: sem estado entre requisições (cada chamada independente). | Permite várias instâncias; descarta recursos que exigem sessão, como pedidos de informação ao usuário. | Não | Engenharia |
| Premissa: dependência `@nestjs/mcp` (oficial do Nest), a confirmar na implementação (versão, Nest 12, ESM). | Afeta pacotes e o ADR. | Não | Engenharia |
| Premissa: `list_agents` devolve o recurso completo do agente, como o `GET /agents`, sem paginação nem filtro. | Pode gerar respostas grandes; resposta enxuta (sem `instructions`) ou paginada seria evolução. | Não | Produto/engenharia |
| Premissa: o resultado das tools traz o dado estruturado (listas dentro de um objeto, ex.: `{ agents: [...] }`) mais uma versão em texto; o nome exato do campo é detalhe de implementação, desde que fixo e testado. | Contrato com o cliente MCP. | Não | Engenharia |
| Premissa: `update_agent` recebe `id` no corpo da tool junto com os campos (semântica do `PATCH`: parcial, `null` limpa os campos anuláveis). | Define a forma de chamada pelo cliente. | Não | Engenharia |
| Premissa: a checagem de `Origin` do `AuthGuard` global segue valendo para o `POST /mcp`: clientes sem `Origin` (típico de clientes MCP fora do navegador) passam; páginas de origem não permitida recebem `403`. | Mantém alguma proteção contra uso a partir de páginas web. **Verificado na implementação:** o endpoint do pacote é um controller `@All()` e passa pelo guard global; origem não permitida recebe `403` (e2e) e a verificação está registrada no ADR 0018. | Não | Engenharia |
| Premissa: agentes não têm dono nem registram quem os criou; criar ou editar pelo MCP não grava autoria. | Auditoria fraca nesta fase (consequência da ausência de autenticação). | Não | Produto |
| Premissa: mensagens e descrições das tools em pt-BR, como o restante do produto. | Idioma do contrato. | Não | Produto |
| Pergunta: como o cliente MCP descobre os ids válidos de `allowedTools`? Hoje só o erro cita o id inválido, e o catálogo está em `GET /tools` (exige sessão). **Default proposto:** a descrição de `create_agent` e `update_agent` lista os ids do catálogo vigente na subida; uma tool de catálogo ficaria para spec futura (fora das "três tools"). **Resolvido na implementação de outra forma:** a descrição da tool é estática (decorator avaliado antes da injeção de dependências), então a mensagem de erro de tool desconhecida lista os ids válidos do catálogo (e a descrição do campo `allowedTools` avisa disso). | Sem isso, o assistente acerta `allowedTools` por tentativa e erro. | Não | Produto/engenharia |
| Premissa: se o pacote devolver erro de protocolo para entrada inválida, a tool valida com o mesmo schema para manter `isError: true` e a mensagem em pt-BR (R7, R8). | Preserva o contrato de erro independentemente do pacote. | Não | Engenharia |
| Premissa: o requisito é atender `POST /mcp`; qualquer outro verbo registrado pelo pacote em `/mcp` segue a resposta padrão dele e entra na lista pública da matriz (R11). | Evita rota pública fora da lista. | Não | Engenharia |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-16 | Spec criada a partir do pedido (MCP com listar, criar e atualizar agentes, sem foco em segurança/autenticação) e da escolha "HTTP com flag". | Primeiro corte do MCP da plataforma; a autenticação do MCP fica para spec futura. |
| 2026-12-16 | Refinamento: R1 (lido no boot), R3 (`readOnlyHint` explícito), R7 (nome único sob concorrência), R8 (mensagens exatas conferidas em `errors.ts` e `normalize-allowed-tools.ts`), R11 (rotas de `/mcp` em vez de só `POST /mcp`; checagem de `Origin` saiu do requisito e ficou como premissa a verificar); riscos novos (leitura sem autenticação, validação do pacote antes da tool, verbos e guard do endpoint); 3 premissas/perguntas novas; ADR numerado 0018. | Auditoria contra o código: a matriz de autenticação descobre rotas por controllers e o pacote pode registrar mais de um verbo; a checagem de `Origin` era uma suposição não verificada; a validação do pacote podia quebrar o contrato de erro. |
| 2026-12-16 | Implementação entregue (módulo `mcp`, 3 tools, `MCP_ENABLED`, testes unitários e e2e, ADR 0018 e docs). Dois desvios menores: ids válidos de `allowedTools` vão na mensagem de erro, não na descrição da tool; o endpoint do pacote é um `@All()` (a matriz lista `ALL /mcp`). | Execução da spec com `implement-me`. |
