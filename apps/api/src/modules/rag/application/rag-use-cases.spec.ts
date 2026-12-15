import { Logger } from '@nestjs/common';
import { vi } from 'vitest';
import { FakeEmbeddingProvider, InMemoryVectorStore } from '../../../../test/support/rag-fakes.js';
import { makeBrokenDoc, makeDocx, makePdf } from '../../../../test/support/rag-fixtures.js';
import {
  EmbeddingsFailedError,
  FileContentMismatchError,
  NoExtractableTextError,
  SourceNotFoundError,
  SourceTooLargeError,
  UnsupportedFileTypeError,
} from '../domain/errors.js';
import { RAG_TEXT_MAX_CHARS } from '../domain/limits.js';
import { DocumentTextExtractor } from '../infrastructure/document-text-extractor.js';
import { SourceIngestionService } from './source-ingestion.service.js';
import { DeleteSourceUseCase } from './use-cases/delete-source.use-case.js';
import { IngestFileUseCase } from './use-cases/ingest-file.use-case.js';
import { IngestTextUseCase } from './use-cases/ingest-text.use-case.js';
import { ListSourcesUseCase } from './use-cases/list-sources.use-case.js';
import { SearchKnowledgeUseCase } from './use-cases/search-knowledge.use-case.js';

const SECRET_TEXT = 'conteúdo-sigiloso-do-documento';

function setup() {
  const embeddings = new FakeEmbeddingProvider();
  const store = new InMemoryVectorStore();
  const invalidated: string[] = [];
  const recordsWhenInvalidated: number[] = [];
  const cache = {
    invalidate: async (namespace: string) => {
      invalidated.push(namespace);
      recordsWhenInvalidated.push(store.records.size);
    },
  };
  const ingestion = new SourceIngestionService(embeddings, store, cache);
  return {
    embeddings,
    store,
    invalidated,
    recordsWhenInvalidated,
    ingestText: new IngestTextUseCase(ingestion),
    ingestFile: new IngestFileUseCase(new DocumentTextExtractor(), ingestion),
    list: new ListSourcesUseCase(store),
    remove: new DeleteSourceUseCase(store, cache),
    search: new SearchKnowledgeUseCase(embeddings, store),
  };
}

const longText = Array.from({ length: 30 }, (_, i) => `Parágrafo ${i} sobre garantia de produtos e prazos de entrega.`).join('\n\n');

let logged: unknown[] = [];
beforeEach(() => {
  logged = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => {
      logged.push(message);
    });
  }
});
afterEach(() => vi.restoreAllMocks());

describe('ingestão de texto', () => {
  it('grava os trechos com ids <sourceId>#n, #0 por último, e devolve a fonte', async () => {
    const { ingestText, store, embeddings } = setup();
    const source = await ingestText.execute({ name: 'Política', text: longText });

    expect(source).toMatchObject({ name: 'Política', type: 'text' });
    expect(source.chunkCount).toBeGreaterThan(1);
    expect(source.characters).toBeGreaterThan(1000);
    const written = store.upsertCalls[0]!;
    expect(written).toHaveLength(source.chunkCount);
    expect(written.at(-1)!.id).toBe(`${source.id}#0`);
    expect(written.map((record) => record.metadata.sourceId)).toEqual(Array(source.chunkCount).fill(source.id));
    expect(embeddings.calls[0]).toHaveLength(source.chunkCount);
  });

  it('sem nome, usa "Texto colado em <data/hora>"', async () => {
    const { ingestText } = setup();
    expect((await ingestText.execute({ text: 'um texto curto' })).name).toMatch(/^Texto colado em /);
  });

  it('recusa texto que gera trechos demais ou passa do limite, sem gravar', async () => {
    const { ingestText, store, embeddings } = setup();
    await expect(ingestText.execute({ text: 'a'.repeat(RAG_TEXT_MAX_CHARS + 1) })).rejects.toThrow(SourceTooLargeError);
    expect(embeddings.calls).toHaveLength(0);
    expect(store.records.size).toBe(0);
  });

  it('texto só com caracteres de controle não tem conteúdo aproveitável', async () => {
    const { ingestText } = setup();
    await expect(ingestText.execute({ text: '\u0000\u0001 \n' })).rejects.toThrow(NoExtractableTextError);
  });

  it('falha nos embeddings: nada é gravado e o erro é propagado', async () => {
    const { ingestText, store, embeddings } = setup();
    embeddings.failWith = new EmbeddingsFailedError();
    await expect(ingestText.execute({ text: longText })).rejects.toThrow(EmbeddingsFailedError);
    expect(store.records.size).toBe(0);
  });

  it('falha no meio da gravação: remove o que já foi gravado e não deixa a fonte na lista', async () => {
    const { ingestText, store, list } = setup();
    store.failUpsertAfter = 2;
    await expect(ingestText.execute({ text: longText })).rejects.toThrow('falha simulada de gravação');
    expect(store.records.size).toBe(0);
    expect(await list.execute()).toEqual([]);
  });

  it('se a limpeza também falha, registra rag.source.cleanup_failed com o sourceId, sem conteúdo', async () => {
    const { ingestText, store } = setup();
    store.failUpsertAfter = 2;
    store.failDelete = true;
    await expect(ingestText.execute({ text: longText })).rejects.toThrow();
    const cleanup = logged.find((entry) => (entry as { event?: string }).event === 'rag.source.cleanup_failed') as {
      sourceId: string;
    };
    expect(cleanup.sourceId).toMatch(/^[0-9a-f-]{36}$/);
    // Resíduo sem #0: invisível na lista, mas removível pelo sourceId.
    expect(store.records.size).toBeGreaterThan(0);
    expect([...store.records.keys()].some((id) => id.endsWith('#0'))).toBe(false);
  });

  it('registra só ids, tipo, contagens e duração, nunca o conteúdo nem o nome', async () => {
    const { ingestText } = setup();
    await ingestText.execute({ name: 'Nome secreto', text: SECRET_TEXT });
    const entry = logged.find((item) => (item as { event?: string }).event === 'rag.source.ingested') as Record<string, unknown>;
    expect(Object.keys(entry).sort()).toEqual(['characters', 'chunks', 'durationMs', 'event', 'sourceId', 'type']);
    expect(JSON.stringify(logged)).not.toContain(SECRET_TEXT);
    expect(JSON.stringify(logged)).not.toContain('Nome secreto');
  });
});

describe('invalidação do cache de busca (spec 0012)', () => {
  it('invalida o namespace knowledge depois de gravar a fonte', async () => {
    const { ingestText, store, invalidated } = setup();
    expect(invalidated).toEqual([]);
    await ingestText.execute({ text: longText });
    expect(invalidated).toEqual(['knowledge']);
    expect(store.records.size).toBeGreaterThan(0);
  });

  it('invalida só depois que os vetores estão gravados', async () => {
    const { ingestText, recordsWhenInvalidated } = setup();
    await ingestText.execute({ text: longText });
    expect(recordsWhenInvalidated).toHaveLength(1);
    expect(recordsWhenInvalidated[0]).toBeGreaterThan(0);
  });

  it('invalida também quando a gravação falha no meio, depois da limpeza', async () => {
    const { ingestText, store, invalidated } = setup();
    store.failUpsertAfter = 2;
    await expect(ingestText.execute({ text: longText })).rejects.toThrow('falha simulada de gravação');
    expect(invalidated).toEqual(['knowledge']);
  });

  it('não invalida quando nada chegou a ser gravado (texto sem conteúdo, falha nos embeddings)', async () => {
    const { ingestText, embeddings, invalidated } = setup();
    await expect(ingestText.execute({ text: '\u0000\u0001 \n' })).rejects.toThrow(NoExtractableTextError);
    embeddings.failWith = new EmbeddingsFailedError();
    await expect(ingestText.execute({ text: longText })).rejects.toThrow(EmbeddingsFailedError);
    expect(invalidated).toEqual([]);
  });

  it('invalida depois de remover uma fonte, e também se a remoção falha', async () => {
    const { ingestText, remove, store, invalidated } = setup();
    const source = await ingestText.execute({ text: longText });
    invalidated.length = 0;

    await remove.execute(source.id);
    expect(invalidated).toEqual(['knowledge']);

    store.failDelete = true;
    await expect(remove.execute(source.id)).rejects.toThrow('falha simulada de remoção');
    expect(invalidated).toEqual(['knowledge', 'knowledge']);
  });
});

describe('ingestão de arquivo', () => {
  it('ingere cada formato com o tipo certo e o nome do arquivo como nome padrão', async () => {
    const { ingestFile } = setup();
    const cases = [
      { fileName: 'notas.md', content: Buffer.from('# Notas\n\nconteúdo em markdown'), type: 'md' },
      { fileName: 'notas.txt', content: Buffer.from('conteúdo em texto'), type: 'txt' },
      { fileName: 'manual.pdf', content: makePdf('Manual de instrucoes'), type: 'pdf' },
      { fileName: 'proposta.docx', content: makeDocx(['Proposta comercial']), type: 'docx' },
    ] as const;
    for (const { fileName, content, type } of cases) {
      const source = await ingestFile.execute({ fileName, content });
      expect(source).toMatchObject({ type, name: fileName });
    }
  });

  it('usa o name informado no lugar do nome do arquivo e ignora o caminho', async () => {
    const { ingestFile } = setup();
    expect((await ingestFile.execute({ fileName: 'a.txt', content: Buffer.from('oi'), name: 'Meu nome' })).name).toBe('Meu nome');
    expect((await ingestFile.execute({ fileName: '../../relatorio.txt', content: Buffer.from('oi') })).name).toBe('relatorio.txt');
  });

  it('recusa extensão/assinatura inválidas e arquivos sem texto, sem gravar nada', async () => {
    const { ingestFile, store, embeddings } = setup();
    await expect(ingestFile.execute({ fileName: 'a.exe', content: Buffer.from('x') })).rejects.toThrow(UnsupportedFileTypeError);
    await expect(ingestFile.execute({ fileName: 'a.pdf', content: Buffer.from('texto') })).rejects.toThrow(FileContentMismatchError);
    await expect(ingestFile.execute({ fileName: 'a.pdf', content: makePdf('', false) })).rejects.toThrow(NoExtractableTextError);
    await expect(ingestFile.execute({ fileName: 'a.doc', content: makeBrokenDoc() })).rejects.toThrow(NoExtractableTextError);
    await expect(ingestFile.execute({ fileName: 'a.txt', content: Buffer.from([0xff, 0xfe]) })).rejects.toThrow(NoExtractableTextError);
    expect(store.records.size).toBe(0);
    expect(embeddings.calls).toHaveLength(0);
  });

  it('não grava nada em disco: só usa o buffer recebido', async () => {
    const { ingestFile } = setup();
    const content = Buffer.from('conteúdo só em memória');
    const before = Buffer.from(content);
    await ingestFile.execute({ fileName: 'a.txt', content });
    expect(content.equals(before)).toBe(true);
  });
});

describe('listar, remover e buscar', () => {
  it('lista as fontes da mais recente para a mais antiga', async () => {
    const { ingestText, list } = setup();
    const first = await ingestText.execute({ name: 'Primeira', text: 'garantia de produtos' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await ingestText.execute({ name: 'Segunda', text: 'entrega em todo o país' });
    expect((await list.execute()).map((source) => source.id)).toEqual([second.id, first.id]);
  });

  it('remove a fonte e seus trechos; id desconhecido é SourceNotFoundError', async () => {
    const { ingestText, remove, list, store } = setup();
    const keep = await ingestText.execute({ name: 'Fica', text: longText });
    const drop = await ingestText.execute({ name: 'Sai', text: longText });

    await remove.execute(drop.id);
    expect((await list.execute()).map((source) => source.id)).toEqual([keep.id]);
    expect([...store.records.keys()].every((id) => id.startsWith(`${keep.id}#`))).toBe(true);
    await expect(remove.execute(drop.id)).rejects.toThrow(SourceNotFoundError);
  });

  it('busca devolve os trechos mais relevantes, ordenados por score, no máximo topK', async () => {
    const { ingestText, search } = setup();
    await ingestText.execute({ name: 'Garantia', text: 'A garantia dos produtos é de doze meses.' });
    await ingestText.execute({ name: 'Entrega', text: 'O prazo de entrega é de cinco dias úteis.' });

    const hits = await search.execute({ query: 'qual a garantia dos produtos', topK: 1, origin: 'api' });
    expect(hits).toHaveLength(1);
    expect(hits[0]!.sourceName).toBe('Garantia');

    const two = await search.execute({ query: 'garantia', topK: 5, origin: 'tool' });
    const scores = two.map((hit) => hit.score);
    expect(scores).toEqual(scores.toSorted((a, b) => b - a));
  });

  it('busca em base vazia devolve lista vazia e não loga a pergunta nem os trechos', async () => {
    const { search } = setup();
    expect(await search.execute({ query: 'pergunta-sigilosa', topK: 4, origin: 'api' })).toEqual([]);
    const entry = logged.find((item) => (item as { event?: string }).event === 'rag.search.executed') as Record<string, unknown>;
    expect(entry).toMatchObject({ origin: 'api', results: 0 });
    expect(JSON.stringify(logged)).not.toContain('pergunta-sigilosa');
  });
});
