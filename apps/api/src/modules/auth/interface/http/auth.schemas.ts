import { z } from 'zod';
import { EMAIL_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, USER_NAME_MAX_LENGTH } from '../../domain/user.js';

const emailSchema = z
  .string({ error: 'E-mail deve ser um texto.' })
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX_LENGTH, `E-mail deve ter no máximo ${EMAIL_MAX_LENGTH} caracteres.`)
  .pipe(z.email('E-mail inválido.'));

export const registerSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string({ error: 'Senha deve ser um texto.' })
    .min(PASSWORD_MIN_LENGTH, `Senha deve ter no mínimo ${PASSWORD_MIN_LENGTH} caracteres.`)
    .max(PASSWORD_MAX_LENGTH, `Senha deve ter no máximo ${PASSWORD_MAX_LENGTH} caracteres.`),
  name: z
    .string({ error: 'Nome deve ser um texto.' })
    .trim()
    .min(1, 'Nome não pode ser vazio.')
    .max(USER_NAME_MAX_LENGTH, `Nome deve ter no máximo ${USER_NAME_MAX_LENGTH} caracteres.`)
    .nullable()
    .optional(),
});

/** No login não se repete a política de senha (não revela regra): só o teto que evita DoS no hash. */
export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string({ error: 'Senha deve ser um texto.' })
    .min(1, 'Senha é obrigatória.')
    .max(PASSWORD_MAX_LENGTH, `Senha deve ter no máximo ${PASSWORD_MAX_LENGTH} caracteres.`),
});

export type RegisterBody = z.infer<typeof registerSchema>;
export type LoginBody = z.infer<typeof loginSchema>;
