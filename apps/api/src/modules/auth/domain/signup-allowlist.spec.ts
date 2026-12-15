import { SignupAllowlist } from './signup-allowlist.js';

describe('SignupAllowlist', () => {
  it('lista vazia ou ausente fecha o cadastro', () => {
    expect(SignupAllowlist.parse(undefined).allows('a@example.com')).toBe(false);
    expect(SignupAllowlist.parse('  ,  ').allows('a@example.com')).toBe(false);
    expect(SignupAllowlist.parse('').isEmpty).toBe(true);
  });

  it('entrada @dominio vale para o domínio exato, sem subdomínios', () => {
    const list = SignupAllowlist.parse('@example.com');
    expect(list.allows('a@example.com')).toBe(true);
    expect(list.allows('A@EXAMPLE.COM')).toBe(true);
    expect(list.allows('a@filial.example.com')).toBe(false);
    expect(list.allows('a@example.com.evil.com')).toBe(false);
    expect(list.allows('a@outro.com')).toBe(false);
  });

  it('entrada de e-mail exato libera só aquele e-mail', () => {
    const list = SignupAllowlist.parse('ana@example.com, @corp.example.org');
    expect(list.allows('ana@example.com')).toBe(true);
    expect(list.allows('bia@example.com')).toBe(false);
    expect(list.isEmpty).toBe(false);
  });

  it('e-mail sem arroba nunca casa', () => {
    expect(SignupAllowlist.parse('@example.com').allows('example.com')).toBe(false);
  });
});
