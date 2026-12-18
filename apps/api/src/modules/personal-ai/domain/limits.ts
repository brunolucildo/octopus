/** Limites do agente pessoal (spec 0022). Mudar um número aqui muda o contrato da API e dos testes. */
export const PAI_MESSAGE_MAX_LENGTH = 10_000;
export const PAI_TITLE_MAX_LENGTH = 60;

export const PAI_AUDIO_MAX_BYTES = 10 * 1024 * 1024;
export const PAI_AUDIO_MAX_SECONDS = 120;
/** O TTS cobre até este tanto de texto; acima, a resposta vem só em texto com aviso (R4). */
export const PAI_TTS_MAX_CHARS = 4_000;

export const PAI_DB_MAX_ROWS = 200;
export const PAI_DB_MAX_RESULT_BYTES = 64 * 1024;
export const PAI_DB_SQL_MAX_LENGTH = 8_000;
export const PAI_AUDIT_PARAM_MAX_LENGTH = 200;
export const PAI_DB_STATEMENT_TIMEOUT_MS = 10_000;
export const PAI_DB_LOCK_TIMEOUT_MS = 3_000;
export const PAI_AGENT_SCHEMA = 'personal_ai';

export const PAI_APPROVAL_TTL_MS = 10 * 60_000;

export const PAI_MAX_ITERATIONS_NOTE = 8;
export const PAI_TURN_TIMEOUT_MS = 60_000;

export const PAI_MEMORY_CONTENT_MAX_LENGTH = 500;
export const PAI_MEMORY_MAX_PER_USER = 500;
export const PAI_MEMORY_EXTRACT_MAX_PER_TURN = 5;

export const PAI_CHUNK_SIZE = 500;
export const PAI_CHUNK_OVERLAP = 80;
export const PAI_KNOWLEDGE_TEXT_MAX_CHARS = 20_000;
export const PAI_RECALL_TOP_K_DEFAULT = 4;
export const PAI_RECALL_TOP_K_MAX = 10;
export const PAI_VECTOR_NAMESPACE = 'personal-ai';

export const PAI_FETCH_TIMEOUT_MS = 10_000;
export const PAI_FETCH_MAX_BYTES = 1024 * 1024;
export const PAI_FETCH_MAX_REDIRECTS = 3;
export const PAI_FETCH_RESULT_MAX_CHARS = 6_000;

export const PAI_HISTORY_TURNS_IN_CONTEXT = 12;
