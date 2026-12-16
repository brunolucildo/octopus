export type CommandExecution = {
  /** Executável (sem caminho). Nunca passa por shell. */
  command: string;
  args: readonly string[];
  cwd: string;
  /** Ambiente completo do processo: nada além disto é herdado do servidor. */
  env: Readonly<Record<string, string>>;
  timeoutMs: number;
  /** Limite de caracteres de `stdout` e de `stderr`, cada um. */
  maxOutputChars: number;
  /** Encerra o processo quando o run é cancelado. */
  signal: AbortSignal;
  /** Texto enviado à entrada padrão do processo (UTF-8); sem ele a entrada padrão fica fechada. */
  stdin?: string;
};

export type CommandResult = {
  /** Código de saída; `-1` quando o processo foi encerrado por sinal. */
  exitCode: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timedOut: boolean;
};

/** Executa um processo do SO. Falha ao iniciar vira `ToolExecutionError`. */
export interface CommandExecutor {
  run(execution: CommandExecution): Promise<CommandResult>;
}
