import { Logger } from '@nestjs/common';
import { InMemoryMemoriesRepository } from '../../../../../test/support/in-memory-memories.repository.js';
import type { AgentToolContext } from '../../application/ports/agent-tool.js';
import { ToolExecutionError } from '../../domain/errors.js';
import {
  MAX_MEMORIES_PER_AGENT,
  MAX_RUN_NOTES,
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_KEY_MAX_LENGTH,
  NOTE_CONTENT_MAX_LENGTH,
  RunNotes,
} from '../../domain/memory.js';
import { ForgetTool } from './forget.tool.js';
import { NoteTool } from './note.tool.js';
import { RememberTool } from './remember.tool.js';

const AGENT_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_AGENT_ID = '00000000-0000-4000-8000-000000000002';
const RUN_ID = '00000000-0000-4000-8000-0000000000aa';

function context(overrides: Partial<AgentToolContext> = {}): AgentToolContext {
  return {
    signal: new AbortController().signal,
    agentId: AGENT_ID,
    agentName: 'Agente',
    runId: RUN_ID,
    depth: 0,
    notes: new RunNotes(),
    ...overrides,
  };
}

let events: Array<Record<string, unknown>>;

beforeEach(() => {
  events = [];
  vi.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
    events.push(message as Record<string, unknown>);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('RememberTool', () => {
  it('grava a memória do agente dono do run e responde created; repetir a chave atualiza', async () => {
    const memories = new InMemoryMemoriesRepository();
    const tool = new RememberTool(memories);

    const first = await tool.execute({ key: 'idioma', content: 'pt-BR' }, context());
    const second = await tool.execute({ key: 'idioma', content: 'en-US' }, context());

    expect(first).toEqual({ key: 'idioma', status: 'created' });
    expect(second).toEqual({ key: 'idioma', status: 'updated' });
    expect(memories.items).toHaveLength(1);
    expect(memories.items[0]).toMatchObject({ agentId: AGENT_ID, key: 'idioma', content: 'en-US', sourceRunId: RUN_ID });
  });

  it('grava só para o agente do contexto, nunca para outro', async () => {
    const memories = new InMemoryMemoriesRepository();
    const tool = new RememberTool(memories);

    await tool.execute({ key: 'a', content: 'x' }, context({ agentId: OTHER_AGENT_ID }));

    expect(memories.items.map((memory) => memory.agentId)).toEqual([OTHER_AGENT_ID]);
  });

  it('recusa chave nova quando o agente já tem MAX_MEMORIES_PER_AGENT, citando o limite e o forget', async () => {
    const memories = new InMemoryMemoriesRepository();
    const tool = new RememberTool(memories);
    for (let i = 0; i < MAX_MEMORIES_PER_AGENT; i += 1) await tool.execute({ key: `k${i}`, content: 'x' }, context());

    await expect(tool.execute({ key: 'nova', content: 'x' }, context())).rejects.toThrow(ToolExecutionError);
    await expect(tool.execute({ key: 'nova', content: 'x' }, context())).rejects.toThrow(/forget/);
    expect(await memories.count(AGENT_ID)).toBe(MAX_MEMORIES_PER_AGENT);

    // chave existente continua podendo ser atualizada
    await expect(tool.execute({ key: 'k0', content: 'novo' }, context())).resolves.toEqual({ key: 'k0', status: 'updated' });
    expect((await memories.findByKey(AGENT_ID, 'k0'))?.content).toBe('novo');
  });

  it('o limite é por agente', async () => {
    const memories = new InMemoryMemoriesRepository();
    const tool = new RememberTool(memories);
    for (let i = 0; i < MAX_MEMORIES_PER_AGENT; i += 1) await tool.execute({ key: `k${i}`, content: 'x' }, context());

    await expect(tool.execute({ key: 'k0', content: 'x' }, context({ agentId: OTHER_AGENT_ID }))).resolves.toMatchObject({
      status: 'created',
    });
  });

  it('grava o conteúdo já sem chave de API ou token', async () => {
    const memories = new InMemoryMemoriesRepository();
    const tool = new RememberTool(memories);

    await tool.execute({ key: 'cred', content: 'use sk-abcdefgh12345678 e Bearer abc.def.ghi' }, context());

    expect(memories.items[0].content).not.toContain('sk-abcdefgh12345678');
    expect(memories.items[0].content).not.toContain('abc.def.ghi');
  });

  it('o schema recusa chave fora do formato, conteúdo vazio e valores acima do limite, sem truncar', () => {
    const tool = new RememberTool(new InMemoryMemoriesRepository());
    const accepts = (value: unknown) => tool.inputSchema.safeParse(value).success;

    expect(accepts({ key: 'idioma', content: 'pt-BR' })).toBe(true);
    expect(accepts({ key: 'Idioma', content: 'x' })).toBe(false);
    expect(accepts({ key: 'com espaço', content: 'x' })).toBe(false);
    expect(accepts({ key: '-comeca', content: 'x' })).toBe(false);
    expect(accepts({ key: 'a'.repeat(MEMORY_KEY_MAX_LENGTH), content: 'x' })).toBe(true);
    expect(accepts({ key: 'a'.repeat(MEMORY_KEY_MAX_LENGTH + 1), content: 'x' })).toBe(false);
    expect(accepts({ key: 'a', content: '   ' })).toBe(false);
    expect(accepts({ key: 'a', content: 'x'.repeat(MEMORY_CONTENT_MAX_LENGTH) })).toBe(true);
    expect(accepts({ key: 'a', content: 'x'.repeat(MEMORY_CONTENT_MAX_LENGTH + 1) })).toBe(false);
    expect(accepts({ key: 'a', content: 'x', agentId: OTHER_AGENT_ID })).toBe(false);
  });

  it('loga só ids, tipo e operação, nunca a chave nem o conteúdo', async () => {
    const tool = new RememberTool(new InMemoryMemoriesRepository());

    await tool.execute({ key: 'segredo-da-chave', content: 'conteudo-sensivel' }, context());

    expect(events).toEqual([{ event: 'agent.memory.written', runId: RUN_ID, agentId: AGENT_ID, kind: 'hard', op: 'created' }]);
    expect(JSON.stringify(events)).not.toContain('conteudo-sensivel');
    expect(JSON.stringify(events)).not.toContain('segredo-da-chave');
  });
});

describe('ForgetTool', () => {
  it('remove a memória pela chave (removed: true) e responde removed: false se não existir', async () => {
    const memories = new InMemoryMemoriesRepository();
    await new RememberTool(memories).execute({ key: 'idioma', content: 'pt-BR' }, context());
    const tool = new ForgetTool(memories);

    expect(await tool.execute({ key: 'idioma' }, context())).toEqual({ key: 'idioma', removed: true });
    expect(await tool.execute({ key: 'idioma' }, context())).toEqual({ key: 'idioma', removed: false });
    expect(memories.items).toEqual([]);
  });

  it('não remove memória de outro agente', async () => {
    const memories = new InMemoryMemoriesRepository();
    await new RememberTool(memories).execute({ key: 'idioma', content: 'pt-BR' }, context({ agentId: OTHER_AGENT_ID }));

    const result = await new ForgetTool(memories).execute({ key: 'idioma' }, context());

    expect(result).toEqual({ key: 'idioma', removed: false });
    expect(memories.items).toHaveLength(1);
  });
});

describe('NoteTool', () => {
  it('guarda a nota no bloco do run e sobrescreve a mesma chave', async () => {
    const notes = new RunNotes();
    const tool = new NoteTool();

    expect(await tool.execute({ key: 'cidade', content: 'São Paulo' }, context({ notes }))).toEqual({
      key: 'cidade',
      status: 'created',
    });
    expect(await tool.execute({ key: 'cidade', content: 'Rio' }, context({ notes }))).toEqual({
      key: 'cidade',
      status: 'updated',
    });
    expect(notes.list()).toEqual([{ key: 'cidade', content: 'Rio' }]);
  });

  it('recusa chave nova além de MAX_RUN_NOTES, mas aceita sobrescrever', async () => {
    const notes = new RunNotes();
    const tool = new NoteTool();
    for (let i = 0; i < MAX_RUN_NOTES; i += 1) await tool.execute({ key: `n${i}`, content: 'x' }, context({ notes }));

    await expect(tool.execute({ key: 'extra', content: 'x' }, context({ notes }))).rejects.toThrow(ToolExecutionError);
    await expect(tool.execute({ key: 'n0', content: 'novo' }, context({ notes }))).resolves.toMatchObject({ status: 'updated' });
    expect(notes.list()).toHaveLength(MAX_RUN_NOTES);
  });

  it('o schema recusa conteúdo acima de NOTE_CONTENT_MAX_LENGTH', () => {
    const tool = new NoteTool();

    expect(tool.inputSchema.safeParse({ key: 'a', content: 'x'.repeat(NOTE_CONTENT_MAX_LENGTH) }).success).toBe(true);
    expect(tool.inputSchema.safeParse({ key: 'a', content: 'x'.repeat(NOTE_CONTENT_MAX_LENGTH + 1) }).success).toBe(false);
  });

  it('guarda a nota sem chave de API e loga sem conteúdo (kind soft)', async () => {
    const notes = new RunNotes();

    await new NoteTool().execute({ key: 'cred', content: 'sk-abcdefgh12345678' }, context({ notes }));

    expect(notes.list()[0].content).not.toContain('sk-abcdefgh12345678');
    expect(events).toEqual([{ event: 'agent.memory.written', runId: RUN_ID, agentId: AGENT_ID, kind: 'soft', op: 'created' }]);
  });
});
