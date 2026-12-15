import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { RUNS_REPOSITORY } from './ports/runs.repository.js';
import type { RunsRepository } from './ports/runs.repository.js';
import { RunExecutor } from './run-executor.js';

/**
 * Na subida do servidor nenhum loop pausado sobrevive: os runs que ficaram `awaiting_approval` viram
 * `failed`/`interrupted` (spec 0013, R10). Se a reconciliação falhar, a API sobe assim mesmo; a decisão
 * em um run sem loop vivo responde 409 e o marca `interrupted`.
 */
@Injectable()
export class PendingRunsReconciler implements OnApplicationBootstrap {
  private readonly logger = new Logger(PendingRunsReconciler.name);

  constructor(
    @Inject(RUNS_REPOSITORY)
    private readonly runsRepository: RunsRepository,
    private readonly executor: RunExecutor,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.reconcile();
  }

  /** Devolve quantos runs foram marcados; nunca lança. */
  async reconcile(): Promise<number> {
    try {
      const pending = await this.runsRepository.findAwaitingApproval();
      let interrupted = 0;
      for (const run of pending) {
        if (await this.executor.interruptOrphan(run.agentId, run.id)) interrupted += 1;
      }
      if (pending.length > 0) {
        this.logger.log({ event: 'agent.run.approval.reconciled', found: pending.length, interrupted });
      }
      return interrupted;
    } catch (error) {
      // Sem conteúdo de run: só o tipo do erro.
      this.logger.error(`Falha ao reconciliar runs pendentes: erro=${error instanceof Error ? error.name : 'desconhecido'}`);
      return 0;
    }
  }
}
