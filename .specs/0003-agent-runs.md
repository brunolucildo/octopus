# 0003 — Executar agentes (RUN) e histórico de runs

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** implementada (API e app; execução real na OpenAI e migrations em Postgres real pendentes de verificação, ver §10)
- **Slug:** `agent-runs`
- **Data:** 2026-12-09
- **Atualizado em:** 2026-12-09
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0001-agents-crud.md`, `.specs/0002-agents-web-app.md`, `.adrs/0001-persistencia-agentes-postgres-drizzle-mastra.md`, `.adrs/0002-app-web-react-vite-tailwind-shadcn.md`, `.docs/BUSINESS.md` (Execução/Entrada/Saída), `.docs/ARCHITECTURE.md`, `.docs/DESIGN.md`; `.adrs/0003-execucao-de-agentes-runs.md`

## 1. Escopo

### Dentro do escopo

- Endpoint para **executar um agente** com uma entrada de texto: `POST /agents/:id/runs`. A API segura a requisição até a execução terminar (síncrono) e devolve o run já registrado.
- Execução com o `model`, a `temperature` e as `instructions` do agente, via `@mastra/core` (já instalado na API) e **provedor OpenAI**; chave em `OPENAI_API_KEY` no servidor.
- **Histórico de runs por agente** persistido em Postgres (Drizzle + migration): entrada, saída ou erro, status, origem, duração, data e a configuração usada (`model`, `temperature`).
- Endpoint para **listar os runs de um agente**: `GET /agents/:id/runs` (mais recentes primeiro).
- No app web, dentro do detalhe do agente: card **"Rodar agente"** (campo de texto + botão) e lista **"Runs"** com contagem, status, origem, duração, data, entrada e saída ou erro.
- Agente com status `inactive` **não pode ser executado** (decisão do usuário).
- **Prompt padrão (`defaultPrompt`) para agentes com trigger `cron`** (decisão do usuário): o cron precisa de uma pergunta fixa, então ela é cadastrada no agente; o RUN manual de agente cron **não tem campo de pergunta** e usa esse prompt padrão.
- Estados de interface: executando, vazio, erro de listagem, erro de execução, sucesso.
- Atualização da documentação (`.docs/*`), ADR e testes (com o provedor de LLM simulado).

### Fora do escopo

- Streaming de tokens, chat com memória/contexto entre runs, anexos.
- Ferramentas (tools), RAG, workflows e múltiplos agentes por run.
- Disparo automático por webhook ou cron: a **origem é sempre `manual`** neste corte (o campo existe para evolução).
- Cancelamento de run em andamento, fila/worker, execução assíncrona com polling.
- Outros provedores além da OpenAI; o `model` continua sendo o identificador sem prefixo (ex.: `gpt-4.1-mini`).
- Custo, contagem de tokens, limites de uso (rate limit/quotas) e paginação do histórico.
- Autenticação/autorização (uso local/privado, como nas specs 0001 e 0002).
- Verificação/health-check de agentes (continua fora; é outra capacidade do `BUSINESS.md`).

## 2. Contexto

A plataforma já cria, lista, edita e remove agentes (specs 0001 e 0002), incluindo `model` (padrão `gpt-4.1-mini`) e `temperature` (0.1–2.0, padrão 1.0). O `BUSINESS.md` define **Execução** como "uma rodada em que um agente é executado com uma entrada e produz uma saída" e o ciclo de vida inclui "executar". Hoje não há como executar: o ADR 0001 manteve o Mastra só como modelo de definição, sem runtime. Esta spec liga o runtime.

Estado técnico relevante: `@mastra/core ^1.88` está em `apps/api/package.json` (usado só no mapper de definição); não há SDK de provedor, chave de API nem tabela de runs. O módulo `agents` segue camadas (`domain`, `application/use-cases`, `infrastructure`, `interface/http`), com Zod na borda e Drizzle/Postgres. O app web tem página única com detalhe em `Sheet`; erros da API seguem `{message, error, statusCode}` com mensagens em pt-BR. Um run custa tokens do provedor, então o botão não pode disparar execuções duplicadas por engano.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador único (uso privado/local) que mantém agentes personalizados. |
| Decisão ou ação que muda | Passa a testar e usar um agente na própria plataforma (perguntar e ver a resposta), em vez de copiar o prompt para outro lugar; consulta o que já foi executado e com qual configuração. |
| Resultado esperado       | Do detalhe de um agente, o operador faz uma pergunta, espera o resultado e vê o run registrado no histórico, inclusive quando falha. |
| Métrica de sucesso       | Um run com entrada válida termina em `completed` (com saída) ou `failed` (com erro legível) e aparece no histórico do agente; nenhum run fica "perdido" sem registro. |

## 4. Requisitos

### 4.1 Contrato do recurso `Run`

| Campo | Tipo | Observações |
| --- | --- | --- |
| `id` | UUID | gerado pelo servidor |
| `agentId` | UUID | agente executado |
| `origin` | `"manual"` | único valor neste corte |
| `status` | `"completed"` \| `"failed"` | run só é gravado quando termina |
| `input` | string | texto enviado (trim; 1–10 000 caracteres). Em agente cron é o `defaultPrompt` usado |
| `output` | string \| null | resposta do agente quando `completed` |
| `error` | string \| null | mensagem em pt-BR quando `failed` (sem stack trace, sem segredo) |
| `durationMs` | inteiro ≥ 0 | tempo de execução |
| `model` | string | `model` do agente **no momento do run** (snapshot) |
| `temperature` | number | `temperature` do agente no momento do run (snapshot) |
| `startedAt` | ISO 8601 | início do run |

Regras de API:

- `POST /agents/:id/runs` — body JSON estrito `{ input? }`; campos desconhecidos => `400`. Agente **sem** cron exige `input`; agente **com** cron usa o `defaultPrompt` cadastrado e **não aceita** `input` (`400`). Devolve `201` com o `Run` (`completed` **ou** `failed`). Mesmo falhando na execução, o run é um recurso criado e devolvido com `201`.
- `GET /agents/:id/runs` — `200` com a lista, do mais recente para o mais antigo (até 50 itens neste corte).
- Erros: `400` validação/id inválido, `404` agente não encontrado, `409` agente inativo ou agente cron sem prompt padrão (cadastro antigo), `500` erro interno inesperado (mensagem genérica).

### 4.2 Requisitos

| ID  | Requisito | Prioridade | Critério de aceite |
| --- | --------- | ---------- | ------------------ |
| R1  | Executar agente (síncrono) | Must | Given um agente `active` e `OPENAI_API_KEY` configurada, When `POST /agents/:id/runs` com `{ "input": "texto" }`, Then a API executa o agente com suas `instructions`, `model` e `temperature`, espera terminar e responde `201` com o `Run` `completed`, `output` preenchido e `error: null`. |
| R2  | Registro do run | Must | Given um run terminado (qualquer status), Then ele fica gravado com `agentId`, `origin: "manual"`, `input`, `output`/`error`, `durationMs`, `startedAt` e o `model`/`temperature` usados naquele momento; alterar o agente depois não muda runs antigos. |
| R3  | Listar runs do agente | Must | Given um agente com runs, When `GET /agents/:id/runs`, Then retorna `200` com os runs do mais recente ao mais antigo; Given agente sem runs, Then `[]`; Given agente inexistente, Then `404`. |
| R4  | Agente inativo não executa | Must | Given um agente `inactive`, When `POST /agents/:id/runs`, Then `409` com mensagem em pt-BR ("Ative o agente para executá-lo.") e **nada** é gravado nem enviado ao provedor. |
| R5  | Falha de execução vira run `failed` | Must | Given erro do provedor, timeout (60 s) ou chave ausente, When o run termina, Then a API responde `201` com `status: "failed"`, `output: null` e `error` legível em pt-BR (ex.: "A execução excedeu o tempo limite de 60 s.", "Chave da OpenAI não configurada no servidor (OPENAI_API_KEY)."), o run é gravado e nenhum detalhe técnico sensível (stack, chave, cabeçalhos) aparece. |
| R6  | Validação da entrada | Must | Given `input` ausente, vazio/só espaços, não-texto ou com mais de 10 000 caracteres, When `POST`, Then `400` com mensagem `"input: ..."` em pt-BR e nada é gravado nem enviado ao provedor; `id` que não é UUID => `400`. |
| R7  | Configuração e segredo | Must | Given `OPENAI_API_KEY` no `.env` da API, Then ela é lida só no servidor, consta em `.env.example` como placeholder, nunca é devolvida pela API, nunca vai ao app, nem é registrada em log ou no erro do run. |
| R8  | Remover agente remove seus runs | Must | Given um agente com runs, When `DELETE /agents/:id`, Then o agente e seus runs deixam de existir (sem runs órfãos). |
| R9  | Card "Rodar agente" no detalhe | Must | Given o detalhe de um agente `active`, When o usuário digita a pergunta e aciona "Rodar agente", Then o app chama `POST /agents/:id/runs`; durante a espera o botão fica desabilitado com indicador ("Rodando…") e o campo não aceita novo envio; ao terminar, o campo é limpo em caso de sucesso e o run aparece no topo do histórico. Given agente `inactive`, Then o botão fica desabilitado com a explicação "Ative o agente para rodá-lo." |
| R10 | Histórico "Runs" | Must | Given o detalhe de um agente, Then a seção "Runs" mostra a contagem e, para cada run: status (badge com texto, `Concluído`/`Falhou`), origem (`manual`), duração (ex.: `1,2 s`, `850 ms`), data/hora em pt-BR (`Intl.DateTimeFormat`), **Entrada** e **Saída** (ou **Erro**); texto longo quebra sem estourar a largura em 375/768/1280. |
| R11 | Estados da interface | Must | Given lista de runs carregando, Then skeleton/indicador; Given nenhum run, Then estado vazio ("Nenhum run ainda. Faça uma pergunta ao agente."); Given falha ao listar, Then erro com "Tentar novamente"; Given erro `400/404/409/5xx` no envio, Then mensagem clara junto ao card, sem limpar a pergunta digitada; Given `404` (agente removido por outra pessoa), Then mensagem "Agente não encontrado." como no detalhe. |
| R12 | Acessibilidade e responsividade | Must | Campo com `<label>`, erro associado (`aria-describedby`), foco visível, botão com alvo ≥ 36 px, resultado/erro anunciado em `aria-live="polite"`, operação completa por teclado, sem overflow horizontal em 375/768/1280, `prefers-reduced-motion` respeitado. |
| R13 | Enviar com Ctrl/Cmd+Enter | Should | Given o foco no campo da pergunta, When pressiona Ctrl+Enter (ou Cmd+Enter), Then envia como o botão; Enter sozinho insere quebra de linha. |
| R14 | Documentação e ADR | Should | `.docs/` (AGENTS, ARCHITECTURE, DEVELOPMENT, QA, TESTING, BUSINESS) refletem a execução, `OPENAI_API_KEY`, os endpoints e as limitações; ADR de execução criado. |
| R16 | Prompt padrão do agente cron | Must | Given `POST/PATCH /agents` com `trigger.type = "cron"`, Then `defaultPrompt` é obrigatório (trim, 1–10 000) e devolvido na resposta (`null` quando não há); Given agente sem cron, Then é opcional. `PATCH` que deixa o agente em cron sem prompt padrão => `400`. No app, escolher Cron mostra o campo "Prompt padrão" obrigatório; sair do cron limpa o prompt. |
| R17 | RUN de agente cron sem pergunta | Must | Given agente cron com prompt padrão, When "Rodar agente", Then o app não mostra campo de pergunta (mostra o prompt padrão e o botão), chama `POST` sem `input` e o run grava o prompt padrão como entrada; Given agente cron sem prompt padrão (cadastro antigo), Then o botão fica desabilitado com "Edite o agente para cadastrá-lo" e a API devolve `409`. |
| R15 | Streaming, cancelar run, rate limit, paginação | Won't (neste corte) | Não implementar. |

## 5. Fluxos e estados

- **Caminho feliz:** operador abre o detalhe de um agente ativo → digita a pergunta → "Rodar agente" → `POST /agents/:id/runs` fica pendente (botão "Rodando…") → a API chama o modelo, grava o run `completed` e responde → o card limpa e a lista "Runs" mostra o novo run no topo com a saída.
- **Vazio:** agente sem runs → "Nenhum run ainda. Faça uma pergunta ao agente." Campo de pergunta vazio → o botão fica desabilitado (ou o envio mostra "Escreva uma pergunta.").
- **Carregando:** listagem inicial com skeleton; envio com botão desabilitado e "Rodando…" (a espera pode levar até 60 s); a região de status anuncia "Rodando o agente…".
- **Erro de execução:** o run volta `failed` com o erro legível; aparece no histórico com badge `Falhou` e o texto do erro; a pergunta continua no campo para tentar de novo.
- **Erro de requisição:** `400` (entrada inválida) mostra a mensagem junto ao campo; `409` (inativo) mostra "Ative o agente para executá-lo." e desabilita o botão; `404` mostra "Agente não encontrado."; falha de rede/5xx mostra erro com opção de tentar novamente. Nada disso grava run.
- **Sucesso parcial:** não se aplica (o run é só `completed` ou `failed`). Se a aba for fechada durante a espera, a API termina e grava o run; ele aparece ao reabrir o agente.
- **Cancelamento/retry:** sem cancelamento do run (fora do escopo). Fechar o painel não interrompe o servidor. Retry é uma nova execução (novo run); o app nunca reenvia sozinho.

## 6. Acceptance Criteria

- [ ] Given agente ativo e chave configurada, When `POST /agents/:id/runs` com entrada válida, Then `201` com run `completed`, `output` preenchido, `origin: "manual"`, `durationMs ≥ 0` e `model`/`temperature` do agente. — verificado só com executor simulado; execução real na OpenAI pendente (precisa de `OPENAI_API_KEY`).
- [x] Given um run `completed`, When `GET /agents/:id/runs`, Then o run aparece em primeiro, com todos os campos do contrato.
- [x] Given o agente alterado (ex.: `temperature` ou `model`) depois de um run, Then o run antigo mantém os valores usados.
- [x] Given agente `inactive`, When `POST /agents/:id/runs`, Then `409`, nenhum run gravado e o provedor não é chamado.
- [x] Given `input` vazio, só espaços, não-string ou com mais de 10 000 caracteres, Then `400` e nada é gravado nem enviado ao provedor.
- [x] Given `id` de agente inexistente, Then `POST` e `GET` respondem `404`; Given `id` não UUID, Then `400`.
- [x] Given o provedor falhando, Then a API responde `201` com run `failed`, `error` em pt-BR sem stack/segredo, e o run está no histórico.
- [x] Given o provedor sem resposta por mais de 60 s, Then o run termina `failed` com a mensagem de tempo limite.
- [x] Given `OPENAI_API_KEY` ausente, Then o run é `failed` com a mensagem de chave não configurada e o provedor não é chamado.
- [x] Given a chave configurada, Then ela não aparece em nenhuma resposta, log ou texto de erro.
- [ ] Given um agente com runs, When o agente é removido, Then os runs também somem. — só a migration (`ON DELETE CASCADE`) foi conferida no SQL; comportamento não validado em Postgres real.
- [x] Given agente cron com `defaultPrompt`, When `POST /agents/:id/runs` sem corpo, Then o run `completed` grava o prompt padrão como `input`; Given `input` enviado a agente cron, Then `400`; Given agente sem cron e sem `input`, Then `400`; Given cron sem prompt padrão, Then `409`.
- [x] Given cadastro/edição para cron sem `defaultPrompt`, Then `400` (API) e erro no campo "Prompt padrão" (app); Given edição que só troca o `schedule` de cron já com prompt, Then `200`.
- [x] Given o app com agente cron, Then não há campo "Pergunta", o prompt padrão é exibido e "Rodar agente" chama `POST` sem `input`.
- [x] Given o app com um agente ativo, When o usuário roda uma pergunta, Then o botão desabilita com "Rodando…", e ao terminar o run aparece no topo da lista com status, origem, duração, data, entrada e saída.
- [x] Given um run `failed`, Then o histórico mostra badge `Falhou` e o erro, e a pergunta continua no campo.
- [x] Given agente `inactive` no app, Then o botão fica desabilitado com a explicação e o histórico continua visível.
- [x] Given nenhum run, Then o app mostra o estado vazio; Given falha ao listar, Then mostra erro com "Tentar novamente".
- [x] Given Ctrl+Enter no campo, Then envia; Given Enter, Then insere nova linha.
- [ ] Given navegação por teclado, Then é possível digitar, rodar e ler o resultado com foco visível; sem overflow horizontal em 375/768/1280. — verificado no browser: Ctrl+Enter, foco e sem overflow em 375 e na largura desktop do painel; 768 e 1280 exatos e navegação completa por Tab não foram refeitos.

## 7. O que fazer

1. API: domínio `runs` (entidade, erros, port de execução do agente e port de repositório de runs) dentro do módulo `agents` (ou módulo `runs` ao lado), com casos de uso `RunAgent` e `ListAgentRuns` e um handler por endpoint.
2. Adapter de execução com `@mastra/core` + OpenAI, atrás de um port, para que os testes usem um executor simulado (sem rede nem custo).
3. Persistência: tabela `agent_runs` (Drizzle) com FK para `agents` e `ON DELETE CASCADE`, índice por agente + data, migration versionada.
4. Validação Zod da entrada e do id; mapeamento de erros de domínio para HTTP; Swagger.
5. Configuração: `OPENAI_API_KEY` no `.env.example`; tempo limite de 60 s no executor.
6. App: `features/runs` (tipos, api, hooks com TanStack Query, componentes), card "Rodar agente" e lista "Runs" no detalhe do agente; invalidar a lista após o run.
7. Testes: unitários (casos de uso e validação), e2e HTTP da API com executor simulado, testes de página do app com `fetch` falso.
8. Documentação e ADR.

## 8. O que não fazer

- Não executar sem checar `status` do agente nem sem validar a entrada.
- Não devolver, logar ou persistir a chave da OpenAI; não incluir stack trace na resposta nem no `error` do run.
- Não chamar a OpenAI nos testes automatizados (usar o executor simulado).
- Não reenviar automaticamente um run que falhou, nem permitir duplo envio pelo botão.
- Não implementar streaming, cancelamento, fila, tools, memória ou outros provedores.
- Não alterar o contrato de `/agents` (CRUD) além do necessário (remoção em cascata).
- Não colocar regra de execução no controller nem no componente React.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | Chave da OpenAI e acesso à internet do servidor; sem elas não há run real. | `OPENAI_API_KEY` no `.env`; sem chave o run falha com mensagem clara (R5); testes usam executor simulado; a verificação real fica registrada como pendência se não houver chave. |
| Dependência | API/versões do `@mastra/core` e do provider OpenAI (pacote novo) para executar com `instructions`, `model` e `temperature`. | Confirmar na documentação/tipos da versão instalada antes de codar; isolar atrás de um port; ADR com a decisão. |
| Risco       | Custo e abuso: cada run gasta tokens; duplo clique ou várias abas disparam runs repetidos. | Botão desabilitado durante a execução; sem retry automático; limite de 10 000 caracteres na entrada; rate limit/quotas ficam como evolução. |
| Risco       | Requisição longa (até 60 s) em um modelo síncrono: proxies/browsers podem cortar a conexão antes. | Tempo limite do servidor de 60 s; a API grava o run mesmo se o cliente desconectar; o app recarrega a lista ao reabrir. Evolução: execução assíncrona com polling. |
| Risco       | Entrada e saída podem conter dado sensível e ficam gravadas sem prazo. | Uso privado/local; não logar conteúdo; runs removidos junto com o agente; política de retenção/limpeza como evolução. |
| Risco       | `model` é texto livre: nome inexistente na OpenAI vira run `failed`. | Mostrar o erro do provedor de forma legível e sem detalhe sensível; não validar o modelo no cadastro (decisão da spec 0001). |
| Risco       | Ausência de auth expõe o endpoint de execução (gasta a chave) se a API ficar acessível fora do ambiente local. | Fora do escopo; documentar a limitação e manter uso local/privado. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun run lint`, `bun run check-types`, `bun run build` (raiz)
  - `bun run --filter=api test`, `bun run --filter=api test:e2e`, `bun run --filter=app test`
  - `bun run --filter=api db:migrate` num Postgres real; `bun run dev` e rodar um agente pela interface (com `OPENAI_API_KEY`).
- **Evidência esperada:**
  - Testes da API cobrindo R1–R8 com executor simulado; testes do app cobrindo R9–R13.
  - Migration `agent_runs` aplicada num Postgres real.
  - Descrição da verificação manual em 375/768/1280 e por teclado. A execução real com a OpenAI só é declarada como verificada se houver chave; senão, registrada como pendência.
- **Comportamento observável:**
  - O operador roda uma pergunta, vê "Rodando…", recebe a resposta e o run no histórico; um agente inativo não roda; uma falha aparece como run `Falhou` com o motivo.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Decisão: provedor **somente OpenAI**, chave em `OPENAI_API_KEY`; o `model` segue sem prefixo. | Evita mudar o significado de `model` e dos agentes existentes. | Não (confirmado pelo usuário) | Usuário/produto |
| Decisão: agente `inactive` **não executa** (`409`). | Dá significado real ao status. | Não (confirmado pelo usuário) | Usuário/produto |
| Decisão: run **síncrono** (a API segura a requisição até terminar), como no pedido. | Simplicidade; limita runs longos. | Não (pedido do usuário) | Usuário/produto |
| Premissa: o run só é gravado quando termina (`completed`/`failed`); não há status `running` persistido. | Se o processo cair no meio, não há registro desse run. | Não | Engenharia |
| Premissa: falha de execução (provedor, tempo limite, chave ausente) devolve `201` com run `failed`; só entrada inválida, agente inexistente/inativo e erro interno usam 4xx/5xx. | O run é um recurso registrado, como no histórico de referência. | Não | Engenharia |
| Premissa: tempo limite de 60 s; entrada de 1–10 000 caracteres; histórico limitado aos 50 mais recentes por agente. | Reversível; ajustar por constante. | Não | Engenharia |
| Decisão (usuário, 2026-12-09): o cron usa um **prompt padrão cadastrado no agente** e o RUN de agente cron **não tem prompt próprio**. | Novo campo `defaultPrompt` em `/agents`; o disparo automático do cron continua fora de escopo. | Não (confirmado pelo usuário) | Usuário/produto |
| Premissa: `origin` aceita só `manual`; webhook/cron vêm em outra spec. | Mantém o campo pronto para evoluir. | Não | Engenharia |
| Premissa: o run guarda snapshot de `model` e `temperature`, mas não de `instructions`. | O histórico mostra com que configuração rodou sem duplicar o prompt. | Não | Engenharia |
| Premissa: o executor passa `temperature` ao modelo e usa o `model` do agente com o provedor OpenAI; o formato exato depende da API do `@mastra/core` instalado. | Verificar na implementação; se divergir, registrar no ADR. | Não | Engenharia |
| Premissa: textos da interface em pt-BR; "Runs" aparece como "Runs" (termo do produto) e o botão como "Rodar agente". | Consistência com a UI atual. | Não | Produto |
| Pergunta: manter a entrada/saída dos runs para sempre ou ter política de retenção/limpeza? | Privacidade e crescimento do banco. | Não (default: manter até o agente ser removido) | Usuário/produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-09 | Spec criada a partir do pedido do usuário (formulário de RUN por agente com histórico, referência visual de card "Run" + lista "Runs") e das decisões: somente OpenAI e agente inativo bloqueado. | Primeiro corte de execução de agentes (síncrono, manual) sobre o CRUD das specs 0001 e 0002. |
| 2026-12-09 | Implementação concluída (API e app). Incluído o prompt padrão do cron (`defaultPrompt`, R16/R17): agente cron exige o prompt no cadastro e o RUN dele roda sem campo de pergunta. `input` do `POST` passa a ser opcional (obrigatório só sem cron). | Pedido do usuário durante a implementação: "se for cron, eu tenho que deixar no cadastro do prompt padrão, e não precisa ter prompt no RUN". |
