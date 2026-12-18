import { Inject, Injectable } from '@nestjs/common';
import type { Agent } from '../domain/agent.js';
import { outputBlockedMessage, wrapExternalContent } from '../domain/guardrails/messages.js';
import { formatMemoryBlock, formatNotesBlock, RunNotes, type Memory } from '../domain/memory.js';
import { describeRunFailure } from '../domain/run-failure.js';
import { RUN_LIMITS, estimateTokens, type RunLimits } from '../domain/run-limits.js';
import type { RunTrace } from '../domain/run-trace.js';
import {
  EMPTY_USAGE,
  MAX_RUN_ITERATIONS,
  MAX_TOOL_CALLS_PER_ITERATION,
  STEP_TEXT_MAX_LENGTH,
  totalTokens,
  type StepObservation,
  type TokenUsage,
  type ToolCallRequest,
} from '../domain/run.js';
import { GuardrailService, type GuardrailContext } from './guardrail-service.js';
import {
  describeToolFailure,
  sanitizeStepText,
  serializeForModel,
  serializeForReview,
  serializeForStep,
} from '../domain/step-text.js';
import type { AgentTool, AgentToolContext } from './ports/agent-tool.js';
import type { ApprovalGate } from './ports/approval-gate.js';
import { REASONING_MODEL } from './ports/reasoning-model.js';
import type { LoopMessage, ReasoningDecision, ReasoningModel } from './ports/reasoning-model.js';

export type AgentLoopRequest = {
  agent: Pick<Agent, 'id' | 'name' | 'instructions' | 'model' | 'temperature' | 'executionMode' | 'guardrails'>;
  /** Usuário dono do run, para os logs dos guardrails; `null` sem autenticação (testes, cron, GitHub). */
  userId?: string | null;
  /** Nível do run na cadeia (o manual é 0), exposto às tools no contexto (spec 0015, R19). */
  depth?: number;
  /** Guarda objetivo, estado atual, transições e passos; o loop só avança por ele. */
  trace: RunTrace;
  /** Id do run, para as tools de memória correlacionarem a escrita (o run só é gravado ao final). */
  runId: string;
  /** Memórias persistidas do agente a injetar neste run (retrato lido antes do loop; já selecionadas). */
  memories: readonly Memory[];
  /** Tools que o agente pode usar neste run (já filtradas pela política de acesso). */
  tools: readonly AgentTool[];
  signal: AbortSignal;
  /**
   * Presente só em agente com aprovação (spec 0013): antes de executar qualquer tool o loop para nele
   * e só continua com o que o operador aprovar.
   */
  approvalGate?: ApprovalGate;
  /**
   * Modelo deste run, no lugar do `REASONING_MODEL` do módulo. Só o chat injeta (adaptador AI SDK, spec 0019);
   * os demais runs usam o modelo de sempre (ADR 0006).
   */
  model?: ReasoningModel;
};

/** Chamada de tool já conferida: ou pronta para executar (com a entrada validada) ou recusada por regra. */
type PreparedCall =
  | { kind: 'ready'; request: ToolCallRequest; tool: AgentTool; input: unknown }
  | { kind: 'refused'; request: ToolCallRequest; observation: StepObservation };

/**
 * Loop do agente: Perceber → Raciocinar → Agir → Observar → Iterar (spec 0008).
 * Termina sempre com o `trace` em `completed` ou `failed`; não lança para erros do run.
 */
@Injectable()
export class AgentLoop {
  constructor(
    @Inject(REASONING_MODEL)
    private readonly model: ReasoningModel,
    private readonly guardrails: GuardrailService,
    @Inject(RUN_LIMITS)
    private readonly limits: RunLimits,
  ) {}

  async run({
    agent,
    trace,
    runId,
    memories,
    tools,
    signal,
    approvalGate,
    model = this.model,
    userId = null,
    depth = 0,
  }: AgentLoopRequest): Promise<void> {
    const guardrailContext: GuardrailContext = { runId, agentId: agent.id, userId };
    let memoryInspected = false;
    // Memória soft: as notas vivem só neste run e são descartadas com ele (spec 0010).
    const notes = new RunNotes();
    const toolContext: AgentToolContext = { signal, agentId: agent.id, agentName: agent.name, runId, depth, notes };
    // Resultado maior que o limite do passo, só das tools com `maxResultChars`: vai ao modelo, não ao banco (spec 0015, R8).
    const modelContents = new Map<string, string>();
    const memoryBlock = formatMemoryBlock(memories);
    const history: LoopMessage[] = [];

    while (!trace.isTerminal) {
      // Perceber: o contexto da iteração é o objetivo, a memória, as notas e o que já foi decidido e observado.
      trace.startIteration();
      if (!memoryInspected && memoryBlock !== null) {
        // Memória injetada é conteúdo de fora: só marca, não bloqueia (spec 0014, R29).
        const flagged = this.guardrails.inspectExternal(memoryBlock, guardrailContext, trace.iterations);
        if (flagged !== null) trace.recordGuardrailEvent(flagged);
      }
      memoryInspected = true;
      const messages = this.perceive(trace.goal, memoryBlock, notes, history);

      // Teto de contexto (R14): estimado antes de gastar; acima dele o provedor nem é chamado.
      const contextTokens = this.estimateContextTokens(agent.instructions, messages);
      if (contextTokens > this.limits.maxInputTokens) {
        trace.fail('budget_exceeded', 'O contexto do run excede o limite de tokens.');
        return;
      }

      // Raciocinar: uma chamada ao modelo.
      trace.moveTo('reasoning');
      const forcedToolId = history.length === 0 ? tools.find((tool) => tool.callFirst)?.id : undefined;
      const decision = await this.reason(model, trace, {
        agent,
        messages,
        tools,
        signal,
        maxOutputTokens: this.limits.maxOutputTokens,
        ...(forcedToolId !== undefined ? { forcedToolId } : {}),
      });
      if (decision === null || trace.isTerminal) return;
      trace.recordDecisionSource(decision.source ?? 'provider');

      // Orçamento total (R15): conferido logo depois de cada chamada; ao estourar não há nova chamada.
      trace.recordUsage(this.usageOf(decision, contextTokens));
      if (totalTokens(trace.usageTotal) > this.limits.maxTotalTokens) {
        trace.fail('budget_exceeded', 'O run excedeu o orçamento de tokens.');
        return;
      }

      if (decision.type === 'final_answer') {
        await this.finish(agent, decision.text, trace, guardrailContext, signal);
        return;
      }

      // Single-shot: uma chamada ao modelo e acabou; pedido de tool não é atendido (o modo não expõe tools).
      if (agent.executionMode === 'single_shot') {
        trace.fail('error', 'O agente em modo single-shot não pode usar tools; o modelo pediu uma tool.');
        return;
      }

      // Agir: executa as tool calls pedidas, em sequência (com aprovação, só depois de o operador liberar).
      const observations =
        approvalGate === undefined
          ? await this.actDirectly(decision, tools, toolContext, trace, modelContents)
          : await this.actWithApproval(decision, tools, toolContext, trace, approvalGate, modelContents);
      if (observations === null || trace.isTerminal) return;

      // Observar: guarda os resultados no passo e no contexto da próxima iteração.
      trace.moveTo('observing');
      // Recusas por regra do modo de aprovação já foram gravadas antes da pausa: não duplica.
      const recorded = new Set(trace.steps.at(-1)?.observations.map((observation) => observation.toolCallId));
      for (const observation of observations) {
        if (!recorded.has(observation.toolCallId)) trace.recordObservation(observation);
      }
      trace.orderObservations(decision.toolCalls.map((call) => call.id));
      history.push(
        { role: 'assistant', text: decision.thought, toolCalls: decision.toolCalls },
        {
          role: 'tool',
          results: observations.map(({ toolCallId, toolId, content }) => {
            const safe = modelContents.get(toolCallId) ?? sanitizeStepText(content);
            const flagged = this.guardrails.inspectExternal(safe, guardrailContext, trace.iterations);
            if (flagged !== null) trace.recordGuardrailEvent(flagged);
            // Resultado de tool é conteúdo de fora: o modelo o recebe rotulado como dado (R29).
            return { toolCallId, toolId, content: wrapExternalContent(toolId, safe) };
          }),
        },
      );

      // Iterar: continua até o limite de iterações.
      if (trace.iterations >= MAX_RUN_ITERATIONS) {
        trace.fail('max_iterations', `O agente não alcançou o objetivo em ${MAX_RUN_ITERATIONS} iterações.`);
        return;
      }
    }
  }

  /** Resposta final: passa pelos guardrails de saída; se algum bloqueia, o run falha sem gravar a saída. */
  private async finish(
    agent: AgentLoopRequest['agent'],
    output: string,
    trace: RunTrace,
    context: GuardrailContext,
    signal: AbortSignal,
  ): Promise<void> {
    const check = await this.guardrails.checkOutput(agent, output, context, trace.iterations);
    if (trace.isTerminal || signal.aborted) return;
    for (const event of check.events) trace.recordGuardrailEvent(event);
    trace.addExtraUsage(check.usage);

    if (totalTokens(trace.usageTotal) > this.limits.maxTotalTokens) {
      trace.fail('budget_exceeded', 'O run excedeu o orçamento de tokens.');
      return;
    }
    if (check.blockedRule !== null) {
      trace.fail('guardrail_blocked', outputBlockedMessage(check.blockedRule));
      return;
    }
    trace.complete(check.text);
  }

  /** Estimativa conservadora do contexto enviado ao modelo: instruções, objetivo, memória, notas e histórico. */
  private estimateContextTokens(instructions: string, messages: readonly LoopMessage[]): number {
    return estimateTokens(instructions + JSON.stringify(messages));
  }

  /** Tokens da chamada: os reportados pelo provedor; sem eles, a estimativa (marcada); cache não gasta nada. */
  private usageOf(decision: ReasoningDecision, contextTokens: number): TokenUsage {
    if (decision.source === 'cache') return EMPTY_USAGE;
    const reported = decision.usage;
    if (reported?.inputTokens != null && reported.outputTokens != null) {
      return { inputTokens: reported.inputTokens, outputTokens: reported.outputTokens, estimated: false };
    }
    const produced =
      decision.type === 'final_answer' ? decision.text : `${decision.thought ?? ''}${JSON.stringify(decision.toolCalls)}`;
    return {
      inputTokens: reported?.inputTokens ?? contextTokens,
      outputTokens: reported?.outputTokens ?? estimateTokens(produced),
      estimated: true,
    };
  }

  /**
   * Monta o contexto da iteração. A primeira mensagem é sempre o objetivo; a memória e as notas entram logo depois,
   * rotuladas como dado (não instrução). O bloco de notas é refeito a cada iteração, sem acumular versões antigas.
   */
  private perceive(
    goal: string,
    memoryBlock: string | null,
    notes: RunNotes,
    history: readonly LoopMessage[],
  ): LoopMessage[] {
    const notesBlock = formatNotesBlock(notes.list());
    return [
      { role: 'user', content: goal },
      ...(memoryBlock !== null ? [{ role: 'user' as const, content: memoryBlock }] : []),
      ...(notesBlock !== null ? [{ role: 'user' as const, content: notesBlock }] : []),
      ...history,
    ];
  }

  /** Erro do provedor (ou chave ausente) encerra o run; devolve `null` nesse caso. */
  private async reason(
    model: ReasoningModel,
    trace: RunTrace,
    request: Parameters<ReasoningModel['reason']>[0],
  ): Promise<ReasoningDecision | null> {
    try {
      return await model.reason(request);
    } catch (error) {
      trace.fail('error', describeRunFailure(error));
      return null;
    }
  }

  /** Sem aprovação: registra o pedido e executa em sequência (comportamento da spec 0008). */
  private async actDirectly(
    decision: Extract<ReasoningDecision, { type: 'tool_calls' }>,
    tools: readonly AgentTool[],
    context: AgentToolContext,
    trace: RunTrace,
    modelContents: Map<string, string>,
  ): Promise<StepObservation[] | null> {
    trace.recordToolCalls(decision.thought, decision.toolCalls);
    trace.moveTo('acting');
    const observations: StepObservation[] = [];
    for (const [index, request] of decision.toolCalls.entries()) {
      if (trace.isTerminal || context.signal.aborted) break;
      observations.push(await this.runPrepared(this.prepare(request, index, tools), context, modelContents));
    }
    return observations;
  }

  /**
   * Com aprovação (spec 0013): confere todas as chamadas antes de executar qualquer uma. Recusas por regra não
   * pausam (viram observação); havendo ao menos uma chamada executável, o run para e espera o operador.
   * Devolve `null` quando o run termina sem executar (rejeitado, expirado, interrompido).
   */
  private async actWithApproval(
    decision: Extract<ReasoningDecision, { type: 'tool_calls' }>,
    tools: readonly AgentTool[],
    context: AgentToolContext,
    trace: RunTrace,
    gate: ApprovalGate,
    modelContents: Map<string, string>,
  ): Promise<StepObservation[] | null> {
    const prepared = decision.toolCalls.map((request, index) => this.prepare(request, index, tools, true));

    // O passo guarda exatamente o que vai executar: a entrada já validada, não a que o modelo mandou.
    trace.recordToolCalls(
      decision.thought,
      prepared.map((call) => (call.kind === 'ready' ? { ...call.request, input: call.input } : call.request)),
    );

    const ready = prepared.filter((call): call is Extract<PreparedCall, { kind: 'ready' }> => call.kind === 'ready');
    const refusals = prepared.flatMap((call) => (call.kind === 'refused' ? [call.observation] : []));

    if (ready.length === 0) {
      trace.moveTo('acting');
      return refusals;
    }

    // As recusas já são resultado definitivo: ficam no passo enquanto o run espera.
    for (const observation of refusals) trace.recordObservation(observation);
    trace.awaitApproval();
    const outcome = await gate.request({
      iteration: trace.iterations,
      toolCalls: ready.map(({ request }) => ({ id: request.id, toolId: request.toolId })),
    });
    if (trace.isTerminal) return null;
    if (outcome.type === 'denied') {
      trace.deny(outcome.denial, outcome.reason, outcome.decidedBy ?? null);
      return null;
    }

    trace.approve(outcome.decidedBy ?? null);
    const executed: StepObservation[] = [];
    for (const call of ready) {
      if (trace.isTerminal || context.signal.aborted) break;
      executed.push(await this.runPrepared(call, context, modelContents));
    }
    // Ao modelo volta tudo, na ordem em que ele pediu (as recusas já estão gravadas no passo).
    const order = new Map(decision.toolCalls.map((call, index) => [call.id, index]));
    return [...refusals, ...executed].sort((a, b) => (order.get(a.toolCallId) ?? 0) - (order.get(b.toolCallId) ?? 0));
  }

  /** Confere uma chamada: limite por iteração, tool permitida, entrada válida (e, com aprovação, revisável). */
  private prepare(
    request: ToolCallRequest,
    index: number,
    tools: readonly AgentTool[],
    requireReviewable = false,
  ): PreparedCall {
    const refuse = (content: string): PreparedCall => ({
      kind: 'refused',
      request,
      observation: { toolCallId: request.id, toolId: request.toolId, ok: false, content },
    });

    if (index >= MAX_TOOL_CALLS_PER_ITERATION) {
      return refuse(
        `Limite de ${MAX_TOOL_CALLS_PER_ITERATION} chamadas de tool por iteração excedido; esta chamada não foi executada.`,
      );
    }

    const tool = tools.find((candidate) => candidate.id === request.toolId);
    if (!tool) return refuse(`A tool "${request.toolId}" não está disponível para este agente.`);

    const parsed = tool.inputSchema.safeParse(request.input);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => issue.message).join(' ');
      return refuse(sanitizeStepText(`Entrada inválida para a tool "${tool.id}": ${details}`));
    }

    if (requireReviewable && !serializeForReview(parsed.data).reviewable) {
      return refuse(
        `A entrada da tool "${tool.id}" excede ${STEP_TEXT_MAX_LENGTH} caracteres e não pode ser revisada; esta chamada não foi executada.`,
      );
    }

    return { kind: 'ready', request, tool, input: parsed.data };
  }

  /** Nunca lança: tool recusada ou com erro vira observação para o modelo (spec 0004). */
  private async runPrepared(
    call: PreparedCall,
    context: AgentToolContext,
    modelContents: Map<string, string>,
  ): Promise<StepObservation> {
    if (call.kind === 'refused') return call.observation;
    const { tool, request } = call;
    try {
      const result = await tool.execute(call.input, context);
      if (tool.maxResultChars !== undefined && tool.maxResultChars > STEP_TEXT_MAX_LENGTH) {
        modelContents.set(request.id, serializeForModel(result, tool.maxResultChars));
      }
      return { toolCallId: request.id, toolId: tool.id, ok: true, content: serializeForStep(result) };
    } catch (error) {
      return { toolCallId: request.id, toolId: tool.id, ok: false, content: describeToolFailure(error, tool.id) };
    }
  }
}
