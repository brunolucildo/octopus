import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { configureApp } from './../src/app.config.js';
import { API_KEYS_REPOSITORY } from './../src/modules/auth/application/ports/api-keys.repository.js';
import { USERS_REPOSITORY } from './../src/modules/auth/application/ports/users.repository.js';
import { API_KEY_TOKENS } from './../src/modules/auth/application/ports/api-key-tokens.js';
import { CryptoApiKeyTokens } from './../src/modules/auth/infrastructure/crypto-api-key-tokens.js';
import { InMemoryApiKeysRepository } from './support/in-memory-api-keys.repository.js';
import { InMemoryUsersRepository, TEST_USER, withTestAuth } from './support/auth.js';

describe('API keys por conta (e2e)', () => {
  let app: NestExpressApplication;
  let repo: InMemoryApiKeysRepository;
  let tokens: CryptoApiKeyTokens;

  beforeAll(async () => {
    repo = new InMemoryApiKeysRepository();
    tokens = new CryptoApiKeyTokens();
    const users = new InMemoryUsersRepository();
    users.users.set(TEST_USER.id, {
      id: TEST_USER.id,
      email: TEST_USER.email,
      name: TEST_USER.name,
      passwordHash: 'hash',
      createdAt: new Date(),
    });
    const { AppModule } = await import('./../src/app.module.js');
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(API_KEYS_REPOSITORY)
      .useValue(repo)
      .overrideProvider(USERS_REPOSITORY)
      .useValue(users)
      .overrideProvider(API_KEY_TOKENS)
      .useValue(tokens);
    const moduleFixture = await withTestAuth(builder).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  beforeEach(() => {
    repo.keys.clear();
  });

  afterAll(async () => {
    await app.close();
  });

  it('cria uma chave e devolve o segredo apenas na criação', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/api-keys')
      .send({ name: 'Claude local' })
      .expect(201);
    expect(res.body).toMatchObject({ name: 'Claude local' });
    expect(typeof res.body.secret).toBe('string');
    expect(res.body.secret).toMatch(/^octo_/);
    expect(res.body).not.toHaveProperty('secretHash');

    const list = await request(app.getHttpServer()).get('/auth/api-keys').expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).not.toHaveProperty('secret');
    expect(list.body[0]).not.toHaveProperty('secretHash');
  });

  it('valida nome e respeita limite de 10 chaves ativas', async () => {
    await request(app.getHttpServer()).post('/auth/api-keys').send({ name: ' ' }).expect(400);
    for (let i = 0; i < 10; i += 1) {
      await request(app.getHttpServer()).post('/auth/api-keys').send({ name: `key-${i}` }).expect(201);
    }
    const blocked = await request(app.getHttpServer()).post('/auth/api-keys').send({ name: 'excedeu' }).expect(409);
    expect(blocked.body.message).toContain('Limite');
  });

  it('revoga de forma idempotente', async () => {
    const created = await request(app.getHttpServer()).post('/auth/api-keys').send({ name: 'revogar' }).expect(201);
    await request(app.getHttpServer()).delete(`/auth/api-keys/${created.body.id}`).expect(204);
    const viewed = await request(app.getHttpServer()).get('/auth/api-keys').expect(200);
    expect(viewed.body.find((key: { id: string }) => key.id === created.body.id).revokedAt).not.toBeNull();
    await request(app.getHttpServer()).delete(`/auth/api-keys/${created.body.id}`).expect(204);
  });

  it('não encontra chave de outro usuário e não lista chaves alheias', async () => {
    const created = await request(app.getHttpServer()).post('/auth/api-keys').send({ name: 'minha' }).expect(201);
    const otherId = created.body.id;
    // Outro usuário é simulado apenas no repositório: a conta atual não pode ver/revogar.
    repo.keys.get(otherId)!.userId = '00000000-0000-4000-8000-000000000099';
    await request(app.getHttpServer()).get('/auth/api-keys').expect(200).expect((res) => {
      expect(res.body).toHaveLength(0);
    });
    await request(app.getHttpServer()).delete(`/auth/api-keys/${otherId}`).expect(404);
  });
});