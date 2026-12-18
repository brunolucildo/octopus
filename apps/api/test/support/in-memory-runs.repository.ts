import type { LatestRun, LatestRunsReader } from './../../src/modules/agents/application/ports/latest-runs-reader.js';
import type { RunsRepository } from './../../src/modules/agents/application/ports/runs.repository.js';
import type { NewRun, Run, RunSummary } from './../../src/modules/agents/domain/run.js';

export class InMemoryRunsRepository implements RunsRepository, LatestRunsReader {
  items: Run[] = [];

  async create(run: NewRun): Promise<Run> {
    this.items.push(run);
    return run;
  }

  async findByAgent(agentId: string, limit: number): Promise<RunSummary[]> {
    return this.items
      .filter((run) => run.agentId === agentId)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, limit);
  }

  async findById(agentId: string, runId: string): Promise<Run | null> {
    return this.items.find((run) => run.id === runId && run.agentId === agentId) ?? null;
  }

  /** Mesmo contrato do Drizzle: só grava se o run ainda aguardar aprovação. */
  async update(run: Run): Promise<Run | null> {
    const index = this.items.findIndex((item) => item.id === run.id);
    if (index === -1 || this.items[index]?.status !== 'awaiting_approval') return null;
    this.items[index] = run;
    return run;
  }

  async findAwaitingApproval(): Promise<RunSummary[]> {
    return this.items.filter((run) => run.status === 'awaiting_approval');
  }

  async findLatestPerAgent(): Promise<LatestRun[]> {
    const latest = new Map<string, Run>();
    for (const run of this.items) {
      const current = latest.get(run.agentId);
      if (current === undefined || run.startedAt.getTime() > current.startedAt.getTime()) latest.set(run.agentId, run);
    }
    return [...latest.values()].map(({ steps, ...run }) => ({ run, lastStep: steps.at(-1) ?? null }));
  }
}
