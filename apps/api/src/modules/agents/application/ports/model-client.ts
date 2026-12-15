export type ModelRequest = {
  prompt: string;
  system?: string;
  /** Aborta a chamada quando o run (ou o tempo da tool) acaba. */
  signal: AbortSignal;
};

export type ModelReply = {
  text: string;
  /** Modelo que respondeu, como configurado no servidor. */
  model: string;
};

/** Consulta um modelo de linguagem e devolve o texto da resposta. Falhas viram `ToolExecutionError`. */
export interface ModelClient {
  ask(request: ModelRequest): Promise<ModelReply>;
}
