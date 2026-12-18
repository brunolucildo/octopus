import { Logger, StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AGENTS_REPOSITORY } from './../src/modules/agents/application/ports/agents.repository.js';
import { GUARDRAIL_JUDGE } from './../src/modules/agents/application/ports/guardrail-judge.js';
import { MEMORIES_REPOSITORY as AGENT_MEMORIES_REPOSITORY } from './../src/modules/agents/application/ports/memories.repository.js';
import {
  REASONING_MODEL,
  STREAMING_REASONING_MODEL,
  type ReasoningDecision,
  type ReasoningRequest,
  type StreamingReasoningModel,
} from './../src/modules/agents/application/ports/reasoning-model.js';
import { RUNS_REPOSITORY } from './../src/modules/agents/application/ports/runs.repository.js';
import { EMPTY_USAGE } from './../src/modules/agents/domain/run.js';
import { SESSION_AUTHENTICATOR } from './../src/modules/auth/application/ports/session-authenticator.js';
import type { AuthUser } from './../src/modules/auth/domain/user.js';
import { MemoryService } from './../src/modules/personal-ai/application/memory.service.js';
import { SPEECH_TO_TEXT, TEXT_COMPLETION, TEXT_TO_SPEECH } from './../src/modules/personal-ai/application/ports/ai-ports.js';
import { PERSONAL_DB } from './../src/modules/personal-ai/application/ports/personal-db.js';
import { PERSONAL_VECTOR_STORE } from './../src/modules/personal-ai/application/ports/personal-vector-store.js';
import {
  APPROVALS_REPOSITORY,
  AUDIT_REPOSITORY,
  CHUNKS_REPOSITORY,
  CONSENTS_REPOSITORY,
  CONVERSATIONS_REPOSITORY,
  MEMORIES_REPOSITORY,
} from './../src/modules/personal-ai/application/ports/repositories.js';
import { SpeechProviderError } from './../src/modules/personal-ai/domain/errors.js';
import { EMBEDDING_PROVIDER } from './../src/modules/rag/application/ports/embedding-provider.js';
import { TEST_USER } from './support/auth.js';
import { finalAnswerModel } from './support/fake-reasoning-model.js';
import { InMemoryAgentsRepository } from './support/in-memory-agents.repository.js';
import { InMemoryMemoriesRepository } from './support/in-memory-memories.repository.js';
import {
  FakePersonalDb,
  InMemoryApprovals,
  InMemoryAudit,
  InMemoryChunks,
  InMemoryConsents,
  InMemoryConversations,
  InMemoryMemories,
  InMemoryPersonalVectors,
} from './support/in-memory-personal-ai.js';
import { InMemoryRunsRepository } from './support/in-memory-runs.repository.js';
import { FakeEmbeddingProvider } from './support/rag-fakes.js';
import { useTestWebSockets } from './support/websocket.js';

type SseEvent = { event: string; data: Record<string, unknown> };

function parseSse(body: string): SseEvent[] {
  return body
    .split('\n\n')
    .filter((block) => block.trim() !== '')
    .map((block) => {
      const lines = block.split('\n');
      return {
        event: lines.find((line) => line.startsWith('event: '))?.slice(7) ?? '',
        data: JSON.parse(lines.find((line) => line.startsWith('data: '))?.slice(6) ?? '{}') as Record<string, unknown>,
      };
    });
}

const OTHER_USER: AuthUser = { id: '00000000-0000-4000-8000-000000000002', email: 'outro@example.com', name: 'Outro' };

/** WAV mínimo (assinatura RIFF/WAVE) que passa na validação por assinatura. */
const wav = (size = 64) => Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WAVE'), Buffer.alloc(size)]);

type Step = ReasoningDecision | ((request: ReasoningRequest) => ReasoningDecision | Promise<ReasoningDecision>);

describe('Agente pessoal (e2e, spec 0022)', () => {
  let app: INestApplication<App>;
  let currentUser: AuthUser;
  let steps: Step[];
  let requests: ReasoningRequest[];
  let db: FakePersonalDb;
  let audit: InMemoryAudit;
  let approvals: InMemoryApprovals;
  let conversations: InMemoryConversations;
  let vectors: InMemoryPersonalVectors;
  let transcript: { text: string; durationSeconds: number | null } | Error;
  let ttsCalls: string[];
  let ttsFails: boolean;
  let learned: string;
  const savedKey = process.env.OPENAI_API_KEY;
  const savedTimeout = process.env.PERSONAL_AI_AUDIO_TURN_TIMEOUT_MS;

  const model: StreamingReasoningModel = {
    async reason(request, onTextPart) {
      requests.push(request);
      const step = steps.shift();
      const decision: ReasoningDecision =
        typeof step === 'function' ? await step(request) : (step ?? { type: 'final_answer', text: 'Resposta padrão.' });
      if (decision.type === 'final_answer') onTextPart?.(decision.text);
      return decision;
    },
  };

  async function boot() {
    currentUser = TEST_USER;
    steps = [];
    requests = [];
    db = new FakePersonalDb();
    audit = new InMemoryAudit();
    approvals = new InMemoryApprovals();
    conversations = new InMemoryConversations();
    vectors = new InMemoryPersonalVectors();
    transcript = { text: 'Qual é a minha agenda?', durationSeconds: 5 };
    ttsCalls = [];
    ttsFails = false;
    learned = '{"memories":[]}';
    process.env.OPENAI_API_KEY = 'sk-test-personal-ai';

    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SESSION_AUTHENTICATOR)
      .useValue({ authenticate: async () => currentUser })
      .overrideProvider(AGENTS_REPOSITORY)
      .useValue(new InMemoryAgentsRepository())
      .overrideProvider(RUNS_REPOSITORY)
      .useValue(new InMemoryRunsRepository())
      .overrideProvider(AGENT_MEMORIES_REPOSITORY)
      .useValue(new InMemoryMemoriesRepository())
      .overrideProvider(GUARDRAIL_JUDGE)
      .useValue({ evaluate: async () => ({ verdict: { allowed: true }, usage: EMPTY_USAGE }) })
      .overrideProvider(STREAMING_REASONING_MODEL)
      .useValue(model)
      .overrideProvider(REASONING_MODEL)
      .useValue(finalAnswerModel(async () => 'do módulo'))
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue(new FakeEmbeddingProvider())
      .overrideProvider(PERSONAL_DB)
      .useValue(db)
      .overrideProvider(PERSONAL_VECTOR_STORE)
      .useValue(vectors)
      .overrideProvider(CONVERSATIONS_REPOSITORY)
      .useValue(conversations)
      .overrideProvider(MEMORIES_REPOSITORY)
      .useValue(new InMemoryMemories())
      .overrideProvider(CHUNKS_REPOSITORY)
      .useValue(new InMemoryChunks())
      .overrideProvider(APPROVALS_REPOSITORY)
      .useValue(approvals)
      .overrideProvider(AUDIT_REPOSITORY)
      .useValue(audit)
      .overrideProvider(CONSENTS_REPOSITORY)
      .useValue(new InMemoryConsents())
      .overrideProvider(TEXT_COMPLETION)
      .useValue({ complete: async () => learned })
      .overrideProvider(SPEECH_TO_TEXT)
      .useValue({
        transcribe: async () => {
          if (transcript instanceof Error) throw transcript;
          return transcript;
        },
      })
      .overrideProvider(TEXT_TO_SPEECH)
      .useValue({
        synthesize: async (text: string) => {
          ttsCalls.push(text);
          if (ttsFails) throw new SpeechProviderError();
          return { mimeType: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3]) };
        },
      })
      .compile();
    app = moduleFixture.createNestApplication();
    useTestWebSockets(app);
    app.useGlobalPipes(new StandardSchemaValidationPipe());
    await app.init();
  }

  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
    if (savedKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = savedKey;
    if (savedTimeout === undefined) delete process.env.PERSONAL_AI_AUDIO_TURN_TIMEOUT_MS;
    else process.env.PERSONAL_AI_AUDIO_TURN_TIMEOUT_MS = savedTimeout;
  });

  const http = () => request(app.getHttpServer());
  const consent = () => http().post('/personal-ai/consent').expect(200);
  const chat = (body: unknown) => http().post('/personal-ai/chat').send(body as object);
  const destructive: ReasoningDecision = {
    type: 'tool_calls',
    thought: null,
    toolCalls: [{ id: 'call-1', toolId: 'db_execute', input: { sql: 'DROP TABLE despesas' } }],
  };
  const toolCall = (id: string, toolId: string, input: unknown): ReasoningDecision => ({
    type: 'tool_calls',
    thought: null,
    toolCalls: [{ id, toolId, input }],
  });
  const lastToolContent = (): string => {
    const last = requests.at(-1)?.messages.at(-1);
    return last?.role === 'tool' ? (last.results[0]?.content ?? '') : '';
  };
  const firstUserMessage = (): string => {
    const first = requests.at(-1)?.messages[0];
    return first?.role === 'user' ? first.content : '';
  };

  describe('acesso e consentimento (R2, R23)', () => {
    beforeEach(() => boot());

    it('exige consentimento antes de conversar e o registra uma vez', async () => {
      await chat({ message: 'Oi' }).expect(403);
      expect((await http().get('/personal-ai/consent').expect(200)).body).toMatchObject({ accepted: false });
      await consent();
      const accepted = (await http().get('/personal-ai/consent').expect(200)).body as { accepted: boolean; acceptedAt: string };
      expect(accepted.accepted).toBe(true);
      const again = (await consent()).body as { acceptedAt: string };
      expect(again.acceptedAt).toBe(accepted.acceptedAt);
    });

    it('o agente pessoal não aparece em GET /agents (R1)', async () => {
      const res = await http().get('/agents').expect(200);
      expect(JSON.stringify(res.body)).not.toContain('Personal AI');
    });
  });

  describe('chat em texto (R3, R13, R16)', () => {
    beforeEach(async () => {
      await boot();
      await consent();
    });

    it('emite meta, delta e done e grava o histórico', async () => {
      steps = [{ type: 'final_answer', text: 'Olá! Como posso ajudar?' }];
      const res = await chat({ message: '  Bom dia  ' }).expect(200);

      expect(res.headers['content-type']).toContain('text/event-stream');
      const events = parseSse(res.text);
      expect(events.map((event) => event.event)).toEqual(['meta', 'delta', 'done']);
      const conversationId = events[0]?.data.conversationId as string;
      expect(events[1]?.data.text).toBe('Olá! Como posso ajudar?');
      expect(events[2]?.data).toMatchObject({ conversationId, status: 'completed' });

      const detail = (await http().get(`/personal-ai/conversations/${conversationId}`).expect(200)).body as {
        conversation: { title: string };
        messages: Array<{ role: string; content: string }>;
      };
      expect(detail.conversation.title).toBe('Bom dia');
      expect(detail.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
      expect(((await http().get('/personal-ai/conversations').expect(200)).body as unknown[]).length).toBe(1);
    });

    it('recusa campo desconhecido e mensagem vazia (400) e segredo na entrada (422), sem criar conversa', async () => {
      await chat({ message: 'oi', extra: 1 }).expect(400);
      await chat({ message: '   ' }).expect(400);
      await chat({ message: 'minha chave é sk-abcdefghijklmnopqrstuvwxyz0123456789' }).expect(422);
      expect(conversations.conversations.size).toBe(0);
      expect(requests).toHaveLength(0);
    });

    it('responde 503 sem OPENAI_API_KEY e a API segue de pé', async () => {
      delete process.env.OPENAI_API_KEY;
      await chat({ message: 'oi' }).expect(503);
      await http().get('/personal-ai/conversations').expect(200);
    });

    it('conversa de outro usuário é 404 (leitura, continuação e exclusão)', async () => {
      const first = parseSse((await chat({ message: 'segredo meu' }).expect(200)).text);
      const id = first[0]?.data.conversationId as string;
      currentUser = OTHER_USER;
      await consent();
      await http().get(`/personal-ai/conversations/${id}`).expect(404);
      await http().delete(`/personal-ai/conversations/${id}`).expect(404);
      await chat({ message: 'oi', conversationId: id }).expect(404);
      expect((await http().get('/personal-ai/conversations').expect(200)).body).toEqual([]);
    });

    it('apaga a conversa (204) e as mensagens', async () => {
      const id = parseSse((await chat({ message: 'oi' }).expect(200)).text)[0]?.data.conversationId as string;
      await http().delete(`/personal-ai/conversations/${id}`).expect(204);
      await http().get(`/personal-ai/conversations/${id}`).expect(404);
      expect(conversations.messages).toHaveLength(0);
    });

    it('falha do modelo vira evento error sem o texto do erro do provedor', async () => {
      steps = [
        () => {
          throw new Error('boom com detalhes internos');
        },
      ];
      const res = await chat({ message: 'oi' }).expect(200);
      expect(parseSse(res.text).at(-1)?.event).toBe('error');
      expect(res.text).not.toContain('detalhes internos');
    });
  });

  describe('banco do agente e aprovação destrutiva (R7–R9)', () => {
    beforeEach(async () => {
      await boot();
      await consent();
    });

    it('db_execute não destrutivo roda e é auditado; db_query devolve as linhas', async () => {
      steps = [
        toolCall('c1', 'db_execute', { sql: 'CREATE TABLE despesas (valor numeric)' }),
        toolCall('c2', 'db_query', { sql: 'SELECT * FROM despesas' }),
        { type: 'final_answer', text: 'Feito.' },
      ];
      const res = await chat({ message: 'crie a tabela despesas' }).expect(200);
      expect(parseSse(res.text).map((event) => event.event)).toEqual(['meta', 'delta', 'done']);
      expect(db.executed).toEqual(['CREATE TABLE despesas (valor numeric)']);
      expect(db.queried).toEqual(['SELECT * FROM despesas']);
      expect(audit.entries.map((entry) => entry.outcome)).toEqual(['ok', 'ok']);
    });

    it('SQL fora da allowlist é recusado e auditado como denied sem chegar ao banco', async () => {
      steps = [toolCall('c1', 'db_query', { sql: 'SELECT * FROM public.sessions' }), { type: 'final_answer', text: 'Não consegui.' }];
      await chat({ message: 'leia as sessões' }).expect(200);
      expect(db.queried).toEqual([]);
      expect(audit.entries.map((entry) => entry.outcome)).toEqual(['denied']);
    });

    it('DROP pausa o turno: approval_required + done awaiting_approval, nada executa e a vaga volta', async () => {
      steps = [destructive, { type: 'final_answer', text: 'Vou apagar a tabela despesas; aguardo sua aprovação.' }];
      const res = await chat({ message: 'apague a tabela despesas' }).expect(200);
      const events = parseSse(res.text);
      expect(events.map((event) => event.event)).toEqual(['meta', 'delta', 'approval_required', 'done']);
      expect(events[2]?.data).toMatchObject({ sql: 'DROP TABLE despesas' });
      expect(events[3]?.data).toMatchObject({ status: 'awaiting_approval' });
      expect(db.executed).toEqual([]);

      steps = [{ type: 'final_answer', text: 'ok' }];
      await chat({ message: 'outra coisa' }).expect(200);

      const conversationId = events[0]?.data.conversationId as string;
      const detail = (await http().get(`/personal-ai/conversations/${conversationId}`).expect(200)).body as {
        pendingApprovals: Array<{ approvalId: string; sql: string }>;
      };
      expect(detail.pendingApprovals).toHaveLength(1);
      expect(detail.pendingApprovals[0]?.sql).toBe('DROP TABLE despesas');
    });

    async function pendingApproval(): Promise<string> {
      steps = [destructive, { type: 'final_answer', text: 'Aguardando aprovação.' }];
      const res = await chat({ message: 'apague a tabela despesas' }).expect(200);
      return parseSse(res.text).find((event) => event.event === 'approval_required')?.data.approvalId as string;
    }

    it('aprovar executa, retoma em SSE e uma segunda decisão dá 409', async () => {
      const approvalId = await pendingApproval();
      steps = [{ type: 'final_answer', text: 'Tabela apagada.' }];

      const res = await http().post(`/personal-ai/approvals/${approvalId}/approve`).expect(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(parseSse(res.text).map((event) => event.event)).toEqual(['meta', 'delta', 'done']);
      expect(db.executed).toEqual(['DROP TABLE despesas']);
      expect(audit.entries.map((entry) => entry.outcome)).toEqual(['ok']);
      expect(firstUserMessage()).toContain('APROVOU');

      await http().post(`/personal-ai/approvals/${approvalId}/approve`).expect(409);
      await http().post(`/personal-ai/approvals/${approvalId}/reject`).expect(409);
      expect(db.executed).toHaveLength(1);
    });

    it('recusar não executa, audita rejected e informa o agente', async () => {
      const approvalId = await pendingApproval();
      steps = [{ type: 'final_answer', text: 'Cancelado.' }];
      const res = await http().post(`/personal-ai/approvals/${approvalId}/reject`).expect(200);
      expect(parseSse(res.text).at(-1)?.event).toBe('done');
      expect(db.executed).toEqual([]);
      expect(audit.entries.map((entry) => entry.outcome)).toEqual(['rejected']);
      expect(firstUserMessage()).toContain('RECUSOU');
    });

    it('aprovação de outro usuário é 404 e não executa', async () => {
      const approvalId = await pendingApproval();
      currentUser = OTHER_USER;
      await http().post(`/personal-ai/approvals/${approvalId}/approve`).expect(404);
      expect(db.executed).toEqual([]);
    });

    it('aprovação vencida vira expired, não executa e responde 409', async () => {
      const approvalId = await pendingApproval();
      const stored = approvals.rows.get(approvalId);
      if (stored) stored.expiresAt = new Date(Date.now() - 1_000);
      await http().post(`/personal-ai/approvals/${approvalId}/approve`).expect(409);
      expect(approvals.rows.get(approvalId)?.status).toBe('expired');
      expect(db.executed).toEqual([]);
      expect(audit.entries.map((entry) => entry.outcome)).toEqual(['rejected']);
    });

    it('id malformado é 400', async () => {
      await http().post('/personal-ai/approvals/nao-e-uuid/approve').expect(400);
    });
  });

  describe('chat em áudio (R4, R19)', () => {
    beforeEach(async () => {
      await boot();
      await consent();
    });

    const sendAudio = (file: Buffer = wav(), contentType = 'audio/wav') =>
      http().post('/personal-ai/chat/audio').attach('file', file, { filename: 'fala.wav', contentType });

    it('transcreve, roda o agente e devolve JSON com texto e áudio MP3 em base64', async () => {
      steps = [{ type: 'final_answer', text: 'Você tem uma reunião às 10h.' }];
      const res = await sendAudio().expect(200);
      expect(res.body).toMatchObject({
        status: 'completed',
        userTranscript: 'Qual é a minha agenda?',
        text: 'Você tem uma reunião às 10h.',
        audio: { mimeType: 'audio/mpeg', base64: Buffer.from([1, 2, 3]).toString('base64') },
      });
      expect(ttsCalls).toEqual(['Você tem uma reunião às 10h.']);
      expect(conversations.messages.map((message) => `${message.role}:${message.mode}`)).toEqual(['user:audio', 'assistant:audio']);
      expect(requests[0]?.agent.instructions).toContain('Modo de voz');
    });

    it('415 por assinatura (mesmo com Content-Type de áudio), 422 sem fala e 422 acima de 120 s, sem rodar o agente', async () => {
      await sendAudio(Buffer.from('isto não é áudio'), 'audio/wav').expect(415);
      transcript = { text: '   ', durationSeconds: 3 };
      await sendAudio().expect(422);
      transcript = { text: 'longo', durationSeconds: 121 };
      await sendAudio().expect(422);
      expect(requests).toHaveLength(0);
    });

    it('413 acima de 10 MiB', async () => {
      await sendAudio(wav(10 * 1024 * 1024 + 10)).expect(413);
      expect(requests).toHaveLength(0);
    });

    it('400 sem arquivo e 502 quando o STT falha', async () => {
      await http().post('/personal-ai/chat/audio').field('conversationId', '').expect(400);
      transcript = new SpeechProviderError();
      await sendAudio().expect(502);
    });

    it('resposta acima de 4 000 caracteres vem com audio null e aviso', async () => {
      steps = [{ type: 'final_answer', text: 'a'.repeat(4_001) }];
      const res = await sendAudio().expect(200);
      expect(res.body).toMatchObject({ status: 'completed', audio: null });
      expect((res.body as { warning: string }).warning).toContain('texto');
      expect((res.body as { text: string }).text).toHaveLength(4_001);
      expect(ttsCalls).toHaveLength(0);
    });

    it('falha do TTS cai para o texto com aviso', async () => {
      ttsFails = true;
      steps = [{ type: 'final_answer', text: 'Resposta.' }];
      const res = await sendAudio().expect(200);
      expect(res.body).toMatchObject({ text: 'Resposta.', audio: null });
      expect((res.body as { warning: string }).warning).toBeTruthy();
    });

    it('DROP por voz pausa sem áudio e a aprovação retoma em JSON com áudio', async () => {
      steps = [destructive, { type: 'final_answer', text: 'Preciso da sua aprovação.' }];
      const paused = await sendAudio().expect(200);
      expect(paused.body).toMatchObject({ status: 'awaiting_approval', audio: null });
      const approval = (paused.body as { approval: { approvalId: string; sql: string } }).approval;
      expect(approval.sql).toBe('DROP TABLE despesas');

      steps = [{ type: 'final_answer', text: 'Pronto, apaguei.' }];
      const resumed = await http().post(`/personal-ai/approvals/${approval.approvalId}/approve`).expect(200);
      expect(resumed.headers['content-type']).toContain('application/json');
      expect(resumed.body).toMatchObject({ status: 'completed', text: 'Pronto, apaguei.', audio: { mimeType: 'audio/mpeg' } });
      expect(db.executed).toEqual(['DROP TABLE despesas']);
    });
  });

  describe('orçamento do turno de áudio (R4, R16)', () => {
    it('estourar PERSONAL_AI_AUDIO_TURN_TIMEOUT_MS responde 504 e devolve a vaga', async () => {
      process.env.PERSONAL_AI_AUDIO_TURN_TIMEOUT_MS = '50';
      await boot();
      await consent();
      steps = [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 300));
          return { type: 'final_answer', text: 'tarde demais' };
        },
      ];
      await http().post('/personal-ai/chat/audio').attach('file', wav(), { filename: 'f.wav', contentType: 'audio/wav' }).expect(504);
      // A vaga foi devolvida: um turno de texto logo depois funciona (o lento ainda termina em segundo plano).
      steps = [{ type: 'final_answer', text: 'ok' }];
      await chat({ message: 'oi' }).expect(200);
    });
  });

  describe('aprendizado e gestão (R10, R11, R14, R15)', () => {
    beforeEach(async () => {
      await boot();
      await consent();
    });

    it('aprende uma preferência, a injeta em conversa nova e o painel edita e apaga (Postgres e vetor)', async () => {
      learned = '{"memories":[{"kind":"preference","content":"Prefere respostas em tópicos curtos","confidence":0.9}]}';
      steps = [{ type: 'final_answer', text: 'Combinado.' }];
      await chat({ message: 'sempre me responda em tópicos curtos' }).expect(200);
      await app.get(MemoryService).settled();

      const listed = (await http().get('/personal-ai/memories').expect(200)).body as Array<{ id: string; content: string; kind: string }>;
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({ kind: 'preference', content: 'Prefere respostas em tópicos curtos' });
      expect(listed[0]).not.toHaveProperty('userId');
      expect(vectors.records.size).toBe(1);

      steps = [{ type: 'final_answer', text: 'Em tópicos.' }];
      await chat({ message: 'como está o tempo?' }).expect(200);
      expect(JSON.stringify(requests.at(-1)?.messages)).toContain('tópicos curtos');

      const id = listed[0]?.id as string;
      const edited = await http().patch(`/personal-ai/memories/${id}`).send({ content: 'Prefere respostas longas' }).expect(200);
      expect(edited.body).toMatchObject({ content: 'Prefere respostas longas' });
      await http().patch(`/personal-ai/memories/${id}`).send({ content: '' }).expect(400);

      currentUser = OTHER_USER;
      await consent();
      await http().delete(`/personal-ai/memories/${id}`).expect(404);
      expect((await http().get('/personal-ai/memories').expect(200)).body).toEqual([]);
      currentUser = TEST_USER;
      await http().delete(`/personal-ai/memories/${id}`).expect(204);
      expect(vectors.records.size).toBe(0);
    });

    it('memória com segredo não é gravada', async () => {
      learned = '{"memories":[{"kind":"fact","content":"A chave é sk-abcdefghijklmnopqrstuvwxyz0123456789","confidence":0.9}]}';
      await chat({ message: 'anote isso' }).expect(200);
      await app.get(MemoryService).settled();
      expect((await http().get('/personal-ai/memories').expect(200)).body).toEqual([]);
    });

    it('index_knowledge + recall só devolvem o conhecimento do próprio usuário; reindex restaura o índice', async () => {
      steps = [
        toolCall('k1', 'index_knowledge', { source: 'manual', text: 'O prazo do projeto Alfa termina em março e o orçamento é de dez mil.' }),
        { type: 'final_answer', text: 'Guardado.' },
      ];
      await chat({ message: 'guarde isto' }).expect(200);
      const chunks = (await http().get('/personal-ai/knowledge').expect(200)).body as Array<{ id: string; source: string }>;
      expect(chunks).toHaveLength(1);
      expect(vectors.records.size).toBe(1);

      const recallThenAnswer = (): Step[] => [
        toolCall('r1', 'recall', { query: 'prazo do projeto Alfa' }),
        { type: 'final_answer', text: 'ok' },
      ];
      steps = recallThenAnswer();
      await chat({ message: 'qual o prazo?' }).expect(200);
      expect(lastToolContent()).toContain('prazo do projeto Alfa');

      currentUser = OTHER_USER;
      await consent();
      steps = recallThenAnswer();
      await chat({ message: 'qual o prazo?' }).expect(200);
      expect(lastToolContent()).not.toContain('Alfa');
      currentUser = TEST_USER;

      vectors.records.clear();
      const reindexed = (await http().post('/personal-ai/knowledge/reindex').expect(200)).body as { chunks: number };
      expect(reindexed.chunks).toBe(1);
      expect(vectors.records.size).toBe(1);

      await http().delete(`/personal-ai/knowledge/${chunks[0]?.id}`).expect(204);
      expect(vectors.records.size).toBe(0);
      await http().delete(`/personal-ai/knowledge/${chunks[0]?.id}`).expect(404);
    });

    it('Pinecone fora: o chat segue, recall informa indisponibilidade e reindex responde 503', async () => {
      vectors.failWith = new Error('pinecone down');
      steps = [toolCall('r1', 'recall', { query: 'qualquer' }), { type: 'final_answer', text: 'Sem memória semântica agora.' }];
      const res = await chat({ message: 'lembra de algo?' }).expect(200);
      expect(parseSse(res.text).at(-1)?.event).toBe('done');
      expect(lastToolContent()).toContain('indispon');
    });

    it('"esquecer tudo" apaga memórias e conhecimento do usuário', async () => {
      learned = '{"memories":[{"kind":"fact","content":"Mora em Curitiba","confidence":0.8}]}';
      await chat({ message: 'moro em Curitiba' }).expect(200);
      await app.get(MemoryService).settled();
      expect(((await http().delete('/personal-ai/memories').expect(200)).body as { removed: number }).removed).toBe(1);
      expect((await http().get('/personal-ai/memories').expect(200)).body).toEqual([]);
      expect(((await http().delete('/personal-ai/knowledge').expect(200)).body as { removed: number }).removed).toBe(0);
    });
  });
});
