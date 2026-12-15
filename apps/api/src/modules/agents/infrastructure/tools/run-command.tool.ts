import { tmpdir } from 'node:os';
import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { ToolExecutionError } from '../../domain/errors.js';
import type { AgentTool } from '../../application/ports/agent-tool.js';
import type { CommandExecutor, CommandResult } from '../../application/ports/command-executor.js';

export const COMMAND_TIMEOUT_MS = 30_000;
export const COMMAND_MAX_OUTPUT_CHARS = 10_000;
const MAX_ARGS = 50;
const MAX_ARG_LENGTH = 1_000;

/** Só letras, números, `.`, `_` e `-`: sem caminho, espaço, aspas nem metacaractere de shell. */
const COMMAND_NAME = /^[A-Za-z0-9._-]+$/;

/** Shells nunca rodam, mesmo que alguém os coloque na allowlist (comparação sem extensão e sem caixa). */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'cmd', 'powershell', 'pwsh']);

export type RunCommandConfig = {
  /** Nomes exatos de executáveis liberados; vazia = nenhum comando é executado. */
  allowlist: readonly string[];
  cwd: string;
  /** Ambiente do processo: só o necessário para localizar executáveis. */
  env: Readonly<Record<string, string>>;
};

/** Lê `RUN_COMMAND_ALLOWLIST`, `RUN_COMMAND_CWD` e monta o ambiente mínimo do processo. */
export function loadRunCommandConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
): RunCommandConfig {
  const processEnv: Record<string, string> = { PATH: env.PATH ?? env.Path ?? '' };
  if (platform === 'win32' && env.SystemRoot) processEnv.SystemRoot = env.SystemRoot;

  return {
    allowlist: (env.RUN_COMMAND_ALLOWLIST ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== ''),
    cwd: env.RUN_COMMAND_CWD?.trim() || tmpdir(),
    env: processEnv,
  };
}

const inputSchema = z.strictObject({
  command: z
    .string({ error: 'O comando deve ser um texto.' })
    .min(1, 'O comando é obrigatório.')
    .max(64, 'O nome do comando deve ter no máximo 64 caracteres.'),
  args: z
    .array(
      z.string({ error: 'Cada argumento deve ser um texto.' }).max(MAX_ARG_LENGTH, `Cada argumento deve ter no máximo ${MAX_ARG_LENGTH} caracteres.`),
      { error: 'Os argumentos devem ser uma lista de textos.' },
    )
    .max(MAX_ARGS, `Informe no máximo ${MAX_ARGS} argumentos.`)
    .optional(),
});

export type RunCommandInput = z.infer<typeof inputSchema>;

function isShell(command: string): boolean {
  return SHELLS.has(command.toLowerCase().replace(/\.(exe|com|cmd|bat)$/, ''));
}

/**
 * Executa um comando liberado no servidor, sem shell. Sem allowlist configurada, recusa tudo.
 * Não é um sandbox: a allowlist é a única barreira (spec 0007, §9).
 */
export class RunCommandTool implements AgentTool<RunCommandInput> {
  readonly id = 'run_command';
  readonly description =
    'Executa um comando liberado no servidor (executável e argumentos, sem shell, sem pipes) e devolve ' +
    'exitCode, stdout e stderr. Só funcionam os executáveis liberados pelo operador; o resultado é cortado em 10 000 caracteres.';
  readonly sensitive = true;
  readonly inputSchema = inputSchema;

  private readonly logger = new Logger(RunCommandTool.name);

  constructor(
    private readonly executor: CommandExecutor,
    private readonly config: RunCommandConfig,
  ) {}

  async execute({ command, args = [] }: RunCommandInput, { signal }: { signal: AbortSignal }): Promise<CommandResult> {
    if (this.config.allowlist.length === 0) {
      throw new ToolExecutionError('Nenhum comando está liberado no servidor.');
    }
    if (!COMMAND_NAME.test(command) || isShell(command) || !this.config.allowlist.includes(command)) {
      throw new ToolExecutionError('Comando não liberado no servidor.');
    }

    const startedAt = performance.now();
    const result = await this.executor.run({
      command,
      args,
      cwd: this.config.cwd,
      env: this.config.env,
      timeoutMs: COMMAND_TIMEOUT_MS,
      maxOutputChars: COMMAND_MAX_OUTPUT_CHARS,
      signal,
    });

    // Nunca registra argumentos nem saída: podem conter segredo ou dado do usuário.
    this.logger.log(
      `comando=${command} exitCode=${result.exitCode} timedOut=${result.timedOut} duracaoMs=${Math.round(performance.now() - startedAt)}`,
    );
    return result;
  }
}
