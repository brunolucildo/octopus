import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from './../src/app.config.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { SESSIONS_REPOSITORY } from './../src/modules/auth/application/ports/sessions.repository.js';
import { USERS_REPOSITORY } from './../src/modules/auth/application/ports/users.repository.js';
import { InMemorySessionsRepository, InMemoryUsersRepository } from './support/auth.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { discoverRoutes, requestVerb, routeLabel, type Route } from './support/routes.js';

/**
 * Matriz de autenticação com `MCP_ENABLED=true` (spec 0016, R11). O endpoint do pacote é um `@All()` em `/mcp`.
 * A lista pública é a da matriz padrão **mais** exatamente essa rota; qualquer outra rota pública nova falha aqui.
 * Com a flag desligada, quem cobre é `auth-matrix.e2e-spec.ts`.
 */
const PUBLIC_ROUTES = ['ALL /mcp', 'POST /auth/login', 'POST /auth/register', 'POST /webhooks/github'].sort();

describe('Matriz de autenticação com o MCP ligado (e2e)', () => {
  let app: NestExpressApplication;
  let routes: Route[];

  beforeAll(async () => {
    vi.stubEnv('MCP_ENABLED', 'true');
    const { AppModule } = await import('./../src/app.module.js');
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(USERS_REPOSITORY)
      .useValue(new InMemoryUsersRepository())
      .overrideProvider(SESSIONS_REPOSITORY)
      .useValue(new InMemorySessionsRepository())
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .overrideProvider(AGENTS_REPOSITORY)
      .useValue(new InMemoryAgentsRepository())
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    routes = discoverRoutes(app);
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it('as rotas públicas são as da matriz padrão mais o endpoint /mcp', () => {
    const publicRoutes = routes
      .filter((route) => route.isPublic)
      .map(routeLabel)
      .sort();
    expect(publicRoutes).toEqual(PUBLIC_ROUTES);
  });

  it('o endpoint /mcp existe como rota registrada e responde sem cookie', async () => {
    expect(routes.map(routeLabel)).toContain('ALL /mcp');
    const res = await request(app.getHttpServer())
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    expect(res.status).toBe(200);
  });

  it('toda rota que não é pública responde 401 sem credencial e com credencial inválida', async () => {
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
});
