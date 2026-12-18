import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp, configureDocs } from './../src/app.config.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { SESSIONS_REPOSITORY } from './../src/modules/auth/application/ports/sessions.repository.js';
import { USERS_REPOSITORY } from './../src/modules/auth/application/ports/users.repository.js';
import { InMemorySessionsRepository, InMemoryUsersRepository } from './support/auth.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { discoverRoutes, requestVerb, routeLabel, SAMPLE_UUID, type Route } from './support/routes.js';

/**
 * Matriz de autenticação (R4, R38): enumera as rotas **registradas** na aplicação (não uma lista escrita à mão)
 * e exige 401 sem credencial e com credencial inválida. A única exceção é a allowlist abaixo; ampliá-la é uma
 * decisão de segurança que precisa passar por revisão.
 */
const PUBLIC_ROUTES = ['POST /auth/login', 'POST /auth/register', 'POST /webhooks/github'];
/** Montadas pelo Swagger, fora do roteador do Nest. */
const DOCS_ROUTES = ['/docs', '/docs-json'];

describe('Matriz de autenticação (e2e)', () => {
  let app: NestExpressApplication;
  let routes: Route[];

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(USERS_REPOSITORY)
      .useValue(new InMemoryUsersRepository())
      .overrideProvider(SESSIONS_REPOSITORY)
      .useValue(new InMemorySessionsRepository())
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    configureDocs(app);
    await app.init();
    routes = discoverRoutes(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('descobre as rotas reais da aplicação (inclui agentes, runs, memórias, RAG, cache, tools e auth)', () => {
    const labels = routes.map(routeLabel);
    expect(routes.length).toBeGreaterThanOrEqual(25);
    expect(labels).toContain(`POST /agents/${SAMPLE_UUID}/runs/${SAMPLE_UUID}/approve`);
    expect(labels).toContain('DELETE /cache');
    expect(labels).toContain('GET /rag/sources');
    expect(labels).toContain('GET /');
    // Agente pessoal (spec 0022, R2): todas privadas, sem rota pública nova.
    expect(labels).toContain('POST /personal-ai/chat');
    expect(labels).toContain('POST /personal-ai/chat/audio');
    expect(labels).toContain(`POST /personal-ai/approvals/${SAMPLE_UUID}/approve`);
    expect(labels).toContain('GET /personal-ai/conversations');
  });

  it('só as rotas da allowlist são públicas', () => {
    const publicRoutes = routes
      .filter((route) => route.isPublic)
      .map(routeLabel)
      .sort();
    expect(publicRoutes).toEqual(PUBLIC_ROUTES);
  });

  it('com MCP_ENABLED desligado (padrão) o endpoint /mcp não existe (spec 0016, R1 e R11)', async () => {
    expect(routes.map(routeLabel).filter((label) => label.endsWith(' /mcp'))).toEqual([]);
    await request(app.getHttpServer()).post('/mcp').send({}).expect(404);
  });

  it('toda rota privada responde 401 sem credencial e com credencial inválida', async () => {
    const failures: string[] = [];
    for (const route of routes.filter((candidate) => !candidate.isPublic)) {
      for (const cookie of [undefined, 'session=credencial-invalida']) {
        const req = request(app.getHttpServer())[requestVerb(route)](route.path);
        const res = await (cookie === undefined ? req : req.set('Cookie', cookie));
        if (res.status !== 401) failures.push(`${routeLabel(route)} → ${res.status} (cookie: ${cookie ?? 'nenhum'})`);
      }
    }
    expect(failures).toEqual([]);
  });

  it.each(DOCS_ROUTES)('%s exige sessão', async (path) => {
    await request(app.getHttpServer()).get(path).expect(401);
    await request(app.getHttpServer()).get(path).set('Cookie', 'session=credencial-invalida').expect(401);
  });
});
