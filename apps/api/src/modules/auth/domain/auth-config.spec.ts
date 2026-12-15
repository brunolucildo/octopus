import { AuthConfigError, DEFAULT_SESSION_TTL_HOURS, loadAuthConfig } from './auth-config.js';

describe('loadAuthConfig', () => {
  it('usa 7 dias de sessão, cadastro fechado e cookie sem Secure por padrão', () => {
    const config = loadAuthConfig({});
    expect(config.sessionTtlMs).toBe(DEFAULT_SESSION_TTL_HOURS * 3_600_000);
    expect(config.signupAllowlist.isEmpty).toBe(true);
    expect(config.secureCookie).toBe(false);
  });

  it('lê a allowlist, o TTL e marca o cookie como Secure em produção', () => {
    const config = loadAuthConfig({ AUTH_SIGNUP_ALLOWLIST: '@example.com', AUTH_SESSION_TTL_HOURS: '8', NODE_ENV: 'production' });
    expect(config.signupAllowlist.allows('a@example.com')).toBe(true);
    expect(config.sessionTtlMs).toBe(8 * 3_600_000);
    expect(config.secureCookie).toBe(true);
  });

  it.each(['abc', '0', '-1', '1.5', '99999'])('TTL inválido (%s) impede a API de subir, nomeando a variável', (value) => {
    expect(() => loadAuthConfig({ AUTH_SESSION_TTL_HOURS: value })).toThrow(AuthConfigError);
    expect(() => loadAuthConfig({ AUTH_SESSION_TTL_HOURS: value })).toThrow(/AUTH_SESSION_TTL_HOURS/);
  });
});
