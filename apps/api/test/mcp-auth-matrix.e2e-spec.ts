import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from './../src/app.config.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { API_KEYS_REPOSITORY } from './../src/modules/auth/application/ports/api-keys.repository.js';
import { API_KEY_TOKENS } from './../src/modules/auth/application/ports/api-key-tokens.js';
import { USERS_REPOSITORY } from './../src/modules/auth/application/ports/users.repository.js';
import { CryptoApiKeyTokens } from './../src/modules/auth/infrastructure/crypto-api-key-tokens.js';
import { InMemoryApiKeysRepository } from './support/in-memory-api-keys.repository.js';
import { InMemorySessionsRepository, InMemoryUsersRepository, TEST_USER } from './support/auth.js';
import { SESSIONS_REPOSITORY } from './../src/modules/auth/application/ports/sessions.repository.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { discoverRoutes, routeLabel } from './support/routes.js';

const PUBLIC_ROUTES = ['POST /auth/login', 'POST /auth/register', 'POST /webhooks/github'].sort();

describe('Matriz de autenticao do MCP com API key (e2e)', () => {
  let app: NestExpressApplication;
  let repo: InMemoryApiKeysRepository;
  let tokens: CryptoApiKeyTokens;
  let secret: string;

  beforeAll(async () => {
    vi.stubEnv('MCP_ENABLED', 'true');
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
    const issued = tokens.generate();
    secret = issued.secret;
    await repo.create({
      id: '00000000-0000-4000-8000-0000000000aa',
      userId: TEST_USER.id,
      name: 'MCP',
      prefix: issued.prefix,
      secretHash: issued.secretHash,
      createdAt: new Date(),
      revokedAt: null,
      lastUsedAt: null,
    });

    const { AppModule } = await import('./../src/app.module.js');
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(USERS_REPOSITORY)
      .useValue(users)
      .overrideProvider(SESSIONS_REPOSITORY)
      .useValue(new InMemorySessionsRepository())
      .overrideProvider(API_KEYS_REPOSITORY)
      .useValue(repo)
      .overrideProvider(API_KEY_TOKENS)
      .useValue(tokens)
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .overrideProvider(AGENTS_REPOSITORY)
      .useValue(new InMemoryAgentsRepository())
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it('o MCP nao aparece como rota publica por sessao', () => {
    const publicRoutes = discoverRoutes(app)
      .filter((route) => route.isPublic)
      .map(routeLabel)
      .sort();
    expect(publicRoutes).toEqual(PUBLIC_ROUTES);
  });

  it('aceita tools/list com Bearer de key ativa', async () => {
    const res = await request(app.getHttpServer())
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .set('Authorization', `Bearer ${secret}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(res.status).toBe(200);
  });

  it.each([
    ['sem header', undefined],
    ['Bearer vazio', 'Bearer '],
    ['Basic', 'Basic abc'],
    ['chave inexistente', `Bearer ${'octo_inexistente'}`],
  ])('rejeita %s com 401', async (_label, authorization) => {
    const req = request(app.getHttpServer())
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json');
    if (authorization !== undefined) req.set('Authorization', authorization);
    const res = await req.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(res.status).toBe(401);
  });

  it('rejeita cookie de sessao sem Bearer com 401', async () => {
    const res = await request(app.getHttpServer())
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .set('Cookie', 'session=credencial-invalida')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(res.status).toBe(401);
  });

  it('rejeita chave revogada com 401', async () => {
    const id = '00000000-0000-4000-8000-0000000000aa';
    const key = repo.keys.get(id)!;
    repo.keys.set(id, { ...key, revokedAt: new Date() });
    const res = await request(app.getHttpServer())
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .set('Authorization', `Bearer ${secret}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(res.status).toBe(401);
  });
});