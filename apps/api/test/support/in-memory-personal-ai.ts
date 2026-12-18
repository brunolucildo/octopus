import { randomUUID } from 'node:crypto';
import type { PersonalDb, DbResult } from '../../src/modules/personal-ai/application/ports/personal-db.js';
import type {
  PersonalVectorHit,
  PersonalVectorRecord,
  PersonalVectorStore,
  VectorKind,
} from '../../src/modules/personal-ai/application/ports/personal-vector-store.js';
import type {
  ApprovalsRepository,
  AuditRepository,
  ChunksRepository,
  ConsentsRepository,
  ConversationsRepository,
  MemoriesRepository,
  MemoryWriteInput,
} from '../../src/modules/personal-ai/application/ports/repositories.js';
import type {
  Approval,
  ApprovalStatus,
  AuditEntry,
  Conversation,
  MessageRole,
  PaiChunk,
  PaiMemory,
  StoredMessage,
  TurnMode,
} from '../../src/modules/personal-ai/domain/types.js';
import { fakeVector } from './rag-fakes.js';

export class InMemoryConversations implements ConversationsRepository {
  readonly conversations = new Map<string, Conversation>();
  readonly messages: StoredMessage[] = [];

  async create(userId: string, title: string): Promise<Conversation> {
    const now = new Date();
    const conversation = { id: randomUUID(), userId, title, createdAt: now, updatedAt: now };
    this.conversations.set(conversation.id, conversation);
    return conversation;
  }
  async find(userId: string, id: string): Promise<Conversation | null> {
    const found = this.conversations.get(id);
    return found && found.userId === userId ? found : null;
  }
  async list(userId: string): Promise<Conversation[]> {
    return [...this.conversations.values()].filter((item) => item.userId === userId).reverse();
  }
  async delete(userId: string, id: string): Promise<boolean> {
    if ((await this.find(userId, id)) === null) return false;
    this.conversations.delete(id);
    for (let index = this.messages.length - 1; index >= 0; index -= 1) if (this.messages[index]?.conversationId === id) this.messages.splice(index, 1);
    return true;
  }
  async touch(id: string): Promise<void> {
    const found = this.conversations.get(id);
    if (found) found.updatedAt = new Date();
  }
  async addMessage(conversationId: string, role: MessageRole, mode: TurnMode, content: string): Promise<StoredMessage> {
    const message = { id: randomUUID(), conversationId, role, mode, content, createdAt: new Date() };
    this.messages.push(message);
    return message;
  }
  async recentMessages(conversationId: string, limit: number): Promise<StoredMessage[]> {
    return this.messages.filter((item) => item.conversationId === conversationId).slice(-limit);
  }
  async allMessages(conversationId: string): Promise<StoredMessage[]> {
    return this.messages.filter((item) => item.conversationId === conversationId);
  }
}

export class InMemoryMemories implements MemoriesRepository {
  readonly rows = new Map<string, PaiMemory>();
  async upsert(input: MemoryWriteInput & { contentHash: string }): Promise<{ memory: PaiMemory; created: boolean }> {
    const existing = [...this.rows.values()].find((row) => row.userId === input.userId && row.content === input.content);
    if (existing) {
      existing.updatedAt = new Date();
      return { memory: existing, created: false };
    }
    const now = new Date();
    const memory: PaiMemory = {
      id: randomUUID(),
      userId: input.userId,
      kind: input.kind,
      content: input.content,
      confidence: input.confidence,
      sourceMessageId: input.sourceMessageId,
      createdAt: now,
      updatedAt: now,
    };
    this.rows.set(memory.id, memory);
    return { memory, created: true };
  }
  async list(userId: string, limit: number): Promise<PaiMemory[]> {
    return [...this.rows.values()].filter((row) => row.userId === userId).reverse().slice(0, limit);
  }
  async findMany(userId: string, ids: readonly string[]): Promise<PaiMemory[]> {
    return ids.flatMap((id) => {
      const row = this.rows.get(id);
      return row && row.userId === userId ? [row] : [];
    });
  }
  async count(userId: string): Promise<number> {
    return [...this.rows.values()].filter((row) => row.userId === userId).length;
  }
  async update(userId: string, id: string, content: string): Promise<PaiMemory | null> {
    const row = this.rows.get(id);
    if (!row || row.userId !== userId) return null;
    row.content = content;
    return row;
  }
  async delete(userId: string, id: string): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row || row.userId !== userId) return false;
    return this.rows.delete(id);
  }
  async deleteAll(userId: string): Promise<string[]> {
    const ids = [...this.rows.values()].filter((row) => row.userId === userId).map((row) => row.id);
    for (const id of ids) this.rows.delete(id);
    return ids;
  }
}

export class InMemoryChunks implements ChunksRepository {
  readonly rows = new Map<string, PaiChunk & { contentHash: string }>();
  async insertMany(userId: string, source: string, items: readonly { content: string; contentHash: string }[]): Promise<PaiChunk[]> {
    const added: PaiChunk[] = [];
    for (const item of items) {
      if ([...this.rows.values()].some((row) => row.userId === userId && row.contentHash === item.contentHash)) continue;
      const chunk = { id: randomUUID(), userId, source, content: item.content, createdAt: new Date(), contentHash: item.contentHash };
      this.rows.set(chunk.id, chunk);
      added.push(chunk);
    }
    return added;
  }
  async list(userId: string, limit: number): Promise<PaiChunk[]> {
    return [...this.rows.values()].filter((row) => row.userId === userId).slice(0, limit);
  }
  async listAll(): Promise<PaiChunk[]> {
    return [...this.rows.values()];
  }
  async findMany(userId: string, ids: readonly string[]): Promise<PaiChunk[]> {
    return ids.flatMap((id) => {
      const row = this.rows.get(id);
      return row && row.userId === userId ? [row] : [];
    });
  }
  async delete(userId: string, id: string): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row || row.userId !== userId) return false;
    return this.rows.delete(id);
  }
  async deleteAll(userId: string): Promise<string[]> {
    const ids = [...this.rows.values()].filter((row) => row.userId === userId).map((row) => row.id);
    for (const id of ids) this.rows.delete(id);
    return ids;
  }
}

export class InMemoryApprovals implements ApprovalsRepository {
  readonly rows = new Map<string, Approval>();
  async create(input: Omit<Approval, 'id' | 'status' | 'createdAt' | 'decidedAt'>): Promise<Approval> {
    const approval: Approval = { ...input, id: randomUUID(), status: 'pending', createdAt: new Date(), decidedAt: null };
    this.rows.set(approval.id, approval);
    return approval;
  }
  async find(userId: string, id: string): Promise<Approval | null> {
    const row = this.rows.get(id);
    return row && row.userId === userId ? row : null;
  }
  async decide(id: string, status: Exclude<ApprovalStatus, 'pending'>): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row || row.status !== 'pending') return false;
    row.status = status;
    row.decidedAt = new Date();
    return true;
  }
  async pendingFor(conversationId: string): Promise<Approval[]> {
    return [...this.rows.values()].filter((row) => row.conversationId === conversationId && row.status === 'pending');
  }
}

export class InMemoryAudit implements AuditRepository {
  readonly entries: AuditEntry[] = [];
  async record(entry: AuditEntry): Promise<void> {
    this.entries.push(entry);
  }
}

export class InMemoryConsents implements ConsentsRepository {
  readonly rows = new Map<string, Date>();
  async find(userId: string): Promise<Date | null> {
    return this.rows.get(userId) ?? null;
  }
  async accept(userId: string): Promise<Date> {
    const existing = this.rows.get(userId) ?? new Date();
    this.rows.set(userId, existing);
    return existing;
  }
}

/** Banco do agente simulado: registra o que foi executado; `fail` simula erro/permissão negada. */
export class FakePersonalDb implements PersonalDb {
  enabled = true;
  readonly executed: string[] = [];
  readonly queried: string[] = [];
  async query(sql: string): Promise<DbResult> {
    this.queried.push(sql);
    return { command: 'SELECT', rows: [{ id: 1, nome: 'almoço' }], rowCount: 1, truncated: false };
  }
  async execute(sql: string): Promise<DbResult> {
    this.executed.push(sql);
    return { command: 'DDL', rows: [], rowCount: 0, truncated: false };
  }
  async countTables(): Promise<number> {
    return 0;
  }
}

export class InMemoryPersonalVectors implements PersonalVectorStore {
  readonly records = new Map<string, PersonalVectorRecord>();
  failWith: Error | null = null;
  async upsert(records: readonly PersonalVectorRecord[]): Promise<void> {
    if (this.failWith) throw this.failWith;
    for (const record of records) this.records.set(record.id, record);
  }
  async query(vector: readonly number[], topK: number, filter: { userId: string; kind?: VectorKind }): Promise<PersonalVectorHit[]> {
    if (this.failWith) throw this.failWith;
    const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);
    return [...this.records.values()]
      .filter((record) => record.metadata.userId === filter.userId && (filter.kind === undefined || record.metadata.kind === filter.kind))
      .map((record) => ({ record, score: dot(vector, record.values) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map(({ record, score }) => ({ id: record.id, refId: record.metadata.refId, kind: record.metadata.kind, score, text: record.metadata.text, source: record.metadata.source }));
  }
  async delete(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.records.delete(id);
  }
  async count(): Promise<number> {
    return this.records.size;
  }
}

export { fakeVector };
