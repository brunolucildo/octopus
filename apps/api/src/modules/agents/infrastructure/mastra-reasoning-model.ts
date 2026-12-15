import { Agent as MastraAgent } from '@mastra/core/agent';
import type { CoreMessage } from '@mastra/core/llm';
import { createTool } from '@mastra/core/tools';
import { Injectable } from '@nestjs/common';
import { MissingProviderKeyError } from '../domain/errors.js';
import { redactSecrets } from '../domain/run-failure.js';
import { readReportedUsage } from './mastra-usage.js';
import type {
  LoopMessage,
  ReasoningDecision,
  ReasoningModel,
  ReasoningRequest,
} from '../application/ports/reasoning-model.js';

type MastraAgentConfig = ConstructorParameters<typeof MastraAgent>[0];

/** Modelo aceito pelo agente da Mastra (config do provedor ou modelo de linguagem). */
export type MastraModel = MastraAgentConfig['model'];

function toCoreMessages(messages: readonly LoopMessage[]): CoreMessage[] {
  return messages.map((message): CoreMessage => {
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
              args: call.input,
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
            result: result.content,
          })),
        };
    }
  });
}

/**
 * Fase Raciocinar com o Mastra e a OpenAI: **uma** chamada de modelo por iteração (`maxSteps: 1`).
 * As tools são expostas ao modelo sem `execute`, então a Mastra só devolve os pedidos; quem executa é o loop.
 * A chave vem só do servidor (`OPENAI_API_KEY`) e é removida de qualquer erro antes de sair daqui.
 */
@Injectable()
export class MastraReasoningModel implements ReasoningModel {
  async reason({ agent, messages, tools, signal, forcedToolId, maxOutputTokens }: ReasoningRequest): Promise<ReasoningDecision> {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) throw new MissingProviderKeyError();

    try {
      const mastraAgent = new MastraAgent({
        id: agent.id,
        name: agent.name,
        instructions: agent.instructions,
        tools: Object.fromEntries(
          tools.map((tool) => [
            tool.id,
            createTool({ id: tool.id, description: tool.description, inputSchema: tool.inputSchema }),
          ]),
        ),
        model: this.buildModel(agent.model, apiKey),
      });

      const result = await mastraAgent.generate(toCoreMessages(messages), {
        maxSteps: 1,
        ...(forcedToolId !== undefined ? { toolChoice: { type: 'tool' as const, toolName: forcedToolId } } : {}),
        modelSettings: { temperature: agent.temperature, maxOutputTokens },
        abortSignal: signal,
      });

      const toolCalls = result.toolCalls.map((call) => ({
        id: call.payload.toolCallId,
        toolId: call.payload.toolName,
        input: call.payload.args,
      }));
      if (toolCalls.length > 0) {
        return {
          type: 'tool_calls',
          thought: result.text.trim() === '' ? null : result.text,
          toolCalls,
          usage: readReportedUsage(result),
        };
      }
      return { type: 'final_answer', text: result.text, usage: readReportedUsage(result) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(redactSecrets(message, [apiKey]));
    }
  }

  /** Provedor OpenAI com o modelo do agente; ponto de troca dos testes (sem rede). */
  protected buildModel(modelId: string, apiKey: string): MastraModel {
    return { providerId: 'openai', modelId, apiKey };
  }
}
