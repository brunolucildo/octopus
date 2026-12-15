import { describe, expect, it } from 'vitest';
import { CACHE_CIRCUIT_COOLDOWN_MS, CACHE_CIRCUIT_FAILURES } from './cache-constants.js';
import { CircuitBreaker } from './circuit-breaker.js';

function createBreaker() {
  const clock = { time: 1_000 };
  const breaker = new CircuitBreaker({
    failureThreshold: CACHE_CIRCUIT_FAILURES,
    cooldownMs: CACHE_CIRCUIT_COOLDOWN_MS,
    now: () => clock.time,
  });
  return { breaker, clock };
}

describe('CircuitBreaker', () => {
  it('abre na 3ª falha consecutiva e não antes', () => {
    const { breaker } = createBreaker();
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.isOpen).toBe(false);
    breaker.recordFailure();
    expect(breaker.isOpen).toBe(true);
  });

  it('um sucesso zera a contagem de falhas', () => {
    const { breaker } = createBreaker();
    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordSuccess();
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.isOpen).toBe(false);
  });

  it('fica aberto por 30 s (valor-limite) e volta a tentar depois', () => {
    const { breaker, clock } = createBreaker();
    for (let i = 0; i < CACHE_CIRCUIT_FAILURES; i += 1) breaker.recordFailure();
    clock.time += CACHE_CIRCUIT_COOLDOWN_MS - 1;
    expect(breaker.isOpen).toBe(true);
    clock.time += 1;
    expect(breaker.isOpen).toBe(false);
  });

  it('reabre na hora se a tentativa depois do cooldown falha, e fecha se der certo', () => {
    const { breaker, clock } = createBreaker();
    for (let i = 0; i < CACHE_CIRCUIT_FAILURES; i += 1) breaker.recordFailure();
    clock.time += CACHE_CIRCUIT_COOLDOWN_MS;
    breaker.recordFailure();
    expect(breaker.isOpen).toBe(true);

    clock.time += CACHE_CIRCUIT_COOLDOWN_MS;
    breaker.recordSuccess();
    expect(breaker.isOpen).toBe(false);
  });
});
