import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { StoredApproval } from '../../../db/schema.js';
import type { Database } from '../../../db/database.js';
import {
  agentRunSteps,
  agentRuns,
  type AgentRunRow,
  type AgentRunStepRow,
} from '../../../db/schema.js';
import type { LatestRun, LatestRunsReader } from '../application/ports/latest-runs-reader.js';
import type { RunsRepository } from '../application/ports/runs.repository.js';
import type { NewRun, Run, RunStep, RunSummary } from '../domain/run.js';

function toSummary(row: AgentRunRow): RunSummary {
  return {
    id: row.id,
    agentId: row.agentId,
    origin: row.origin,
    triggeredByRunId: row.triggeredByRunId,
    status: row.status,
    input: row.input,
    output: row.output,
    error: row.error,
    durationMs: row.durationMs,
    model: row.model,
    temperature: row.temperature,
    startedAt: row.startedAt,
    goal: row.goal,
    iterations: row.iterations,
    stopReason: row.stopReason,
    requiresApproval: row.requiresApproval,
    usageTotal: {
      inputTokens: row.usageInputTokens,
      outputTokens: row.usageOutputTokens,
      estimated: row.usageEstimated,
    },
    guardrailEvents: row.guardrailEvents,
    startedByUserId: row.startedByUserId,
  };
}

function toStoredApproval(approval: RunStep['approval']): StoredApproval | null {
  if (approval === null) return null;
  return {
    status: approval.status,
    requestedAt: approval.requestedAt.toISOString(),
    decidedAt: approval.decidedAt?.toISOString() ?? null,
    reason: approval.reason,
    decidedByUserId: approval.decidedByUserId,
  };
}

function toStepValues(runId: string, step: RunStep) {
  return {
    runId,
    iteration: step.iteration,
    decision: step.decision,
    decisionSource: step.decisionSource,
    thought: step.thought,
    toolCalls: step.toolCalls,
    observations: step.observations,
    approval: toStoredApproval(step.approval),
    usage: step.usage,
    transitions: step.transitions.map((transition) => ({ ...transition, at: transition.at.toISOString() })),
    startedAt: step.startedAt,
    durationMs: step.durationMs,
  };
}

function toStep(row: AgentRunStepRow): RunStep {
  return {
    iteration: row.iteration,
    decision: row.decision,
    decisionSource: row.decisionSource,
    thought: row.thought,
    toolCalls: row.toolCalls,
    observations: row.observations,
    approval: row.approval
      ? {
          status: row.approval.status,
          requestedAt: new Date(row.approval.requestedAt),
          decidedAt: row.approval.decidedAt ? new Date(row.approval.decidedAt) : null,
          reason: row.approval.reason,
          decidedByUserId: row.approval.decidedByUserId ?? null,
        }
      : null,
    usage: row.usage,
    transitions: row.transitions.map((transition) => ({ ...transition, at: new Date(transition.at) })),
    startedAt: row.startedAt,
    durationMs: row.durationMs,
  };
}

@Injectable()
export class DrizzleRunsRepository implements RunsRepository, LatestRunsReader {
  constructor(
    @InjectDrizzle()
    private readonly db: Database,
  ) {}

  async create(run: NewRun): Promise<Run> {
    const { steps, usageTotal, ...summary } = run;
    const values = {
      ...summary,
      usageInputTokens: usageTotal.inputTokens,
      usageOutputTokens: usageTotal.outputTokens,
      usageEstimated: usageTotal.estimated,
    };

    // Run e passos na mesma transação: nunca fica um run sem os passos que o explicam.
    const created = await this.db.transaction(async (tx) => {
      const [row] = await tx.insert(agentRuns).values(values).returning();
      if (steps.length > 0) {
        await tx.insert(agentRunSteps).values(steps.map((step) => toStepValues(row.id, step)));
      }
      return row;
    });

    return { ...toSummary(created), steps };
  }

  async update(run: Run): Promise<Run | null> {
    const { steps, id, status, output, error, durationMs, iterations, stopReason, usageTotal, guardrailEvents } = run;

    // Compare-and-set: só quem ainda encontra o run aguardando aprovação consegue gravar o desfecho.
    const updated = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(agentRuns)
        .set({
          status,
          output,
          error,
          durationMs,
          iterations,
          stopReason,
          usageInputTokens: usageTotal.inputTokens,
          usageOutputTokens: usageTotal.outputTokens,
          usageEstimated: usageTotal.estimated,
          guardrailEvents,
        })
        .where(and(eq(agentRuns.id, id), eq(agentRuns.status, 'awaiting_approval')))
        .returning();
      if (!row) return null;

      await tx.delete(agentRunSteps).where(eq(agentRunSteps.runId, id));
      if (steps.length > 0) {
        await tx.insert(agentRunSteps).values(steps.map((step) => toStepValues(id, step)));
      }
      return row;
    });

    return updated ? { ...toSummary(updated), steps } : null;
  }

  async findAwaitingApproval(): Promise<RunSummary[]> {
    const rows = await this.db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.status, 'awaiting_approval'))
      .orderBy(asc(agentRuns.startedAt), asc(agentRuns.id));
    return rows.map(toSummary);
  }

  async findByAgent(agentId: string, limit: number): Promise<RunSummary[]> {
    const rows = await this.db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.agentId, agentId))
      .orderBy(desc(agentRuns.startedAt), desc(agentRuns.id))
      .limit(limit);
    return rows.map(toSummary);
  }

  async findById(agentId: string, runId: string): Promise<Run | null> {
    const [row] = await this.db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.id, runId), eq(agentRuns.agentId, agentId)))
      .limit(1);
    if (!row) return null;

    const steps = await this.db
      .select()
      .from(agentRunSteps)
      .where(eq(agentRunSteps.runId, row.id))
      .orderBy(asc(agentRunSteps.iteration));
    return { ...toSummary(row), steps: steps.map(toStep) };
  }

  async findLatestPerAgent(): Promise<LatestRun[]> {
    // DISTINCT ON usa o índice (agent_id, started_at desc): uma linha por agente, a mais recente.
    const rows = await this.db
      .selectDistinctOn([agentRuns.agentId])
      .from(agentRuns)
      .orderBy(agentRuns.agentId, desc(agentRuns.startedAt), desc(agentRuns.id));
    if (rows.length === 0) return [];

    const steps = await this.db
      .selectDistinctOn([agentRunSteps.runId], {
        runId: agentRunSteps.runId,
        thought: agentRunSteps.thought,
        decision: agentRunSteps.decision,
        toolCalls: agentRunSteps.toolCalls,
      })
      .from(agentRunSteps)
      .where(
        inArray(
          agentRunSteps.runId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(agentRunSteps.runId, desc(agentRunSteps.iteration));
    const byRun = new Map(steps.map(({ runId, ...step }) => [runId, step]));

    return rows.map((row) => ({ run: toSummary(row), lastStep: byRun.get(row.id) ?? null }));
  }
}
