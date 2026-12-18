import { API_KEY_PREFIX, API_KEY_SECRET_BYTES, buildApiKeyPrefix } from '../domain/api-key.js';
import { CryptoApiKeyTokens } from './crypto-api-key-tokens.js';

describe('CryptoApiKeyTokens', () => {
  const tokens = new CryptoApiKeyTokens();

  it('gera segredo opaco com prefixo e entropia suficiente', () => {
    const first = tokens.generate();
    const second = tokens.generate();

    expect(first.secret.startsWith(API_KEY_PREFIX)).toBe(true);
    expect(first.secret.length - API_KEY_PREFIX.length).toBeGreaterThanOrEqual(API_KEY_SECRET_BYTES);
    expect(first.secret).not.toBe(second.secret);
    expect(first.secretHash).not.toBe(first.secret);
    expect(first.secretHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gera um prefixo exibível que não revela o segredo', () => {
    const issued = tokens.generate();
    expect(buildApiKeyPrefix(issued.secret)).toBe(issued.prefix);
    expect(issued.prefix).toContain('...');
    expect(issued.secret.startsWith(issued.prefix.replace('...', ''))).toBe(true);
    expect(issued.secret).not.toBe(issued.prefix);
  });

  it('hash é determinístico para o mesmo segredo', () => {
    expect(tokens.hash('octo_teste')).toBe(tokens.hash('octo_teste'));
    expect(tokens.hash('octo_teste')).not.toBe(tokens.hash('octo_outro'));
  });
});