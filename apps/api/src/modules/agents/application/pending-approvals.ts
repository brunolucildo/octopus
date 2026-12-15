import { Injectable } from '@nestjs/common';
import { RUN_APPROVAL_TTL_MS, type RunOrigin } from '../domain/run.js';
import type { Agent } from '../domain/agent.js';
import type { ApprovalProposal } from './ports/approval-gate.js';
import type { RunSession } from './run-session.js';

/** Tokens e tempo ativo já gastos pelos elos anteriores da cadeia de agentes (spec 0014, R18/R23). */
export type ChainTotals = { tokens: number; activeMs: number };
export const EMPTY_CHAIN: ChainTotals = { tokens: 0, activeMs: 0 };

/** Tudo o que é preciso para gravar e encadear o run, enquanto roda e quando for decidido. */
export type RunContext = {
  runId: string;
  /** Configuração do agente no início do run (snapshot): editá-lo depois não muda este run. */
  agent: Agent;
  input: string;
  origin: RunOrigin;
  triggeredByRunId: string | null;
  /** Usuário que iniciou o run (o encadeado herda o da cadeia); `null` quando não há (run anterior à autenticação). */
  userId: string | null;
  startedAt: Date;
  /** Nível de encadeamento do run (o manual é 0). */
  depth: number;
  /** Totais da cadeia antes deste run (zero no run manual). */
  chain: ChainTotals;
  session: RunSession;
};

/** Run parado na aprovação. */
export type PendingRun = RunContext & {
  proposal: ApprovalProposal;
  requestedAt: Date;
};

type Entry = { pending: PendingRun; timer: ReturnType<typeof setTimeout> };

/**
 * Runs aguardando aprovação, só em memória (spec 0013, D1): o loop pausado vive aqui; o banco guarda o run
 * pendente apenas para consulta. `take` é atômico: de duas decisões simultâneas, só uma o recebe.
 */
@Injectable()
export class PendingApprovals {
  private readonly entries = new Map<string, Entry>();
  /** Runs cuja decisão já foi tomada e ainda está sendo concluída (não são "sem loop vivo"). */
  private readonly deciding = new Set<string>();

  /** Guarda o run e arma o prazo; `onExpire` roda se ninguém decidir em 24 h. */
  register(pending: PendingRun, onExpire: (runId: string) => void): void {
    const timer = setTimeout(() => onExpire(pending.runId), RUN_APPROVAL_TTL_MS);
    timer.unref();
    this.entries.set(pending.runId, { pending, timer });
  }

  /** Tira o run do registro para decidir. `null` se outro já o pegou ou se não há loop vivo. */
  take(runId: string): PendingRun | null {
    const entry = this.entries.get(runId);
    if (!entry) return null;
    clearTimeout(entry.timer);
    this.entries.delete(runId);
    this.deciding.add(runId);
    return entry.pending;
  }

  /** Termina a decisão iniciada por `take`. */
  release(runId: string): void {
    this.deciding.delete(runId);
  }

  /** Há loop vivo (aguardando) ou decisão em andamento para este run? */
  isKnown(runId: string): boolean {
    return this.entries.has(runId) || this.deciding.has(runId);
  }

  /** Agente removido: solta os loops pausados sem executar nada e sem deixar timer vivo. */
  discardForAgent(agentId: string): void {
    for (const [runId, entry] of this.entries) {
      if (entry.pending.agent.id !== agentId) continue;
      clearTimeout(entry.timer);
      this.entries.delete(runId);
      entry.pending.session.discard();
    }
  }

  /** Quantos runs deste usuário aguardam decisão (limite por usuário, spec 0014, R20). */
  countForUser(userId: string): number {
    let count = 0;
    for (const { pending } of this.entries.values()) if (pending.userId === userId) count += 1;
    return count;
  }

  get size(): number {
    return this.entries.size;
  }
}
