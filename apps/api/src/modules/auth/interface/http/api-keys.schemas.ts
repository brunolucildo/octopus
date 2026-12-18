import { z } from 'zod';
import { API_KEY_NAME_MAX_LENGTH } from '../../domain/api-key.js';

export const createApiKeySchema = z.strictObject({
  name: z
    .string({ error: 'Nome deve ser um texto.' })
    .trim()
    .min(1, 'Nome é obrigatório.')
    .max(API_KEY_NAME_MAX_LENGTH, `Nome deve ter no máximo ${API_KEY_NAME_MAX_LENGTH} caracteres.`),
});

export type CreateApiKeyBody = z.infer<typeof createApiKeySchema>;

export const apiKeyIdSchema = z.uuid('Id da chave de API inválido.');

export type ApiKeyId = z.infer<typeof apiKeyIdSchema>;