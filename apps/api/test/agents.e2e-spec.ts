import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { withTestAuth } from './support/auth.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { useTestWebSockets } from './support/websocket.js';

describe('Agents (e2e)', () => {
  let app: INestApplication<App>;
  let repo: InMemoryAgentsRepository;

  beforeEach(async () => {
    repo = new InMemoryAgentsRepository();
    const moduleFixture: TestingModule = await withTestAuth(Test.createTestingModule({
      imports: [AppModule],
    }))
      .overrideProvider(AGENTS_REPOSITORY)
      .useValue(repo)
      // O reconciliador de runs pendentes consulta o repositório na subida: sem banco nos testes.
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .compile();

    app = moduleFixture.createNestApplication();

    useTestWebSockets(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('POST /agents cria agente válido', async () => {
    const res = await request(app.getHttpServer())
      .post('/agents')
      .send({
        name: '  Agente Suporte  ',
        description: 'Atende clientes',
        instructions: 'Responda de forma educada.',
        trigger: { type: 'webhook', config: { endpoint: 'https://example.com/hook' } },
      })
      .expect(201);

    expect(res.body).toMatchObject({
      name: 'Agente Suporte',
      description: 'Atende clientes',
      instructions: 'Responda de forma educada.',
      model: 'gpt-4.1-mini',
      temperature: 1,
      trigger: { type: 'webhook', config: { endpoint: 'https://example.com/hook' } },
      status: 'active',
    });
    expect(res.body.id).toMatch(/[0-9a-f-]{36}/i);
    expect(res.body.createdAt).toBeTruthy();
    expect(res.body.updatedAt).toBeTruthy();
  });

  it('POST /agents aceita model customizado e normaliza espaços', async () => {
    const res = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Com Modelo', instructions: 'i', model: '  gpt-4o-mini  ' })
      .expect(201);

    expect(res.body.model).toBe('gpt-4o-mini');
  });

  it('PATCH /agents/:id atualiza o model', async () => {
    const created = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'A9', instructions: 'i' })
      .expect(201);

    const updated = await request(app.getHttpServer())
      .patch(`/agents/${created.body.id}`)
      .send({ model: 'gpt-4o' })
      .expect(200);

    expect(updated.body.model).toBe('gpt-4o');
  });

  it('POST /agents usa temperature 1 por padrão e aceita um valor customizado', async () => {
    const padrao = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Temp Padrao', instructions: 'i' })
      .expect(201);
    expect(padrao.body.temperature).toBe(1);

    const custom = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Temp Custom', instructions: 'i', temperature: 0.3 })
      .expect(201);
    expect(custom.body.temperature).toBe(0.3);
  });

  it('PATCH /agents/:id atualiza a temperature sem mexer nos outros campos', async () => {
    const created = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Temp Patch', instructions: 'i', model: 'gpt-4o' })
      .expect(201);

    const updated = await request(app.getHttpServer())
      .patch(`/agents/${created.body.id}`)
      .send({ temperature: 1.7 })
      .expect(200);

    expect(updated.body.temperature).toBe(1.7);
    expect(updated.body.model).toBe('gpt-4o');
  });

  it('POST /agents usa o modo loop por padrão e aceita single_shot; PATCH troca o modo', async () => {
    const padrao = await request(app.getHttpServer()).post('/agents').send({ name: 'Modo Padrao', instructions: 'i' }).expect(201);
    expect(padrao.body.executionMode).toBe('loop');

    const single = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Modo Single', instructions: 'i', executionMode: 'single_shot' })
      .expect(201);
    expect(single.body.executionMode).toBe('single_shot');

    const trocado = await request(app.getHttpServer())
      .patch(`/agents/${single.body.id}`)
      .send({ executionMode: 'loop' })
      .expect(200);
    expect(trocado.body.executionMode).toBe('loop');
  });

  it('POST /agents usa requiresApproval=false por padrão, aceita true e PATCH alterna; editar outro campo preserva', async () => {
    const padrao = await request(app.getHttpServer()).post('/agents').send({ name: 'Sem Aprovacao', instructions: 'i' }).expect(201);
    expect(padrao.body.requiresApproval).toBe(false);

    const com = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Com Aprovacao', instructions: 'i', requiresApproval: true })
      .expect(201);
    expect(com.body.requiresApproval).toBe(true);

    const outro = await request(app.getHttpServer()).patch(`/agents/${com.body.id}`).send({ temperature: 0.5 }).expect(200);
    expect(outro.body.requiresApproval).toBe(true);

    const desligado = await request(app.getHttpServer())
      .patch(`/agents/${com.body.id}`)
      .send({ requiresApproval: false })
      .expect(200);
    expect(desligado.body.requiresApproval).toBe(false);

    const fetched = await request(app.getHttpServer()).get(`/agents/${com.body.id}`).expect(200);
    expect(fetched.body.requiresApproval).toBe(false);
  });

  it.each(['sim', 1, null])('POST /agents rejeita requiresApproval %j', async (value) => {
    const res = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Aprovacao Invalida', instructions: 'i', requiresApproval: value })
      .expect(400);
    expect(JSON.stringify(res.body.message)).toContain('requiresApproval');
  });

  it('rejeita modo de execução desconhecido', async () => {
    const res = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Modo Invalido', instructions: 'i', executionMode: 'turbo' })
      .expect(400);
    expect(JSON.stringify(res.body.message)).toContain('executionMode');
  });

  it.each([0, 0.05, 0.15, 2.1, 3, -1])('POST /agents rejeita temperature %s', async (temperature) => {
    const res = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: `Temp Invalida ${temperature}`, instructions: 'i', temperature })
      .expect(400);

    expect(JSON.stringify(res.body.message)).toContain('temperature');
  });

  it('PATCH /agents/:id rejeita temperature que não é número', async () => {
    const created = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Temp Texto', instructions: 'i' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/agents/${created.body.id}`)
      .send({ temperature: '0.5' })
      .expect(400);
  });

  it('POST /agents rejeita payload inválido (sem name/instructions)', async () => {
    await request(app.getHttpServer()).post('/agents').send({ description: 'x' }).expect(400);
  });

  it('POST /agents rejeita nome duplicado com 409', async () => {
    await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Suporte', instructions: 'A' })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Suporte', instructions: 'B' })
      .expect(409);

    expect(res.body.message).toContain('Já existe um agente');
  });

  it('GET /agents retorna lista (vazia e com itens)', async () => {
    await request(app.getHttpServer()).get('/agents').expect(200).expect([]);

    await request(app.getHttpServer()).post('/agents').send({ name: 'A1', instructions: 'i' });
    const res = await request(app.getHttpServer()).get('/agents').expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].name).toBe('A1');
  });

  it('GET /agents/:id retorna 200, 400 e 404', async () => {
    const created = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'A2', instructions: 'i' })
      .expect(201);

    await request(app.getHttpServer()).get(`/agents/${created.body.id}`).expect(200);
    await request(app.getHttpServer()).get('/agents/not-a-uuid').expect(400);
    await request(app.getHttpServer()).get('/agents/00000000-0000-4000-8000-000000000099').expect(404);
  });

  it('PATCH /agents/:id atualiza parcial e lida com trigger null / body vazio', async () => {
    const created = await request(app.getHttpServer())
      .post('/agents')
      .send({
        name: 'A3',
        instructions: 'i',
        defaultPrompt: 'Resuma.',
        trigger: { type: 'cron', config: { schedule: '0 9 * * *' } },
      })
      .expect(201);

    const updated = await request(app.getHttpServer())
      .patch(`/agents/${created.body.id}`)
      .send({ description: 'nova', trigger: null })
      .expect(200);

    expect(updated.body.description).toBe('nova');
    expect(updated.body.trigger).toBeNull();
    expect(updated.body.name).toBe('A3');

    await request(app.getHttpServer()).patch(`/agents/${created.body.id}`).send({}).expect(400);
  });

  it('agente cron exige o prompt padrão no cadastro e o devolve na resposta', async () => {
    const cron = { type: 'cron', config: { schedule: '0 9 * * 1-5' } };

    const semPrompt = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Cron Sem Prompt', instructions: 'i', trigger: cron })
      .expect(400);
    expect(JSON.stringify(semPrompt.body.message)).toContain('defaultPrompt');

    const comPrompt = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Cron Com Prompt', instructions: 'i', trigger: cron, defaultPrompt: '  Resuma as vendas.  ' })
      .expect(201);
    expect(comPrompt.body.defaultPrompt).toBe('Resuma as vendas.');

    const webhook = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Sem Cron', instructions: 'i' })
      .expect(201);
    expect(webhook.body.defaultPrompt).toBeNull();
  });

  it('PATCH para cron sem prompt padrão é 400; com prompt, ou já cadastrado, é 200', async () => {
    const cron = { type: 'cron', config: { schedule: '0 9 * * 1-5' } };
    const semCron = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'Vira Cron', instructions: 'i' })
      .expect(201);

    const recusado = await request(app.getHttpServer())
      .patch(`/agents/${semCron.body.id}`)
      .send({ trigger: cron })
      .expect(400);
    expect(JSON.stringify(recusado.body.message)).toContain('defaultPrompt');

    const aceito = await request(app.getHttpServer())
      .patch(`/agents/${semCron.body.id}`)
      .send({ trigger: cron, defaultPrompt: 'Resuma.' })
      .expect(200);
    expect(aceito.body.defaultPrompt).toBe('Resuma.');

    // Já tem prompt: trocar só o schedule não exige reenviar o prompt.
    await request(app.getHttpServer())
      .patch(`/agents/${semCron.body.id}`)
      .send({ trigger: { type: 'cron', config: { schedule: '0 10 * * *' } } })
      .expect(200);

    // Não dá para apagar o prompt enquanto o trigger é cron.
    await request(app.getHttpServer())
      .patch(`/agents/${semCron.body.id}`)
      .send({ defaultPrompt: null })
      .expect(400);
  });

  it('DELETE /agents/:id remove e depois 404', async () => {
    const created = await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'A4', instructions: 'i' })
      .expect(201);

    await request(app.getHttpServer()).delete(`/agents/${created.body.id}`).expect(204);
    await request(app.getHttpServer()).get(`/agents/${created.body.id}`).expect(404);
  });

  it('valida trigger inválido e rejeita campos desconhecidos', async () => {
    await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'A5', instructions: 'i', trigger: { type: 'webhook', config: { endpoint: 'ftp://x' } } })
      .expect(400);

    await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'A6', instructions: 'i', trigger: { type: 'cron', config: { schedule: 'invalid' } } })
      .expect(400);

    await request(app.getHttpServer())
      .post('/agents')
      .send({ name: 'A7', instructions: 'i', unknown: 'nope' })
      .expect(400);
  });

  it('não executa trigger (nenhuma chamada externa / cron) ao salvar', async () => {
    // O repositório em memória não agenda nada e não há scheduler; este teste garante
    // que o endpoint apenas persiste e responde.
    const res = await request(app.getHttpServer())
      .post('/agents')
      .send({
        name: 'A8',
        instructions: 'i',
        defaultPrompt: 'Resuma.',
        trigger: { type: 'cron', config: { schedule: '*/5 * * * *' } },
      })
      .expect(201);

    expect(res.body.trigger).toEqual({ type: 'cron', config: { schedule: '*/5 * * * *' } });
  });

  describe('tools', () => {
    it('GET /tools lista o catálogo com id, descrição e se a tool é sensível', async () => {
      const res = await request(app.getHttpServer()).get('/tools').expect(200);

      expect(res.body).toEqual([
        { id: 'get_temperature', description: expect.stringContaining('temperatura'), sensitive: false },
        { id: 'ask_openai', description: expect.stringContaining('OpenAI'), sensitive: false },
        { id: 'run_command', description: expect.stringContaining('comando'), sensitive: true },
        { id: 'web_search', description: expect.stringContaining('internet'), sensitive: false },
        { id: 'remember', description: expect.stringContaining('memória de longo prazo'), sensitive: false },
        { id: 'forget', description: expect.stringContaining('Remove um fato'), sensitive: false },
        { id: 'note', description: expect.stringContaining('bloco de notas'), sensitive: false },
        { id: 'search_knowledge', description: expect.stringContaining('base de conhecimento'), sensitive: false },
        { id: 'create_github_issue', description: expect.stringContaining('issue'), sensitive: true },
        { id: 'comment_github_issue', description: expect.stringContaining('comentário'), sensitive: true },
        { id: 'get_github_pull_request', description: expect.stringContaining('pull request'), sensitive: false },
        { id: 'submit_github_pr_review', description: expect.stringContaining('review'), sensitive: true },
      ]);
    });

    it.each([
      'ask_openai',
      'run_command',
      'web_search',
      'remember',
      'forget',
      'note',
      'search_knowledge',
      'create_github_issue',
      'comment_github_issue',
      'get_github_pull_request',
      'submit_github_pr_review',
    ])('POST /agents aceita %s em allowedTools', async (tool) => {
      const res = await request(app.getHttpServer())
        .post('/agents')
        .send({ name: `Com ${tool}`, instructions: 'i', allowedTools: [tool] })
        .expect(201);

      expect(res.body.allowedTools).toEqual([tool]);
    });

    it('POST /agents sem allowedTools cria o agente sem nenhuma tool', async () => {
      const res = await request(app.getHttpServer()).post('/agents').send({ name: 'Sem Tools', instructions: 'i' }).expect(201);

      expect(res.body.allowedTools).toEqual([]);
    });

    it('POST /agents grava allowedTools sem repetição e GET devolve a lista', async () => {
      const created = await request(app.getHttpServer())
        .post('/agents')
        .send({ name: 'Com Tool', instructions: 'i', allowedTools: ['get_temperature', 'get_temperature'] })
        .expect(201);

      expect(created.body.allowedTools).toEqual(['get_temperature']);
      const fetched = await request(app.getHttpServer()).get(`/agents/${created.body.id}`).expect(200);
      expect(fetched.body.allowedTools).toEqual(['get_temperature']);
    });

    it('POST /agents recusa tool desconhecida com 400 e não cria', async () => {
      const res = await request(app.getHttpServer())
        .post('/agents')
        .send({ name: 'Tool Ruim', instructions: 'i', allowedTools: ['inexistente'] })
        .expect(400);

      expect(res.body.message).toEqual(['allowedTools: Tool desconhecida: "inexistente".']);
      const list = await request(app.getHttpServer()).get('/agents').expect(200);
      expect(list.body).toHaveLength(0);
    });

    it('PATCH /agents/:id troca e limpa allowedTools; editar outro campo preserva a lista', async () => {
      const { body: agent } = await request(app.getHttpServer())
        .post('/agents')
        .send({ name: 'Edita Tools', instructions: 'i' })
        .expect(201);

      const added = await request(app.getHttpServer()).patch(`/agents/${agent.id}`).send({ allowedTools: ['get_temperature'] }).expect(200);
      expect(added.body.allowedTools).toEqual(['get_temperature']);

      const renamed = await request(app.getHttpServer()).patch(`/agents/${agent.id}`).send({ description: 'nova' }).expect(200);
      expect(renamed.body.allowedTools).toEqual(['get_temperature']);

      const cleared = await request(app.getHttpServer()).patch(`/agents/${agent.id}`).send({ allowedTools: [] }).expect(200);
      expect(cleared.body.allowedTools).toEqual([]);
    });

    it('PATCH /agents/:id recusa tool desconhecida com 400 e mantém a lista', async () => {
      const { body: agent } = await request(app.getHttpServer())
        .post('/agents')
        .send({ name: 'Mantem', instructions: 'i', allowedTools: ['get_temperature'] })
        .expect(201);

      await request(app.getHttpServer()).patch(`/agents/${agent.id}`).send({ allowedTools: ['x'] }).expect(400);

      const fetched = await request(app.getHttpServer()).get(`/agents/${agent.id}`).expect(200);
      expect(fetched.body.allowedTools).toEqual(['get_temperature']);
    });
  });

  describe('trigger agent', () => {
    const create = (name: string, extra: Record<string, unknown> = {}) =>
      request(app.getHttpServer()).post('/agents').send({ name, instructions: 'i', ...extra });
    const chain = (agentId: string) => ({ type: 'agent', config: { agentId } });

    it('POST /agents grava e devolve o trigger agent apontando para um agente ativo', async () => {
      const { body: target } = await create('Destino').expect(201);

      const res = await create('Origem', { trigger: chain(target.id) }).expect(201);

      expect(res.body.trigger).toEqual({ type: 'agent', config: { agentId: target.id } });
      const fetched = await request(app.getHttpServer()).get(`/agents/${res.body.id}`).expect(200);
      expect(fetched.body.trigger).toEqual({ type: 'agent', config: { agentId: target.id } });
    });

    it.each([
      ['sem agentId', { type: 'agent', config: {} }],
      ['agentId que não é UUID', { type: 'agent', config: { agentId: 'abc' } }],
      ['campo desconhecido em config', { type: 'agent', config: { agentId: '00000000-0000-4000-8000-000000000001', x: 1 } }],
    ])('POST /agents recusa trigger agent %s com 400 e não cria', async (_caso, trigger) => {
      await create('Ruim', { trigger }).expect(400);

      const list = await request(app.getHttpServer()).get('/agents').expect(200);
      expect(list.body).toHaveLength(0);
    });

    it('POST /agents recusa destino inexistente com 400 no caminho trigger.config.agentId', async () => {
      const res = await create('Origem', { trigger: chain('00000000-0000-4000-8000-0000000000ff') }).expect(400);

      expect(res.body.message).toEqual(['trigger.config.agentId: Agente de destino não encontrado ou inativo.']);
      const list = await request(app.getHttpServer()).get('/agents').expect(200);
      expect(list.body).toHaveLength(0);
    });

    it('POST /agents recusa destino inativo com 400', async () => {
      const { body: target } = await create('Inativo', { status: 'inactive' }).expect(201);

      const res = await create('Origem', { trigger: chain(target.id) }).expect(400);

      expect(res.body.message).toEqual(['trigger.config.agentId: Agente de destino não encontrado ou inativo.']);
    });

    it('PATCH recusa o próprio agente como destino e nada é gravado', async () => {
      const { body: agent } = await create('Sozinho').expect(201);

      const res = await request(app.getHttpServer()).patch(`/agents/${agent.id}`).send({ trigger: chain(agent.id) }).expect(400);

      expect(res.body.message).toEqual(['trigger.config.agentId: Agente de destino não pode ser o próprio agente.']);
      const fetched = await request(app.getHttpServer()).get(`/agents/${agent.id}`).expect(200);
      expect(fetched.body.trigger).toBeNull();
    });

    it('PATCH recusa ciclo direto e por cadeia, e aceita cadeia sem ciclo', async () => {
      const { body: a } = await create('A').expect(201);
      const { body: b } = await create('B').expect(201);
      const { body: c } = await create('C').expect(201);
      await request(app.getHttpServer()).patch(`/agents/${a.id}`).send({ trigger: chain(b.id) }).expect(200);
      await request(app.getHttpServer()).patch(`/agents/${b.id}`).send({ trigger: chain(c.id) }).expect(200);

      const direct = await request(app.getHttpServer()).patch(`/agents/${b.id}`).send({ trigger: chain(a.id) }).expect(400);
      expect(direct.body.message).toEqual(['trigger.config.agentId: O encadeamento formaria um ciclo.']);
      await request(app.getHttpServer()).patch(`/agents/${c.id}`).send({ trigger: chain(a.id) }).expect(400);

      const fetched = await request(app.getHttpServer()).get(`/agents/${b.id}`).expect(200);
      expect(fetched.body.trigger).toEqual(chain(c.id));
    });

    it('PATCH que não envia trigger não é recusado quando o destino salvo ficou inativo', async () => {
      const { body: target } = await create('Destino').expect(201);
      const { body: origin } = await create('Origem', { trigger: chain(target.id) }).expect(201);
      await request(app.getHttpServer()).patch(`/agents/${target.id}`).send({ status: 'inactive' }).expect(200);

      const res = await request(app.getHttpServer()).patch(`/agents/${origin.id}`).send({ description: 'nova' }).expect(200);

      expect(res.body.trigger).toEqual(chain(target.id));
    });

    it('PATCH troca o trigger agent por outro tipo e limpa com null', async () => {
      const { body: target } = await create('Destino').expect(201);
      const { body: origin } = await create('Origem', { trigger: chain(target.id) }).expect(201);

      const cron = await request(app.getHttpServer())
        .patch(`/agents/${origin.id}`)
        .send({ trigger: { type: 'cron', config: { schedule: '0 9 * * *' } }, defaultPrompt: 'Resuma.' })
        .expect(200);
      expect(cron.body.trigger.type).toBe('cron');

      const cleared = await request(app.getHttpServer()).patch(`/agents/${origin.id}`).send({ trigger: null }).expect(200);
      expect(cleared.body.trigger).toBeNull();
    });
  });
});
