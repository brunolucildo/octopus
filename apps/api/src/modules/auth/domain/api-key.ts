export const API_KEY_PREFIX = 'octo_';
export const API_KEY_NAME_MAX_LENGTH = 100;
export const API_KEY_MAX_ACTIVE_PER_USER = 10;
/** Bytes aleatórios do segredo (>=32 conforme spec). */
export const API_KEY_SECRET_BYTES = 32;
/** Quantidade de caracteres do segredo (após o prefixo) expostos no prefixo exibido. */
export const API_KEY_VISIBLE_SECRET_CHARS = 6;

export type ApiKey = {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  secretHash: string;
  createdAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
};

/** O que a API devolve ao listar (nunca segredo/hash). */
export type ApiKeyView = {
  id: string;
  name: string;
  prefix: string;
  createdAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
};

/** Resposta da criação: segredo em claro apenas aqui. */
export type CreatedApiKey = ApiKeyView & { secret: string };

export function toApiKeyView(key: ApiKey): ApiKeyView {
  return {
    id: key.id,
    name: key.name,
    prefix: key.prefix,
    createdAt: key.createdAt,
    revokedAt: key.revokedAt,
    lastUsedAt: key.lastUsedAt,
  };
}

export function isApiKeyActive(key: ApiKey): boolean {
  return key.revokedAt === null;
}

export function buildApiKeyPrefix(secret: string): string {
  // O segredo começa com "octo_"; exibimos o prefixo fixo + primeiros chars da parte aleatória.
  const randomPart = secret.slice(API_KEY_PREFIX.length);
  return `${API_KEY_PREFIX}${randomPart.slice(0, API_KEY_VISIBLE_SECRET_CHARS)}...`;
}