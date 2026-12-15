import { vi } from 'vitest';

const getBody = vi.fn();
vi.mock('word-extractor', () => ({
  default: class {
    async extract() {
      return { getBody };
    }
  },
}));

const { DocumentTextExtractor } = await import('./document-text-extractor.js');

describe('DocumentTextExtractor (.doc)', () => {
  it('devolve o corpo do documento lido pela biblioteca', async () => {
    getBody.mockReturnValue('Texto do Word antigo');
    expect(await new DocumentTextExtractor().extract('doc', Buffer.from('x'))).toBe('Texto do Word antigo');
  });

  it('recusa documento sem texto', async () => {
    getBody.mockReturnValue('  \n ');
    await expect(new DocumentTextExtractor().extract('doc', Buffer.from('x'))).rejects.toThrow('não tem texto');
  });
});
