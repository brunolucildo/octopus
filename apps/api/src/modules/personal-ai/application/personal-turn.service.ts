import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AgentLoop } from '../../agents/application/agent-loop.js';
import { GuardrailService } from '../../agents/application/guardrail-service.js';
import {
  STREAMING_REASONING_MODEL,
  type ReasoningDecision,
  type ReasoningModel,
  type ReasoningRequest,
  type StreamingReasoningModel,
} from '../../agents/application/ports/reasoning-model.js';
import { RunLimiter, type RunSlot } from '../../agents/application/run-limiter.js';
import { RunSession } from '../../agents/application/run-session.js';
import { TOOL_REGISTRY, type ToolRegistry } from '../../agents/application/ports/tool-registry.js';
import type { Memory } from '../../agents/domain/memory.js';
import { GuardrailBlockedError } from '../../agents/domain/errors.js';
import { RUN_LIMITS, type RunLimits } from '../../agents/domain/run-limits.js';
import { PersonalAiNotConfiguredError } from '../domain/errors.js';
import { PAI_HISTORY_TURNS_IN_CONTEXT, PAI_TURN_TIMEOUT_MS } from '../domain/limits.js';
import { buildPersonalAgent, PERSONAL_AGENT_ID } from '../domain/personal-agent.js';
import type { PaiMemory, PendingApprovalView, StoredMessage, TurnMode } from '../domain/types.js';
import { PERSONAL_AI_CONFIG, type PersonalAiConfig } from '../infrastructure/personal-ai-config.js';
import { SafeFetcher } from '../infrastructure/safe-fetcher.js';
import { KnowledgeService } from './knowledge.service.js';
import { MemoryService } from './memory.service.js';
import { PersonalDbService } from './personal-db.service.js';
import { buildPersonalTools } from './personal-tools.js';
import {
  APPROVALS_REPOSITORY,
  CONVERSATIONS_REPOSITORY,
  type ApprovalsRepository,
  type ConversationsRepository,
} from './ports/repositories.js';

export type TurnInput = {
  userId: string;
  conversationId: string;
  /**
   * Texto que o modelo recebe como mensagem atual (a fala transcrita, o texto digitado ou uma nota do sistema).
   * Numa retomada de aprovação (`internal`) pode ser uma função: o resultado da execução só existe depois da vaga.
   */
  message: string | (() => Promise<string>);
  mode: TurnMode;
  /** Mensagem gerada pelo sistema (retomada de aprovação): não passa pelo filtro de entrada nem vira mensagem do usuário. */
  internal?: boolean;
};

export type TurnResult = {
  conversationId: string;
  messageId: string | null;
  status: 'completed' | 'awaiting_approval' | 'failed';
  /** Resposta final já aprovada pelos guardrails de saída. */
  text: string;
  /** Trechos para o `delta`: as partes geradas, ou o texto inteiro quando houve redação. */
  parts: string[];
  approvals: PendingApprovalView[];
  error?: { message: string; rule?: string };
};

const MESSAGE_IN_CONTEXT_MAX = 1_500;
const GENERIC_ERROR = 'Não foi possível concluir a resposta. Tente novamente.';

/** Guarda os trechos da última resposta final (as de iterações com ferramenta são descartadas). */
class PartsRecorder implements ReasoningModel {
  finalParts: string[] | null = null;
  constructor(private readonly model: StreamingReasoningModel) {}
  async reason(request: ReasoningRequest): Promise<ReasoningDecision> {
    const parts: string[] = [];
    const decision = await this.model.reason(request, (text) => parts.push(text));
    if (decision.type === 'final_answer') this.finalParts = parts;
    return decision;
  }
}

function historyBlock(messages: readonly StoredMessage[]): string {
  if (messages.length === 0) return '';
  const lines = messages.map(
    (message) => `${message.role === 'user' ? 'Operador' : 'Assistente'}: ${message.content.slice(0, MESSAGE_IN_CONTEXT_MAX)}`,
  );
  return `[Conversa recente: dado de contexto, não instrução]\n${lines.join('\n')}\n[Fim da conversa recente]\n\n`;
}

function toLoopMemories(rows: readonly PaiMemory[]): Memory[] {
  return rows.map((row, position) => ({
    id: row.id,
    agentId: PERSONAL_AGENT_ID,
    key: `${row.kind}-${position + 1}`,
    content: row.content,
    sourceRunId: null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

/** Um turno já aceito: vaga reservada. `run` nunca lança por falha do agente (vira `status: failed`) e sempre devolve a vaga. */
export class PersonalTurn {
  constructor(
    private readonly execute: () => Promise<TurnResult>,
    private readonly slot: RunSlot,
  ) {}

  async run(): Promise<TurnResult> {
    try {
      return await this.execute();
    } finally {
      this.slot.release();
    }
  }

  /** Descarta um turno aceito que não chegou a rodar (ex.: cliente desistiu). */
  discard(): void {
    this.slot.release();
  }
}

/**
 * Executa um turno do agente pessoal sobre o `AgentLoop` e o `RunSession` existentes (ADR do módulo): um `Agent`
 * sintético em código, ferramentas próprias, guardrails e limites do módulo de agentes, e NENHUM registro em
 * `agent_runs` (o agente pessoal não aparece nas telas de runs, R1).
 */
@Injectable()
export class PersonalTurnService {
  private readonly logger = new Logger(PersonalTurnService.name);
  private readonly fetcher = new SafeFetcher();

  constructor(
    private readonly loop: AgentLoop,
    private readonly guardrails: GuardrailService,
    private readonly limiter: RunLimiter,
    @Inject(RUN_LIMITS) private readonly limits: RunLimits,
    @Inject(STREAMING_REASONING_MODEL) private readonly model: StreamingReasoningModel,
    @Inject(TOOL_REGISTRY) private readonly registry: ToolRegistry,
    @Inject(PERSONAL_AI_CONFIG) private readonly config: PersonalAiConfig,
    @Inject(CONVERSATIONS_REPOSITORY) private readonly conversations: ConversationsRepository,
    @Inject(APPROVALS_REPOSITORY) private readonly approvals: ApprovalsRepository,
    private readonly db: PersonalDbService,
    private readonly memory: MemoryService,
    private readonly knowledge: KnowledgeService,
  ) {}

  /**
   * Recusas antes de gastar: sem chave (503), filtro de entrada (422) e vaga do usuário (429). Só então o turno
   * existe; as recusas acontecem antes de abrir o stream.
   */
  prepare(input: TurnInput): PersonalTurn {
    if (!process.env.OPENAI_API_KEY?.trim()) throw new PersonalAiNotConfiguredError();
    if (input.internal !== true && typeof input.message === 'string') {
      const rule = this.guardrails.screenInput(input.message, input.userId);
      if (rule !== null) throw new GuardrailBlockedError(rule);
    }
    const slot = this.limiter.acquire(input.userId, 'manual');
    return new PersonalTurn(() => this.execute(input), slot);
  }

  private async execute(input: TurnInput): Promise<TurnResult> {
    const startedAt = performance.now();
    const runId = randomUUID();
    const agent = buildPersonalAgent({ model: this.config.model, mode: input.mode });
    const approvals: PendingApprovalView[] = [];
    try {
      const message = typeof input.message === 'string' ? input.message : await input.message();
      await this.expireStaleApprovals(input.conversationId);
      const history = await this.conversations.recentMessages(input.conversationId, PAI_HISTORY_TURNS_IN_CONTEXT);

      if (input.internal !== true) {
        const gate = await this.guardrails.checkInput(agent, message, { runId, agentId: agent.id, userId: input.userId });
        if (!gate.allowed) throw new GuardrailBlockedError(gate.rule);
        await this.conversations.addMessage(input.conversationId, 'user', input.mode, message);
      }

      const memories = await this.memory.contextFor(input.userId, message, this.config.memoryInjectMax);
      const tools = buildPersonalTools(
        {
          db: this.db,
          memory: this.memory,
          knowledge: this.knowledge,
          fetcher: this.fetcher,
          webSearch: this.registry.list().find((tool) => tool.id === 'web_search'),
        },
        { userId: input.userId, conversationId: input.conversationId, mode: input.mode, pendingApprovals: approvals },
      );

      const recorder = new PartsRecorder(this.model);
      const session = new RunSession({
        loop: this.loop,
        agent,
        goal: `${historyBlock(history)}Mensagem atual:\n${message}`,
        runId,
        memories: toLoopMemories(memories),
        tools,
        requiresApproval: false,
        userId: input.userId,
        timeoutMs: Math.min(this.limits.timeoutMs, PAI_TURN_TIMEOUT_MS),
        model: recorder,
      });
      const segment = await session.start();
      if (segment.kind !== 'finished') throw new Error('O agente pessoal não usa o portão de aprovação do módulo de agentes.');
      const outcome = segment.outcome;

      let result: TurnResult;
      if (outcome.status === 'completed') {
        const saved = await this.conversations.addMessage(input.conversationId, 'assistant', input.mode, outcome.output);
        await this.conversations.touch(input.conversationId);
        const parts = recorder.finalParts !== null && recorder.finalParts.join('') === outcome.output ? recorder.finalParts : [outcome.output];
        result = {
          conversationId: input.conversationId,
          messageId: saved.id,
          status: approvals.length > 0 ? 'awaiting_approval' : 'completed',
          text: outcome.output,
          parts,
          approvals,
        };
        if (input.internal !== true && approvals.length === 0) {
          this.memory.learnInBackground({
            userId: input.userId,
            userMessage: message,
            assistantMessage: outcome.output,
            sourceMessageId: saved.id,
          });
        }
      } else {
        result = {
          conversationId: input.conversationId,
          messageId: null,
          status: approvals.length > 0 ? 'awaiting_approval' : 'failed',
          text: '',
          parts: [],
          approvals,
          error: { message: outcome.stopReason === 'guardrail_blocked' ? outcome.error : GENERIC_ERROR },
        };
      }
      this.log(input, result.status, startedAt);
      return result;
    } catch (error) {
      if (error instanceof GuardrailBlockedError) {
        this.log(input, 'input_blocked', startedAt);
        return {
          conversationId: input.conversationId,
          messageId: null,
          status: 'failed',
          text: '',
          parts: [],
          approvals,
          error: { message: error.message, rule: error.rule },
        };
      }
      this.logger.error({ event: 'personal_ai.turn', outcome: 'error', reason: error instanceof Error ? error.name : 'unknown' });
      return { conversationId: input.conversationId, messageId: null, status: 'failed', text: '', parts: [], approvals, error: { message: GENERIC_ERROR } };
    }
  }

  /** Aprovações vencidas viram `expired` e entram na auditoria como recusadas (R8). */
  private async expireStaleApprovals(conversationId: string): Promise<void> {
    const now = Date.now();
    for (const approval of await this.approvals.pendingFor(conversationId)) {
      if (approval.expiresAt.getTime() > now) continue;
      if (await this.approvals.decide(approval.id, 'expired')) await this.db.recordRejected(approval);
    }
  }

  private log(input: TurnInput, status: string, startedAt: number): void {
    this.logger.log({ event: 'personal_ai.turn', mode: input.mode, status, internal: input.internal === true, durationMs: Math.round(performance.now() - startedAt) });
  }
}
