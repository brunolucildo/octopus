import { ActiveTimeBudget } from './active-time-budget.js';
import { RUN_TIMEOUT_MS } from './run.js';

function setup(limitMs = RUN_TIMEOUT_MS) {
  let now = 0;
  const budget = new ActiveTimeBudget(limitMs, () => now);
  return { budget, advance: (ms: number) => (now += ms) };
}

describe('ActiveTimeBudget', () => {
  it('conta só enquanto está correndo', () => {
    const { budget, advance } = setup();

    budget.start();
    advance(10_000);
    budget.pause();
    advance(23 * 3_600_000); // espera pela aprovação: não conta
    budget.start();
    advance(40_000);

    expect(budget.consumedMs).toBe(50_000);
    expect(budget.remainingMs).toBe(10_000);
  });

  it('50 s ativos mais 23 h de espera não estouram o limite; 61 s ativos acumulados estouram', () => {
    const { budget, advance } = setup();

    budget.start();
    advance(50_000);
    budget.pause();
    advance(23 * 3_600_000);
    budget.start();
    expect(budget.remainingMs).toBe(10_000);

    advance(11_000);
    expect(budget.consumedMs).toBe(61_000);
    expect(budget.remainingMs).toBe(0);
  });

  it('start e pause são idempotentes', () => {
    const { budget, advance } = setup();

    budget.start();
    advance(1_000);
    budget.start();
    advance(1_000);
    budget.pause();
    budget.pause();
    advance(5_000);

    expect(budget.consumedMs).toBe(2_000);
  });

  it('antes de começar, nada foi consumido e o limite inteiro resta', () => {
    const { budget } = setup(60_000);
    expect(budget.consumedMs).toBe(0);
    expect(budget.remainingMs).toBe(60_000);
  });
});
