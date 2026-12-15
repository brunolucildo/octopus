import { normalizeEmail } from './user.js';

/**
 * Quem pode criar conta (R2). Entradas separadas por vírgula: `pessoa@dominio.com` (e-mail exato) ou
 * `@dominio.com` (o domínio exato, sem subdomínios). Lista vazia = cadastro fechado.
 */
export class SignupAllowlist {
  private constructor(
    private readonly emails: ReadonlySet<string>,
    private readonly domains: ReadonlySet<string>,
  ) {}

  static parse(raw: string | undefined): SignupAllowlist {
    const emails = new Set<string>();
    const domains = new Set<string>();
    for (const entry of (raw ?? '').split(',')) {
      const value = entry.trim().toLowerCase();
      if (value === '') continue;
      if (value.startsWith('@')) {
        if (value.length > 1) domains.add(value.slice(1));
      } else {
        emails.add(value);
      }
    }
    return new SignupAllowlist(emails, domains);
  }

  get isEmpty(): boolean {
    return this.emails.size === 0 && this.domains.size === 0;
  }

  allows(email: string): boolean {
    const normalized = normalizeEmail(email);
    if (this.emails.has(normalized)) return true;
    const at = normalized.lastIndexOf('@');
    return at > 0 && this.domains.has(normalized.slice(at + 1));
  }
}
