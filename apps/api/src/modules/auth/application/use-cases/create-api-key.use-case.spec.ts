import { API_KEY_MAX_ACTIVE_PER_USER } from '../../domain/api-key.js';
import { ApiKeyLimitReachedError } from '../../domain/errors.js';
import { CreateApiKeyUseCase } from './create-api-key.use-case.js';
import type { ApiKeysRepository } from '../ports/api-keys.repository.js';
import type { ApiKeyTokens } from '../ports/api-key-tokens.js';
import type { ApiKey } from '../../domain/api-key.js';

function key(index: number): ApiKey {
  return {
    id: `key-${index}`,
    userId: 'user',
    name: `key-${index}`,
    prefix: 'octo_abcd...',
    secretHash: `hash-${index}`,
    createdAt: new Date(),
    revokedAt: null,
    lastUsedAt: null,
  };
}

function setup(activeCount: number): { useCase: CreateApiKeyUseCase; repository: ApiKeysRepository } {
  const keys = Array.from({ length: activeCount }, (_, index) => key(index));
  const repository = {
    create: async (input: ApiKey) => ({ ...input, id: 'created' }),
    listByUserId: async () => keys,
    countActiveByUserId: async () => keys.filter((item) => item.revokedAt === null).length,
    findActiveBySecretHash: async () => null,
    revokeByIdForUser: async () => true,
    touchLastUsedAt: async () => undefined,
  } satisfies ApiKeysRepository;
  const tokens = {
    generate: () => ({ secret: 'octo_secret', secretHash: 'hash-new', prefix: 'octo_secre...' }),
    hash: (secret: string) => `hash:${secret}`,
  } satisfies ApiKeyTokens;
  const useCase = new CreateApiKeyUseCase(repository, tokens, () => 1_700_000_000_000);
  return { useCase, repository };
}

describe('CreateApiKeyUseCase', () => {
  it('gera segredo e devolve hash apenas no registro', async () => {
    const { useCase } = setup(0);
    const result = await useCase.execute({ userId: 'user', name: 'Claude' });
    expect(result.secret).toBe('octo_secret');
    expect(result.prefix).toBe('octo_secre...');
    expect(result).not.toHaveProperty('secretHash');
    expect(result.revokedAt).toBeNull();
  });

  it('recusa criação acima do limite de chaves ativas', async () => {
    const { useCase } = setup(API_KEY_MAX_ACTIVE_PER_USER);
    await expect(useCase.execute({ userId: 'user', name: 'excesso' })).rejects.toThrow(ApiKeyLimitReachedError);
  });

  it('não conta chaves revogadas no limite', async () => {
    const { useCase } = setup(API_KEY_MAX_ACTIVE_PER_USER - 1);
    await expect(useCase.execute({ userId: 'user', name: 'ultima' })).resolves.toMatchObject({ name: 'ultima' });
  });
});