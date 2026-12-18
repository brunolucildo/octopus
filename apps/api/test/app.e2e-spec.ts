import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { withTestAuth } from './support/auth.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { useTestWebSockets } from './support/websocket.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await withTestAuth(Test.createTestingModule({
      imports: [AppModule],
    }))
      // O reconciliador de runs pendentes consulta o repositório na subida: sem banco nos testes.
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .compile();

    app = moduleFixture.createNestApplication();

    useTestWebSockets(app);
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  afterEach(async () => {
    await app.close();
  });
});
