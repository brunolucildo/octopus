# 0001 — CRUD de agentes

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** concluída
- **Slug:** `agents-crud`
- **Data:** 2026-12-09
- **Atualizado em:** 2026-12-09
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.docs/BUSINESS.md`, `.docs/ARCHITECTURE.md` (§4.2 camadas/vertical slice, §6 dúvidas), `.docs/DEVELOPMENT.md`, `.docs/QA.md`; ADR a criar na implementação para: `PostgreSQL + Drizzle` e `Mastra como camada de definição (sem runtime)`

## 1. Escopo

### Dentro do escopo

- CRUD de agentes via API HTTP REST JSON na `apps/api` (NestJS): criar, listar, consultar por id, atualizar e remover.
- Persistência dos agentes em PostgreSQL (fonte da verdade) com migration versionada.
- Modelo de dados do agente com: `id`, `name`, `description`, `instructions` (system prompt), `model` (identificador do modelo LLM; padrão `gpt-4.1-mini`), `trigger` (configuração), `status`, `createdAt`, `updatedAt`.
- Configuração de trigger armazenada no agente, com suporte a **um** trigger por agente do tipo `webhook` **ou** `cron` (ou nenhum trigger).
- Validação de entrada na fronteira (campos obrigatórios, formatos, normalização de `name`, unicidade de nome, trigger válido, rejeição de campos desconhecidos).
- Contrato HTTP claro (códigos de status, erros em pt-BR, respostas JSON).
- Documentação OpenAPI básica do módulo `/agents` (Swagger), compatível com `@nestjs/swagger`.
- Uso de Mastra.ai apenas como camada de modelo/definição de agente no código (estrutura/tipos compatíveis com o conceito de Agent do `@mastra/core`), sem execução.

### Fora do escopo

- Execução de agente (rodar prompt, chat, tool calling, inferência com LLM).
- Disparo real de webhook ou recebimento inbound de chamadas por agente.
- Agendamento/execução real de cron (nenhum job roda no schedule nesta spec).
- Sincronização/registro do agente no runtime ou storage interno do Mastra.
- Interface web (`apps/app`).
- Autenticação, autorização, multi-tenancy e isolamento por workspace/usuário.
- Versionamento/histórico de alterações do agente, rollback, publicação.
- Verificação/health-check do comportamento do agente.
- Paginação, busca avançada, filtros e ordenação complexa na listagem.
- Soft delete, auditoria detalhada de alterações.
- Upload de anexos, ferramentas (tools), parâmetros avançados de modelo LLM além da temperatura (max tokens, top-p etc.) ou configuração de provedor. O identificador do modelo (`model`) e a temperatura (`temperature`) estão no escopo; ver §4.1.

## 2. Contexto

O repositório está em fase inicial: `apps/api` contém apenas o scaffold NestJS (`AppController`/`AppService`) sem domínio, sem banco e sem migrations (`.docs/ARCHITECTURE.md` §2). O produto precisa gerenciar o ciclo de vida de agentes privados (`.docs/BUSINESS.md`), mas hoje não existe nenhuma forma de cadastrar ou manter a definição de um agente.

Esta spec cria a base do domínio `agents`: o registro canônico da definição do agente. A decisão do usuário para este corte é começar simples: Postgres como fonte da verdade, CRUD HTTP, trigger apenas como configuração armazenada, e Mastra.ai usado como referência de modelo/definição no código (sem runtime/execução). Execução e disparo real de triggers ficam para specs futuras.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador único do produto (uso privado/pessoal, sem login nesta fase) que cria e mantém agentes. |
| Decisão ou ação que muda | O operador passa a cadastrar, consultar, corrigir e remover definições de agentes em um lugar central (API + banco), em vez de manter prompts/configurações espalhados. |
| Resultado esperado       | Agentes persistidos com identidade estável (`id`), dados essenciais e configuração de trigger, acessíveis por API REST. |
| Métrica de sucesso       | Um agente pode ser criado, listado, consultado, atualizado e removido ponta a ponta via API; dados persistem no Postgres; validações impedem registros inválidos; `lint`, `check-types`, `build` e testes do módulo passam. |

## 4. Requisitos

### 4.1 Contrato do recurso

**Recurso `Agent` (resposta JSON):**

| Campo | Tipo | Obrigatório | Regras |
| ----- | ---- | ----------- | ------ |
| `id` | string (UUID v4) | sim (servidor) | Gerado pelo servidor; imutável; nunca aceito em payload de criação/atualização. |
| `name` | string | sim | Trim antes de validar/persistir; 1–120 caracteres após trim; único globalmente (comparação pelo valor normalizado armazenado). |
| `description` | string \| null | não | Opcional; `null` quando ausente. Trim se informado; string vazia após trim é inválida (`400`). |
| `instructions` | string | sim | System prompt do agente. Trim antes de validar; mínimo 1 caractere após trim. |
| `model` | string | não | Identificador do modelo LLM do agente. Default `gpt-4.1-mini` quando omitido na criação (também default da coluna no banco). Trim antes de validar; 1–120 caracteres após trim. Pode ser alterado via `PATCH`. Apenas o identificador é guardado: a spec não valida se o modelo existe nem configura provedor. |
| `temperature` | number | não | Temperatura do modelo: de `0.1` a `2.0`, **em passos de 0.1** (uma casa decimal); default `1.0` quando omitida na criação (também default da coluna). Valores fora da faixa, com mais de uma casa decimal ou que não sejam número => `400`. Pode ser alterada via `PATCH`. Persistida como `numeric(2,1)` com constraint `agents_temperature_range`. |
| `defaultPrompt` | string \| null | condicional | Prompt padrão do agente (trim, 1–10 000 caracteres). **Obrigatório quando `trigger.type = "cron"`** (é a pergunta que o cron envia ao agente e a entrada do RUN manual, spec 0003); opcional nos demais; `null` quando não cadastrado. `PATCH` que deixaria o agente em cron sem prompt => `400`; só trocar o `schedule` de um cron que já tem prompt é permitido. Persistido em `default_prompt` (text, nullable). |
| `trigger` | object \| null | não | `null` quando ausente. Apenas um trigger por agente. Ver §4.2. |
| `status` | `"active" \| "inactive"` | sim | Default `active` na criação quando omitido. |
| `createdAt` | string (ISO 8601) | sim (servidor) | Definido na criação; imutável. |
| `updatedAt` | string (ISO 8601) | sim (servidor) | Definido na criação; atualizado em toda alteração bem-sucedida. |

### 4.2 Contrato do trigger (configuração armazenada)

O `trigger` é apenas dado persistido. Nenhum comportamento de disparo é executado nesta spec.

**Webhook:**
```json
{ "type": "webhook", "config": { "endpoint": "https://example.com/hooks/agent-x" } }
```
- `type`: literal `"webhook"`.
- `config.endpoint`: string obrigatória, URL absoluta válida com protocolo `http` ou `https`.

**Cron:**
```json
{ "type": "cron", "config": { "schedule": "0 9 * * *" } }
```
- `type`: literal `"cron"`.
- `config.schedule`: string obrigatória, expressão cron válida de 5 campos (`minuto hora dia-do-mês mês dia-da-semana`).

Regras gerais do trigger:
- Apenas um trigger por agente.
- `trigger` ausente ou `null` = agente sem trigger.
- Tipo diferente de `webhook`/`cron` => `400`.
- Campos desconhecidos dentro de `trigger`/`config` => `400`.

### 4.3 Requisitos funcionais

| ID  | Requisito | Prioridade (Must/Should/Could/Won't) | Critério de aceite |
| --- | --------- | ------------------------------------ | ------------------ |
| R1  | Criar agente | Must | Given um payload válido com `name` e `instructions`, When `POST /agents` é chamado, Then a API retorna `201` com o agente criado, `id` UUID gerado pelo servidor, `status=active` quando omitido, `model=gpt-4.1-mini` quando omitido, `trigger=null` quando omitido, `createdAt`/`updatedAt` preenchidos e o registro persiste no Postgres. |
| R2  | Nome único | Must | Given um agente existente com `name="Suporte"`, When `POST /agents` ou `PATCH /agents/:id` tenta usar `name` que normaliza para o mesmo valor armazenado, Then a API retorna `409` com mensagem clara em pt-BR e não cria/atualiza duplicado. |
| R3  | Listar agentes | Must | Given agentes cadastrados, When `GET /agents` é chamado, Then a API retorna `200` com um array JSON dos agentes (sem paginação neste corte) contendo os campos do recurso. Given nenhum agente cadastrado, Then retorna `200` com `[]`. |
| R4  | Consultar agente por id | Must | Given um agente existente, When `GET /agents/:id` é chamado com UUID válido, Then a API retorna `200` com o agente. Given um id inexistente, Then retorna `404` em pt-BR. Given um id inválido (não UUID), Then retorna `400` em pt-BR. |
| R5  | Atualizar agente | Must | Given um agente existente, When `PATCH /agents/:id` é chamado com body contendo ao menos um campo válido (`name`, `description`, `instructions`, `model`, `trigger`, `status`), Then a API retorna `200` com o agente atualizado, apenas os campos enviados mudam, `updatedAt` é atualizado e `id`/`createdAt` permanecem imutáveis. Given body vazio `{}` ou sem campos atualizáveis, Then retorna `400`. |
| R6  | Remover agente (hard delete) | Must | Given um agente existente, When `DELETE /agents/:id` é chamado, Then a API remove o registro do Postgres e retorna `204` sem corpo. Given id inexistente, Then retorna `404`. Given id inválido, Then retorna `400`. |
| R7  | Validação de campos | Must | Given payload com campos inválidos, When qualquer endpoint de escrita é chamado, Then a API retorna `400` com detalhes de validação em pt-BR e não persiste dados parciais. Regras: `name` obrigatório no POST (trim, 1–120 chars); `instructions` obrigatório no POST (trim, 1+ char); `description` opcional (string não vazia após trim, ou `null`); `status` em `active|inactive`; campos desconhecidos no body raiz rejeitados; `id`, `createdAt`, `updatedAt` não são aceitos em payload de entrada. |
| R8  | Trigger como configuração armazenada | Must | Given um payload com `trigger` do tipo `webhook` ou `cron`, When o agente é criado/atualizado, Then a configuração é validada e persistida exatamente como configuração. `webhook` exige `config.endpoint` URL absoluta `http/https`. `cron` exige `config.schedule` cron de 5 campos válido. `trigger: null` no PATCH limpa o trigger. |
| R9  | Sem execução/disparo de trigger | Must | Given um agente com trigger webhook ou cron salvo, When o agente é criado/atualizado/consultado/listado/removido, Then o sistema **não** faz chamada HTTP externa, **não** expõe endpoint inbound por agente e **não** agenda job cron. O trigger é apenas dado persistido. |
| R10 | Persistência em PostgreSQL | Must | Given a API configurada com banco PostgreSQL, When operações de CRUD são executadas, Then os dados são lidos/escritos no Postgres via camada de infraestrutura (repositório/ORM Drizzle), com migration versionada para criar a estrutura necessária. A conexão usa variável de ambiente (`DATABASE_URL` por padrão). |
| R11 | Contrato de erro consistente | Must | Given qualquer erro previsto, When a API responde, Then usa código HTTP adequado (`400` validação/id inválido, `404` não encontrado, `409` conflito, `500` erro interno inesperado), corpo JSON com mensagem útil em pt-BR e sem stack trace/segredo/SQL bruto. |
| R12 | OpenAPI básico | Should | Given o módulo de agentes registrado, When a documentação Swagger é gerada, Then os endpoints de `/agents` aparecem com request/response básicos e códigos de status. |
| R13 | Compatibilidade com modelo Mastra | Should | Given a definição de agente no código, When o modelo/tipo do agente é implementado, Then os campos centrais (`name`, `instructions` como system prompt, `description`) são modelados de forma compatível com o conceito de Agent do Mastra (`@mastra/core`) para uso futuro, sem importar/executar runtime do Mastra no fluxo de CRUD. |
| R14 | Observabilidade mínima | Could | Logs estruturados nas operações de escrita/erro (operação, `agentId` quando existir, resultado), sem logar `instructions` completas em nível padrão nem segredos. |

## 5. Fluxos e estados

- **Caminho feliz (criar):** cliente envia `POST /agents` com payload válido → API valida/normaliza → verifica unicidade de `name` → persiste no Postgres → retorna `201` com o recurso.
- **Caminho feliz (consultar/listar):** cliente chama `GET /agents` ou `GET /agents/:id` → API consulta Postgres → retorna `200` com lista ou recurso.
- **Caminho feliz (atualizar):** cliente envia `PATCH /agents/:id` com campos válidos → API valida/normaliza, carrega agente, verifica unicidade se `name` mudou → persiste alterações → retorna `200`.
- **Caminho feliz (remover):** cliente envia `DELETE /agents/:id` → API confirma existência → remove do Postgres → retorna `204` sem corpo.
- **Vazio:** `GET /agents` sem registros retorna `200` com `[]` (não é erro).
- **Carregando:** não se aplica a UI (fora do escopo). Para a API, operação síncrona; cliente observa pelo tempo de resposta.
- **Erro de validação:** payload inválido, tipo errado, campo desconhecido, body vazio no PATCH, ou `id` inválido → `400` com detalhes em pt-BR.
- **Erro de não encontrado:** id UUID válido porém inexistente em GET/PATCH/DELETE → `404`.
- **Erro de conflito:** nome duplicado → `409`.
- **Erro de banco/inesperado:** falha de conexão/query → `500` com mensagem genérica em pt-BR; erro real registrado em log estruturado no servidor; sem vazar stack trace/SQL.
- **Sucesso parcial:** não aplicável (operações CRUD atômicas por recurso).
- **Cancelamento/retry:** não há operação assíncrona. Retry de criação com mesmo nome falha com `409` (não cria duplicado). Retry de DELETE em recurso já removido retorna `404`.

## 6. Acceptance Criteria

- [ ] Given payload válido `{ name, description?, instructions, model?, trigger?, status? }`, When `POST /agents`, Then retorna `201` com agente persistido e campos `id/createdAt/updatedAt` preenchidos.
- [ ] Given payload sem `name` ou sem `instructions`, When `POST /agents`, Then retorna `400` com erro de validação em pt-BR e nada é persistido.
- [ ] Given dois agentes, When `POST /agents` usa `name` já existente (mesmo valor após trim), Then retorna `409`.
- [ ] Given agentes existentes, When `GET /agents`, Then retorna `200` com array JSON; quando não há registros, retorna `[]`.
- [ ] Given agente existente, When `GET /agents/:id`, Then retorna `200` com o recurso correto.
- [ ] Given id UUID inexistente, When `GET/PATCH/DELETE /agents/:id`, Then retorna `404`.
- [ ] Given id não-UUID, When `GET/PATCH/DELETE /agents/:id`, Then retorna `400`.
- [ ] Given agente existente, When `PATCH /agents/:id` com subset válido de campos, Then retorna `200`, apenas campos enviados mudam e `updatedAt` é atualizado.
- [ ] Given `trigger: null` no PATCH, When atualizar agente com trigger, Then o trigger é removido (`null` na resposta).
- [ ] Given agente existente, When `DELETE /agents/:id`, Then retorna `204` sem corpo e `GET /agents/:id` subsequente retorna `404`.
- [ ] Given `trigger: { type: "webhook", config: { endpoint: "https://..." } }`, When criar/atualizar, Then trigger é persistido e retornado como salvo.
- [ ] Given `trigger: { type: "cron", config: { schedule: "0 9 * * *" } }`, When criar/atualizar, Then trigger é persistido e retornado como salvo.
- [ ] Given `trigger` com tipo inválido, endpoint inválido (não-URL ou protocolo não http/https) ou schedule inválido (não 5 campos), When criar/atualizar, Then retorna `400`.
- [ ] Given agente com trigger salvo, When qualquer operação CRUD ocorre, Then nenhuma chamada HTTP externa é feita e nenhum cron é agendado.
- [ ] Given payload com campo desconhecido, When criar/atualizar, Then retorna `400`.
- [ ] Given body vazio `{}` no PATCH, When atualizar, Then retorna `400`.
- [ ] Given falha de banco, When qualquer endpoint é chamado, Then retorna `500` sem stack trace/SQL e com mensagem em pt-BR.
- [ ] Given o módulo registrado, When Swagger é acessado (ambiente de dev), Then endpoints `/agents` estão documentados.

## 7. O que fazer

1. Criar o domínio `agents` em `apps/api/src/modules/agents/` seguindo a arquitetura em camadas de `.docs/ARCHITECTURE.md` §4.2 (`domain`, `application`, `infrastructure`, `interface/http`).
2. Definir o contrato do recurso Agent (campos, status, trigger discriminado) com validação na fronteira (schema/DTO) e mensagens em pt-BR; aplicar normalização de `name` (trim) antes de validar/persistir.
3. Implementar persistência PostgreSQL com Drizzle (integração compatível com NestJS 12/ESM) e migration versionada da tabela de agentes; conexão por `DATABASE_URL`.
4. Implementar os casos de uso de criar, listar, buscar por id, atualizar e remover agente, com regras de unicidade e tratamento de não encontrado/conflito.
5. Expor endpoints REST em `/agents` com códigos HTTP consistentes e documentação OpenAPI básica.
6. Modelar o agente de forma compatível com o conceito de Agent do Mastra (`@mastra/core`) sem chamadas de execução/runtime.
7. Adicionar testes automatizados do comportamento (unitários para regras/validação; integração/e2e HTTP para endpoints conforme padrão do projeto).
8. Registrar decisão arquitetural (ADR) para: PostgreSQL + Drizzle como persistência e Mastra como camada de definição (sem runtime nesta fase).

## 8. O que não fazer

- Não implementar execução de agente, chat, streaming de resposta ou integração com provedor de LLM.
- Não implementar webhook inbound real nem scheduler/cron real.
- Não adicionar autenticação/autorização neste corte.
- Não criar `apps/app` nem telas.
- Não adicionar paginação, soft delete, versionamento ou auditoria complexa.
- Não colocar regra de negócio no controller; controller só valida/roteia/chama caso de uso.
- Não expor segredo, stack trace ou SQL bruto em respostas/logs.
- Não usar `any` ou desabilitar lint/ts sem justificativa.
- Não editar artefatos gerados (`dist/`, `.turbo/`, `coverage/`, `node_modules/`).

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | PostgreSQL disponível para desenvolvimento/testes. | Documentar `DATABASE_URL`; migration versionada; testes de integração isolados com banco de teste. |
| Dependência | Pacotes `@mastra/core` e Drizzle/Nest Drizzle compatíveis com NestJS 12/ESM. | Confirmar versões na implementação; instalar no workspace `apps/api`; registrar no ADR. |
| Dependência | Decisão de porta/host da API ainda desalinhada (`main.ts` usa 3000, docs indicam 3002). | Não bloquear o CRUD; ajustar config/porta em tarefa separada ou na implementação se já tocar `main.ts`. |
| Risco | “Mastra para gerenciar agentes” pode ser interpretado como runtime completo. | Escopo travado: Mastra = modelo/definição compatível no código (opção A confirmada); sem execução/sincronização de runtime. |
| Risco | Trigger armazenado sem execução pode gerar expectativa de funcionamento. | Spec e API deixam explícito que trigger é configuração; campos de resposta não indicam “ativo/executando”. |
| Risco | Ausência de auth deixa CRUD aberto em ambiente exposto. | Fora do escopo (uso local/privado). Registrar como premissa/risco; não expor além do ambiente local sem decisão de auth. |
| Risco | Validação de cron pode variar por dialeto. | Dialeto fixado: 5 campos (`minuto hora dia-do-mês mês dia-da-semana`); validar com biblioteca estabelecida e cobrir com testes. |
| Risco | Unicidade de nome sensível a normalização (espaços/case). | Nome é trimado antes de validar/persistir; unicidade aplica-se ao valor armazenado normalizado. Case-sensitivity segue o valor armazenado (default definido na implementação e coberto por teste). |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun run --filter=api test` (unitários)
  - `bun run --filter=api test:e2e` (ou integração HTTP, conforme suíte criada)
  - `bun run lint`
  - `bun run check-types`
  - `bun run build`
  - Verificação manual com API rodando + Postgres: chamadas HTTP em `POST/GET/PATCH/DELETE /agents`.
- **Evidência esperada:**
  - Testes passando cobrindo criação, validação, duplicidade, listagem, busca, atualização, remoção, trigger inválido/válido e limpeza de trigger (`null`).
  - Migration aplicada e tabela de agentes criada no Postgres.
  - Swagger exibindo rotas `/agents`.
- **Comportamento observável:**
  - É possível criar um agente com trigger webhook ou cron e recuperá-lo depois.
  - Nome duplicado retorna `409`; id inexistente retorna `404`; payload inválido retorna `400`.
  - Remoção apaga o registro (hard delete) e retorna `204`.
  - Nenhum webhook é chamado e nenhum cron é agendado durante o CRUD.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Premissa: Mastra.ai será usado como camada de modelo/definição compatível no código; Postgres é a fonte da verdade; sem runtime/execução Mastra nesta spec. | Define dependência e desenho do domínio. | Não (confirmado pelo usuário: opção A) | Usuário/produto |
| Premissa: trigger é apenas configuração armazenada; sem disparo real de webhook/cron. | Evita implementar scheduler/endpoint inbound agora. | Não (confirmado pelo usuário: opção A) | Usuário/produto |
| Premissa: sem autenticação (uso local/privado, single-user). | CRUD fica aberto na rede onde a API rodar. | Não | Usuário/produto |
| Premissa: API REST JSON em `/agents`, Swagger básico incluído. | Define contrato externo. | Não | Engenharia |
| Premissa: PostgreSQL + Drizzle para persistência/migrations; conexão por `DATABASE_URL`. | Define stack de dados e pacotes. | Não (confirmado pelo usuário: opção A) | Engenharia/produto |
| Premissa: `name` único globalmente; `name` trimado antes de validar/persistir; `status` default `active`; delete hard `204`; listagem sem paginação. | Define regras de negócio simples do primeiro corte. | Não | Produto/engenharia |
| Premissa: webhook `config.endpoint` deve ser URL absoluta com protocolo `http` ou `https`. | Evita ambiguidade de path relativo. | Não (default aplicado) | Produto/engenharia |
| Premissa: cron `config.schedule` usa dialeto de 5 campos (`minuto hora dia-do-mês mês dia-da-semana`). | Evita ambiguidade de dialeto (5/6 campos). | Não (default aplicado) | Engenharia |
| Premissa: `PATCH` aceita `null` para limpar campos opcionais (`description`, `trigger`); body vazio `{}` é inválido (`400`). | Define semântica de atualização parcial. | Não (default aplicado) | Engenharia |
| Premissa: `id`, `createdAt`, `updatedAt` são gerenciados pelo servidor e rejeitados em payload de entrada. | Evita sobrescrita de metadados. | Não | Engenharia |
| Premissa: alinhar `PORT` da API para `3002` (fallback) conforme `.docs/ARCHITECTURE.md`, mantendo suporte a `process.env.PORT`. | Remove divergência conhecida do scaffold (`main.ts` usa 3000). | Não (confirmado pelo usuário: opção A) | Engenharia/usuário |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-09 | Spec criada a partir do prompt + quiz respondido pelo usuário. | Definir o primeiro corte do CRUD de agentes (Postgres + Mastra como modelo, trigger como configuração). |
| 2026-12-09 | Refinamento: contrato do recurso/trigger explícito (§4.1/§4.2); R6 fixado em `204`; R5/R7 detalhados (PATCH vazio=`400`, `null` limpa opcionais, `id/timestamps` rejeitados no input, trim/normalização de `name`); defaults das 4 perguntas abertas convertidos em premissas; critérios de aceite ampliados; riscos de normalização/cron detalhados. | Remover ambiguidades de implementação/validação sem mudar escopo. |
| 2026-12-09 | PORT alvo confirmado como `3002` (fallback) na implementação. | Resolver pendência não bloqueante (opção A). |
| 2026-12-09 | Implementação entregue (módulo `agents`, Drizzle/Postgres, migration, testes, Swagger). Validação real com Postgres pendente neste ambiente. | Execução da spec `implement-me`. |
| 2026-12-09 | Campo `model` por agente com default `gpt-4.1-mini` adicionado (domínio, schema Drizzle, migration `add-agent-model`, validação Zod, mapper Mastra, testes). Parâmetros avançados de LLM continuam fora do escopo. | Decisão do usuário: modelo padrão dos agentes é `gpt-4.1-mini`, configurável por agente. |
| 2026-12-09 | Campo `temperature` por agente (0.1–2.0, passo 0.1, default 1.0) adicionado: domínio, Zod (rejeita fora da faixa e fora do passo), coluna `numeric(2,1)` + constraint de faixa (migration `add-agent-temperature`), mapper Mastra, testes. | Pedido do usuário. `numeric` evita erro de ponto flutuante; a API rejeita o que o banco arredondaria em silêncio (ex.: 0.15). |
| 2026-12-09 | Campo `defaultPrompt` (obrigatório para trigger cron) adicionado: domínio, Zod, coluna `default_prompt` (migration `add-agent-default-prompt`), regra no `PATCH`, testes. | Pedido do usuário durante a spec 0003: o cron precisa do prompt padrão no cadastro do agente. |
