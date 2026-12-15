/**
 * Janela deslizante de tentativas por chave (R6). Em memória, por instância (P7); o relógio é injetado.
 * `retryAfterSeconds` devolve 0 enquanto a chave pode tentar e, depois do limite, o tempo até a tentativa mais
 * antiga sair da janela.
 */
export class AttemptLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  retryAfterSeconds(key: string): number {
    const recent = this.recent(key);
    if (recent.length < this.maxAttempts) return 0;
    const oldest = recent[recent.length - this.maxAttempts] ?? recent[0] ?? this.now();
    return Math.max(1, Math.ceil((oldest + this.windowMs - this.now()) / 1000));
  }

  record(key: string): void {
    const recent = this.recent(key);
    recent.push(this.now());
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.sweep();
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private recent(key: string): number[] {
    const limit = this.now() - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((at) => at > limit);
    if (recent.length === 0) this.hits.delete(key);
    return recent;
  }

  /** Evita crescer sem limite com chaves antigas (por exemplo, muitos IPs distintos). */
  private sweep(): void {
    for (const key of this.hits.keys()) this.recent(key);
  }
}
