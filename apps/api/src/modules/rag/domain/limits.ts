/** Limites da base de conhecimento (spec 0011, §4.2). Valores ajustáveis por constante. */

/** Texto colado, e texto extraído de um arquivo. */
export const RAG_TEXT_MAX_CHARS = 200_000;
/** Corpo JSON de `POST /rag/sources/text`: pior caso de UTF-8 (4 bytes) e de escape JSON sobre o texto máximo. */
export const RAG_TEXT_BODY_MAX_BYTES = 2 * 1024 * 1024;
export const RAG_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const RAG_SOURCE_NAME_MAX_LENGTH = 120;
/** Pequeno de propósito: a observação de uma tool chega ao modelo cortada em 2 000 caracteres. */
export const RAG_CHUNK_SIZE = 500;
export const RAG_CHUNK_OVERLAP = 80;
export const RAG_MAX_CHUNKS_PER_SOURCE = 500;
export const RAG_QUERY_MAX_LENGTH = 500;
export const RAG_SEARCH_TOP_K_DEFAULT = 4;
export const RAG_SEARCH_TOP_K_MAX = 10;
export const RAG_TOOL_QUERY_MAX_LENGTH = 300;
export const RAG_TOOL_TOP_K_DEFAULT = 3;
export const RAG_TOOL_TOP_K_MAX = 5;
/** Teto da soma dos `text` devolvidos pela tool; o limite que vale é o da serialização (≤ STEP_TEXT_MAX_LENGTH). */
export const RAG_TOOL_MAX_CHARS = 1_500;
