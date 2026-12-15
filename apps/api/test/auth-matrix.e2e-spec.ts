import { INestApplication, RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp, configureDocs } from './../src/app.config.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { SESSIONS_REPOSITORY } from './../src/modules/auth/application/ports/sessions.repository.js';
import { USERS_REPOSITORY } from './../src/modules/auth/application/ports/users.repository.js';
import { IS_PUBLIC_KEY } from './../src/modules/auth/interface/http/public.decorator.js';
import { InMemorySessionsRepository, InMemoryUsersRepository } from './support/auth.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';

/**
 * Matriz de autenticação (R4, R38): enumera as rotas **registradas** na aplicação (não uma lista escrita à mão)
 * e exige 401 sem credencial e com credencial inválida. A única exceção é a allowlist abaixo; ampliá-la é uma
 * decisão de segurança que precisa passar por revisão.
 */
const PUBLIC_ROUTES = ['POST /auth/login', 'POST /auth/register', 'POST /webhooks/github'];
/** Montadas pelo Swagger, fora do roteador do Nest. */
const DOCS_ROUTES = ['/docs', '/docs-json'];

const VERBS = new Map<number, 'get' | 'post' | 'put' | 'delete' | 'patch'>([
  [RequestMethod.GET, 'get'],
  [RequestMethod.POST, 'post'],
  [RequestMethod.PUT, 'put'],
  [RequestMethod.DELETE, 'delete'],
  [RequestMethod.PATCH, 'patch'],
]);
const SAMPLE_UUID = '00000000-0000-4000-8000-0000000000aa';

type Route = { verb: 'get' | 'post' | 'put' | 'delete' | 'patch'; path: string; isPublic: boolean };

function joinPath(...parts: string[]): string {
  const joined = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter((part) => part !== '')
    .join('/');
  return `/${joined}`.replaceAll(/:[A-Za-z]+/g, SAMPLE_UUID);
}

function discoverRoutes(app: INestApplication): Route[] {
  const routes: Route[] = [];
  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype;
      if (!controller) continue;
      const basePath = (Reflect.getMetadata('path', controller) as string | string[] | undefined) ?? '';
      const proto = controller.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata('method', handler) as number | undefined;
        if (method === undefined) continue;
        const verb = VERBS.get(method);
        if (!verb) throw new Error(`Método HTTP sem teste na matriz: ${controller.name}.${name}`);
        const routePath = (Reflect.getMetadata('path', handler) as string | string[] | undefined) ?? '';
        const isPublic =
          Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true || Reflect.getMetadata(IS_PUBLIC_KEY, controller) === true;
        routes.push({ verb, path: joinPath(String(basePath), String(routePath)), isPublic });
      }
    }
  }
  return routes;
}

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
    const labels = routes.map((route) => `${route.verb.toUpperCase()} ${route.path}`);
    expect(routes.length).toBeGreaterThanOrEqual(25);
    expect(labels).toContain(`POST /agents/${SAMPLE_UUID}/runs/${SAMPLE_UUID}/approve`);
    expect(labels).toContain('DELETE /cache');
    expect(labels).toContain('GET /rag/sources');
    expect(labels).toContain('GET /');
  });

  it('só as rotas da allowlist são públicas', () => {
    const publicRoutes = routes
      .filter((route) => route.isPublic)
      .map((route) => `${route.verb.toUpperCase()} ${route.path}`)
      .sort();
    expect(publicRoutes).toEqual(PUBLIC_ROUTES);
  });

  it('toda rota privada responde 401 sem credencial e com credencial inválida', async () => {
    const failures: string[] = [];
    for (const route of routes.filter((candidate) => !candidate.isPublic)) {
      for (const cookie of [undefined, 'session=credencial-invalida']) {
        const req = request(app.getHttpServer())[route.verb](route.path);
        const res = await (cookie === undefined ? req : req.set('Cookie', cookie));
        if (res.status !== 401) failures.push(`${route.verb.toUpperCase()} ${route.path} → ${res.status} (cookie: ${cookie ?? 'nenhum'})`);
      }
    }
    expect(failures).toEqual([]);
  });

  it.each(DOCS_ROUTES)('%s exige sessão', async (path) => {
    await request(app.getHttpServer()).get(path).expect(401);
    await request(app.getHttpServer()).get(path).set('Cookie', 'session=credencial-invalida').expect(401);
  });
});
