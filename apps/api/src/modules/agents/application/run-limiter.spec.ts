import { RunLimitExceededError } from '../domain/errors.js';
import { testLimits } from '../../../../test/support/agents-fixtures.js';
import { RunLimiter } from './run-limiter.js';

const MINUTE = 60_000;

function setup(overrides: Parameters<typeof testLimits>[0] = {}) {
  let now = 1_000_000;
  const limiter = new RunLimiter(testLimits(overrides), () => now);
  return { limiter, advance: (ms: number) => (now += ms) };
}

describe('RunLimiter', () => {
  it('recusa o 4º run simultâneo do usuário e libera quando um termina', () => {
    const { limiter } = setup();
    const slots = [1, 2, 3].map(() => limiter.acquire('u1', 'manual'));

    expect(() => limiter.acquire('u1', 'manual')).toThrow(RunLimitExceededError);
    slots[0]?.release();
    expect(() => limiter.acquire('u1', 'manual')).not.toThrow();
  });

  it('o limite simultâneo é por usuário', () => {
    const { limiter } = setup();
    [1, 2, 3].forEach(() => limiter.acquire('u1', 'manual'));
    expect(() => limiter.acquire('u2', 'manual')).not.toThrow();
  });

  it('recusa o 11º run no mesmo minuto, com o tempo de espera, e volta depois da janela', () => {
    const { limiter, advance } = setup({ perUserConcurrent: 100 });
    for (let i = 0; i < 10; i += 1) limiter.acquire('u1', 'manual').release();

    const error = (() => {
      try {
        limiter.acquire('u1', 'manual');
      } catch (caught) {
        return caught as RunLimitExceededError;
      }
    })();
    expect(error).toBeInstanceOf(RunLimitExceededError);
    expect(error?.retryAfterSeconds).toBeGreaterThan(0);
    expect(error?.retryAfterSeconds).toBeLessThanOrEqual(60);

    advance(MINUTE + 1);
    expect(() => limiter.acquire('u1', 'manual')).not.toThrow();
  });

  it('o teto global de simultâneos vale para todos os usuários', () => {
    const { limiter } = setup({ maxConcurrentGlobal: 2, perUserConcurrent: 5 });
    limiter.acquire('u1', 'manual');
    limiter.acquire('u2', 'manual');
    expect(() => limiter.acquire('u3', 'manual')).toThrow(RunLimitExceededError);
  });

  it('run encadeado ocupa só a vaga global: não consome a cota do usuário e nunca é recusado', () => {
    const { limiter } = setup({ maxConcurrentGlobal: 1 });
    limiter.acquire('u1', 'manual');
    expect(() => limiter.acquire('u1', 'chained')).not.toThrow();
  });

  it('retomar um run aprovado reocupa a vaga sem recusar, e liberar duas vezes não duplica a devolução', () => {
    const { limiter } = setup({ perUserConcurrent: 1 });
    const first = limiter.acquire('u1', 'manual');
    const resumed = limiter.acquireForResume('u1');
    first.release();
    first.release();
    expect(() => limiter.acquire('u1', 'manual')).toThrow(RunLimitExceededError);
    resumed.release();
    expect(() => limiter.acquire('u1', 'manual')).not.toThrow();
  });
  describe('runs disparados pelo GitHub (spec 0015, R29)', () => {
    it('aceita até o teto, recusa o seguinte e libera a vaga ao terminar', () => {
      const { limiter } = setup({ githubMaxConcurrentRuns: 2 });
      const first = limiter.acquire(null, 'github');
      limiter.acquire(null, 'github');

      expect(limiter.githubCapacity()).toBe(0);
      expect(() => limiter.acquire(null, 'github')).toThrow(RunLimitExceededError);
      first.release();
      expect(limiter.githubCapacity()).toBe(1);
      expect(() => limiter.acquire(null, 'github')).not.toThrow();
    });

    it('ocupa também a vaga global e respeita o teto global', () => {
      const { limiter } = setup({ githubMaxConcurrentRuns: 5, maxConcurrentGlobal: 2 });
      limiter.acquire(null, 'chained');
      limiter.acquire(null, 'github');

      expect(limiter.githubCapacity()).toBe(0);
      expect(() => limiter.acquire(null, 'github')).toThrow(RunLimitExceededError);
    });

    it('não consome a cota por minuto nem as vagas de nenhum usuário', () => {
      const { limiter } = setup({ githubMaxConcurrentRuns: 10, maxConcurrentGlobal: 100 });
      for (let i = 0; i < 10; i += 1) limiter.acquire(null, 'github');

      expect(() => limiter.acquire('u1', 'manual')).not.toThrow();
    });

    it('liberar duas vezes não devolve duas vagas', () => {
      const { limiter } = setup({ githubMaxConcurrentRuns: 1 });
      const slot = limiter.acquire(null, 'github');
      slot.release();
      slot.release();

      expect(limiter.githubCapacity()).toBe(1);
    });
  });
});
