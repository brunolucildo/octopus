# Negócio

> **Público:** qualquer pessoa que precise entender o produto antes de decidir ou codar.
> **Verificado contra o código em:** 2026-12-09. O produto ainda não foi implementado; este documento descreve intenção e vocabulário, não funcionalidades prontas.

## 1. Problema

Agentes de IA (prompts, configurações, ferramentas, instruções e versões) acabam espalhados em arquivos locais, chats e repositórios diferentes. Isso dificulta saber qual é a versão correta, reproduzir execuções, evoluir um agente com segurança e validar se ele continua funcionando como esperado.

## 2. Proposta de valor

Uma plataforma privada para gerenciar agentes customizados/personalizados em um só lugar. O usuário consegue **criar, executar, atualizar e verificar** seus agentes, com histórico e visibilidade do que cada agente faz e de como está configurado.

O diferencial não é "mais um chat": é ter **gestão do ciclo de vida** dos agentes (definição, execução, evolução e verificação) de forma centralizada e controlada.

## 3. Conceitos do domínio

| Termo          | Definição (provisória)                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| **Agente**     | Entidade gerenciada pela plataforma: uma configuração nomeada com instruções/comportamento para executar tarefas. |
| **Versão**     | Registro imutável (ou rastreável) de uma mudança na definição de um agente.                               |
| **Execução**   | Uma rodada em que um agente é executado com uma entrada/contexto e produz uma saída. Roda um loop (perceber, raciocinar, agir, observar, iterar) com **objetivo** fixo, **estado atual** e **transições**; cada iteração fica registrada como **passo** (spec 0008). |
| **Memória**    | O que o agente lembra. **Hard (longo prazo):** fatos `{ chave, texto }` por agente, gravados no banco pelo próprio agente (tools `remember`/`forget`), que voltam ao contexto dos runs seguintes; o operador lê e remove pela API. **Soft (curto prazo):** bloco de notas do run atual (tool `note`), descartado quando o run termina (spec 0010). |
| **Base de conhecimento** | Textos e arquivos (`.md`, `.txt`, `.pdf`, `.doc`, `.docx`) ingeridos em `/rag`, divididos em trechos e indexados por similaridade; os agentes com a tool `search_knowledge` liberada consultam esses trechos. Cada texto ou arquivo é uma **fonte**. Os dados ficam só no Pinecone Local (em memória): somem se o container for recriado (spec 0011). |
| **Aprovação** | Modo por agente (`requiresApproval`, interruptor "Exigir aprovação"): o modelo propõe as tools e **nada executa** até o operador **aprovar** (roda exatamente o que foi mostrado) ou **rejeitar** (o run termina como falho, com motivo opcional). A decisão é por iteração; o run espera em `awaiting_approval` ("Aguardando aprovação") por até 24 h e expira (`approval_expired`); reiniciar a API interrompe os pendentes (`interrupted`). Vale para todas as tools e é revisão humana, não barreira de segurança (spec 0013, ADR 0012). |
| **Trigger GitHub** | Liga um agente a um evento do repositório configurado (`GITHUB_REPOSITORY`): issue aberta ou PR aberto. O GitHub avisa por webhook assinado; o run tem origem "GitHub". Os agentes de triagem e de revisão usam as tools `comment_github_issue`, `get_github_pull_request` e `submit_github_pr_review`; o veredito da review (aprova ou pede mudanças) é calculado pela tool a partir dos comentários Conventional Comments (spec 0015, `GITHUB.md`). |
| **Cache do agente** | Memória de curto e longo prazo para não repetir chamadas caras: o mesmo input não volta ao LLM nem ao Pinecone. Tem duas camadas — **L1** (Redis, rápida, TTL curto) e **L2** (Postgres, durável) — e dois **namespaces**: `llm` (a decisão do modelo em cada iteração) e `knowledge` (a busca da tool `search_knowledge`). Só a resposta é guardada, nunca o prompt. Ingerir ou remover uma fonte invalida o `knowledge`; cada passo do run diz se a decisão veio do **provedor** ou do **cache** (`decisionSource`, selo "Decisão do cache"). Se o cache falha, o run segue normalmente (spec 0012). |
| **Conta e sessão** | Quem usa a plataforma precisa de conta: o cadastro só vale para e-mails ou domínios da allowlist da empresa e todo o resto da API e do app exige login (spec 0014). Cada run registra quem o iniciou. A página **Minha conta** (`/conta`) lista as credenciais da conta. |
| **Chave de API** | Segredo opaco emitido pela própria conta em `/conta` para autenticar um cliente MCP em `POST /mcp` (`Authorization: Bearer <chave>`; spec 0017). O segredo aparece só no ato da criação; o servidor guarda apenas o hash e um prefixo para identificação. A chave pertence à conta que a criou, vale **somente para o MCP** (não autentica a API REST nem o navegador), não expira e pode ser revogada a qualquer momento (irreversível); no máximo 10 chaves ativas por conta. Cada cliente MCP deve usar uma chave própria. |
| **Guardrail**  | Verificação automática da **entrada** e da **saída** de um run (segredo, injeção de prompt, dados pessoais, vazamento das instruções e, opcionalmente, um modelo-juiz que confere o escopo e as restrições escritas nas instruções do agente). Pode marcar, ocultar ou **bloquear** o run (`guardrail_blocked`); o run mostra a regra e nunca o conteúdo barrado (spec 0014). |
| **Orçamento de tokens** | Teto de tokens por chamada, por run e por cadeia de agentes, mais limites de runs por minuto e simultâneos, para evitar cobrança indevida; ao estourar, o run termina `budget_exceeded` (spec 0014). |
| **Entrada**    | Dados, prompt ou contexto fornecido para uma execução.                                                     |
| **Saída**      | Resultado produzido pela execução (resposta, artefatos, logs).                                             |
| **Verificação**| Checagem de que o agente atende ao comportamento esperado (ex.: teste, validação, smoke check).            |
| **Workspace**  | Limite lógico de organização/isolamento dos agentes (a confirmar).                                         |

> Os termos acima são um ponto de partida. Ajuste-os quando o modelo de domínio for definido.

## 4. Capacidades do produto (alvo)

1. **Criar** agente: definir nome, objetivo, instruções/configuração e metadados.
2. **Executar** agente: rodar sob demanda com entrada informada e registrar o resultado. Agentes com trigger cron têm um **prompt padrão** cadastrado e rodam com ele (sem entrada no RUN). Só agentes ativos executam; manual, síncrono e com OpenAI (spec 0003). Agente com **aprovação** ligada pausa o run quando o modelo pede tools e só segue após o operador decidir (spec 0013). Um agente com trigger `agent` dispara outro ativo ao fim de cada run concluído, em segundo plano, passando a resposta como entrada (spec 0007). Um agente com trigger `github` roda quando uma issue ou um PR é aberto no repositório (spec 0015). Tools novas: consulta à OpenAI, comando no servidor (só allowlist) e busca na web (Tavily, exige `TAVILY_API_KEY` no servidor).
3. **Atualizar** agente: evoluir configuração com rastreabilidade (histórico/versão).
4. **Verificar** agente: validar comportamento (execução de checagem/teste) e expor o status.

## 5. Fluxo de valor (alvo)

```text
1. Usuário cria um agente com sua configuração.
2. Usuário executa o agente com uma entrada.
3. A plataforma registra a execução e a saída.
4. Usuário atualiza o agente quando necessário.
5. Usuário verifica o agente para confirmar que o comportamento esperado se mantém.
```

O fluxo acima é o alvo. Nenhuma etapa está implementada no repositório atual.

## 6. Escopo

### Dentro do escopo do produto (alvo)

- Cadastro e edição de agentes.
- Execução de agentes e registro de resultados.
- Histórico/versionamento de alterações.
- Verificação/status de agentes.
- Interface web para operar os agentes.
- API para servir o cliente e integrar execuções.

### Fora do escopo desta fase (premissa)

- Marketplace público de agentes.
- Multi-tenant SaaS com billing.
- Treinamento de modelo próprio.
- Execução distribuída em escala (workers/filas) antes de validar o fluxo básico.
- Aplicativo mobile nativo.

## 7. Métricas de sucesso (hipóteses)

| Métrica                               | O que indica                          |
| ------------------------------------- | ------------------------------------- |
| Tempo para criar e rodar um agente    | Velocidade de valor inicial           |
| % de execuções registradas com sucesso| Confiabilidade operacional            |
| % de agentes com verificação passing  | Qualidade/saúde dos agentes           |
| Tempo para atualizar um agente        | Facilidade de evolução                |

## 8. Decisões em aberto

Estas decisões afetam modelo de dados, API e arquitetura. Não as assuma sem validação:

1. **Modelo de agente:** o que compõe um agente (prompt, modelo, ferramentas, parâmetros, anexos)? Qual o formato canônico?
2. **Execução:** execução síncrona via API ou assíncrona (fila/job)? Onde roda (local, servidor, provedor externo)?
3. **Provedor de LLM:** qual(is) provedor(es)? Chave por usuário ou global? Há suporte a modelos locais?
4. **Versionamento:** versão imutável por alteração ou histórico simples? É possível "rollback"?
5. **Verificação:** o que significa "verificar" (teste de prompt, asserções sobre saída, smoke run, health check)?
6. **Persistência:** qual banco (Postgres/SQLite/outro)? O que é armazenado de cada execução (entrada/saída/logs completos)?
7. ~~**Autenticação**~~ **Decidida (spec 0014):** multiusuário com login obrigatório, cadastro por allowlist e sessão em cookie. **Em aberto:** papéis (administrador × operador) e isolamento dos agentes por dono.
8. **Privacidade/segredos:** como armazenar chaves de provedor e dados sensíveis das execuções?
9. **Limites:** ~~tamanho máximo de entrada/saída e custo por execução~~ **decididos (spec 0014):** entrada do run até 10 000 caracteres, instruções até 20 000, teto de tokens por chamada, run e cadeia (valores em `ARCHITECTURE.md` §2.2). **Em aberto:** retenção de histórico.

## 9. Regras de produto para o código

- Nenhuma execução sem registro rastreável (quem/o quê/quando/resultado), respeitando privacidade.
- Segredos (chaves de API, tokens) nunca são expostos ao cliente nem logados, e **nenhuma resposta de agente os entrega**: segredo na saída é sempre redigido.
- Nenhuma rota é pública, exceto cadastro e login; rota nova nasce privada. **Única exceção pública:** o webhook assinado do GitHub (spec 0015). Com `MCP_ENABLED=true` (padrão desligado), o endpoint `/mcp` do servidor MCP **não é público**: exige `Authorization: Bearer <chave de API>` de uma conta ativa (spec 0017, ADR 0019); sem `MCP_ENABLED`, `/mcp` não existe (`404`). A chave de API autentica só o MCP — a API REST continua exigindo sessão por cookie.
- Todo run tem limite de tokens e de tempo; nada roda sem teto.
- O comportamento do agente deve ser reproduzível a partir da sua definição/versão.
- Falhas de execução devem ser explícitas e diagnosticáveis (erro claro, sem engolir exceção).
- Textos de interface e mensagens da API em **pt-BR** por padrão neste projeto (confirmar; ver `DEVELOPMENT.md`).
