import { Inject, Injectable } from '@nestjs/common';
import type { Agent } from '../domain/agent.js';
import { formatMemoryBlock, formatNotesBlock, RunNotes, type Memory } from '../domain/memory.js';
import { describeRunFailure } from '../domain/run-failure.js';
import type { RunTrace } from '../domain/run-trace.js';
import {
  MAX_RUN_ITERATIONS,
  MAX_TOOL_CALLS_PER_ITERATION,
  STEP_TEXT_MAX_LENGTH,
  type StepObservation,
  type ToolCallRequest,
} from '../domain/run.js';
import { describeToolFailure, sanitizeStepText, serializeForReview, serializeForStep } from '../domain/step-text.js';
import type { AgentTool, AgentToolContext } from './ports/agent-tool.js';
import type { ApprovalGate } from './ports/approval-gate.js';
import { REASONING_MODEL } from './ports/reasoning-model.js';
import type { LoopMessage, ReasoningDecision, ReasoningModel } from './ports/reasoning-model.js';

export type AgentLoopRequest = {
  agent: Pick<Agent, 'id' | 'name' | 'instructions' | 'model' | 'temperature' | 'executionMode'>;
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
  ) {}

  async run({ agent, trace, runId, memories, tools, signal, approvalGate }: AgentLoopRequest): Promise<void> {
    // Memória soft: as notas vivem só neste run e são descartadas com ele (spec 0010).
    const notes = new RunNotes();
    const toolContext: AgentToolContext = { signal, agentId: agent.id, runId, notes };
    const memoryBlock = formatMemoryBlock(memories);
    const history: LoopMessage[] = [];

    while (!trace.isTerminal) {
      // Perceber: o contexto da iteração é o objetivo, a memória, as notas e o que já foi decidido e observado.
      trace.startIteration();
      const messages = this.perceive(trace.goal, memoryBlock, notes, history);

      // Raciocinar: uma chamada ao modelo.
      trace.moveTo('reasoning');
      const forcedToolId = history.length === 0 ? tools.find((tool) => tool.callFirst)?.id : undefined;
      const decision = await this.reason(trace, {
        agent,
        messages,
        tools,
        signal,
        ...(forcedToolId !== undefined ? { forcedToolId } : {}),
      });
      if (decision === null || trace.isTerminal) return;
      trace.recordDecisionSource(decision.source ?? 'provider');

      if (decision.type === 'final_answer') {
        trace.complete(decision.text);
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
          ? await this.actDirectly(decision, tools, toolContext, trace)
          : await this.actWithApproval(decision, tools, toolContext, trace, approvalGate);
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
          results: observations.map(({ toolCallId, toolId, content }) => ({
            toolCallId,
            toolId,
            content: sanitizeStepText(content),
          })),
        },
      );

      // Iterar: continua até o limite de iterações.
      if (trace.iterations >= MAX_RUN_ITERATIONS) {
        trace.fail('max_iterations', `O agente não alcançou o objetivo em ${MAX_RUN_ITERATIONS} iterações.`);
        return;
      }
    }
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
    trace: RunTrace,
    request: Parameters<ReasoningModel['reason']>[0],
  ): Promise<ReasoningDecision | null> {
    try {
      return await this.model.reason(request);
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
  ): Promise<StepObservation[] | null> {
    trace.recordToolCalls(decision.thought, decision.toolCalls);
    trace.moveTo('acting');
    const observations: StepObservation[] = [];
    for (const [index, request] of decision.toolCalls.entries()) {
      if (trace.isTerminal || context.signal.aborted) break;
      observations.push(await this.runPrepared(this.prepare(request, index, tools), context));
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
      trace.deny(outcome.denial, outcome.reason);
      return null;
    }

    trace.approve();
    const executed: StepObservation[] = [];
    for (const call of ready) {
      if (trace.isTerminal || context.signal.aborted) break;
      executed.push(await this.runPrepared(call, context));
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
  private async runPrepared(call: PreparedCall, context: AgentToolContext): Promise<StepObservation> {
    if (call.kind === 'refused') return call.observation;
    const { tool, request } = call;
    try {
      const result = await tool.execute(call.input, context);
      return { toolCallId: request.id, toolId: tool.id, ok: true, content: serializeForStep(result) };
    } catch (error) {
      return { toolCallId: request.id, toolId: tool.id, ok: false, content: describeToolFailure(error, tool.id) };
    }
  }
}
