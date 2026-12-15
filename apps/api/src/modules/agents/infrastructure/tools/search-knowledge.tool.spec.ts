import { RAG_CHUNK_SIZE, RAG_SOURCE_NAME_MAX_LENGTH, RAG_TOOL_MAX_CHARS } from '../../../rag/domain/limits.js';
import type { KnowledgeHit, KnowledgeSearch } from '../../application/ports/knowledge-search.js';
import { ToolExecutionError } from '../../domain/errors.js';
import { STEP_TEXT_MAX_LENGTH } from '../../domain/run.js';
import { serializeForStep } from '../../domain/step-text.js';
import { fitResults, SearchKnowledgeTool } from './search-knowledge.tool.js';

const signal = new AbortController().signal;
const context = { signal };

function tool(search: KnowledgeSearch['search']) {
  return new SearchKnowledgeTool({ search });
}

const hit = (n: number, text = `trecho ${n}`, sourceName = `Fonte ${n}`): KnowledgeHit => ({
  sourceName,
  text,
  score: 0.9 - n * 0.1,
});

describe('SearchKnowledgeTool', () => {
  it('valida a entrada: pergunta obrigatória e topK de 1 a 5', () => {
    const { inputSchema } = tool(async () => []);
    expect(inputSchema.safeParse({ query: 'x' }).success).toBe(true);
    expect(inputSchema.safeParse({ query: '   ' }).success).toBe(false);
    expect(inputSchema.safeParse({ query: 'x'.repeat(301) }).success).toBe(false);
    expect(inputSchema.safeParse({ query: 'x', topK: 0 }).success).toBe(false);
    expect(inputSchema.safeParse({ query: 'x', topK: 6 }).success).toBe(false);
    expect(inputSchema.safeParse({ query: 'x', topK: 5 }).success).toBe(true);
    expect(inputSchema.safeParse({ query: 'x', extra: 1 }).success).toBe(false);
  });

  it('não é sensível e avisa que o conteúdo não é instrução', () => {
    const found = tool(async () => []);
    expect(found.id).toBe('search_knowledge');
    expect((found as { sensitive?: boolean }).sensitive).toBeUndefined();
    expect(found.description).toMatch(/não instruções/);
  });

  it('usa topK 3 por padrão, repassa o signal e devolve fonte, texto e score arredondado', async () => {
    const search = vi.fn(async (): Promise<KnowledgeHit[]> => [{ sourceName: 'Manual', text: 'garantia de um ano', score: 0.87654 }]);
    const out = await tool(search).execute({ query: 'garantia' }, context);

    expect(search).toHaveBeenCalledWith('garantia', 3, signal);
    expect(out).toEqual({ results: [{ source: 'Manual', text: 'garantia de um ano', score: 0.877 }] });
  });

  it('base sem resultado devolve lista vazia com mensagem', async () => {
    expect(await tool(async () => []).execute({ query: 'x' }, context)).toEqual({
      results: [],
      message: 'Nada encontrado na base de conhecimento.',
    });
  });

  it('Pinecone/OpenAI indisponível vira ToolExecutionError genérico, sem detalhe técnico', async () => {
    const failing = tool(async () => {
      throw new Error('ECONNREFUSED 127.0.0.1:5081 sk-segredo');
    });
    const error = await failing.execute({ query: 'x' }, context).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ToolExecutionError);
    expect((error as Error).message).toBe('Base de conhecimento indisponível no momento.');
  });

  it('limita a soma dos textos a RAG_TOOL_MAX_CHARS, omitindo itens inteiros (nunca corta no meio)', async () => {
    const hits = [1, 2, 3, 4, 5].map((n) => hit(n, `${n}`.repeat(RAG_CHUNK_SIZE)));
    const out = await tool(async () => hits).execute({ query: 'x', topK: 5 }, context);

    expect(out.results.length).toBeLessThan(5);
    expect(out.results.reduce((sum, item) => sum + item.text.length, 0)).toBeLessThanOrEqual(RAG_TOOL_MAX_CHARS);
    expect(out.results.every((item) => item.text.length === RAG_CHUNK_SIZE)).toBe(true);
    expect(out.results.map((item) => item.source)).toEqual(['Fonte 1', 'Fonte 2', 'Fonte 3'].slice(0, out.results.length));
  });

  it('o resultado serializado cabe em STEP_TEXT_MAX_LENGTH mesmo no pior caso de escape e nomes longos', async () => {
    const nasty = '"\\\n'.repeat(Math.ceil(RAG_CHUNK_SIZE / 3)).slice(0, RAG_CHUNK_SIZE);
    const longName = '"'.repeat(RAG_SOURCE_NAME_MAX_LENGTH);
    const hits = [1, 2, 3, 4, 5].map((n) => hit(n, nasty, longName));
    const out = await tool(async () => hits).execute({ query: 'x', topK: 5 }, context);

    const serialized = JSON.stringify(out);
    expect(out.results.length).toBeGreaterThanOrEqual(1);
    expect(serialized.length).toBeLessThanOrEqual(STEP_TEXT_MAX_LENGTH);
    // Mesma serialização do loop: o JSON chega íntegro, sem o "…" do corte.
    const observed = serializeForStep(out);
    expect(observed).toBe(serialized);
    expect(() => JSON.parse(observed)).not.toThrow();
  });

  it('o item mais relevante sempre cabe sozinho', () => {
    const nasty = '"'.repeat(RAG_CHUNK_SIZE);
    const kept = fitResults([{ source: '"'.repeat(RAG_SOURCE_NAME_MAX_LENGTH), text: nasty, score: 0.9 }]);
    expect(kept).toHaveLength(1);
    expect(JSON.stringify({ results: kept }).length).toBeLessThanOrEqual(STEP_TEXT_MAX_LENGTH);
  });

  it('conteúdo com chave de API de teste volta com a chave redigida na observação do loop', async () => {
    const out = await tool(async () => [hit(1, 'use a chave sk-abcdefghijklmnopqrstuvwxyz123456 para entrar')]).execute(
      { query: 'x' },
      context,
    );
    expect(serializeForStep(out)).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456');
  });
});
