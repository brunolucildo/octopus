import { SignupAllowlist } from './signup-allowlist.js';

export const SESSION_COOKIE_NAME = 'session';
export const DEFAULT_SESSION_TTL_HOURS = 168;
const MAX_SESSION_TTL_HOURS = 24 * 365;

/** Limites de força bruta (R6): por par e-mail + IP, por IP e de cadastros por IP. */
export const LOGIN_PAIR_MAX_FAILURES = 5;
export const LOGIN_IP_MAX_FAILURES = 30;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const REGISTER_IP_MAX_ATTEMPTS = 10;
export const REGISTER_WINDOW_MS = 60 * 60 * 1000;
/** Sessões vencidas há mais que isso são removidas oportunisticamente (R11). */
export const SESSION_PURGE_GRACE_MS = 24 * 60 * 60 * 1000;

export type AuthConfig = {
  signupAllowlist: SignupAllowlist;
  sessionTtlMs: number;
  /** Cookie `Secure` só em produção (HTTPS). */
  secureCookie: boolean;
};

/** Configuração inválida: a API não sobe. A mensagem nomeia a variável e nunca traz o valor. */
export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthConfigError';
  }
}

type Env = Record<string, string | undefined>;

export function loadAuthConfig(env: Env): AuthConfig {
  const raw = env.AUTH_SESSION_TTL_HOURS?.trim();
  let hours = DEFAULT_SESSION_TTL_HOURS;
  if (raw !== undefined && raw !== '') {
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > MAX_SESSION_TTL_HOURS) {
      throw new AuthConfigError(`AUTH_SESSION_TTL_HOURS inválida: use um inteiro entre 1 e ${MAX_SESSION_TTL_HOURS}.`);
    }
    hours = Number(raw);
  }
  return {
    signupAllowlist: SignupAllowlist.parse(env.AUTH_SIGNUP_ALLOWLIST),
    sessionTtlMs: hours * 60 * 60 * 1000,
    secureCookie: env.NODE_ENV === 'production',
  };
}
