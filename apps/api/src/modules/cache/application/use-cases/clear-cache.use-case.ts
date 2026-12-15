import { Inject, Injectable } from '@nestjs/common';
import { CACHE_NAMESPACES, type CacheNamespace } from '../../domain/cache-constants.js';
import { CACHE_CLEARER, type CacheClearer } from '../ports/two-layer-cache.js';

/** Nenhuma camada conseguiu registrar a limpeza (Postgres fora e época ainda desconhecida): vira 503. */
export class CacheClearUnavailableError extends Error {
  constructor() {
    super('Não foi possível limpar o cache agora: o armazenamento está indisponível. Tente novamente em instantes.');
    this.name = 'CacheClearUnavailableError';
  }
}

/** Limpeza do cache pelo operador (R18): incrementa a época do(s) namespace(s), sem varrer chaves. */
@Injectable()
export class ClearCacheUseCase {
  constructor(@Inject(CACHE_CLEARER) private readonly cache: CacheClearer) {}

  /** Sem `namespace`, limpa todos. Tenta todos antes de falhar, para não deixar um namespace de fora por causa de outro. */
  async execute(namespace?: CacheNamespace): Promise<void> {
    const targets = namespace !== undefined ? [namespace] : CACHE_NAMESPACES;
    const results = await Promise.all(targets.map((target) => this.cache.clear(target)));
    if (results.some((ok) => !ok)) throw new CacheClearUnavailableError();
  }
}
