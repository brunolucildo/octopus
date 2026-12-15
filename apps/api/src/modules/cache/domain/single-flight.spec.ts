import { describe, expect, it, vi } from 'vitest';
import { SingleFlight } from './single-flight.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('SingleFlight', () => {
  it('duas chamadas simultâneas com a mesma chave executam a tarefa uma vez', async () => {
    const flight = new SingleFlight<string>();
    const gate = deferred<string>();
    const task = vi.fn(() => gate.promise);

    const first = flight.run('k', task);
    const second = flight.run('k', task);
    gate.resolve('valor');

    expect(await first).toEqual({ value: 'valor', shared: false });
    expect(await second).toEqual({ value: 'valor', shared: true });
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('chaves diferentes não se bloqueiam', async () => {
    const flight = new SingleFlight<string>();
    const a = vi.fn(async () => 'a');
    const b = vi.fn(async () => 'b');
    await Promise.all([flight.run('a', a), flight.run('b', b)]);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('se a dona falha, a outra tenta uma vez por conta própria', async () => {
    const flight = new SingleFlight<string>();
    const gate = deferred<string>();
    const leader = flight.run('k', () => gate.promise);
    const own = vi.fn(async () => 'própria');
    const follower = flight.run('k', own);

    gate.reject(new Error('falhou'));
    await expect(leader).rejects.toThrow('falhou');
    expect(await follower).toEqual({ value: 'própria', shared: false });
    expect(own).toHaveBeenCalledTimes(1);
  });

  it('libera a chave ao terminar: a chamada seguinte executa de novo', async () => {
    const flight = new SingleFlight<number>();
    let count = 0;
    const task = async () => (count += 1);
    await flight.run('k', task);
    await flight.run('k', task);
    expect(count).toBe(2);
  });
});
