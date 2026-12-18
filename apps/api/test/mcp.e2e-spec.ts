import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from './../src/app.config.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import type { Agent } from './../src/modules/agents/domain/agent.js';
import { toAgentResponse } from './../src/modules/agents/interface/http/agent.response.js';
import { API_KEYS_REPOSITORY } from './../src/modules/auth/application/ports/api-keys.repository.js';
import { API_KEY_TOKENS } from './../src/modules/auth/application/ports/api-key-tokens.js';
import { SESSIONS_REPOSITORY } from './../src/modules/auth/application/ports/sessions.repository.js';
import { USERS_REPOSITORY } from './../src/modules/auth/application/ports/users.repository.js';
import { CryptoApiKeyTokens } from './../src/modules/auth/infrastructure/crypto-api-key-tokens.js';
import { InMemorySessionsRepository, InMemoryUsersRepository, TEST_USER } from './support/auth.js';
import { InMemoryApiKeysRepository } from './support/in-memory-api-keys.repository.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';

/**
 * E2E do servidor MCP (spec 0016/0017): JSON-RPC por HTTP com `Authorization: Bearer <api-key>`,
 * sem cookie de sessão e com o guard global ativo (não usa `withTestAuth`). A key representa a conta
 * dona e autentica somente o MCP. O helper do `@nestjs/mcp/testing` não serve: não passa pelos guards.
 */

const SECRET_TEXT = 'instrucoes-confidenciais-do-agente';
const INVENTED_KEY = 'tvly-abcdefgh12345678';
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000aa';

type RpcBody = {
  jsonrpc: '2.0';
  id: number;
  result?: Record<string, any>;
  error?: { code: number; message: string };
};

class FailingAgentsRepository extends InMemoryAgentsRepository {
  async findAll(): Promise<Agent[]> {
    throw new Error(`connection refused postgres://app:senha-do-banco@db/octopus ${SECRET_TEXT}`);
  }
}

let nextRpcId = 0;

/** O endpoint responde em `text/event-stream` (uma mensagem `data:`) ou em JSON, conforme o cliente. */
function readRpc(res: request.Response): RpcBody {
  if (String(res.headers['content-type']).includes('json')) return res.body as RpcBody;
  const line = res.text.split('\n').find((candidate) => candidate.startsWith('data: '));
  if (!line) throw new Error(`Resposta MCP sem mensagem: ${res.text}`);
  return JSON.parse(line.slice('data: '.length)) as RpcBody;
}

async function buildApp(repo: InMemoryAgentsRepository, runs = new InMemoryRunsRepository()) {
  vi.stubEnv('MCP_ENABLED', 'true');
  // Importado depois da flag: o módulo MCP lê o ambiente ao ser montado.
  const { AppModule } = await import('./../src/app.module.js');
  const users = new InMemoryUsersRepository();
  users.users.set(TEST_USER.id, {
    id: TEST_USER.id,
    email: TEST_USER.email,
    name: TEST_USER.name,
    passwordHash: 'hash',
    createdAt: new Date(),
  });
  const tokens = new CryptoApiKeyTokens();
  const issued = tokens.generate();
  const apiKeys = new InMemoryApiKeysRepository();
  await apiKeys.create({
    id: '00000000-0000-4000-8000-0000000000bb',
    userId: TEST_USER.id,
    name: 'MCP e2e',
    prefix: issued.prefix,
    secretHash: issued.secretHash,
    createdAt: new Date(),
    revokedAt: null,
    lastUsedAt: null,
  });
  const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(USERS_REPOSITORY)
    .useValue(users)
    .overrideProvider(SESSIONS_REPOSITORY)
    .useValue(new InMemorySessionsRepository())
    .overrideProvider(API_KEYS_REPOSITORY)
    .useValue(apiKeys)
    .overrideProvider(API_KEY_TOKENS)
    .useValue(tokens)
    .overrideProvider(RUNS_REPOSITORY)
    .useValue(runs)
    .overrideProvider(AGENTS_REPOSITORY)
    .useValue(repo)
    .compile();
  const app = moduleFixture.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  return { app, secret: issued.secret };
}

function rpcClient(app: NestExpressApplication, secret: string) {
  const post = (body: unknown) =>
    request(app.getHttpServer())
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .set('Authorization', `Bearer ${secret}`)
      .send(body as object);

  const call = async (method: string, params: Record<string, unknown> = {}) => {
    nextRpcId += 1;
    const res = await post({ jsonrpc: '2.0', id: nextRpcId, method, params });
    return { status: res.status, body: readRpc(res) };
  };

  const callTool = async (name: string, args: Record<string, unknown> = {}) => {
    const { status, body } = await call('tools/call', { name, arguments: args });
    expect(status).toBe(200);
    const result = body.result as { content: Array<{ type: string; text: string }>; isError?: boolean; structuredContent?: any };
    return { text: result.content[0]?.text ?? '', isError: result.isError === true, structured: result.structuredContent, result };
  };

  return { post, call, callTool };
}

describe('MCP (e2e)', () => {
  let app: NestExpressApplication;
  let repo: InMemoryAgentsRepository;
  let runs: InMemoryRunsRepository;
  let client: ReturnType<typeof rpcClient>;
  let warn: MockInstance<Logger['warn']>;
  let logged: MockInstance<Logger['log']>[];

  beforeAll(async () => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    logged = [
      vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined),
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined),
      warn,
    ];
    repo = new InMemoryAgentsRepository();
    runs = new InMemoryRunsRepository();
    const built = await buildApp(repo, runs);
    app = built.app;
    client = rpcClient(app, built.secret);
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const everythingLogged = () => JSON.stringify(logged.flatMap((spy) => spy.mock.calls));

  describe('endpoint', () => {
    it('R11: ao subir com a flag ligada avisa que o endpoint exige API key Bearer', () => {
      const messages = warn.mock.calls.map((call) => String(call[0]));
      expect(messages.some((message) => message.includes('Authorization: Bearer'))).toBe(true);
      expect(messages.some((message) => message.includes('SEM autenticação'))).toBe(false);
    });

    it('R2: initialize responde com Bearer da key, sem cookie de sessão', async () => {
      const { status, body } = await client.call('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'e2e', version: '1.0.0' },
      });

      expect(status).toBe(200);
      expect(body.result?.serverInfo).toMatchObject({ name: 'octopus' });
    });

    it('R3: tools/list devolve exatamente as três tools, com descrição, schema e annotations', async () => {
      const { status, body } = await client.call('tools/list');

      expect(status).toBe(200);
      const tools = body.result?.tools as Array<Record<string, any>>;
      expect(tools.map((tool) => String(tool.name)).sort()).toEqual(['create_agent', 'list_agents', 'update_agent']);
      for (const tool of tools) {
        expect(typeof tool.description).toBe('string');
        expect(tool.description.length).toBeGreaterThan(20);
        expect(tool.inputSchema.type).toBe('object');
      }
      const byName = new Map(tools.map((tool) => [tool.name, tool]));
      expect(byName.get('list_agents')?.annotations.readOnlyHint).toBe(true);
      expect(byName.get('create_agent')?.annotations.readOnlyHint).toBe(false);
      expect(byName.get('update_agent')?.annotations.readOnlyHint).toBe(false);
      expect(byName.get('create_agent')?.inputSchema.required).toEqual(['name', 'instructions']);
      expect(byName.get('update_agent')?.inputSchema.required).toEqual(['id']);
      // R14: campos não óbvios têm descrição.
      expect(byName.get('create_agent')?.inputSchema.properties.allowedTools.description).toContain('catálogo');
      expect(byName.get('update_agent')?.inputSchema.properties.id.description).toContain('list_agents');
    });

    it('o guard global segue valendo para Origin: página de origem não permitida recebe 403', async () => {
      const res = await client.post({ jsonrpc: '2.0', id: 99, method: 'tools/list', params: {} }).set('Origin', 'https://site-malicioso.example');

      expect(res.status).toBe(403);
    });

    it('outras rotas continuam exigindo sessão', async () => {
      await request(app.getHttpServer()).get('/agents').expect(401);
    });
  });

  describe('list_agents (R4, R9)', () => {
    it('sem agentes devolve lista vazia, sem erro', async () => {
      const { isError, structured } = await client.callTool('list_agents');

      expect(isError).toBe(false);
      expect(structured).toEqual({ agents: [] });
    });

    it('devolve os agentes com os mesmos campos e valores da API REST', async () => {
      await client.callTool('create_agent', { name: 'Triagem', instructions: 'Classifique.' });
      await client.callTool('create_agent', {
        name: 'Revisor',
        instructions: 'Revise.',
        trigger: { type: 'webhook', config: { endpoint: 'https://example.com/hook' } },
      });

      const { isError, structured, text } = await client.callTool('list_agents');

      expect(isError).toBe(false);
      expect(structured.agents).toHaveLength(2);
      expect(structured.agents).toEqual((await repo.findAll()).map(toAgentResponse));
      expect(JSON.parse(text)).toEqual(structured);
      expect(Object.keys(structured.agents[0]).sort()).toEqual(
        [
          'allowedTools',
          'createdAt',
          'defaultPrompt',
          'description',
          'executionMode',
          'guardrails',
          'id',
          'instructions',
          'model',
          'name',
          'requiresApproval',
          'status',
          'temperature',
          'trigger',
          'updatedAt',
        ],
      );
    });
  });

  describe('create_agent (R5, R7, R8)', () => {
    it('cria com os padrões da API e persiste', async () => {
      const { isError, structured } = await client.callTool('create_agent', { name: '  Suporte  ', instructions: 'Ajude.' });

      expect(isError).toBe(false);
      expect(structured.agent).toMatchObject({
        name: 'Suporte',
        description: null,
        model: 'gpt-4.1-mini',
        temperature: 1,
        executionMode: 'loop',
        allowedTools: [],
        requiresApproval: false,
        guardrails: { judge: false, pii: 'flag' },
        trigger: null,
        status: 'active',
      });
      expect(structured.agent.id).toMatch(/^[0-9a-f-]{36}$/i);
      expect(await repo.findByName('Suporte')).not.toBeNull();
    });

    it('nome duplicado volta como erro de tool com a mensagem da API e não duplica', async () => {
      const before = (await repo.findAll()).length;

      const { isError, text } = await client.callTool('create_agent', { name: 'Suporte', instructions: 'Outro.' });

      expect(isError).toBe(true);
      expect(text).toBe('Já existe um agente com o nome "Suporte".');
      expect(await repo.findAll()).toHaveLength(before);
    });

    it.each([
      ['temperature fora do passo', { name: 'T1', instructions: 'i', temperature: 0.15 }, 'temperature'],
      ['campo desconhecido', { name: 'T2', instructions: 'i', extra: 1 }, 'extra'],
      ['cron sem defaultPrompt', { name: 'T3', instructions: 'i', trigger: { type: 'cron', config: { schedule: '0 9 * * *' } } }, 'cron'],
      ['segredo nas instruções', { name: 'T4', instructions: `use ${INVENTED_KEY}` }, 'chaves, tokens'],
      ['nome ausente', { instructions: 'i' }, 'name'],
    ])('R7: %s é recusado com o motivo e nada é gravado', async (_case, args, hint) => {
      const before = (await repo.findAll()).length;

      const { isError, text } = await client.callTool('create_agent', args);

      expect(isError).toBe(true);
      expect(text).toContain(hint);
      expect(text).not.toContain(INVENTED_KEY);
      expect(await repo.findAll()).toHaveLength(before);
    });

    it('R7: tool fora do catálogo é recusada e a mensagem lista os ids válidos', async () => {
      const { isError, text } = await client.callTool('create_agent', { name: 'T5', instructions: 'i', allowedTools: ['nao_existe'] });

      expect(isError).toBe(true);
      expect(text).toContain('Tool desconhecida: "nao_existe"');
      expect(text).toContain('Ids válidos:');
      expect(text).toContain('get_temperature');
    });

    it('R7: aceita tool do catálogo e trigger agent para um agente ativo', async () => {
      const target = (await repo.findByName('Suporte'))!;

      const { isError, structured } = await client.callTool('create_agent', {
        name: 'Encadeado',
        instructions: 'i',
        allowedTools: ['note', 'note'],
        trigger: { type: 'agent', config: { agentId: target.id } },
      });

      expect(isError).toBe(false);
      expect(structured.agent.allowedTools).toEqual(['note']);
      expect(structured.agent.trigger).toEqual({ type: 'agent', config: { agentId: target.id } });
    });
  });

  describe('update_agent (R6, R7, R8)', () => {
    it('muda só os campos enviados e mantém o resto', async () => {
      const created = (await client.callTool('create_agent', { name: 'Para editar', instructions: 'Original.', description: 'Texto' })).structured
        .agent;

      const { isError, structured } = await client.callTool('update_agent', { id: created.id, status: 'inactive', temperature: 0.5 });

      expect(isError).toBe(false);
      expect(structured.agent).toMatchObject({
        id: created.id,
        name: 'Para editar',
        instructions: 'Original.',
        description: 'Texto',
        status: 'inactive',
        temperature: 0.5,
        createdAt: created.createdAt,
      });
      expect(structured.agent.updatedAt).not.toBe(created.updatedAt);
    });

    it('null limpa description e trigger', async () => {
      const created = (
        await client.callTool('create_agent', {
          name: 'Para limpar',
          instructions: 'i',
          description: 'Texto',
          trigger: { type: 'webhook', config: { endpoint: 'https://example.com/hook' } },
        })
      ).structured.agent;

      const { isError, structured } = await client.callTool('update_agent', { id: created.id, description: null, trigger: null });

      expect(isError).toBe(false);
      expect(structured.agent.description).toBeNull();
      expect(structured.agent.trigger).toBeNull();
    });

    it('só o id, id inválido e campo desconhecido são erro de tool', async () => {
      const created = (await client.callTool('create_agent', { name: 'Alvo', instructions: 'i' })).structured.agent;

      const onlyId = await client.callTool('update_agent', { id: created.id });
      const badId = await client.callTool('update_agent', { id: 'abc', status: 'inactive' });
      const unknown = await client.callTool('update_agent', { id: created.id, extra: 1 });

      expect(onlyId.isError).toBe(true);
      expect(onlyId.text).toContain('ao menos um campo');
      expect(badId.isError).toBe(true);
      expect(badId.text).toContain('ID do agente deve ser um UUID válido.');
      expect(unknown.isError).toBe(true);
    });

    it('agente inexistente volta como erro de tool com a mensagem da API', async () => {
      const { isError, text } = await client.callTool('update_agent', { id: UNKNOWN_ID, status: 'inactive' });

      expect(isError).toBe(true);
      expect(text).toBe(`Agente não encontrado: ${UNKNOWN_ID}`);
    });

    it('nome já usado por outro agente volta como conflito e nada muda', async () => {
      const created = (await client.callTool('create_agent', { name: 'Quer o nome', instructions: 'i' })).structured.agent;

      const { isError, text } = await client.callTool('update_agent', { id: created.id, name: 'Suporte' });

      expect(isError).toBe(true);
      expect(text).toBe('Já existe um agente com o nome "Suporte".');
      expect((await repo.findById(created.id))?.name).toBe('Quer o nome');
    });

    it('R7: as regras do PATCH valem (cron exige defaultPrompt; temperatura fora do passo)', async () => {
      const created = (await client.callTool('create_agent', { name: 'Regras', instructions: 'i' })).structured.agent;

      const cron = await client.callTool('update_agent', {
        id: created.id,
        trigger: { type: 'cron', config: { schedule: '0 9 * * *' } },
      });
      const step = await client.callTool('update_agent', { id: created.id, temperature: 0.15 });

      expect(cron.isError).toBe(true);
      expect(cron.text).toContain('Prompt padrão é obrigatório quando o trigger é cron.');
      expect(step.isError).toBe(true);
      expect((await repo.findById(created.id))?.trigger).toBeNull();
    });
  });

  describe('sem efeitos colaterais (R10) e logs (R12)', () => {
    it('criar agentes com trigger webhook ou github não faz chamada externa nem cria run', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      await client.callTool('create_agent', {
        name: 'Com webhook',
        instructions: 'i',
        trigger: { type: 'webhook', config: { endpoint: 'https://example.com/hook' } },
      });
      await client.callTool('create_agent', {
        name: 'Com github',
        instructions: 'i',
        trigger: { type: 'github', config: { event: 'issue_opened' } },
      });

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(runs.items).toHaveLength(0);
      fetchSpy.mockRestore();
    });

    it('nenhum log traz instruções, descrição, segredo ou o corpo da requisição', async () => {
      await client.callTool('create_agent', { name: 'Sigiloso', instructions: SECRET_TEXT, description: SECRET_TEXT });
      await client.callTool('create_agent', { name: 'Vaza chave', instructions: `use ${INVENTED_KEY}` });
      await client.callTool('list_agents');

      const entries = logged.flatMap((spy) => spy.mock.calls).map((call) => call[0]).filter((entry) => typeof entry === 'object');
      expect(entries.length).toBeGreaterThan(0);
      expect(everythingLogged()).not.toContain(SECRET_TEXT);
      expect(everythingLogged()).not.toContain(INVENTED_KEY);
    });
  });
});

describe('MCP com falha inesperada do banco (e2e, R8)', () => {
  let app: NestExpressApplication;
  let failingClient: ReturnType<typeof rpcClient>;
  let error: MockInstance<Logger['error']>;
  let all: MockInstance<Logger['log']>[];

  beforeAll(async () => {
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    all = [vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined), error];
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const built = await buildApp(new FailingAgentsRepository());
    app = built.app;
    failingClient = rpcClient(app, built.secret);
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('devolve mensagem genérica em pt-BR, sem SQL, segredo ou stack, e registra só o tipo do erro', async () => {
    const { isError, text } = await failingClient.callTool('list_agents');

    expect(isError).toBe(true);
    expect(text).toBe('Erro interno inesperado. Tente novamente.');
    expect(text).not.toMatch(/postgres|senha|connection|stack/i);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toMatchObject({ tool: 'list_agents', outcome: 'internal', errorType: 'Error' });
    const logs = JSON.stringify(all.flatMap((spy) => spy.mock.calls));
    expect(logs).not.toContain('senha-do-banco');
    expect(logs).not.toContain(SECRET_TEXT);
  });
});
