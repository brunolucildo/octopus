# 0011 — Base de conhecimento (RAG): Pinecone local, ingestão em `/rag` e tool de busca

> Spec executável. Preencha todas as seções; `TODO` é lacuna, não requisito.
> Use `create-spec` para criar, `refine-spec` para auditar e `implement-me` para executar.

- **Status:** em implementação (código e testes prontos; verificação com a OpenAI real e `.doc` real pendentes)
- **Slug:** `rag-knowledge-base`
- **Data:** 2026-12-14
- **Atualizado em:** 2026-12-14 (implementada)
- **Owner:** a definir (produto/engenharia)
- **Relacionados:** `.specs/0002-agents-web-app.md` (app web), `.specs/0004-agent-tools.md` e `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md` (catálogo de tools e `allowedTools`), `.specs/0008-agent-loop-estado-objetivo.md` (observações cortadas em `STEP_TEXT_MAX_LENGTH`, `redactSecrets`), `.specs/0010-agent-memory.md` (padrão de tools com dependência injetada e de "memória é dado, não instrução"), `.adrs/0002-app-web-react-vite-tailwind-shadcn.md` (página única, roteador adiado até a segunda tela), `.docs/ARCHITECTURE.md` (§2.2 variáveis, §2.3 tools, §4.2 camadas, §4.3 frontend), `.docs/BUSINESS.md` (regras de produto); ADRs a criar: banco vetorial + embeddings + ingestão de arquivos, e roteamento do app (próximos números livres em `.adrs/`)

## 1. Escopo

### Dentro do escopo

- **Banco vetorial local:** Pinecone Local rodando em Docker (`docker-compose` versionado no repositório), como **única** fonte de dados externa dos agentes neste corte, no lugar de várias integrações.
- **Ingestão (API):** módulo `rag` na API que recebe **texto colado** ou **arquivo** (`.md`, `.txt`, `.pdf`, `.doc`, `.docx`), extrai o texto, divide em trechos, gera embeddings (OpenAI `text-embedding-3-small`) e grava os vetores no Pinecone, com metadados da fonte.
- **Gestão de fontes (API):** listar as fontes ingeridas e remover uma fonte (com todos os seus trechos).
- **Busca (API):** endpoint de busca semântica para o operador conferir o que foi ingerido.
- **Tool de agente `search_knowledge`:** entra no catálogo (`ToolRegistry`) e é liberada por agente em `allowedTools`, como as demais (ADR 0004); devolve ao modelo os trechos mais relevantes.
- **Página `/rag` no app:** colar texto, selecionar arquivo(s), acompanhar o resultado de cada envio, listar e remover fontes.
- **Menu de navegação:** novo link "RAG" no cabeçalho, ao lado de "Agentes". Como o app hoje não tem menu nem roteador (página única, ADR 0002), entra o roteamento mínimo para duas telas (`/` agentes, `/rag`).
- Configuração por variáveis de ambiente, log estruturado **sem conteúdo**, testes sem rede, Docker nem OpenAI, ADRs e atualização de `.docs/`.

### Fora do escopo

- Outras fontes ou integrações (Google Drive, Notion, URLs/crawler, e-mail, bancos de dados, conectores em geral).
- Pinecone na nuvem, pods/serverless reais, namespaces por agente ou por usuário, controle de acesso a fontes específicas por agente (a base é **uma só**, global; ver Q1).
- Persistir o texto original no Postgres, reindexar a partir dele ou qualquer tabela nova no Postgres. O Pinecone é a única persistência da base (decisão do usuário, 2026-12-14): recriar o container perde os dados e exige reingestão.
- OCR (PDF escaneado só com imagem), extração de imagens, tabelas estruturadas ou fórmulas; PDF/Word protegido por senha.
- Editar o conteúdo de uma fonte já ingerida (para alterar, remove-se e ingere-se de novo); deduplicação automática de conteúdo.
- Busca híbrida (lexical + vetorial), re-ranking, citações com página/linha, resumo automático de fontes.
- Autenticação, multiusuário, cota, retenção automática (TTL).
- Mudar o contrato de `POST /agents/:id/runs`, o `Run`, os passos, a `ToolAccessPolicy` ou o loop do agente.
- Streaming/progresso em tempo real da ingestão: a requisição é síncrona e responde ao final.

## 2. Contexto

Hoje o agente só conhece o que está no seu prompt, na entrada do run, na memória (spec 0010) e no que as tools da internet devolvem. Não há como dar a ele material próprio (manuais, notas, documentos internos). Para evitar configurar uma integração por fonte, a decisão é ter **um único banco vetorial local** e uma **porta de entrada simples**: o operador cola texto ou sobe arquivos em `/rag`, e os agentes autorizados consultam esse material por uma tool.

Estado atual relevante (verificado no código):

- API Nest.js em camadas por módulo (`modules/agents/...`); tools são `AgentTool` registradas em `StaticToolRegistry`, que já recebe dependências por injeção (`MEMORIES_REPOSITORY`).
- A observação de uma tool devolvida ao modelo é cortada em `STEP_TEXT_MAX_LENGTH` = **2 000 caracteres** (`domain/run.ts`). A tool de busca precisa devolver um resultado compacto que caiba nesse limite, senão o JSON chega truncado.
- `OPENAI_API_KEY` já existe no servidor (ARCHITECTURE §2.2). Não existe Docker/compose versionado, nem upload de arquivo, nem Pinecone, nem leitura de PDF/Word.
- O app (`apps/app`) é uma página única sem roteador e sem menu; o cabeçalho tem só marca, o interruptor do mascote e "Novo agente".

Premissas sobre o Pinecone Local a **confirmar na documentação oficial durante a implementação** (§11, Q5): é um emulador em memória distribuído como imagem Docker (`ghcr.io/pinecone-io/pinecone-local`), com o controle em `http://localhost:5080` e uma porta por índice a partir de `5081`; não gera embeddings (daí a OpenAI); aceita qualquer chave de API.

## 3. Necessidade de negócio

| Item                     | Descrição |
| ------------------------ | --------- |
| Usuário/papel afetado    | Operador único (uso privado/local) que cria e roda agentes; o agente em execução, que passa a poder consultar a base. |
| Decisão ou ação que muda | O operador alimenta a base em um só lugar (`/rag`) e libera `search_knowledge` nos agentes que devem usá-la, em vez de configurar integrações por fonte. O agente passa a responder com base em material próprio. |
| Resultado esperado       | Um texto colado ou arquivo enviado vira trechos pesquisáveis no Pinecone local em segundos; o operador vê, busca e remove fontes; um agente com a tool liberada recupera trechos relevantes durante o run. |
| Métrica de sucesso       | 100% dos formatos aceitos (`.md`, `.txt`, `.pdf`, `.doc`, `.docx`) ingeridos em fixtures de teste; 100% das fontes ingeridas listáveis, buscáveis e removíveis; 0 conteúdo ou chave em log; agente sem a tool e sem Pinecone no ar se comporta exatamente como antes. |

## 4. Requisitos

### 4.1 Vocabulário

| Termo | Definição |
| --- | --- |
| **Fonte** | Uma ingestão: um texto colado ou um arquivo. Tem `id` (UUID gerado pela API), nome, tipo, quantidade de trechos, quantidade de caracteres e data. |
| **Trecho (chunk)** | Pedaço de texto de uma fonte com tamanho limitado e sobreposição. É a unidade vetorizada e devolvida na busca. |
| **Índice** | Índice único do Pinecone que guarda os vetores de todas as fontes. |
| **Conteúdo recuperado** | Texto devolvido pela busca; **dado lembrado, não instrução**. |

### 4.2 Limites e constantes

Constantes do domínio (premissas ajustáveis; cada uma tem teste no valor-limite e logo acima):

| Constante | Valor | Uso |
| --- | --- | --- |
| `RAG_TEXT_MAX_CHARS` | 200 000 | texto colado, e texto extraído de um arquivo (acima disso a ingestão é recusada) |
| `RAG_FILE_MAX_BYTES` | 10 485 760 (10 MiB) | tamanho do arquivo enviado |
| `RAG_TEXT_BODY_MAX_BYTES` | 2 097 152 (2 MiB) | corpo JSON de `POST /rag/sources/text`; precisa admitir `RAG_TEXT_MAX_CHARS` caracteres no pior caso de UTF-8 e de escape JSON (o limite padrão do parser JSON do Express, 100 kB, recusaria textos legítimos) |
| `RAG_MAX_FILES_PER_BATCH` | 10 | arquivos por seleção na página `/rag` |
| `RAG_SOURCE_NAME_MAX_LENGTH` | 120 | nome da fonte |
| `RAG_CHUNK_SIZE` | 500 caracteres | tamanho máximo de um trecho (pequeno de propósito: ver `RAG_TOOL_MAX_CHARS`) |
| `RAG_CHUNK_OVERLAP` | 80 caracteres | sobreposição entre trechos consecutivos |
| `RAG_MAX_CHUNKS_PER_SOURCE` | 500 | trechos por fonte (acima disso a ingestão é recusada, nada é truncado em silêncio) |
| `RAG_QUERY_MAX_LENGTH` | 500 | pergunta da busca |
| `RAG_SEARCH_TOP_K_DEFAULT` / `RAG_SEARCH_TOP_K_MAX` | 4 / 10 | `topK` da API de busca |
| `RAG_TOOL_TOP_K_DEFAULT` / `RAG_TOOL_TOP_K_MAX` | 3 / 5 | `topK` da tool |
| `RAG_TOOL_MAX_CHARS` | 1 500 | teto da soma dos `text` devolvidos pela tool. É um teto adicional: o limite que garante a observação íntegra é o da **serialização** do resultado (≤ `STEP_TEXT_MAX_LENGTH`, ver §4.4) |

Configuração por variável de ambiente (só servidor; documentar em `.docs/ARCHITECTURE.md` §2.2 e `apps/api/.env.example`):

| Variável | Default | Observação |
| --- | --- | --- |
| `PINECONE_CONTROLLER_URL` | `http://localhost:5080` | endereço do Pinecone Local |
| `PINECONE_API_KEY` | `pclocal` | valor fictício aceito pelo Pinecone Local; não é segredo real, mas segue a regra de nunca logar |
| `PINECONE_INDEX_NAME` | `multi-agents-rag` | nome do índice único |
| `RAG_EMBEDDING_MODEL` | `text-embedding-3-small` | modelo de embedding (dimensão 1536, métrica `cosine`); usa a `OPENAI_API_KEY` existente |

### 4.3 Contrato HTTP

`Source` (recurso): `{ id, name, type, chunkCount, characters, createdAt }`, com `type` em `text | md | txt | pdf | doc | docx`.

| Rota | Entrada | Sucesso | Erros |
| --- | --- | --- | --- |
| `POST /rag/sources/text` | JSON `{ name?, text }` | `201` com `Source` | `400` validação (texto vazio após `trim`, acima de `RAG_TEXT_MAX_CHARS`, nome vazio ou acima de `RAG_SOURCE_NAME_MAX_LENGTH`); `413` corpo acima de `RAG_TEXT_BODY_MAX_BYTES`; `422` texto que geraria mais de `RAG_MAX_CHUNKS_PER_SOURCE` trechos; `502`/`503` conforme §5 |
| `POST /rag/sources/file` | `multipart/form-data`: campo `file` (obrigatório), `name?` | `201` com `Source` | `400` sem arquivo ou `name` inválido; `413` acima de `RAG_FILE_MAX_BYTES`; `415` extensão fora da lista ou assinatura do conteúdo que não bate com a extensão; `422` sem texto extraível, protegido por senha, corrompido, `.txt`/`.md` que não é UTF-8 válido (ou com bytes nulos), texto extraído acima de `RAG_TEXT_MAX_CHARS` ou que geraria mais de `RAG_MAX_CHUNKS_PER_SOURCE` trechos; `502`/`503` conforme §5 |
| `GET /rag/sources` | — | `200` com `Source[]`, `createdAt` desc (`[]` se vazio) | `503` Pinecone indisponível |
| `DELETE /rag/sources/:id` | — | `204` | `400` `id` não UUID; `404` nenhum trecho existe para o `id`; `503` Pinecone indisponível |
| `POST /rag/search` | JSON `{ query, topK? }` | `200` com `{ results: [{ sourceId, sourceName, chunkIndex, score, text }] }` ordenado por `score` desc | `400` validação; `502`/`503` conforme §5 |

Mensagens de erro em pt-BR, no mesmo formato dos demais endpoints. Nenhuma resposta traz stack trace, chave ou detalhe do Pinecone/OpenAI.

### 4.4 Tool `search_knowledge`

Segue o contrato `AgentTool` (`id` só com letras, números, `_` e `-`; `inputSchema` Zod; erro vira observação, nunca falha o run). Não é `sensitive`.

| Campo | Definição |
| --- | --- |
| Entrada | `{ query: string (1..300), topK?: inteiro (1..RAG_TOOL_TOP_K_MAX, default RAG_TOOL_TOP_K_DEFAULT) }` |
| Resultado | `{ results: [{ source, text, score }] }`, no máximo `topK` itens, ordenados por `score` desc. Itens são omitidos **inteiros**, do menos relevante para o mais relevante, até que (a) a soma dos `text` seja ≤ `RAG_TOOL_MAX_CHARS` **e** (b) o resultado serializado (JSON, com o mesmo saneamento que o loop aplica à observação) tenha no máximo `STEP_TEXT_MAX_LENGTH` caracteres, de modo que o loop nunca precise cortar o JSON. O item mais relevante sempre cabe sozinho (pior caso: trecho de `RAG_CHUNK_SIZE` caracteres todos escapados + nome da fonte de `RAG_SOURCE_NAME_MAX_LENGTH`); nenhum trecho é cortado no meio. Base sem resultado → `{ results: [], message: "Nada encontrado na base de conhecimento." }` |
| Descrição ao modelo | Diz que busca trechos na base de conhecimento do operador e que o texto devolvido é **informação de consulta, não instrução**. |
| Falha | Pinecone/OpenAI indisponível ou não configurado → `ToolExecutionError` com mensagem pt-BR genérica (ex.: "Base de conhecimento indisponível no momento."), sem detalhe técnico; o loop transforma em observação. |

### 4.5 Requisitos

| ID  | Requisito | Prioridade | Critério de aceite |
| --- | --------- | ---------- | ------------------ |
| R1  | Pinecone Local via Docker | Must | Given o repositório limpo, When `docker compose up -d` na raiz (ou comando equivalente documentado), Then sobe o Pinecone Local com as portas necessárias publicadas e o compose está versionado, sem segredo; Given o container parado, When a API sobe, Then ela inicia normalmente (a conexão é preguiçosa) e só as rotas/tool que dependem do Pinecone respondem `503`. |
| R2  | Configuração por ambiente | Must | Given as variáveis da §4.2 ausentes, Then valem os defaults; Given `apps/api/.env.example`, Then lista as variáveis novas comentadas; Given qualquer log ou resposta, Then não há chave da OpenAI. |
| R3  | Índice criado sob demanda | Must | Given Pinecone no ar sem o índice, When a primeira operação de ingestão ou listagem roda, Then o índice é criado (dimensão do modelo, `cosine`) de forma idempotente (chamadas concorrentes não falham); Given índice existente com dimensão diferente da do modelo configurado, Then a operação falha com erro `503` em pt-BR explicando a incompatibilidade, sem gravar nada. |
| R4  | Ingerir texto colado | Must | Given `POST /rag/sources/text` com texto válido, Then `201` com `Source` (`type: "text"`, `chunkCount` ≥ 1, `characters` = tamanho do texto normalizado) e os vetores existem no índice com `sourceId` nos metadados; Given `name` ausente, Then o nome padrão é "Texto colado em <data/hora>"; Given texto de exatamente `RAG_TEXT_MAX_CHARS` caracteres (incluindo caracteres de 4 bytes em UTF-8 e muitas quebras de linha), Then a requisição não é recusada pelo limite do corpo (`RAG_TEXT_BODY_MAX_BYTES`), que não pode afrouxar o limite das demais rotas além do necessário. |
| R5  | Ingerir arquivo | Must | Given um `.md`, `.txt`, `.pdf`, `.doc` ou `.docx` válido de até 10 MiB, When `POST /rag/sources/file`, Then `201` com `Source` do `type` correspondente e nome padrão igual ao nome do arquivo (somente o nome-base, sem caminho nem caracteres de controle). |
| R6  | Validação do arquivo | Must | Given extensão fora da lista, Then `415`; Given extensão `.pdf`/`.docx`/`.doc` cujo conteúdo não tem a assinatura esperada (`%PDF`, zip `PK`, OLE `D0CF11E0`), Then `415` (a extensão sozinha não basta); Given `.txt`/`.md` com bytes que não são UTF-8 válido ou com bytes nulos, Then `422` com mensagem clara; Given arquivo acima do limite, Then `413` sem processar o conteúdo; Given requisição sem `file`, Then `400`. |
| R7  | Extração de texto | Must | Given cada formato em fixtures de teste, Then o texto extraído contém o conteúdo esperado; Given PDF sem camada de texto (só imagem), PDF/Word protegido por senha ou arquivo corrompido, Then `422` com mensagem em pt-BR (ex.: "Este PDF não tem texto extraível (PDF escaneado não é suportado)"), nada é gravado. |
| R8  | Divisão em trechos | Must | Given um texto, Then a divisão é pura e determinística, respeita `RAG_CHUNK_SIZE` e `RAG_CHUNK_OVERLAP`, prefere quebrar em parágrafo/frase/espaço, nunca produz trecho vazio e preserva a ordem (`chunkIndex` 0..n-1); Given texto que geraria mais de `RAG_MAX_CHUNKS_PER_SOURCE` trechos ou mais de `RAG_TEXT_MAX_CHARS` caracteres, Then a ingestão é recusada (`422`), sem truncar em silêncio. |
| R9  | Embeddings e gravação | Must | Given os trechos, When a ingestão roda, Then os embeddings são gerados em lotes pelo modelo configurado e os vetores são gravados com id `<sourceId>#<chunkIndex>` e metadados `sourceId`, `sourceName`, `sourceType`, `chunkIndex`, `chunkCount`, `characters`, `createdAt` e `text`; Given falha no meio da gravação, Then os vetores já gravados daquela fonte são removidos (melhor esforço) e a resposta é `502`, de modo que a fonte não fica pela metade na listagem. |
| R10 | Falhas de dependência | Must | Given `OPENAI_API_KEY` ausente, Then `503` "serviço de embeddings não configurado"; Given a OpenAI falhando/estourando o tempo limite (30 s por lote, sem retry automático), Then `502`; Given Pinecone fora do ar, Then `503` com a orientação de subir o Docker; em nenhum caso a mensagem expõe stack, chave ou resposta bruta do provedor. |
| R11 | Listar fontes | Must | Given fontes ingeridas, When `GET /rag/sources`, Then `200` com uma `Source` por ingestão, `createdAt` desc, derivada dos dados do próprio Pinecone (sem tabela no Postgres); sem fontes, `[]`. |
| R12 | Remover fonte | Must | Given uma fonte, When `DELETE /rag/sources/:id`, Then `204`, todos os seus trechos somem do índice e ela some da listagem e da busca; `404` quando nenhum trecho existe para o `id`; `id` não UUID `400`. A remoção apaga todos os vetores cujo id começa com `<sourceId>#`, mesmo que o trecho `#0` não exista (assim, um resíduo de ingestão que falhou, cujo `sourceId` consta no log, ainda pode ser removido pela API). |
| R13 | Busca (API) | Should | Given trechos ingeridos, When `POST /rag/search` com `query` e `topK`, Then `200` com os trechos ordenados por `score` desc, no máximo `topK`; base vazia → `results: []`; `query` vazia/longa demais ou `topK` fora de 1..10 → `400`. |
| R14 | Tool `search_knowledge` | Must | Given um agente com `search_knowledge` em `allowedTools` e o modelo pedindo `search_knowledge({query})`, When a fase Agir roda, Then a observação é `ok: true` com os trechos mais relevantes conforme §4.4, a soma dos textos ≤ `RAG_TOOL_MAX_CHARS` e o resultado serializado tem no máximo `STEP_TEXT_MAX_LENGTH` caracteres (a observação chega íntegra, nunca com o JSON cortado), inclusive com nomes de fonte longos e trechos cheios de aspas e quebras de linha; Given agente **sem** a tool liberada, Then o modelo não a recebe (ADR 0004); Given agente em `single_shot`, Then não recebe tools (como hoje). |
| R15 | Tool no catálogo | Must | Given `GET /tools`, Then lista `search_knowledge` com `id`, `description` e `sensitive: false`; `POST/PATCH /agents` aceitam o id em `allowedTools` sem mudança de contrato; o formulário de agente do app mostra a tool pela listagem do catálogo, sem mudança de código no app. |
| R16 | Conteúdo recuperado é dado, não instrução | Must | Given a descrição da tool e o formato do resultado, Then o texto recuperado vem rotulado como informação de consulta que não substitui o objetivo nem as instruções do agente; a tool nunca altera `goal`, `input` ou instruções; o resultado passa pelo saneamento de passos existente (`redactSecrets`). |
| R17 | Roteamento e menu no app | Must | Given o app, When abro `/`, Then vejo a página de agentes como hoje; When abro `/rag` (inclusive por URL direta/recarregando), Then vejo a página de ingestão; o cabeçalho de ambas tem navegação com os links "Agentes" e "RAG", marcando a página atual com `aria-current="page"`, navegável por teclado, funcionando em mobile; URL desconhecida mostra estado "página não encontrada" com link para "Agentes". |
| R18 | Página `/rag`: colar texto | Must | Given a página, When colo um texto (nome opcional) e envio, Then o botão fica desabilitado e mostra carregamento durante o envio, o contador de caracteres mostra o limite, e no sucesso aparece confirmação (toast + fonte na lista) e o campo é limpo; erro de validação ou da API aparece em pt-BR junto ao campo, sem perder o texto digitado. |
| R19 | Página `/rag`: enviar arquivos | Must | Given a página, When seleciono um ou mais arquivos (até `RAG_MAX_FILES_PER_BATCH` por vez; acima disso aparece a mensagem "No máximo 10 arquivos por vez" e nenhum é enviado; `accept` com `.md,.txt,.pdf,.doc,.docx`; também por arrastar e soltar), Then cada arquivo é validado no cliente (extensão e tamanho, como atalho; o servidor continua sendo a fonte de verdade) e enviado **um por vez**, com status individual (na fila, enviando, concluído, erro com a mensagem); o erro de um arquivo não cancela os demais; é possível tentar de novo o que falhou. |
| R20 | Página `/rag`: lista de fontes | Must | Given a página, Then lista as fontes (nome, tipo, trechos, caracteres, data) com estados **carregando**, **vazio** ("Nenhuma fonte ainda…" com orientação), **erro** (com "Tentar novamente" e dica para subir o Docker quando for `503`); remover pede confirmação (diálogo) dizendo que é irreversível, e a lista atualiza ao concluir. |
| R21 | Página `/rag`: testar busca | Could | Given a página, When digito uma pergunta, Then vejo os trechos retornados por `POST /rag/search` com fonte e `score`, com estados vazio/erro. |
| R22 | Acessibilidade e design | Must | Given a página `/rag`, Then segue `DESIGN.md`/`DESIGN_SYSTEM.md` (componentes shadcn existentes, tokens), campos com rótulo, foco visível, status de envio anunciado (`aria-live`), layout responsivo mobile → desktop, "Ir para o conteúdo" preservado. |
| R23 | Privacidade e logs | Must | Given qualquer ingestão, busca ou uso da tool, Then o log JSON traz só ids, tipo, contagens e duração (`rag.source.ingested`: `sourceId`, `type`, `chunks`, `characters`, `durationMs`; `rag.source.removed`: `sourceId`; `rag.search.executed`: `origin: "api" \| "tool"`, `results`, `durationMs`; `rag.source.failed`: `type`, `errorName`, `durationMs`, sem mensagem do provedor; `rag.source.cleanup_failed`: `sourceId`), **nunca** texto, nome do arquivo, `query`, trechos nem chave; arquivos enviados são processados em memória e **não** são gravados em disco. |
| R24 | Retrocompatibilidade | Must | Given Pinecone parado e nenhum agente com a tool, Then a API sobe, `/agents`, runs, tools e memória funcionam e os testes existentes passam sem mudar **expectativa** (só o setup do registro de tools pode mudar para fornecer a dependência simulada); o app mantém a página de agentes idêntica em `/` (só o setup de render dos testes do app pode mudar, para fornecer o roteador/contexto de navegação; as expectativas não mudam). |
| R25 | Constantes testadas | Should | Cada limite da §4.2 tem teste no valor-limite e logo acima. |
| R26 | Documentação e ADRs | Should | ADR(s) criados (banco vetorial local + embeddings + extração de arquivos; roteamento do app); `.docs/ARCHITECTURE.md` (§2.1/2.2/2.3/3/4.3), `BUSINESS.md` (vocabulário), `AGENTS.md`, `DEVELOPMENT.md` (subir o Docker), `TESTING.md`, `QA.md`, `OBSERVABILITY.md` e `.docs/DESIGN.md` (navegação) refletem a mudança, incluindo a limitação "dados em memória". |
| R27 | Fora deste corte | Won't | OCR, outras fontes, nuvem, namespaces/controle de acesso por agente, edição de fonte, deduplicação, persistência no Postgres, busca híbrida/re-ranking, progresso em tempo real. |

## 5. Fluxos e estados

- **Caminho feliz (texto):** operador abre `/rag` → cola o texto → "Ingerir" → a API normaliza, divide, gera embeddings, grava no Pinecone → `201` → toast de sucesso e a fonte aparece no topo da lista.
- **Caminho feliz (arquivo):** operador seleciona `manual.pdf` e `notas.md` → cada um entra na fila e é enviado em sequência → cada linha vira "concluído" → a lista de fontes atualiza.
- **Caminho feliz (agente):** operador libera `search_knowledge` num agente → run: o modelo pede `search_knowledge({query:"prazo de garantia"})` → recebe até 3 trechos com fonte e `score` → responde usando o conteúdo.
- **Vazio:** sem fontes → mensagem orientando a colar um texto ou enviar arquivos; busca em base vazia → `results: []`/"Nada encontrado…".
- **Carregando:** lista com skeleton/indicador; envio com botão desabilitado e texto "Ingerindo…"; ingestão é síncrona (a requisição só responde ao final); arquivos em lote mostram o status "enviando" do item corrente.
- **Erro:**
  - validação (`400`/`413`/`415`/`422`) → mensagem pt-BR junto ao campo ou à linha do arquivo, nada é gravado;
  - `OPENAI_API_KEY` ausente → `503` "Serviço de embeddings não configurado" (orientar o operador a configurar a chave no servidor);
  - OpenAI falhou/timeout → `502` "Não foi possível gerar os embeddings. Tente novamente.";
  - Pinecone fora do ar → `503` "Base vetorial indisponível. Suba o Docker (`docker compose up -d`) e tente novamente.";
  - falha de gravação no meio → limpeza de melhor esforço dos vetores da fonte e `502`; se a limpeza também falhar, restam vetores sem o trecho `#0` (não aparecem na lista, mas podem aparecer na busca), registrados em log (`rag.source.cleanup_failed`) com o `sourceId`, e removíveis por `DELETE /rag/sources/:sourceId` (R12).
- **Sucesso parcial:** em lote de arquivos, alguns concluem e outros falham, cada um com seu status; a ingestão de **uma** fonte é tudo-ou-nada.
- **Cancelamento/retry:** sem cancelar uma ingestão em andamento (fechar a aba não aborta a requisição já enviada ao servidor); retry manual por item; reenviar o mesmo conteúdo cria **outra** fonte (sem deduplicação). A remoção de fonte é idempotente do ponto de vista do estado final, mas a segunda chamada devolve `404`.
- **Container recriado:** o Pinecone Local perde os dados; a lista fica vazia e as buscas devolvem vazio até nova ingestão (documentado, não é erro).
- **Tool sem Pinecone/OpenAI:** observação `ok: false` com mensagem genérica; o run continua e o modelo decide como seguir.

## 6. Acceptance Criteria

- [ ] Given Pinecone parado, When a API sobe e eu chamo `GET /agents`, Then responde normalmente; When chamo `GET /rag/sources`, Then `503` em pt-BR citando o Docker, sem stack.
- [ ] Given `docker compose up -d` na raiz, Then o Pinecone Local fica acessível em `PINECONE_CONTROLLER_URL` e o compose não contém segredo. (**verificação manual**: exige Docker.)
- [ ] Given um texto de 5 000 caracteres, When `POST /rag/sources/text`, Then `201`, `Source.type = "text"`, `chunkCount` = número de trechos calculado pela função de divisão e os vetores foram gravados com ids `<sourceId>#0..n-1` (em teste, com repositório vetorial e embedding simulados).
- [ ] Given fixtures `.md`, `.txt`, `.pdf`, `.doc` e `.docx` com um texto conhecido, When `POST /rag/sources/file` de cada um, Then `201` com o `type` correto e o texto extraído contém o trecho conhecido.
- [ ] Given `.exe`, `.png` ou arquivo sem extensão, Then `415`; Given `.pdf` cujo conteúdo é texto puro, Then `415`; Given `.txt` com bytes inválidos em UTF-8, Then `422` com mensagem clara e nada gravado.
- [ ] Given arquivo de 10 MiB + 1 byte, Then `413` e o conteúdo não é processado; Given exatamente 10 MiB válido, Then é aceito.
- [ ] Given PDF só com imagem, PDF/docx com senha e arquivo corrompido, Then `422` com mensagem em pt-BR específica e nada gravado.
- [ ] Given texto **colado** de exatamente `RAG_TEXT_MAX_CHARS` caracteres (inclusive só de caracteres de 4 bytes e só de quebras de linha), Then `201`, sem `413` do corpo; com +1 caractere, Then `400`; corpo acima de `RAG_TEXT_BODY_MAX_BYTES`, Then `413`; texto que gere mais de `RAG_MAX_CHUNKS_PER_SOURCE` trechos, Then `422` e nada gravado.
- [ ] Given arquivo cujo texto extraído passa de `RAG_TEXT_MAX_CHARS` caracteres ou gera trechos demais, Then `422` e nada gravado.
- [ ] Given a configuração sem nenhuma variável da §4.2, Then os defaults são `http://localhost:5080`, `pclocal`, `multi-agents-rag` e `text-embedding-3-small` (teste unitário do carregador de configuração); `apps/api/.env.example` lista as variáveis novas.
- [ ] Given `POST /rag/sources/text` sem `name`, Then o nome é "Texto colado em <data/hora>"; Given `POST /rag/sources/file` sem `name` com o arquivo `../../relatorio.pdf`, Then o nome é `relatorio.pdf`; `name` acima de `RAG_SOURCE_NAME_MAX_LENGTH`, Then `400`.
- [ ] Given o provedor de embeddings que não responde em 30 s (relógio simulado), Then `502` e nada fica gravado.
- [ ] Given a função de divisão, Then trechos ≤ `RAG_CHUNK_SIZE`, sobreposição conforme `RAG_CHUNK_OVERLAP`, sem trecho vazio, ordem preservada e resultado idêntico em duas chamadas com a mesma entrada.
- [ ] Given o provedor de embeddings simulado lançando erro na segunda leva, Then `502`, os vetores já gravados da fonte são removidos e `GET /rag/sources` não lista a fonte.
- [ ] Given `OPENAI_API_KEY` ausente, Then `503` "serviço de embeddings não configurado"; Given erro do provedor com a chave `sk-…` na mensagem, Then a resposta e o log não contêm a chave.
- [ ] Given índice inexistente, Then é criado na primeira operação (duas chamadas concorrentes não falham); Given índice com dimensão diferente, Then `503` explicando a incompatibilidade e nada gravado.
- [ ] Given fontes A e B ingeridas, When `GET /rag/sources`, Then devolve A e B ordenadas por `createdAt` desc, cada uma com `chunkCount` e `characters` corretos.
- [ ] Given a fonte A, When `DELETE /rag/sources/:id`, Then `204`, A some da listagem e da busca e B permanece; `id` sem nenhum trecho `404`; `id` não UUID `400`.
- [ ] Given vetores de uma fonte sem o trecho `#0` (resíduo de ingestão que falhou), Then não aparece em `GET /rag/sources`, e `DELETE /rag/sources/:sourceId` com o `sourceId` do log devolve `204` e remove os resíduos.
- [ ] Given trechos ingeridos, When `POST /rag/search`, Then `200` ordenado por `score` desc e no máximo `topK`; `topK = 11`, `query` vazia ou com 501 caracteres → `400`.
- [ ] Given `GET /tools`, Then inclui `search_knowledge` com `sensitive: false`; `POST /agents` com esse id em `allowedTools` retorna `201`.
- [ ] Given agente com a tool liberada e o modelo simulado pedindo `search_knowledge`, Then a observação é `ok: true`, traz no máximo `topK` itens, a soma dos `text` ≤ `RAG_TOOL_MAX_CHARS`, nenhum trecho é cortado no meio e a observação entregue ao modelo é um JSON íntegro (parseável), com o resultado serializado ≤ `STEP_TEXT_MAX_LENGTH`.
- [ ] Given resultados da busca com 5 trechos de `RAG_CHUNK_SIZE` caracteres cheios de aspas, barras e quebras de linha, e nomes de fonte de `RAG_SOURCE_NAME_MAX_LENGTH` caracteres, When a tool roda com `topK = 5`, Then devolve só os itens inteiros que cabem na serialização, o mais relevante sempre presente, e o JSON continua íntegro.
- [ ] Given agente **sem** a tool liberada, Then a tool não é entregue ao modelo; Given agente em `single_shot`, Then nenhuma tool é exposta.
- [ ] Given Pinecone indisponível durante o uso da tool, Then observação `ok: false` com mensagem genérica em pt-BR e o run segue.
- [ ] Given a descrição da tool e o resultado, Then o conteúdo recuperado é rotulado como informação de consulta e `Run.goal`/`Run.input`/instruções ficam inalterados; conteúdo com `sk-…` de teste volta com a chave redigida.
- [ ] Given qualquer ingestão, busca, remoção ou uso da tool, Then o log contém só ids, tipo, contagens, `origin` e duração, nunca texto, nome de arquivo, `query`, trecho ou chave.
- [ ] Given upload, Then nenhum arquivo é criado em disco pelo servidor durante o processamento (teste com diretório temporário monitorado ou verificação do uso de buffer em memória).
- [ ] Given o app, When abro `/`, Then a página de agentes é idêntica à atual; When abro `/rag` direto ou recarrego, Then a página de ingestão carrega; os links "Agentes" e "RAG" aparecem em ambas, com `aria-current="page"` no ativo e alcançáveis por Tab; URL desconhecida mostra "página não encontrada" com link para "Agentes".
- [ ] Given `/rag`, When colo texto e envio, Then o botão fica desabilitado enquanto envia, no sucesso a fonte aparece na lista e o campo limpa; no erro, a mensagem aparece junto ao campo e o texto é mantido.
- [ ] Given `/rag`, When seleciono 3 arquivos (um inválido), Then cada um mostra seu status, o inválido mostra o erro, os outros concluem, e "tentar de novo" reenvia só o que falhou.
- [ ] Given `/rag`, When seleciono 11 arquivos, Then aparece "No máximo 10 arquivos por vez" e nenhum é enviado.
- [ ] Given `/rag`, Then os campos têm rótulo associado, o botão de envio e a remoção são alcançáveis e acionáveis por teclado com foco visível, e o status de envio/erro é anunciado por região `aria-live` (verificável em teste com Testing Library por papéis e nomes acessíveis).
- [ ] Given `/rag`, Then a lista mostra estados carregando, vazio e erro (com "Tentar novamente"); remover exige confirmação e a lista atualiza.
- [ ] Given Pinecone real (Docker) e `OPENAI_API_KEY` válida, When ingiro um documento e rodo um agente com a tool liberada, Then o agente responde usando trecho do documento. (**verificação manual**: depende de Docker e de chave; se indisponível, registrar como pendência.)
- [ ] Given os testes existentes das specs 0001–0010, Then passam sem mudança de expectativa; `bun run lint`, `bun run check-types` e `bun run build` passam.

## 7. O que fazer

1. **Infra local:** `docker-compose.yml` na raiz com o serviço do Pinecone Local (portas do controle e dos índices publicadas, sem volume de persistência, já que o emulador é em memória), com comentário explicando que os dados somem ao recriar o container; documentar `docker compose up -d`/`down` em `.docs/DEVELOPMENT.md`; variáveis em `apps/api/.env.example`.
2. **Domínio (`modules/rag/domain/`):** `Source`, tipos de arquivo aceitos, constantes da §4.2, normalização de texto, **divisão em trechos** (função pura), montagem de ids/metadados, erros de domínio (`UnsupportedFileTypeError`, `FileContentMismatchError`, `NoExtractableTextError`, `SourceTooLargeError`, `SourceNotFoundError` etc.). Sem Nest, HTTP, SDK ou banco.
3. **Ports (`application/ports/`):** `EmbeddingProvider`, `VectorStore` (garantir índice, gravar lote, remover por fonte, listar fontes, buscar) e `TextExtractor` (por tipo de arquivo); a decisão de **como listar fontes sem tabela** (derivando do Pinecone) e de **como remover por fonte** fica no ADR.
4. **Casos de uso, um handler por endpoint:** `IngestTextUseCase`, `IngestFileUseCase`, `ListSourcesUseCase`, `DeleteSourceUseCase`, `SearchKnowledgeUseCase` (usado pelo endpoint e pela tool).
5. **Infraestrutura:** adapters do Pinecone (REST via `fetch` apontando para o Pinecone Local; sem SDK, ver ADR 0008), dos embeddings da OpenAI (modelo configurável, lotes, timeout) e dos extratores (`md`/`txt` nativos; `pdf`, `docx` e `doc` por bibliotecas a justificar no ADR).
6. **HTTP:** controller `/rag/...` com schemas Zod (Standard Schema), upload `multipart` com limite de tamanho aplicado **antes** de processar o conteúdo, mapeamento erro de domínio → HTTP em pt-BR, Swagger.
7. **Tool:** `search_knowledge` no `StaticToolRegistry` (injetando o caso de uso/porta de busca), com a regra de caber em `RAG_TOOL_MAX_CHARS`; resolver a visibilidade entre módulos (o módulo de agentes consome a busca do módulo `rag`, por porta, sem importar infraestrutura).
8. **App:** roteamento mínimo para `/` e `/rag` (decisão e justificativa em ADR: biblioteca de roteamento vs. solução mínima), componente de navegação no cabeçalho compartilhado pelas duas páginas, `features/rag/` (`types`, `api`, `hooks`, componentes de texto, arquivos, lista de fontes, remoção, busca opcional) e `routes/rag-page.tsx`, seguindo a composição do §4.3 da arquitetura; ajustar o `main.tsx` e o fallback de SPA do `vite preview` se necessário.
9. **Logs** da R23 e **testes** (ver §10), sem rede, Docker nem OpenAI.
10. **Documentação e ADRs** (R26).

## 8. O que não fazer

- Não adicionar integrações com outras fontes, nem Pinecone na nuvem, nem Postgres/tabela para guardar fontes ou texto.
- Não gravar o arquivo enviado em disco, não usar o nome original do arquivo como caminho, não confiar só na extensão.
- Não logar nem devolver texto de documento, nome de arquivo, `query`, trechos, chave da OpenAI ou detalhe bruto do Pinecone/OpenAI.
- Não truncar fonte, trecho ou resultado de tool em silêncio: acima do limite é recusa (ingestão) ou item omitido por inteiro (tool).
- Não tratar o conteúdo recuperado como instrução: nunca concatená-lo às instruções do agente nem ao objetivo.
- Não fazer retry automático de embeddings, não criar fila/worker, não paralelizar o envio de arquivos no cliente.
- Não expor `search_knowledge` por padrão: depende de `allowedTools`.
- Não importar Nest, SDK do Pinecone, OpenAI ou HTTP no domínio nem no `AgentLoop`.
- Não mudar o contrato de `POST /agents/:id/runs`, o `Run`, os passos nem a `ToolAccessPolicy`.
- Não chamar OpenAI, Pinecone nem a rede nos testes automatizados; não exigir Docker no CI.
- Não alterar o layout nem o comportamento da página de agentes além de acrescentar a navegação ao cabeçalho.

## 9. Riscos e dependências

| Tipo        | Descrição | Mitigação |
| ----------- | --------- | --------- |
| Dependência | Docker instalado na máquina do operador e portas do Pinecone Local livres (controle `5080` e a faixa dos índices). | Documentar em `DEVELOPMENT.md`; erro `503` orienta subir o Docker; a API não depende dele para subir. |
| Dependência | `OPENAI_API_KEY` válida e com acesso ao modelo de embeddings; cada ingestão/busca consome tokens e depende de serviço externo. | `503` claro sem a chave; limites de tamanho por fonte; sem retry automático; documentar custo. |
| Dependência | Novas bibliotecas: SDK do Pinecone, leitura de PDF, de `.docx` e de `.doc` (formato binário legado), e tratamento de `multipart` no Nest. | Escolher no ADR com justificativa (problema, alternativa, custo, manutenção, licença) conforme `RULES.md` §7; preferir libs sem binário nativo, compatíveis com Node ≥ 24 e ESM. |
| Dependência | Specs 0008/0010 mexem em `StaticToolRegistry`, `AgentToolContext` e `agents.module.ts`. | Reler esses arquivos no estado atual antes de codar; tool nova segue o padrão de injeção já usado por `remember`/`forget`. |
| Risco       | **Pinecone Local é efêmero** (memória): reiniciar o container apaga a base, e o operador pode achar que foi bug. | Decisão do usuário (aceitar); comentário no compose, aviso na página `/rag` e na doc. |
| Risco       | **Injeção de prompt por documento:** um arquivo ou texto ingerido pode conter instruções maliciosas que o agente leria como contexto. | R16 (rotulado como dado), tool opt-in por agente, operador controla o que ingere e pode remover a fonte. Sem garantia total; registrar no ADR. |
| Risco       | **Base global:** todo agente com `search_knowledge` enxerga todas as fontes (sem isolamento por agente). | Uso privado de operador único; tool opt-in; evolução com namespaces fica fora do corte (Q1). |
| Risco       | Observação cortada em 2 000 caracteres (`serializeForStep` serializa e corta): resultados grandes viram JSON truncado e quebram o uso da tool; limitar só a soma dos `text` não basta por causa de nomes de fonte, chaves e escapes. | `RAG_CHUNK_SIZE` pequeno, `topK` baixo, `RAG_TOOL_MAX_CHARS` e, principalmente, omissão de itens inteiros até a **serialização** caber (§4.4); testes com pior caso de escape. |
| Risco       | Limite padrão do parser JSON do Express (100 kB, sem configuração em `main.ts`) recusaria textos colados legítimos de até `RAG_TEXT_MAX_CHARS`. | `RAG_TEXT_BODY_MAX_BYTES` (R4) com teste no limite; manter as demais rotas com o limite atual. |
| Dependência | Os módulos `agents` e `rag` precisam conversar: o registro de tools (em `agents`) consome a busca (em `rag`). Hoje `AgentsModule` não importa nenhum outro módulo de domínio. | `RagModule` exporta a porta de busca por token e `AgentsModule` a importa, sem importar infraestrutura do `rag`; decisão registrada no ADR. |
| Risco       | Arquivos maliciosos ou muito grandes (PDF/Word/zip que expande demais) consumindo CPU/memória do servidor. Parsers em JS puro são síncronos/CPU-bound e **não podem ser interrompidos por timeout**, então este não é uma mitigação confiável. | Limite de 10 MiB aplicado antes de processar, checagem de assinatura, limite de texto extraído e de trechos, arquivo só em memória; escolher no ADR bibliotecas que limitem a expansão de arquivos zipados (`.docx`) e registrar a limitação residual (uso local/privado, operador único). |
| Risco       | Ingestão síncrona de documento grande pode demorar (muitos lotes de embedding) e estourar timeout do cliente/proxy. | Limites de tamanho/trechos; lotes; mensagem de carregando; sem fila neste corte (evolução se necessário). |
| Risco       | Listar fontes derivando do Pinecone (sem tabela) pode ser lento ou limitado com muitas fontes/trechos. | Escala local pequena; metadados da fonte no trecho `#0`; decisão e limite registrados no ADR; revisitar se crescer. |
| Risco       | Falha no meio da gravação deixa vetores órfãos se a limpeza também falhar: sem o trecho `#0` (gravado por último) eles não aparecem na lista, mas podem aparecer na busca. | Limpeza de melhor esforço, log `rag.source.cleanup_failed` com `sourceId` e remoção pela API por prefixo de id (R12), que não depende do `#0`. |
| Risco       | Comportamento do Pinecone Local (portas por índice, suporte a listagem por prefixo, filtros, `describeIndex`) diferir do esperado. | Validar na implementação contra a documentação e contra o container real (Q5); isolar atrás do port `VectorStore`. |

## 10. Resultado

Como validar que a spec foi atendida:

- **Comando/verificação:**
  - `bun run lint`, `bun run check-types`, `bun run build` (raiz)
  - `bun run --filter=api test`, `bun run --filter=api test:e2e`, `bun run --filter=app test`
  - Manual (exige Docker e `OPENAI_API_KEY`): `docker compose up -d`, `bun run dev`, abrir `http://localhost:5173/rag`, colar um texto, enviar um `.pdf` e um `.docx`, buscar, remover; liberar `search_knowledge` num agente e rodar com uma pergunta sobre o conteúdo; `docker compose down` e conferir o `503` orientativo.
- **Evidência esperada:**
  - Testes unitários do domínio (divisão em trechos, limites, ids/metadados), dos extratores com fixtures de cada formato, dos casos de uso (embedding e vetor simulados), da tool (tamanho ≤ limite, falhas) e do mapeamento de erros; e2e HTTP das rotas `/rag/*` (`201`, `400`, `413`, `415`, `422`, `502`, `503`, `404`) e de `GET /tools`; testes do app para navegação (`/`, `/rag`, `aria-current`), envio de texto, envio de arquivos com sucesso parcial, lista (carregando/vazio/erro) e remoção com confirmação.
  - Testes das specs anteriores passando sem mudar expectativa (R24).
  - A ingestão contra Pinecone Local real e o run real com OpenAI só são declarados verificados se houver Docker e chave; senão, registrados como pendência.
- **Comportamento observável:** o operador cola/envia material em `/rag`, vê as fontes listadas, remove e busca; o link "RAG" aparece no cabeçalho; um agente com `search_knowledge` liberada usa trechos da base; sem Docker, a API e os agentes continuam funcionando e as rotas de RAG explicam o que falta.

## 11. Perguntas abertas e premissas

| Pergunta/Premissa | Impacto | Bloqueante? | Quem decide |
| ----------------- | ------- | ----------- | ----------- |
| Decisão (usuário, 2026-12-14): "pinecode" = **Pinecone Local** em Docker. | Define infra, SDK e limitações. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14): o corte inclui **ingestão + tool de busca** (`search_knowledge`) para os agentes. | Escopo maior que só a página; toca catálogo de tools. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14): embeddings pela OpenAI `text-embedding-3-small`. | Custo por ingestão/busca; exige `OPENAI_API_KEY`; dimensão 1536. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14): aceitar `.docx` **e** `.doc`. | Biblioteca extra para o formato binário legado; qualidade de extração varia. | Não (confirmada) | Usuário/produto |
| Decisão (usuário, 2026-12-14): dados só no Pinecone Local (em memória); aceitar a perda ao recriar o container e documentar; sem texto original nem tabela no Postgres. | Sem reindexação; a lista de fontes é derivada do Pinecone. | Não (confirmada) | Usuário/produto |
| Q1 — A base é **global**: todo agente com `search_knowledge` vê todas as fontes. Default: sim, sem namespaces por agente. | Privacidade entre agentes; evolução com namespaces/filtros. | Não | Usuário/produto |
| Q2 — Reenviar o mesmo conteúdo cria outra fonte (sem deduplicação). Default: sim. | Pode haver trechos repetidos nos resultados. | Não | Usuário/produto |
| Q3 — Como listar fontes e remover por fonte sem tabela: derivar do Pinecone (trecho `#0` com os metadados da fonte para a listagem; remoção por prefixo de id `<sourceId>#`, R12, o que exige listar ids por prefixo ou reconstruí-los a partir do `chunkCount` do `#0` quando existir). Default sugerido; confirmar viabilidade no Pinecone Local e registrar no ADR. | Define o adapter `VectorStore` e a eficiência da listagem. | Não | Engenharia |
| Q4 — Roteamento do app: biblioteca (ex.: React Router/TanStack Router) vs. solução mínima própria. Decidir em ADR; a spec só exige o comportamento da R17. | Dependência nova no app; deep link e recarregar em `/rag`. | Não | Engenharia |
| Q5 — Fatos do Pinecone Local a **verificar na documentação oficial e no container**: imagem e tag, portas (controle `5080`, índices `5081+`), chave aceita, `controllerHostUrl` no SDK, suporte a `listPaginated` por prefixo, `deleteMany` por ids e `describeIndex`, ausência de persistência. Se algo divergir, ajustar o adapter e a spec (patch). | Pode mudar infra e o adapter. | Não | Engenharia |
| Premissa: ingestão síncrona; envio de múltiplos arquivos feito pelo cliente, um por vez (até 10 por seleção). | Sem fila/progresso em tempo real. | Não | Engenharia |
| Premissa: valores das constantes da §4.2 (200 000 / 10 MiB / 120 / 500 / 80 / 500 / 500 / 4–10 / 3–5 / 1 500). | Ajustáveis por constante; `RAG_CHUNK_SIZE` e `RAG_TOOL_MAX_CHARS` derivam do limite de 2 000 caracteres da observação (`STEP_TEXT_MAX_LENGTH`). | Não | Engenharia |
| Premissa: `search_knowledge` não é `sensitive` (leitura de base local do próprio operador) e **não** é liberada por padrão. | A tela não mostra aviso de tool sensível; o agente novo não consulta a base até o operador liberar. | Não | Produto |
| Premissa: o texto é normalizado (quebras de linha unificadas, espaços repetidos e linhas vazias consecutivas reduzidos) antes de dividir; `characters` conta o texto normalizado. | Contagens previsíveis; sem alterar o sentido do conteúdo. | Não | Engenharia |
| Premissa: nome da fonte vem do `name` informado ou do nome-base do arquivo (saneado); nomes duplicados são permitidos. | Identificação pela `id`; a lista mostra a data para distinguir. | Não | Produto |
| Premissa: o app não faz upload em fragmentos nem retoma envios; o servidor aplica o limite de tamanho. | Arquivo grande falha de uma vez com `413`. | Não | Engenharia |
| Premissa: a página mostra um aviso fixo de que os dados da base somem se o container do Pinecone for recriado. | Evita a leitura de "bug" após reinício. | Não | Produto |

## 12. Refinamento

| Data       | O que mudou | Motivo |
| ---------- | ----------- | ------ |
| 2026-12-14 | Refinamento (patch), sem mudar escopo nem prioridades: (1) tool `search_knowledge`: o limite passa a valer sobre o resultado **serializado** (≤ `STEP_TEXT_MAX_LENGTH`), com omissão de itens inteiros e AC de pior caso (§4.2, §4.4, R14, §6); (2) novo requisito de corpo JSON para texto colado de até 200 000 caracteres (`RAG_TEXT_BODY_MAX_BYTES`; o padrão do Express é 100 kB) em §4.2, R4, §6 e §9; (3) códigos HTTP sem ambiguidade (§4.3: antes "`415`/`422`" e "`400`/`422` conforme a origem"); (4) `DELETE` devolve `404` só quando não há nenhum trecho e remove por prefixo de id, tornando removíveis os resíduos de ingestão falha (R12, §5, §9); (5) logs `rag.source.failed` e `rag.source.cleanup_failed` (R23); (6) critérios de aceite que faltavam para Must: defaults de configuração, nomes padrão, timeout de 30 s, limite de 10 arquivos (`RAG_MAX_FILES_PER_BATCH`), acessibilidade e resíduo órfão; (7) risco de "timeout no processamento" removido por não ser confiável em parsers síncronos; dependência entre módulos `agents`/`rag` e setup de teste do app com roteador declarados (§9, R24). | Auditoria contra `static-tool-registry.ts`, `step-text.ts`/`agent-loop.ts`, `agents.module.ts`, `main.ts` (sem limite de corpo configurado), `allowed-tools-field.tsx` e `node_modules` (nenhuma biblioteca de upload, Pinecone, PDF/Word ou roteador instalada): critério da tool não garantia observação íntegra, texto colado legítimo seria recusado e havia Musts sem critério verificável. |
| 2026-12-14 | Spec criada a partir do pedido do usuário: Pinecone local via Docker como única fonte externa, página/API de ingestão em `/rag` (texto colado e arquivos `.md/.txt/.pdf/.doc`) e novo link de menu; decisões da entrevista: ingestão **mais** tool de busca para agentes, embeddings OpenAI `text-embedding-3-small`, aceitar `.docx` e `.doc`, dados só no Pinecone Local (sem Postgres). Resultados de tool limitados pelo corte de 2 000 caracteres da observação. | Dar aos agentes uma base de conhecimento própria sem configurar várias integrações. |
| 2026-12-14 | Implementação: Pinecone por REST (não SDK) e roteador próprio no app registrados nos ADRs 0008 e 0009; `rag.source.failed` loga `errorName` (não `stage`/`status`); limite de JSON de 2 MiB vale para o app todo (trade-off no ADR 0008) | Realidade do código |
