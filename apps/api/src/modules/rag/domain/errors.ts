/** Erros de domínio da base de conhecimento. As mensagens vão ao operador (pt-BR) e nunca trazem segredo. */

export class UnsupportedFileTypeError extends Error {
  constructor() {
    super('Formato não suportado. Envie um arquivo .md, .txt, .pdf, .doc ou .docx.');
    this.name = 'UnsupportedFileTypeError';
  }
}

export class FileContentMismatchError extends Error {
  constructor(extension: string) {
    super(`O conteúdo do arquivo não corresponde à extensão ${extension}.`);
    this.name = 'FileContentMismatchError';
  }
}

/** Arquivo aceito pelo formato, mas sem texto aproveitável (vazio, escaneado, protegido, corrompido, inválido). */
export class NoExtractableTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoExtractableTextError';
  }
}

/** Texto (colado ou extraído) acima dos limites de caracteres ou de trechos. */
export class SourceTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceTooLargeError';
  }
}

export class SourceNotFoundError extends Error {
  constructor(id: string) {
    super(`Fonte não encontrada: ${id}`);
    this.name = 'SourceNotFoundError';
  }
}

/** `OPENAI_API_KEY` ausente: não dá para gerar embeddings. */
export class EmbeddingsNotConfiguredError extends Error {
  constructor() {
    super('Serviço de embeddings não configurado no servidor (OPENAI_API_KEY).');
    this.name = 'EmbeddingsNotConfiguredError';
  }
}

export class EmbeddingsFailedError extends Error {
  constructor() {
    super('Não foi possível gerar os embeddings. Tente novamente.');
    this.name = 'EmbeddingsFailedError';
  }
}

/** Pinecone fora do ar, mal configurado ou com índice incompatível. */
export class VectorStoreUnavailableError extends Error {
  constructor(message = 'Base vetorial indisponível. Suba o Docker (`docker compose up -d`) e tente novamente.') {
    super(message);
    this.name = 'VectorStoreUnavailableError';
  }
}

/** Resposta inesperada do Pinecone (a gravação ou a consulta não pôde ser concluída). */
export class VectorStoreFailedError extends Error {
  constructor() {
    super('Não foi possível gravar na base vetorial. Tente novamente.');
    this.name = 'VectorStoreFailedError';
  }
}
