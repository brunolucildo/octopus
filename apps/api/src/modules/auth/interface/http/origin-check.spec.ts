import { isOriginAllowed } from './origin-check.js';
import { readCookie } from './cookies.js';

const allowed = ['http://localhost:5173'];

describe('isOriginAllowed', () => {
  it('GET nunca é barrado', () => {
    expect(isOriginAllowed('GET', 'http://evil.example', 'localhost:3002', allowed)).toBe(true);
  });

  it.each(['POST', 'PATCH', 'DELETE', 'PUT'])('%s de origem fora de CORS_ORIGINS é barrado', (method) => {
    expect(isOriginAllowed(method, 'http://evil.example', 'localhost:3002', allowed)).toBe(false);
  });

  it('origem permitida, a própria API e requisição sem Origin passam', () => {
    expect(isOriginAllowed('POST', 'http://localhost:5173', 'localhost:3002', allowed)).toBe(true);
    expect(isOriginAllowed('POST', 'http://localhost:3002', 'localhost:3002', allowed)).toBe(true);
    expect(isOriginAllowed('POST', undefined, 'localhost:3002', allowed)).toBe(true);
  });

  it('Origin malformado é barrado', () => {
    expect(isOriginAllowed('POST', 'não-é-url', 'localhost:3002', allowed)).toBe(false);
  });
});

describe('readCookie', () => {
  it('lê o cookie pelo nome e ignora os outros', () => {
    expect(readCookie('a=1; session=abc%20def; b=2', 'session')).toBe('abc def');
    expect(readCookie('a=1', 'session')).toBe('');
    expect(readCookie(undefined, 'session')).toBe('');
  });

  it('valor malformado vira texto vazio', () => {
    expect(readCookie('session=%E0%A4%A', 'session')).toBe('');
  });
});
