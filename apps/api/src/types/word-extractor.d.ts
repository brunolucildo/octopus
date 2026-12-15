// A biblioteca não publica tipos; só a parte que o projeto usa.
declare module 'word-extractor' {
  export default class WordExtractor {
    extract(source: Buffer | string): Promise<{ getBody(): string }>;
  }
}
