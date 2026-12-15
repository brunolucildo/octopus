import { AttemptLimiter } from './attempt-limiter.js';

describe('AttemptLimiter', () => {
  let now = 0;
  const clock = () => now;
  beforeEach(() => {
    now = 1_000_000;
  });

  it('libera até o limite e bloqueia a tentativa seguinte com o tempo de espera', () => {
    const limiter = new AttemptLimiter(3, 60_000, clock);
    for (let i = 0; i < 3; i += 1) {
      expect(limiter.retryAfterSeconds('k')).toBe(0);
      limiter.record('k');
      now += 1_000;
    }
    expect(limiter.retryAfterSeconds('k')).toBe(57);
  });

  it('volta a liberar depois que a janela passa', () => {
    const limiter = new AttemptLimiter(2, 60_000, clock);
    limiter.record('k');
    limiter.record('k');
    expect(limiter.retryAfterSeconds('k')).toBeGreaterThan(0);
    now += 60_001;
    expect(limiter.retryAfterSeconds('k')).toBe(0);
  });

  it('chaves diferentes não se afetam e reset zera a chave', () => {
    const limiter = new AttemptLimiter(1, 60_000, clock);
    limiter.record('a');
    expect(limiter.retryAfterSeconds('a')).toBeGreaterThan(0);
    expect(limiter.retryAfterSeconds('b')).toBe(0);
    limiter.reset('a');
    expect(limiter.retryAfterSeconds('a')).toBe(0);
  });
});
