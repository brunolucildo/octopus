import { z } from "zod";

export const API_KEY_NAME_MAX_LENGTH = 100;
export const API_KEY_MAX_ACTIVE = 10;

/** Metadados devolvidos pela API — nunca contêm o segredo em claro. */
export const apiKeyViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
});
export type ApiKeyView = z.infer<typeof apiKeyViewSchema>;

/** O segredo em claro só existe nesta resposta, no ato da criação. */
export const createdApiKeySchema = apiKeyViewSchema.extend({ secret: z.string().min(1) });
export type CreatedApiKey = z.infer<typeof createdApiKeySchema>;
