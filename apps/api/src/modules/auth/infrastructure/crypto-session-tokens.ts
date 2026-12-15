import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { IssuedToken, SessionTokens } from '../application/ports/session-tokens.js';

@Injectable()
export class CryptoSessionTokens implements SessionTokens {
  generate(): IssuedToken {
    const token = randomBytes(32).toString('base64url');
    return { token, tokenHash: this.hash(token) };
  }

  hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
