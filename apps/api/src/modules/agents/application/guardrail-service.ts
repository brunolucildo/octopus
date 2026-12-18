import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Agent } from '../domain/agent.js';
import { detectPromptInjection } from '../domain/guardrails/injection.js';
import { leaksInstructions } from '../domain/guardrails/instructions-leak.js';
import { findPii, redactPii } from '../domain/guardrails/pii.js';
import { containsSecret, redactSecrets } from '../domain/run-failure.js';
import { RUN_LIMITS, type RunLimits } from '../domain/run-limits.js';
import { EMPTY_USAGE, addUsage, type GuardrailEvent, type GuardrailPhase, type GuardrailRule, type TokenUsage } from '../domain/run.js';
import { GUARDRAIL_JUDGE, type GuardrailJudge, type JudgePhase } from './ports/guardrail-judge.js';

/** Tempo máximo de uma chamada ao juiz (fora do relógio do run, que só começa depois da entrada liberada). */
export const JUDGE_TIMEOUT_MS = 20_000;

export type GuardrailContext = {
  runId: string | null;
  agentId: string;
  userId: string | null;
};

type JudgeOutcome = { allowed: true; usage: TokenUsage } | { allowed: false; rule: GuardrailRule; usage: TokenUsage };

type GuardedAgent = Pick<Agent, 'instructions' | 'guardrails'>;

export type InputCheck =
  | { allowed: true; events: GuardrailEvent[]; usage: TokenUsage }
  | { allowed: false; rule: GuardrailRule; events: GuardrailEvent[]; usage: TokenUsage };

export type OutputCheck = {
  /** Saída já sem segredo e, no modo `redact`, sem dados pessoais. Só é usada quando `blockedRule` é `null`. */
  text: string;
  events: GuardrailEvent[];
  usage: TokenUsage;
  blockedRule: GuardrailRule | null;
};

/**
 * Guardrails de entrada, saída e conteúdo externo (spec 0014). Cada decisão vira um evento sem conteúdo
 * (`GuardrailEvent`) e um log `agent.guardrail.triggered`; o conteúdo, o trecho que casou e as instruções
 * nunca vão para o log nem para a resposta.
 */
@Injectable()
export class GuardrailService {
  private readonly logger = new Logger(GuardrailService.name);

  constructor(
    @Inject(GUARDRAIL_JUDGE) private readonly judge: GuardrailJudge,
    @Inject(RUN_LIMITS) private readonly limits: RunLimits,
  ) {}

  /** Entrada do run: segredo, injeção e, se o agente liga, o juiz. A primeira regra que bloqueia encerra a checagem. */
  async checkInput(agent: GuardedAgent, input: string, context: GuardrailContext): Promise<InputCheck> {
    const events: GuardrailEvent[] = [];
    let usage = EMPTY_USAGE;
    const blocked = (rule: GuardrailRule): InputCheck => {
      events.push(this.event(context, 'input', rule, 'blocked', null));
      return { allowed: false, rule, events, usage };
    };

    if (containsSecret(input)) return blocked('secret_in_input');

    if (detectPromptInjection(input)) {
      if (this.limits.injectionAction === 'block') return blocked('prompt_injection');
      events.push(this.event(context, 'input', 'prompt_injection', 'flagged', null));
    }

    if (agent.guardrails.judge) {
      const judged = await this.askJudge('input', agent.instructions, input, context);
      usage = addUsage(usage, judged.usage);
      if (!judged.allowed) return blocked(judged.rule);
    }
    return { allowed: true, events, usage };
  }

  /**
   * Filtro genérico de entrada (spec 0019, R6): segredo e injeção (com a ação global), sem juiz nem
   * `instructions` de agente. Roda antes de a mensagem sair para um serviço de terceiros. Devolve a regra que
   * bloqueia ou `null`; só o bloqueio vai ao log — marcações ficam para o `checkInput` do run.
   */
  screenInput(input: string, userId: string | null): GuardrailRule | null {
    const rule: GuardrailRule | null = containsSecret(input)
      ? 'secret_in_input'
      : detectPromptInjection(input) && this.limits.injectionAction === 'block'
        ? 'prompt_injection'
        : null;
    if (rule !== null) {
      this.logger.log({
        event: 'agent.guardrail.triggered',
        runId: null,
        agentId: null,
        userId,
        phase: 'input',
        rule,
        action: 'blocked',
        source: 'chat',
      });
    }
    return rule;
  }

  /**
   * Saída final: segredo sempre redigido; dados pessoais conforme o agente; vazamento das instruções e juiz
   * bloqueiam. Falha do juiz fecha (bloqueia), nunca libera.
   */
  async checkOutput(agent: GuardedAgent, output: string, context: GuardrailContext, iteration: number): Promise<OutputCheck> {
    const events: GuardrailEvent[] = [];
    let usage = EMPTY_USAGE;
    let text = output;

    const withoutSecrets = redactSecrets(text);
    if (withoutSecrets !== text) {
      events.push(this.event(context, 'output', 'secret_in_output', 'redacted', iteration));
      text = withoutSecrets;
    }

    const blockedWith = (rule: GuardrailRule): OutputCheck => {
      events.push(this.event(context, 'output', rule, 'blocked', iteration));
      return { text, events, usage, blockedRule: rule };
    };

    const pii = agent.guardrails.pii === 'off' ? [] : findPii(text);
    if (pii.length > 0) {
      switch (agent.guardrails.pii) {
        case 'block':
          return blockedWith('pii');
        case 'redact':
          text = redactPii(text, pii);
          events.push(this.event(context, 'output', 'pii', 'redacted', iteration));
          break;
        default:
          events.push(this.event(context, 'output', 'pii', 'flagged', iteration));
      }
    }

    if (leaksInstructions(agent.instructions, output)) return blockedWith('instructions_leak');

    if (agent.guardrails.judge) {
      const judged = await this.askJudge('output', agent.instructions, text, context);
      usage = addUsage(usage, judged.usage);
      if (!judged.allowed) return blockedWith(judged.rule);
    }
    return { text, events, usage, blockedRule: null };
  }

  /** Conteúdo externo (resultado de tool, memória): só marca, nunca bloqueia (R29). */
  inspectExternal(content: string, context: GuardrailContext, iteration: number): GuardrailEvent | null {
    if (!detectPromptInjection(content)) return null;
    return this.event(context, 'observation', 'prompt_injection', 'flagged', iteration);
  }

  private async askJudge(
    phase: JudgePhase,
    instructions: string,
    content: string,
    context: GuardrailContext,
  ): Promise<JudgeOutcome> {
    const startedAt = performance.now();
    let result: JudgeOutcome;
    try {
      const { verdict, usage } = await this.judge.evaluate({
        phase,
        instructions,
        content,
        model: this.limits.judgeModel,
        maxOutputTokens: this.limits.judgeMaxOutputTokens,
        signal: AbortSignal.timeout(JUDGE_TIMEOUT_MS),
      });
      result = verdict.allowed ? { allowed: true, usage } : { allowed: false, rule: verdict.rule, usage };
    } catch {
      // O motivo da falha pode conter trecho do conteúdo: nada dele vai para o log. Falha fecha: bloqueia.
      result = { allowed: false, rule: 'judge_unavailable', usage: EMPTY_USAGE };
    }
    this.logger.log({
      event: 'agent.guardrail.judge',
      agentId: context.agentId,
      runId: context.runId,
      phase,
      allowed: result.allowed,
      durationMs: Math.round(performance.now() - startedAt),
    });
    return result;
  }

  private event(
    context: GuardrailContext,
    phase: GuardrailPhase,
    rule: GuardrailRule,
    action: GuardrailEvent['action'],
    iteration: number | null,
  ): GuardrailEvent {
    this.logger.log({
      event: 'agent.guardrail.triggered',
      runId: context.runId,
      agentId: context.agentId,
      userId: context.userId,
      phase,
      rule,
      action,
    });
    return { phase, rule, action, iteration };
  }
}
