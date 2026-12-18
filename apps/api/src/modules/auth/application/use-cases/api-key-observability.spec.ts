import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import type { ApiKey } from '../../domain/api-key.js';
import type { User } from '../../domain/user.js';
import { CryptoApiKeyTokens } from '../../infrastructure/crypto-api-key-tokens.js';
import type { ApiKeysRepository } from '../ports/api-keys.repository.js';
import type { UsersRepository } from '../ports/users.repository.js';
import { AuthenticateApiKeyUseCase } from './authenticate-api-key.use-case.js';
import { CreateApiKeyUseCase } from './create-api-key.use-case.js';
import { RevokeApiKeyUseCase } from './revoke-api-key.use-case.js';

function memoryRepositories(): { keys: ApiKeysRepository; users: UsersRepository } {
  const stored = new Map<string, ApiKey>();
  const user: User = {
    id: 'user-1',
    email: 'tester@example.com',
    name: 'Tester',
    passwordHash: 'hash',
    createdAt: new Date(1_700_000_000_000),
  };
  return {
    keys: {
      create: async (key) => {
        stored.set(key.id, key);
        return key;
      },
      listByUserId: async () => [...stored.values()],
      countActiveByUserId: async () => [...stored.values()].filter((key) => key.revokedAt === null).length,
      findActiveBySecretHash: async (secretHash) =>
        [...stored.values()].find((key) => key.secretHash === secretHash && key.revokedAt === null) ?? null,
      revokeByIdForUser: async (id, userId, at) => {
        const key = stored.get(id);
        if (!key || key.userId !== userId) return false;
        stored.set(id, { ...key, revokedAt: at });
        return true;
      },
      touchLastUsedAt: async (id, at) => {
        const key = stored.get(id);
        if (key) stored.set(id, { ...key, lastUsedAt: at });
      },
    },
    users: {
      findByEmail: async () => user,
      findById: async (id) => (id === user.id ? user : null),
      create: async (input) => input,
    },
  };
}

describe('observabilidade de API keys (R12)', () => {
  let log: MockInstance<Logger['log']>;
  let warn: MockInstance<Logger['warn']>;

  beforeEach(() => {
    log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registra criação, uso e revogação com metadados seguros, sem segredo/hash/Authorization', async () => {
    const { keys, users } = memoryRepositories();
    const tokens = new CryptoApiKeyTokens();
    const clock = () => 1_700_000_000_000;

    const created = await new CreateApiKeyUseCase(keys, tokens, clock).execute({
      userId: 'user-1',
      name: 'Claude local',
    });
    const authenticated = await new AuthenticateApiKeyUseCase(keys, tokens, users, clock).execute(
      created.secret,
    );
    const revoked = await new RevokeApiKeyUseCase(keys, clock).execute(created.id, 'user-1');

    expect(authenticated).not.toBeNull();
    expect(revoked).toBe(true);

    const events = [...log.mock.calls, ...warn.mock.calls].map((call) => call[0]);
    expect(events).toContainEqual(
      expect.objectContaining({
        event: 'auth.api_key.created',
        userId: 'user-1',
        apiKeyId: created.id,
        prefix: created.prefix,
        outcome: 'ok',
      }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        event: 'auth.api_key.authenticated',
        userId: 'user-1',
        apiKeyId: created.id,
        prefix: created.prefix,
        outcome: 'ok',
      }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        event: 'auth.api_key.revoked',
        userId: 'user-1',
        apiKeyId: created.id,
        outcome: 'ok',
      }),
    );

    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain(created.secret);
    expect(serialized).not.toContain(tokens.hash(created.secret));
    expect(serialized.toLowerCase()).not.toContain('authorization');
  });
});
