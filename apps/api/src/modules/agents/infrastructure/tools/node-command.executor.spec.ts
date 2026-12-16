import { NodeCommandExecutor } from './node-command.executor.js';

const base = {
  cwd: process.cwd(),
  env: { PATH: process.env.PATH ?? process.env.Path ?? '', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) },
  timeoutMs: 10_000,
  maxOutputChars: 10_000,
  signal: new AbortController().signal,
};

describe('NodeCommandExecutor: stdin', () => {
  it('entrega o texto à entrada padrão do processo (UTF-8)', async () => {
    const result = await new NodeCommandExecutor().run({
      ...base,
      command: process.execPath.split(/[\\/]/).pop() ?? 'node',
      args: ['-e', "process.stdin.setEncoding('utf8');let d='';process.stdin.on('data',c=>d+=c).on('end',()=>process.stdout.write(d))"],
      stdin: 'olá, mundo\nsegunda linha',
    });

    expect(result).toMatchObject({ exitCode: 0, stdout: 'olá, mundo\nsegunda linha', timedOut: false });
  });

  it('sem stdin a entrada padrão fica fechada e o processo termina', async () => {
    const result = await new NodeCommandExecutor().run({
      ...base,
      command: process.execPath.split(/[\\/]/).pop() ?? 'node',
      args: ['-e', "process.stdin.on('data',()=>{}).on('end',()=>process.stdout.write('fim'))"],
    });

    expect(result).toMatchObject({ exitCode: 0, stdout: 'fim' });
  });
});
