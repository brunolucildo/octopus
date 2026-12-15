import { Logger } from '@nestjs/common';
import { ToolExecutionError } from '../../domain/errors.js';
import type { CommandExecutor, CommandResult } from '../../application/ports/command-executor.js';
import { COMMAND_MAX_OUTPUT_CHARS, COMMAND_TIMEOUT_MS, loadRunCommandConfig, RunCommandTool, type RunCommandConfig } from './run-command.tool.js';

const OK: CommandResult = { exitCode: 0, stdout: 'saida', stderr: '', truncated: false, timedOut: false };
const context = () => ({ signal: new AbortController().signal });

function setup(allowlist: string[], run: CommandExecutor['run'] = async () => OK, overrides: Partial<RunCommandConfig> = {}) {
  const runMock = vi.fn(run);
  const config: RunCommandConfig = { allowlist, cwd: '/tmp/trabalho', env: { PATH: '/usr/bin' }, ...overrides };
  return { tool: new RunCommandTool({ run: runMock }, config), runMock };
}

describe('RunCommandTool', () => {
  it('expõe id, descrição e é marcada como sensível', () => {
    const { tool } = setup(['git']);

    expect(tool.id).toBe('run_command');
    expect(tool.sensitive).toBe(true);
  });

  describe('allowlist', () => {
    it('recusa todo comando quando a allowlist está vazia, sem executar', async () => {
      const { tool, runMock } = setup([]);

      await expect(tool.execute({ command: 'ls' }, context())).rejects.toThrow(
        new ToolExecutionError('Nenhum comando está liberado no servidor.'),
      );
      expect(runMock).not.toHaveBeenCalled();
    });

    it.each([
      ['fora da lista', 'rm'],
      ['com caminho', '/bin/ls'],
      ['com caminho do Windows', 'C:\\Windows\\ls'],
      ['com espaço', 'ls -la'],
      ['com ponto e vírgula', 'ls;rm'],
      ['com pipe', 'ls|cat'],
      ['com E comercial', 'ls&&ls'],
      ['com aspas', '"ls"'],
      ['com diferença de caixa', 'LS'],
    ])('recusa comando %s e não executa', async (_caso, command) => {
      const { tool, runMock } = setup(['ls', 'git']);

      await expect(tool.execute({ command }, context())).rejects.toThrow(
        new ToolExecutionError('Comando não liberado no servidor.'),
      );
      expect(runMock).not.toHaveBeenCalled();
    });

    it.each(['sh', 'bash', 'zsh', 'cmd', 'powershell', 'pwsh', 'CMD.EXE', 'PowerShell.exe', 'bash.exe', 'cmd.bat'])(
      'recusa o shell %s mesmo que esteja na allowlist',
      async (shell) => {
        const { tool, runMock } = setup([shell]);

        await expect(tool.execute({ command: shell }, context())).rejects.toThrow(ToolExecutionError);
        expect(runMock).not.toHaveBeenCalled();
      },
    );
  });

  describe('execução', () => {
    it('executa o comando liberado sem shell, com cwd, ambiente mínimo, timeout, limite de saída e o sinal do run', async () => {
      const controller = new AbortController();
      const { tool, runMock } = setup(['git']);

      const result = await tool.execute({ command: 'git', args: ['status', '--short'] }, { signal: controller.signal });

      expect(result).toEqual(OK);
      expect(runMock).toHaveBeenCalledWith({
        command: 'git',
        args: ['status', '--short'],
        cwd: '/tmp/trabalho',
        env: { PATH: '/usr/bin' },
        timeoutMs: COMMAND_TIMEOUT_MS,
        maxOutputChars: COMMAND_MAX_OUTPUT_CHARS,
        signal: controller.signal,
      });
    });

    it('usa lista vazia de argumentos quando não vêm argumentos', async () => {
      const { tool, runMock } = setup(['ls']);

      await tool.execute({ command: 'ls' }, context());

      expect(runMock).toHaveBeenCalledWith(expect.objectContaining({ args: [] }));
    });

    it('registra só executável, exit code, timeout e duração: nunca argumentos nem saída', async () => {
      const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const { tool } = setup(['git'], async () => ({ ...OK, stdout: 'SAIDA-SECRETA' }));

      await tool.execute({ command: 'git', args: ['--token=ARGUMENTO-SECRETO'] }, context());

      const logged = log.mock.calls.map((call) => String(call[0])).join('\n');
      expect(logged).toContain('comando=git');
      expect(logged).toContain('exitCode=0');
      expect(logged).not.toContain('ARGUMENTO-SECRETO');
      expect(logged).not.toContain('SAIDA-SECRETA');
      log.mockRestore();
    });

    it('devolve exit code diferente de zero como resultado, não como erro', async () => {
      const failed: CommandResult = { exitCode: 2, stdout: '', stderr: 'não achei', truncated: false, timedOut: false };
      const { tool } = setup(['ls'], async () => failed);

      await expect(tool.execute({ command: 'ls' }, context())).resolves.toEqual(failed);
    });

    it('devolve timedOut e truncated quando o executor informa', async () => {
      const slow: CommandResult = { exitCode: -1, stdout: 'x', stderr: '', truncated: true, timedOut: true };
      const { tool } = setup(['ls'], async () => slow);

      await expect(tool.execute({ command: 'ls' }, context())).resolves.toMatchObject({ timedOut: true, truncated: true });
    });

    it('propaga a falha ao iniciar como ToolExecutionError', async () => {
      const { tool } = setup(['ls'], async () => {
        throw new ToolExecutionError('Não foi possível iniciar o comando (executável não encontrado ou sem permissão).');
      });

      await expect(tool.execute({ command: 'ls' }, context())).rejects.toThrow(ToolExecutionError);
    });
  });

  it.each([
    ['comando ausente', {}],
    ['comando vazio', { command: '' }],
    ['comando em número', { command: 1 }],
    ['comando acima de 64 caracteres', { command: 'a'.repeat(65) }],
    ['argumentos que não são lista', { command: 'ls', args: 'x' }],
    ['argumento em número', { command: 'ls', args: [1] }],
    ['mais de 50 argumentos', { command: 'ls', args: Array.from({ length: 51 }, () => 'a') }],
    ['argumento acima de 1 000 caracteres', { command: 'ls', args: ['a'.repeat(1_001)] }],
    ['campo desconhecido', { command: 'ls', cwd: '/' }],
  ])('o schema recusa %s', (_caso, input) => {
    const { tool } = setup(['ls']);

    expect(tool.inputSchema.safeParse(input).success).toBe(false);
  });

  it('o schema aceita 50 argumentos de 1 000 caracteres', () => {
    const { tool } = setup(['ls']);

    expect(
      tool.inputSchema.safeParse({ command: 'ls', args: Array.from({ length: 50 }, () => 'a'.repeat(1_000)) }).success,
    ).toBe(true);
  });
});

describe('loadRunCommandConfig', () => {
  it('lê a allowlist separada por vírgula, ignora espaços e itens vazios', () => {
    const config = loadRunCommandConfig({ RUN_COMMAND_ALLOWLIST: ' git, ls ,,node ', PATH: '/bin' }, 'linux');

    expect(config.allowlist).toEqual(['git', 'ls', 'node']);
  });

  it('allowlist ausente ou vazia vira lista vazia (nenhum comando liberado)', () => {
    expect(loadRunCommandConfig({}, 'linux').allowlist).toEqual([]);
    expect(loadRunCommandConfig({ RUN_COMMAND_ALLOWLIST: '  ' }, 'linux').allowlist).toEqual([]);
  });

  it('usa RUN_COMMAND_CWD ou, sem ele, um diretório temporário', () => {
    expect(loadRunCommandConfig({ RUN_COMMAND_CWD: ' /srv/trabalho ' }, 'linux').cwd).toBe('/srv/trabalho');
    expect(loadRunCommandConfig({}, 'linux').cwd).not.toBe('');
  });

  it('repassa só PATH e, no Windows, SystemRoot: nenhuma chave do servidor', () => {
    const env = { PATH: '/bin', SystemRoot: 'C:\\Windows', OPENAI_API_KEY: 'sk-segredo-123456', DATABASE_URL: 'postgres://x' };

    expect(loadRunCommandConfig(env, 'linux').env).toEqual({ PATH: '/bin' });
    expect(loadRunCommandConfig(env, 'win32').env).toEqual({ PATH: '/bin', SystemRoot: 'C:\\Windows' });
  });
});
