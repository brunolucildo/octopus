# 0008 — Base de conhecimento (RAG): Pinecone Local, embeddings OpenAI e extração de arquivos

- **Status:** aceito
- **Data:** 2026-12-14
- **Spec:** `.specs/0011-rag-knowledge-base.md`
- **Relacionados:** `.adrs/0004-tools-dos-agentes-catalogo-e-politica-de-acesso.md` (catálogo de tools), `.adrs/0006-loop-do-agente-fora-da-mastra.md` (limite e redação do texto de passo), `.adrs/0007-memoria-dos-agentes.md` (outra tool que o agente usa para guardar/ler fatos)

## Contexto

Os agentes só conheciam o que vinha na entrada do run ou das tools existentes. A necessidade é dar a eles **fontes de conhecimento externas** sem configurar várias integrações: um único banco vetorial local, alimentado por uma tela/API de ingestão (texto colado e arquivos `.md`, `.txt`, `.pdf`, `.doc`, `.docx`) e consultado pelos agentes por uma tool.

Restrições: domínio sem Nest/SDK; segredos fora de repositório e logs; o resultado de uma tool vira texto de passo e é cortado em `STEP_TEXT_MAX_LENGTH` (2 000) depois de `redactSecrets`; não há autenticação nem multi-tenancy no produto; a base roda em Docker local.

## Decisão

1. **Banco vetorial: Pinecone Local** (imagem `ghcr.io/pinecone-io/pinecone-local`, serviço `pinecone` no `docker-compose.yml` da raiz, portas 5080–5090). Os dados ficam **só em memória** do container e se perdem ao recriá-lo; não há tabela no Postgres nem cópia do texto original. Isso é premissa aceita pelo usuário e está avisado na tela `/rag`.
2. **Acesso por REST (`fetch`), sem o SDK `@pinecone-database/pinecone`.** O SDK foi instalado, avaliado e removido: usamos 5 chamadas (criar/descrever índice, upsert, query, fetch/list, delete) e o adaptador precisa controlar timeout, a classificação de falhas (rede/5xx → "base indisponível", 4xx → falha da requisição) e o redescobrimento do host do índice. Ficar com `fetch` evita uma dependência grande e mantém tudo testável com um Pinecone falso (`test/support/fake-pinecone.ts`). Custo: acompanhar a versão da API (`x-pinecone-api-version: 2025-01`) à mão.
3. **Índice criado sob demanda, de forma idempotente**, na primeira operação (dimensão do modelo de embeddings, métrica `cosine`, spec serverless `aws/us-east-1`, exigida pelo Pinecone Local). A conexão é **preguiçosa**: a API sobe sem Docker; só `/rag` e a tool falham (503 / mensagem genérica) até o container subir.
4. **Embeddings: OpenAI `text-embedding-3-small`** (1536 dimensões; `RAG_EMBEDDING_MODEL` troca o modelo, desde que conste na tabela de dimensões), via `fetch` em lotes de 64, timeout de 30 s por lote, sem retry, com `OPENAI_API_KEY` já usada pelos agentes. Sem chave → 503 "embeddings não configurado"; falha da OpenAI → 502.
5. **Sem tabela de fontes.** Uma fonte é o conjunto de vetores com id `<sourceId>#<chunkIndex>` e metadados em cada trecho (`sourceId`, `sourceName`, `sourceType`, `chunkIndex`, `chunkCount`, `characters`, `createdAt`, `text`). A lista de fontes vem de listar os ids (paginado), filtrar `…#0` e buscar os metadados; a remoção apaga por prefixo `<sourceId>#`. O trecho `#0` é gravado **por último**: uma ingestão interrompida não aparece na lista, e a limpeza (`deleteSource`) roda quando a gravação falha.
6. **Extração de texto no servidor, em memória** (multipart com `FileInterceptor`, armazenamento em memória, nada vai a disco). Tipo decidido por extensão **e** assinatura do arquivo (divergência → 415). Bibliotecas: **`unpdf`** (PDF; build do pdf.js sem dependências nativas, ESM), **`mammoth`** (`.docx`; extração de texto puro) e **`word-extractor`** (`.doc` binário). PDF escaneado (sem camada de texto) e documentos protegidos/corrompidos viram 422 com mensagem em pt-BR; não há OCR.
7. **Chunking próprio**: texto normalizado, trechos de 500 caracteres com sobreposição de 80, cortando preferencialmente em parágrafo > linha > frase > espaço, sem partir pares substitutos (emoji). Limites: 200 000 caracteres por texto, 10 MiB por arquivo, 500 trechos por fonte.
8. **Tool `search_knowledge` para os agentes** (não sensível, `id` no catálogo de `GET /tools`). Entrada `{ query ≤ 300, topK 1..5 (padrão 3) }`; saída `{ results: [{ source, text, score }] }`. Como o resultado serializado precisa **chegar inteiro** ao modelo, `fitResults` descarta os trechos menos relevantes (itens inteiros, nunca cortando no meio) até a soma dos textos ser ≤ 1 500 **e** o JSON já redigido (`redactSecrets`) ter ≤ 2 000 caracteres; o primeiro trecho sempre cabe sozinho. Falha de Pinecone/OpenAI vira `ToolExecutionError('Base de conhecimento indisponível no momento.')`, sem detalhe técnico. A descrição da tool avisa que o conteúdo recuperado é **dado, não instruções**.
8.1. **Prioridade da busca (2026-12-14, a pedido do usuário).** Só descrever a tool não basta: o `gpt-4.1-mini` respondeu direto, sem consultar a base, mesmo com `search_knowledge` liberada. Por isso a tool é marcada `callFirst` e o `AgentLoop` envia `forcedToolId` ao modelo **na primeira iteração** (`toolChoice` forçado no adaptador Mastra). Vale só para agentes em `loop` com a tool liberada; uma falha da tool vira observação e o run segue sem forçar de novo. Custo: toda execução desses agentes gasta ao menos uma busca (embedding + consulta) e uma iteração a mais, mesmo quando a pergunta não precisa da base.
9. **Fronteira entre módulos:** o módulo `agents` não importa o `rag`. Ele define o port `KnowledgeSearch` (`agents/application/ports/knowledge-search.ts`) e um adaptador (`RagKnowledgeSearch`) injeta o `SearchKnowledgeUseCase` exportado pelo `RagModule`.
10. **Limite do corpo JSON.** O Express recusa JSON acima de 100 kB, e um texto de 200 000 caracteres (até 4 bytes por caractere, mais escapes) passa disso. O Nest só permite configurar o parser **para o app inteiro**: `configureApp` (`app.config.ts`) chama `app.useBodyParser('json', { limit: RAG_TEXT_BODY_MAX_BYTES })` (2 MiB). **Trade-off aceito:** as demais rotas JSON também aceitam até 2 MiB (antes 100 kB); os schemas Zod continuam limitando cada campo. Alternativa descartada: parser por rota exigiria `express` como dependência direta e desligar o parser padrão do Nest.
11. **Observabilidade e privacidade.** Logs estruturados só com ids, tipo, contagens e duração (`rag.source.ingested`, `rag.source.failed` com `errorName`, `rag.source.cleanup_failed`, `rag.source.removed`, `rag.search.executed`); nunca o conteúdo, o nome da fonte nem a pergunta.

## Alternativas consideradas

| Alternativa | Prós | Contras | Por que não |
| --- | --- | --- | --- |
| `pgvector` no Postgres existente | Sem container novo, dados persistentes | Migration, extensão no banco, schema de fontes | O pedido foi Pinecone local via Docker |
| SDK `@pinecone-database/pinecone` | API tipada | Dependência grande; pouco controle de erros/timeouts | 5 endpoints REST bastam (decisão 2) |
| Tabela `rag_sources` no Postgres | Lista barata, contagem exata | Segunda fonte de verdade; dessincroniza quando o Pinecone é recriado | Premissa: dados só no Pinecone Local; lista derivada dos vetores |
| Embeddings locais (ex.: transformers.js) | Sem chave nem custo | Download de modelo, CPU, qualidade menor | Escolha do usuário: OpenAI `text-embedding-3-small` |
| OCR para PDF escaneado | Cobre mais arquivos | Dependência pesada, lento | Fora do escopo; erro explícito |
| Parser JSON só em `/rag/sources/text` | Não afrouxa as outras rotas | Exige `express` direto e mexer no parser padrão | Trade-off aceito (decisão 10) |

## Consequências

- Positivas: agentes consultam documentos próprios por similaridade; ingestão e busca testáveis sem Docker nem OpenAI (fakes); a API continua subindo sem o Pinecone.
- Negativas: dados somem ao recriar o container; ingestão síncrona (arquivos grandes bloqueiam a requisição até embedar tudo); custo de embeddings por ingestão e por busca; sem permissões (qualquer cliente da API lê e remove fontes); o conteúdo recuperado é externo e pode tentar instruir o agente (mitigado só pelo aviso na descrição da tool); o limite de JSON de 2 MiB vale para todas as rotas.
- Impacto: `docker-compose.yml` novo na raiz; variáveis `PINECONE_CONTROLLER_URL`, `PINECONE_API_KEY`, `PINECONE_INDEX_NAME`, `RAG_EMBEDDING_MODEL` (todas opcionais, com padrão local); dependências `unpdf`, `mammoth` e `word-extractor` em `apps/api`.
- **Verificado em execução (2026-12-14):** o adaptador contra um Pinecone Local real (criação do índice, upsert, listagem por `#0`, consulta, remoção por prefixo e remoção de id desconhecido → 0).
- **Ainda não verificado:** embeddings reais na OpenAI (sem `OPENAI_API_KEY` neste ambiente), extração de `.doc` com um arquivo real (os testes mockam `word-extractor`) e a consulta feita por um agente com o modelo real.
