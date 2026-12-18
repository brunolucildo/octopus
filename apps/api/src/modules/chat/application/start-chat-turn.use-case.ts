import { Inject, Injectable, Logger } from '@nestjs/common';
import { GuardrailService } from '../../agents/application/guardrail-service.js';
import { AGENTS_REPOSITORY, type AgentsRepository } from '../../agents/application/ports/agents.repository.js';
import {
  STREAMING_REASONING_MODEL,
  type ReasoningDecision,
  type ReasoningModel,
  type ReasoningRequest,
  type StreamingReasoningModel,
} from '../../agents/application/ports/reasoning-model.js';
import { RunExecutor } from '../../agents/application/run-executor.js';
import { RunLimiter, type RunSlot } from '../../agents/application/run-limiter.js';
import type { Agent } from '../../agents/domain/agent.js';
import { GuardrailBlockedError } from '../../agents/domain/errors.js';
import type { Run } from '../../agents/domain/run.js';
import { deltasFor, isChatEligible, type ChatEvent } from '../domain/chat.js';
import { ChatRouterNotConfiguredError, ChatRouterUnavailableError, NoEligibleAgentsError } from '../domain/errors.js';
import { AGENT_ROUTER, type AgentRouter } from './ports/agent-router.js';

const MANUAL = { origin: 'manual', triggeredByRunId: null } as const;
const GENERIC_STREAM_ERROR = 'Não foi possível concluir a resposta. Tente novamente.';
const AWAITING_APPROVAL_ERROR =
  'O agente escolhido passou a exigir aprovação; revise o run na tela de Agentes. O chat não executa agentes com aprovação.';

/**
 * Modelo do run do chat: repassa cada chamada ao adaptador AI SDK e guarda os trechos da última resposta final
 * (a que vira a saída do run). Trechos de iterações com tool são descartados.
 */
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

/**
 * Uma mensagem já aceita e roteada: a vaga está reservada e o agente escolhido. `stream` roda o agente e
 * emite os eventos; nunca lança (falhas viram `error`) e sempre devolve a vaga.
 */
export class ChatTurn {
  private readonly logger = new Logger('ChatTurn');

  constructor(
    readonly agent: Agent,
    private readonly message: string,
    private readonly userId: string,
    private readonly slot: RunSlot,
    private readonly executor: RunExecutor,
    private readonly model: StreamingReasoningModel,
  ) {}

  async stream(emit: (event: ChatEvent) => void): Promise<void> {
    emit({ type: 'route', agentId: this.agent.id, agentName: this.agent.name });
    const recorder = new PartsRecorder(this.model);
    const startedAt = performance.now();

    let run: Run;
    try {
      // O executor assume a vaga reservada antes do roteamento (sem segundo `acquire`) e a devolve ao fim; o
      // `checkInput` completo (com o juiz e as `instructions` do agente escolhido) roda lá dentro (R6A).
      run = await this.executor.start(this.agent, this.message, MANUAL, 0, this.userId, undefined, {
        slot: this.slot,
        model: recorder,
      });
    } catch (error) {
      // A vaga já voltou: o `finally` do executor a devolve também quando ele lança.
      if (error instanceof GuardrailBlockedError) {
        this.log('input_blocked', startedAt);
        emit({ type: 'error', message: error.message, rule: error.rule });
        return;
      }
      this.logger.error({
        event: 'chat.turn.failed',
        agentId: this.agent.id,
        userId: this.userId,
        error: error instanceof Error ? error.name : 'desconhecido',
      });
      emit({ type: 'error', message: GENERIC_STREAM_ERROR });
      return;
    }

    if (run.status === 'completed') {
      const output = run.output ?? '';
      for (const text of deltasFor(output, recorder.finalParts)) emit({ type: 'delta', text });
      this.log('completed', startedAt, run.id);
      emit({ type: 'done', runId: run.id, status: run.status, output });
      return;
    }

    this.log(run.status, startedAt, run.id);
    if (run.status === 'awaiting_approval') {
      emit({ type: 'error', message: AWAITING_APPROVAL_ERROR });
      return;
    }
    const blocked =
      run.stopReason === 'guardrail_blocked'
        ? run.guardrailEvents.findLast((event) => event.action === 'blocked')?.rule
        : undefined;
    emit({ type: 'error', message: run.error ?? GENERIC_STREAM_ERROR, ...(blocked !== undefined ? { rule: blocked } : {}) });
  }

  /** Só ids, desfecho e duração: nunca a mensagem nem a resposta. */
  private log(outcome: string, startedAt: number, runId?: string): void {
    this.logger.log({
      event: 'chat.turn.finished',
      agentId: this.agent.id,
      userId: this.userId,
      runId: runId ?? null,
      outcome,
      durationMs: Math.round(performance.now() - startedAt),
    });
  }
}

/**
 * Aceita uma mensagem do chat (spec 0019): as recusas acontecem aqui, **antes** do stream e em JSON — filtro
 * genérico de entrada (422), agentes elegíveis (409), chave do Jev (503), vaga do usuário (429) e falha do Jev
 * (502). A mensagem só sai para a TypeSafe depois do filtro e da vaga; nada é gravado até o run começar.
 */
@Injectable()
export class StartChatTurnUseCase {
  private readonly logger = new Logger(StartChatTurnUseCase.name);

  constructor(
    @Inject(AGENTS_REPOSITORY) private readonly agents: AgentsRepository,
    @Inject(AGENT_ROUTER) private readonly router: AgentRouter,
    @Inject(STREAMING_REASONING_MODEL) private readonly model: StreamingReasoningModel,
    private readonly guardrails: GuardrailService,
    private readonly limiter: RunLimiter,
    private readonly executor: RunExecutor,
  ) {}

  async execute(message: string, userId: string): Promise<ChatTurn> {
    const rule = this.guardrails.screenInput(message, userId);
    if (rule !== null) throw new GuardrailBlockedError(rule);

    const eligible = (await this.agents.findAll()).filter(isChatEligible);
    if (eligible.length === 0) throw new NoEligibleAgentsError();
    if (!this.router.isConfigured()) throw new ChatRouterNotConfiguredError();

    const slot = this.limiter.acquire(userId, 'manual');
    let agent: Agent | undefined;
    try {
      const chosen = await this.router.choose(
        message,
        eligible.map(({ name, description }) => ({ name, description })),
      );
      agent = eligible.find((candidate) => candidate.name === chosen);
      if (agent === undefined) throw new ChatRouterUnavailableError();
    } catch (error) {
      slot.release();
      throw error instanceof ChatRouterUnavailableError || error instanceof ChatRouterNotConfiguredError
        ? error
        : new ChatRouterUnavailableError();
    }

    this.logger.log({ event: 'chat.turn.routed', userId, agentId: agent.id, options: eligible.length });
    return new ChatTurn(agent, message, userId, slot, this.executor, this.model);
  }
}
