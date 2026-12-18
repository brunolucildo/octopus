import { describe, expect, it } from 'vitest';
import { isForbiddenAddress, validateFetchUrl } from './ip-guard.js';

describe('isForbiddenAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::7f00:1',
    '2002:7f00:1::1',
  ])('bloqueia %s', (address) => {
    expect(isForbiddenAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    'libera %s',
    (address) => {
      expect(isForbiddenAddress(address)).toBe(false);
    },
  );

  it('trata texto que não é IP como proibido', () => {
    expect(isForbiddenAddress('localhost')).toBe(true);
    expect(isForbiddenAddress('')).toBe(true);
  });
});

describe('validateFetchUrl', () => {
  it('aceita http e https', () => {
    expect(validateFetchUrl('https://example.com/a?b=1')).toBeInstanceOf(URL);
    expect(validateFetchUrl('http://example.com')).toBeInstanceOf(URL);
  });

  it.each(['file:///etc/passwd', 'ftp://example.com', 'javascript:alert(1)', 'nao e url', 'https://user:pw@example.com'])(
    'recusa %s',
    (raw) => {
      expect(typeof validateFetchUrl(raw)).toBe('string');
    },
  );
});
