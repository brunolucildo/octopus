# Desenvolvimento

> **Público:** qualquer pessoa ou agente que altere código.
> Aplique estas regras em toda mudança. Elas complementam `ARCHITECTURE.md` (estrutura) e `QA.md` (validação).

## 1. Princípios

| Princípio              | Como aplicar                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| **KISS**               | A solução mais simples que atende ao requisito. Sem abstração preventiva.                                 |
| **DRY**                | Não duplique **conhecimento**: regra de negócio, validação, contrato e configuração vivem em um só lugar. |
| **WET (com critério)** | Duas ocorrências concretas podem ficar separadas até o conceito ficar claro. Abstração errada custa mais. |
| **SOLID**              | Responsabilidades pequenas, dependência de interfaces (ports), sem acoplamento a detalhes.                |
| **Clean Code**         | Nomes que revelam intenção, funções curtas, sem comentários óbvios, sem código morto.                     |

## 2. Arquitetura de código

### 2.1 Backend (`apps/api`)

Organizar por domínio em fatias verticais (ver `ARCHITECTURE.md` §4.2):

| Camada           | Contém                                                  | Não contém                |
| ---------------- | ------------------------------------------------------- | ------------------------- |
| `domain`         | Entidades, value objects, regras, ports, erros tipados  | Framework, HTTP, SQL, SDK |
| `application`    | Casos de uso, orquestração                              | Detalhes de banco ou HTTP |
| `infrastructure` | Repositórios, clients, adapters, SDKs                   | Regra de negócio          |
| `interface`      | Controllers/handlers, DTOs, presenters, mapeamento HTTP | Acesso direto a recurso   |

Dependências apontam para dentro: `interface -> application -> domain`; `infrastructure` implementa ports.

Regras práticas:
- Controller/handler fino: recebe DTO, chama **um** caso de uso, devolve resposta.
- Valide entrada na fronteira (DTO/schema) antes do caso de uso.
- Erro de domínio é mapeado para HTTP na interface; não vaze stack trace.
- Toda integração externa tem timeout, erro tipado e comportamento de falha definido.

### 2.2 Frontend (`apps/app`)

- `routes/` (ou páginas) compõem; não concentram regra de negócio.
- `features/<dominio>/` contém componentes, hooks e chamadas da feature.
- `lib/` contém client HTTP/config/utilitários compartilhados.
- TanStack Query para dados remotos; não use `useEffect` para busca inicial.
- Nenhum segredo/credencial em código cliente; só `VITE_*` entra no bundle (e é público).
- O cliente não fala com banco/serviço interno diretamente: tudo passa pela API.
- Toda chamada HTTP passa por `lib/api-client.ts` (base URL, JSON, `ApiError`, falha de rede); a resposta é validada com Zod.
- Alias `@/` aponta para `src/`. Componentes shadcn importam `cn` de `@/lib/utils`.
- Formulários: validar no cliente só o que a API também valida e sempre mostrar o erro devolvido por ela; edição envia só os campos alterados.
- Radix: `Sheet`/`AlertDialog` controlados sem `Trigger` perdem o foco ao fechar; devolva o foco com `onCloseAutoFocus` (ver `agents-page.tsx`).

## 3. TypeScript

- `strict` ligado. Não relaxe.
- Proibido `any`. Use `unknown` e estreite o tipo.
- Prefira uniões discriminadas a flags booleanas ambíguas.
- Use `import type` para tipos.
- Evite `as` e `!`; quando inevitável, comente a invariante.
- Valide dados externos na fronteira (HTTP, env, arquivo, resposta de provedor).
- Tipos de domínio não importam tipos de framework.

## 4. API (Nest.js)

- Siga as convenções do NestJS 12 do projeto (`apps/api/AGENTS.md`).
- ESM: imports relativos terminam em `.js`; use `import.meta.dirname` (não `__dirname`).
- Prefira os pacotes first-party do Nest quando o problema se encaixar (config, validation, swagger, etc.), antes de adicionar lib paralela.
- Validação pode usar Standard Schema (`@Body({ schema })`) conforme a doc do Nest 12.
- Não use `console.log` em código de produto; use logger estruturado.
- **Toda rota é privada por padrão** (spec 0014): o `AuthGuard` global nega sem sessão. Para abrir uma rota é preciso `@Public()` **e** entrada na lista do `test/auth-matrix.e2e-spec.ts`, que falha se uma rota nova nascer pública. As únicas rotas públicas por sessão são `POST /auth/register`, `POST /auth/login` e `POST /webhooks/github`. `/mcp` **não** é público: com `MCP_ENABLED=true` o guard exige `Authorization: Bearer <chave de API>` (spec 0017, ADR 0019), coberto por `test/mcp-auth-matrix.e2e-spec.ts`; com a flag desligada o endpoint não existe e a matriz padrão continua valendo. O descobridor de rotas é `test/support/routes.ts`. Dentro de um handler, o usuário vem de `@CurrentUser()` — ele é a sessão na REST e a conta dona da chave no MCP. Chave de API não autentica a REST; sessão não autentica o MCP.
- Limites de tokens, tempo e concorrência vivem em `RunLimits` (`domain/run-limits.ts`), lidos do ambiente no boot; valor inválido impede a API de subir. Não espalhe constantes de limite: injete `RUN_LIMITS`.
- Detectores de guardrail são funções puras em `domain/guardrails/` (sem Nest, sem rede); a orquestração (juiz, eventos, logs) fica em `application/guardrail-service.ts`. Evento de guardrail e log **nunca** carregam o conteúdo barrado. Ao adicionar um padrão de injeção ou de segredo, acrescente o caso ao corpus de `apps/api/evals/corpora/` (e um benigno parecido).
- **Timeouts de proxy** (R24): o servidor fixa `requestTimeout = RUN_TIMEOUT_MS + 60 s` e `headersTimeout = 30 s` em `server-timeouts.ts`. Qualquer proxy/balanceador na frente da API precisa de timeout de leitura maior que isso; ao mudar `RUN_TIMEOUT_MS`, revise o do proxy.

## 5. Dados (quando houver banco)

- Migrations versionadas; schema não é alterado "na mão" em produção.
- SQL parametrizado; nunca concatenar valor em query.
- Acesso a dados em `infrastructure`, atrás de port.
- Não logue segredo, token, chave de provedor ou conteúdo sensível.
- Defina retenção para execuções/logs de agente.

### 5.1 Agente pessoal: provisionar o role do banco (spec 0022)

A migration `…_personal-ai-role` cria o schema `personal_ai` e o role `personal_ai_agent` **sem `LOGIN`** (nenhum segredo no repositório); o usuário de migration precisa poder `CREATE SCHEMA`/`CREATE ROLE`. Em **dev**: `bun run --filter=api db:migrate` e, em `apps/api`, `bun run scripts/provision-personal-ai-role.ts --write-env` (define senha/`LOGIN` e acrescenta `PERSONAL_AI_DATABASE_URL` ao `.env`). Em **produção**: a infra roda `ALTER ROLE personal_ai_agent LOGIN PASSWORD '<segredo do cofre>'` e injeta `PERSONAL_AI_DATABASE_URL`. Sem a variável, só as ferramentas de banco do agente ficam desligadas. O role não tem grant em nenhuma tabela da plataforma; para liberar leitura de uma, use `PERSONAL_AI_READABLE_TABLES` (e o `GRANT SELECT` correspondente, por migration revisada). O e2e `test/personal-ai-db.e2e-spec.ts` valida as permissões num banco descartável (pulado sem Postgres).

## 6. Erros, logs e observabilidade

- Logs estruturados com operação, identificadores seguros, duração e resultado.
- Não logue segredos, tokens, chaves, headers de autorização ou payload sensível.
- Falha em execução/verificação de agente não deve derrubar o processo inteiro sem tratamento; registre e retorne erro claro.
- Erros para o cliente: mensagem útil, código estável, sem stack trace.

## 7. Acessibilidade e responsividade (UI)

- WCAG 2.2 AA como piso.
- Todo componente interativo funciona por teclado e tem foco visível.
- Inputs com label; erros em texto; imagens com `alt`.
- Layout validado em 375px, 768px e 1280px.
- Respeitar `prefers-reduced-motion`.

## 8. Testes

Abordagem orientada a comportamento (TDD quando fizer sentido): escreva/ajuste o teste junto da mudança.

| Nível      | Ferramenta         | Onde vive (convencão)                 |
| ---------- | ------------------ | ------------------------------------- |
| Unitário   | Vitest             | `apps/*/src/**/*.spec.ts(x)`          |
| Componente/página | Vitest + Testing Library + jsdom | `apps/app/src/**/*.spec.tsx` |
| Integração | Vitest + Supertest | `apps/api/test/*.int-spec.ts` (a definir) |
| E2E        | Vitest/Playwright  | `apps/api/test/*.e2e-spec.ts`, `e2e/` (a definir) |

Regras:
- Teste comportamento observável, não detalhe interno.
- Nomes descrevem cenário e resultado.
- Não depender de rede externa, dado real ou ordem de execução.
- Bug corrigido ganha teste de regressão.
- Não invente comando de teste: use os scripts reais do `package.json`.
- Migrations com valor novo de enum (spec 0013, ADR 0012): `ALTER TYPE … ADD VALUE` não pode ser usado na mesma transação em que o valor nasce (nem num `CHECK`), e o `drizzle-kit migrate` roda todas as pendentes numa transação só: num `CHECK`, compare `coluna::text = 'valor'` em vez do literal do enum. Teste migration contra uma **cópia do banco existente** (`pg_dump`), não só contra um banco vazio nem arquivo a arquivo no `psql`. `CHECK` sobre coluna anulável precisa de `is not null` explícito: `NULL = 'x'` é `NULL` e o Postgres aceita. Confira migration nova num banco descartável (`create database …`), nunca no de desenvolvimento.
- Testes de segurança e limites (spec 0014): detectores com tabelas de casos sintéticos; limites com relógio injetado (`RUN_CLOCK`) e modelo falso, sem rede; o helper `apps/api/test/support/agents-fixtures.ts` monta `GuardrailService`, `RunLimiter` e `RunLimits` para os testes que constroem `AgentLoop`/`RunExecutor` à mão. Os e2e de outros módulos usam `withTestAuth(...)` (`test/support/auth.ts`), que troca só a resolução da sessão: o guard continua ativo. Segredo, CPF e chave nos testes são valores **inventados**.
- Runs em memória (spec 0013): estado que o processo perde ao reiniciar (loop pausado) precisa de reconciliação na subida e de teste com `vi.useFakeTimers()` para prazos; mock de modelo em teste de dois runs decide pelo histórico, não por fila global.

## 9. Dependências

- Instale no workspace consumidor, não na raiz, salvo ferramenta global do monorepo.
- Justifique dependência nova (problema, alternativa, custo).
- Prefira o que já existe no stack.
- Não atualize versões fora do escopo.
- Dependências da base de conhecimento (spec 0011, ADR 0008), em `apps/api`: `unpdf` (PDF), `mammoth` (`.docx`) e `word-extractor` (`.doc`; declaração de tipos em `src/types/word-extractor.d.ts`). Pinecone e OpenAI são acessados por `fetch`, sem SDK.
- Dependência do cache (spec 0012, ADR 0011), em `apps/api`: `ioredis` (cliente do L1 Redis, atrás da interface `RedisClientLike`).
- Dependências do servidor MCP (spec 0016, ADR 0018; autenticado na spec 0017, ADR 0019), em `apps/api`: `@nestjs/mcp` (pacote oficial do Nest: endpoint Streamable HTTP, descoberta de `@Tool()` e guards) e `@modelcontextprotocol/server` (peer, SDK do protocolo). O peer `@modelcontextprotocol/client` só serve ao helper `@nestjs/mcp/testing` e **não** foi instalado: os e2e falam JSON-RPC por supertest.
- Chat (spec 0019, ADR 0020), em `apps/api`: `ai` 7 e `@ai-sdk/openai` 4 — só o `AiSdkReasoningModel` (adaptador do mesmo `ReasoningModel`, injetado nos runs do chat por `RunExecutor.start(..., { model })`). Não crie outro caminho de geração fora do loop. O Jev (TypeSafe) é acessado por `fetch`, sem SDK. Testes do adaptador usam `MockLanguageModelV4` de `ai/test`; e2e do chat trocam `AGENT_ROUTER` e `STREAMING_REASONING_MODEL`.
- Telemetria e cena 3D (spec 0018, ADR 0022): em `apps/api`, `@nestjs/websockets` + `@nestjs/platform-ws` (gateway `TelemetryGateway`, `WsAdapter` em `configureApp`) e `ws` (+ `@types/ws`, também usado como cliente nos e2e); em `apps/app`, `three` (+ `@types/three`), importado só por `features/visualization/scene-controller.ts`, num chunk carregado sob demanda. Evento novo do run sai do `RunExecutor` pelo port `RUN_TELEMETRY`, nunca de outro lugar, e só com ids/contagens/texto de passo já redigido. E2E que montam a aplicação sem `configureApp` chamam `useTestWebSockets(app)` (`test/support/websocket.ts`).
- Chaves de API (spec 0017, ADR 0019): o segredo gerado com `randomBytes` aparece só na resposta de `POST /auth/api-keys`; persista apenas `secretHash` (sha256) e `prefix`, nunca o segredo. Logs de criação/uso/revogação usam `logger.log({ event, userId, apiKeyId, prefix, outcome })` — sem segredo, hash ou `Authorization`. Na UI, o segredo fica só no estado local da página `/conta` e some ao navegar.

### 9.1 Serviços locais

- `docker compose up -d` (raiz) sobe o Pinecone Local (portas 5080–5090, **dados só em memória**) e o Redis do cache (`redis:7-alpine`, porta 6379, sem persistência, 128 MiB, `volatile-lru`); `docker compose down` os encerra e apaga a base. Sem o Redis a API sobe e o cache degrada para o Postgres; `CACHE_ENABLED=false` desliga o cache. Aplique as migrations novas com `bun run --filter=api db:migrate`. Com `OPENAI_API_KEY` em `apps/api/.env`, a ingestão em `/rag` gera embeddings reais. Sem o container a API sobe normalmente e `/rag` responde `503`.
- Em hospedagem estática do app, configure fallback para `index.html` (rotas `/rag` etc.; ADR 0009).

## 10. Definição de pronto

Uma mudança só está pronta quando:

- [ ] O comportamento solicitado funciona e o escopo não foi extrapolado.
- [ ] `bun run lint` passa.
- [ ] `bun run check-types` passa.
- [ ] `bun run build` passa (quando a mudança afeta build).
- [ ] `bun run test` passa (e testes de integração/E2E quando existirem/aplicáveis).
- [ ] Testes foram adicionados/atualizados quando há comportamento novo.
- [ ] UI validada para acessibilidade e responsividade (quando aplicável).
- [ ] Nenhum segredo ou artefato gerado foi commitado.
- [ ] Plano/ADR/`.docs` atualizados quando aplicável.
- [ ] O relatório final lista comandos realmente executados.

## 11. Anti-padrões proibidos

- `any`, `@ts-ignore` e `eslint-disable` sem justificativa.
- Regra de negócio em controller/handler ou componente de página.
- Acesso direto a banco/recurso externo a partir do cliente.
- `useEffect` para busca inicial de dados.
- Segredo em `VITE_*`, log ou repositório.
- Duplicar lógica de validação/contrato em vários lugares.
- `console.log`/código morto/template demo em produção.
- Afirmar que teste passou sem executá-lo.

## 12. Convenções de idioma

- **pt-BR:** `.docs/`, specs, planos, ADRs, mensagens de commit e (por padrão) textos de interface/mensagens da API.
- **Código:** identificadores, nomes de arquivo e símbolos em inglês quando isso seguir o padrão do ecossistema (ex.: Nest/React); comentários podem seguir o padrão do arquivo.
- Se o projeto adotar en-US para UI/API, registrar a decisão em ADR e atualizar este documento.
