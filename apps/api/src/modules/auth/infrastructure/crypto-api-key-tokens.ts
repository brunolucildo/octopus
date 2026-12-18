import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { ApiKeyTokens, IssuedApiKeySecret } from '../application/ports/api-key-tokens.js';
import { API_KEY_PREFIX, API_KEY_SECRET_BYTES, buildApiKeyPrefix } from '../domain/api-key.js';

@Injectable()
export class CryptoApiKeyTokens implements ApiKeyTokens {
  generate(): IssuedApiKeySecret {
    const secret = `${API_KEY_PREFIX}${randomBytes(API_KEY_SECRET_BYTES).toString('base64url')}`;
    return { secret, secretHash: this.hash(secret), prefix: buildApiKeyPrefix(secret) };
  }

  hash(secret: string): string {
    return createHash('sha256').update(secret).digest('hex');
  }
}