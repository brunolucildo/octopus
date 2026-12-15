/**
 * Tempo **ativo** do run (modelo e tools): o tempo limite de 60 s não conta a espera pela aprovação (spec 0013, R9).
 * O relógio é injetável para os testes.
 */
export class ActiveTimeBudget {
  private accumulatedMs = 0;
  private startedAtMs: number | null = null;

  constructor(
    private readonly limitMs: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Começa (ou retoma) a contar. Idempotente. */
  start(): void {
    this.startedAtMs ??= this.now();
  }

  /** Para de contar, preservando o que já passou. Idempotente. */
  pause(): void {
    if (this.startedAtMs === null) return;
    this.accumulatedMs += this.now() - this.startedAtMs;
    this.startedAtMs = null;
  }

  /** Tempo ativo acumulado até agora, em ms. */
  get consumedMs(): number {
    return this.accumulatedMs + (this.startedAtMs === null ? 0 : this.now() - this.startedAtMs);
  }

  /** Quanto resta do limite (nunca negativo). */
  get remainingMs(): number {
    return Math.max(0, this.limitMs - this.consumedMs);
  }
}
