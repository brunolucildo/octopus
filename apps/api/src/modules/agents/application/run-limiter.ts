import { Inject, Injectable } from '@nestjs/common';
import { RunLimitExceededError } from '../domain/errors.js';
import { RUN_LIMITS, type RunLimits } from '../domain/run-limits.js';

export const RUN_CLOCK = Symbol('RUN_CLOCK');

const MINUTE_MS = 60_000;
/** Espera sugerida quando o limite é de simultaneidade: não há hora certa, então um intervalo curto. */
const CONCURRENCY_RETRY_SECONDS = 5;

export type RunSlot = { release(): void };

/** Quem pede a vaga: o usuário (manual), a cadeia de agentes (encadeado) ou o GitHub (spec 0015). */
export type RunKind = 'manual' | 'chained' | 'github';

/**
 * Limites de execução em memória, por instância da API (spec 0014, R17): runs por minuto e simultâneos por
 * usuário e simultâneos no total. A vaga é do run **ativo**: run pausado na aprovação a devolve.
 */
@Injectable()
export class RunLimiter {
  private readonly active = new Map<string, number>();
  private globalActive = 0;
  private githubActive = 0;
  private readonly starts = new Map<string, number[]>();

  constructor(
    @Inject(RUN_LIMITS) private readonly limits: RunLimits,
    @Inject(RUN_CLOCK) private readonly now: () => number,
  ) {}

  /**
   * Run manual: conta na cota por minuto e nas vagas do usuário e globais; recusa com `RunLimitExceededError`.
   * Run encadeado (`userId` ausente ou `chained`) ocupa só a vaga global e nunca é recusado no meio da cadeia.
   */
  acquire(userId: string | null, kind: RunKind): RunSlot {
    if (kind === 'github') return this.acquireGithub();
    if (kind === 'chained' || userId === null) return this.take(kind === 'chained' ? null : userId);

    const current = this.now();
    const recent = (this.starts.get(userId) ?? []).filter((at) => at > current - MINUTE_MS);
    if (recent.length >= this.limits.perUserRunsPerMinute) {
      const waitMs = (recent[0] ?? current) + MINUTE_MS - current;
      throw new RunLimitExceededError('Muitos runs em pouco tempo. Tente novamente em instantes.', Math.max(1, Math.ceil(waitMs / 1000)));
    }
    if ((this.active.get(userId) ?? 0) >= this.limits.perUserConcurrent) {
      throw new RunLimitExceededError('Você já tem runs demais em andamento. Aguarde um terminar.', CONCURRENCY_RETRY_SECONDS);
    }
    if (this.globalActive >= this.limits.maxConcurrentGlobal) {
      throw new RunLimitExceededError('A plataforma está com muitos runs em andamento. Tente novamente em instantes.', CONCURRENCY_RETRY_SECONDS);
    }
    recent.push(current);
    this.starts.set(userId, recent);
    return this.take(userId);
  }

  /** Quantos runs `github` ainda cabem agora: o menor entre o teto do GitHub e o que sobra na vaga global. */
  githubCapacity(): number {
    return Math.max(
      0,
      Math.min(this.limits.githubMaxConcurrentRuns - this.githubActive, this.limits.maxConcurrentGlobal - this.globalActive),
    );
  }

  /** Run disparado pelo GitHub (spec 0015, R29): sem usuário, ocupa a vaga global e a do teto `github`. */
  private acquireGithub(): RunSlot {
    if (this.githubCapacity() === 0) {
      throw new RunLimitExceededError('Há runs demais disparados pelo GitHub em andamento.', CONCURRENCY_RETRY_SECONDS);
    }
    this.githubActive += 1;
    const slot = this.take(null);
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        this.githubActive -= 1;
        slot.release();
      },
    };
  }

  /** Retomada depois da aprovação: reocupa a vaga sem recusar (o run já foi aceito e aprovado). */
  acquireForResume(userId: string | null): RunSlot {
    return this.take(userId);
  }

  private take(userId: string | null): RunSlot {
    this.globalActive += 1;
    if (userId !== null) this.active.set(userId, (this.active.get(userId) ?? 0) + 1);
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        this.globalActive -= 1;
        if (userId === null) return;
        const left = (this.active.get(userId) ?? 1) - 1;
        if (left <= 0) this.active.delete(userId);
        else this.active.set(userId, left);
      },
    };
  }
}
