import type { NewRun, Run, RunSummary } from '../../domain/run.js';

export interface RunsRepository {
  /** Grava o run e seus passos juntos: ou grava tudo ou nada. */
  create(run: NewRun): Promise<Run>;
  /** Do mais recente para o mais antigo, sem os passos. */
  findByAgent(agentId: string, limit: number): Promise<RunSummary[]>;
  /** Run com os passos; `null` se não existir ou não for do agente. */
  findById(agentId: string, runId: string): Promise<Run | null>;
  /**
   * Substitui o desfecho e os passos de um run que aguarda aprovação (spec 0013), numa transação.
   * Só grava se o run ainda estiver `awaiting_approval`; do contrário devolve `null` e não muda nada.
   */
  update(run: Run): Promise<Run | null>;
  /** Runs que ficaram aguardando aprovação (para a reconciliação na subida do servidor). */
  findAwaitingApproval(): Promise<RunSummary[]>;
}

export const RUNS_REPOSITORY = Symbol('RUNS_REPOSITORY');
