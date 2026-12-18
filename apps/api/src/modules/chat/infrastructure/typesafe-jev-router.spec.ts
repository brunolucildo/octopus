import { Logger } from '@nestjs/common';
import { ChatRouterNotConfiguredError, ChatRouterUnavailableError } from '../domain/errors.js';
import { JEV_MODEL, pickHighest, TYPESAFE_SYSTEM_ONE_URL, TypesafeJevRouter } from './typesafe-jev-router.js';

const KEY = 'ts-chave-inventada-0019';
const OPTIONS = [
  { name: 'Clima', description: 'Responde sobre o tempo.' },
  { name: 'Suporte', description: null },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function routerWith(reply: () => Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return reply();
  }) as unknown as typeof fetch;
  return { router: new TypesafeJevRouter({ TYPESAFE_API_KEY: KEY }, fetchImpl), calls };
}

describe('TypesafeJevRouter (spec 0019, R8/R9)', () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('faz uma pergunta Choice só com a mensagem e nome/descrição dos agentes, autenticada pela chave', async () => {
    const { router, calls } = routerWith(async () =>
      jsonResponse({ answers: { agent: { type: 'choice', choice: 'Clima', confidence: 0.9, probabilities: { Clima: 0.9, Suporte: 0.1 } } } }),
    );

    await expect(router.choose('Vai chover amanhã?', OPTIONS)).resolves.toBe('Clima');

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(TYPESAFE_SYSTEM_ONE_URL);
    expect(new Headers(calls[0]?.init.headers).get('Authorization')).toBe(`Bearer ${KEY}`);
    const sent = calls[0]?.init.body;
    const body: unknown = typeof sent === 'string' ? JSON.parse(sent) : sent;
    expect(body).toEqual({
      state: 'Vai chover amanhã?',
      model: JEV_MODEL,
      questions: {
        agent: {
          type: 'choice',
          instructions: 'Qual agente deve responder a esta mensagem do usuário',
          // Sem descrição, a opção leva só o nome.
          criteria: { Clima: 'Responde sobre o tempo.', Suporte: 'Suporte' },
        },
      },
    });
  });

  it('executa a opção de maior probabilidade, sem limiar de confiança', async () => {
    const { router } = routerWith(async () =>
      jsonResponse({ answers: { agent: { choice: 'Clima', confidence: 0.2, probabilities: { Clima: 0.4, Suporte: 0.6 } } } }),
    );

    await expect(router.choose('oi', OPTIONS)).resolves.toBe('Suporte');
  });

  it.each([
    ['status de erro', async () => jsonResponse({ error: 'x' }, 500)],
    ['resposta fora do contrato', async () => jsonResponse({ answers: {} })],
    ['escolha que não é uma das opções', async () => jsonResponse({ answers: { agent: { choice: 'Outro' } } })],
    ['falha de rede', async () => Promise.reject(new TypeError('fetch failed'))],
    ['timeout', async () => Promise.reject(new DOMException('tempo', 'TimeoutError'))],
  ])('%s → ChatRouterUnavailableError, sem a chave no log', async (_label, reply) => {
    const { router } = routerWith(reply);

    await expect(router.choose('oi', OPTIONS)).rejects.toBeInstanceOf(ChatRouterUnavailableError);
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
  });

  it('sem TYPESAFE_API_KEY não está configurado e não chama a rede', async () => {
    const fetchImpl = vi.fn();
    const router = new TypesafeJevRouter({ TYPESAFE_API_KEY: '  ' }, fetchImpl as unknown as typeof fetch);

    expect(router.isConfigured()).toBe(false);
    await expect(router.choose('oi', OPTIONS)).rejects.toBeInstanceOf(ChatRouterNotConfiguredError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('o log da chamada traz só desfecho, contagem e duração (nunca a mensagem)', async () => {
    const { router } = routerWith(async () => jsonResponse({ answers: { agent: { choice: 'Clima' } } }));

    await router.choose('mensagem privada do operador', OPTIONS);

    expect(JSON.stringify(log.mock.calls)).not.toContain('mensagem privada');
  });
});

describe('pickHighest', () => {
  it('empate fica com o choice do Jev', () => {
    expect(pickHighest({ choice: 'B', probabilities: { A: 0.5, B: 0.5 } }, ['A', 'B'])).toBe('B');
  });

  it('sem probabilidades vale o choice válido', () => {
    expect(pickHighest({ choice: 'A' }, ['A', 'B'])).toBe('A');
  });

  it('ignora probabilidades de nomes que não foram enviados', () => {
    expect(pickHighest({ probabilities: { X: 0.99, A: 0.01 } }, ['A'])).toBe('A');
  });
});
