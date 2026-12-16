import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { ToolExecutionError } from '../../domain/errors.js';
import type { CommandExecution, CommandExecutor, CommandResult } from '../../application/ports/command-executor.js';

/** Acumula texto até o limite e lembra se cortou; o resto da saída é descartado (o processo não trava no pipe). */
function capture(stream: Readable, maxChars: number) {
  const state = { text: '', truncated: false };
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    const room = maxChars - state.text.length;
    if (chunk.length > room) state.truncated = true;
    if (room > 0) state.text += chunk.slice(0, room);
  });
  return state;
}

/** Roda o processo com `child_process.spawn`, sem shell, com timeout e cancelamento pelo `AbortSignal`. */
export class NodeCommandExecutor implements CommandExecutor {
  run({ command, args, cwd, env, timeoutMs, maxOutputChars, signal, stdin }: CommandExecution): Promise<CommandResult> {
    return new Promise<CommandResult>((resolve, reject) => {
      const options = { cwd, env: { ...env }, shell: false, windowsHide: true } as const;
      const child =
        stdin === undefined
          ? spawn(command, [...args], { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
          : spawn(command, [...args], { ...options, stdio: ['pipe', 'pipe', 'pipe'] });

      if (stdin !== undefined && child.stdin !== null) {
        // O processo pode encerrar sem ler tudo (EPIPE): não derruba o servidor.
        child.stdin.on('error', () => undefined);
        child.stdin.end(stdin, 'utf8');
      }

      const stdout = capture(child.stdout, maxOutputChars);
      const stderr = capture(child.stderr, maxOutputChars);
      let timedOut = false;

      const stop = () => {
        child.kill();
      };
      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, timeoutMs);
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });

      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
      };

      // Sem o caminho nem o erro do SO na mensagem: ela volta ao modelo.
      child.once('error', () => {
        cleanup();
        reject(new ToolExecutionError('Não foi possível iniciar o comando (executável não encontrado ou sem permissão).'));
      });
      child.once('close', (code) => {
        cleanup();
        resolve({
          exitCode: code ?? -1,
          stdout: stdout.text,
          stderr: stderr.text,
          truncated: stdout.truncated || stderr.truncated,
          timedOut,
        });
      });
    });
  }
}
