import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import type { PasswordHasher } from '../application/ports/password-hasher.js';

export type ScryptParams = { N: number; r: number; p: number };

/** Parâmetros recomendados pela OWASP para scrypt (N=2^15, r=8, p=3: ~32 MiB por hash). */
export const DEFAULT_SCRYPT_PARAMS: ScryptParams = { N: 32_768, r: 8, p: 3 };
const KEY_LENGTH = 64;
const SALT_LENGTH = 16;

function derive(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

function optionsFor({ N, r, p }: ScryptParams): ScryptOptions {
  return { N, r, p, maxmem: 256 * N * r };
}

/**
 * Hash lento com sal por usuário (R5), sem dependência nova (Q6). Formato: `scrypt$N$r$p$sal$hash`; os parâmetros
 * viajam no hash, então aumentar o custo no futuro não invalida senhas antigas.
 */
export class ScryptPasswordHasher implements PasswordHasher {
  constructor(private readonly params: ScryptParams = DEFAULT_SCRYPT_PARAMS) {}

  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_LENGTH);
    const key = await derive(password, salt, optionsFor(this.params));
    const { N, r, p } = this.params;
    return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
  }

  async verify(password: string, hash: string): Promise<boolean> {
    const parts = hash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, saltB64, keyB64] = parts;
    const params = { N: Number(n), r: Number(r), p: Number(p) };
    if (![params.N, params.r, params.p].every((value) => Number.isSafeInteger(value) && value > 0)) return false;
    const expected = Buffer.from(keyB64 ?? '', 'base64');
    if (expected.length !== KEY_LENGTH) return false;
    try {
      const actual = await derive(password, Buffer.from(saltB64 ?? '', 'base64'), optionsFor(params));
      return timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }
}
