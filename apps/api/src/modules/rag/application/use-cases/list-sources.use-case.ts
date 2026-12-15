import { Inject, Injectable } from '@nestjs/common';
import type { Source } from '../../domain/source.js';
import { VECTOR_STORE, type VectorStore } from '../ports/vector-store.js';

@Injectable()
export class ListSourcesUseCase {
  constructor(@Inject(VECTOR_STORE) private readonly store: VectorStore) {}

  async execute(): Promise<Source[]> {
    const sources = await this.store.listSources();
    return [...sources].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
}
