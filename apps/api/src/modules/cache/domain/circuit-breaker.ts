export type CircuitBreakerOptions = {
  /** Falhas consecutivas que abrem o circuito. */
  failureThreshold: number;
  /** Tempo em que a camada aberta é ignorada antes de uma nova tentativa. */
  cooldownMs: number;
  now: () => number;
};

/**
 * Circuito de uma camada do cache: após `failureThreshold` falhas seguidas fica aberto por `cooldownMs`.
 * Passado o tempo, a próxima tentativa decide: sucesso fecha, falha reabre na hora.
 */
export class CircuitBreaker {
  private consecutiveFailures = 0;
  private openedAt: number | null = null;

  constructor(private readonly options: CircuitBreakerOptions) {}

  get isOpen(): boolean {
    return this.openedAt !== null && this.options.now() - this.openedAt < this.options.cooldownMs;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openedAt = null;
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.options.failureThreshold) this.openedAt = this.options.now();
  }
}
