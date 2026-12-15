export const PASSWORD_MIN_LENGTH = 10;
/** O máximo evita DoS no hash lento (R5). */
export const PASSWORD_MAX_LENGTH = 128;
export const USER_NAME_MAX_LENGTH = 120;
export const EMAIL_MAX_LENGTH = 254;

export type User = {
  id: string;
  email: string;
  name: string | null;
  passwordHash: string;
  createdAt: Date;
};

/** O que a API devolve e o guard anexa à requisição: nunca o hash. */
export type AuthUser = { id: string; email: string; name: string | null };

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function toAuthUser(user: User): AuthUser {
  return { id: user.id, email: user.email, name: user.name };
}
