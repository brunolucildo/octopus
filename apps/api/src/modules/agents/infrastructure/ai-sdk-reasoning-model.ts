import { createOpenAI } from '@ai-sdk/openai';
import { Injectable } from '@nestjs/common';
import { isStepCount, streamText, tool, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';
import { MissingProviderKeyError } from '../domain/errors.js';
import { redactSecrets } from '../domain/run-failure.js';
import type {
  LoopMessage,
  ReasoningDecision,
  ReasoningModel,
  ReasoningRequest,
  StreamingReasoningModel,
} from '../application/ports/reasoning-model.js';
import { readReportedUsage } from './mastra-usage.js';

/** Recebe cada trecho de texto da resposta, na ordem em que o provedor o gerou. */
export type TextPartSink = (text: string) => void;

function toModelMessages(messages: readonly LoopMessage[]): ModelMessage[] {
  return messages.map((message): ModelMessage => {
    switch (message.role) {
      case 'user':
        return { role: 'user', content: message.content };
      case 'assistant':
        return {
          role: 'assistant',
          content: [
            ...(message.text ? [{ type: 'text' as const, text: message.text }] : []),
            ...message.toolCalls.map((call) => ({
              type: 'tool-call' as const,
              toolCallId: call.id,
              toolName: call.toolId,
              input: call.input,
            })),
          ],
        };
      case 'tool':
        return {
          role: 'tool',
          content: message.results.map((result) => ({
            type: 'tool-result' as const,
            toolCallId: result.toolCallId,
            toolName: result.toolId,
            output: { type: 'text' as const, value: result.content },
          })),
        };
    }
  });
}

/**
 * Fase Raciocinar com o AI SDK (spec 0019, ADR 0020): o mesmo port do adaptador Mastra, injetado só nos runs do
 * chat. **Uma** chamada `streamText` por iteração (`isStepCount(1)`), tools expostas sem `execute` — quem executa
 * é o loop. Cada trecho de texto gerado vai para `onTextPart`, na ordem; a decisão devolvida é a mesma que o
 * adaptador Mastra devolveria. A chave vem só do servidor e é removida de qualquer erro antes de sair daqui.
 */
@Injectable()
export class AiSdkReasoningModel implements ReasoningModel, StreamingReasoningModel {
  async reason(request: ReasoningRequest, onTextPart?: TextPartSink): Promise<ReasoningDecision> {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) throw new MissingProviderKeyError();
    const { agent, messages, tools, signal, forcedToolId, maxOutputTokens } = request;

    try {
      const toolSet: ToolSet = Object.fromEntries(
        tools.map((agentTool) => [agentTool.id, tool({ description: agentTool.description, inputSchema: agentTool.inputSchema })]),
      );
      let failure: unknown = null;
      const result = streamText({
        model: this.buildModel(agent.model, apiKey),
        instructions: agent.instructions,
        messages: toModelMessages(messages),
        ...(tools.length > 0 ? { tools: toolSet } : {}),
        ...(forcedToolId !== undefined ? { toolChoice: { type: 'tool' as const, toolName: forcedToolId } } : {}),
        temperature: agent.temperature,
        maxOutputTokens,
        abortSignal: signal,
        stopWhen: isStepCount(1),
        // O erro volta pela parte `error` do stream; sem este handler o AI SDK escreveria no console.
        onError: ({ error }) => {
          failure = error;
        },
      });

      let text = '';
      for await (const part of result.stream) {
        if (part.type === 'text-delta' && part.text !== '') {
          text += part.text;
          onTextPart?.(part.text);
        } else if (part.type === 'error') {
          failure = part.error;
        }
      }
      if (failure !== null) throw failure instanceof Error ? failure : new Error('O provedor do modelo falhou durante a geração.');

      const usage = readReportedUsage({ usage: await result.totalUsage });
      const toolCalls = (await result.toolCalls).map((call) => ({
        id: call.toolCallId,
        toolId: call.toolName,
        input: call.input,
      }));
      if (toolCalls.length > 0) {
        return { type: 'tool_calls', thought: text.trim() === '' ? null : text, toolCalls, usage };
      }
      return { type: 'final_answer', text, usage };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(redactSecrets(message, [apiKey]));
    }
  }

  /** Provedor OpenAI com o modelo do agente; ponto de troca dos testes (sem rede). */
  protected buildModel(modelId: string, apiKey: string): LanguageModel {
    return createOpenAI({ apiKey })(modelId);
  }
}
