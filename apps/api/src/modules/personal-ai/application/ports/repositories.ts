import type {
  Approval,
  ApprovalStatus,
  AuditEntry,
  Conversation,
  MemoryKind,
  MessageRole,
  PaiChunk,
  PaiMemory,
  StoredMessage,
  TurnMode,
} from '../../domain/types.js';

export interface ConversationsRepository {
  create(userId: string, title: string): Promise<Conversation>;
  find(userId: string, id: string): Promise<Conversation | null>;
  list(userId: string): Promise<Conversation[]>;
  delete(userId: string, id: string): Promise<boolean>;
  touch(id: string): Promise<void>;
  addMessage(conversationId: string, role: MessageRole, mode: TurnMode, content: string): Promise<StoredMessage>;
  /** As últimas `limit` mensagens, da mais antiga para a mais nova. */
  recentMessages(conversationId: string, limit: number): Promise<StoredMessage[]>;
  allMessages(conversationId: string): Promise<StoredMessage[]>;
}
export const CONVERSATIONS_REPOSITORY = Symbol('PAI_CONVERSATIONS_REPOSITORY');

export type MemoryWriteInput = { userId: string; kind: MemoryKind; content: string; contentHash: string; confidence: number; sourceMessageId: string | null };
export interface MemoriesRepository {
  /** Insere ou, se o conteúdo equivalente (hash) já existe, atualiza confiança e data. Devolve a linha e se é nova. */
  upsert(input: MemoryWriteInput): Promise<{ memory: PaiMemory; created: boolean }>;
  list(userId: string, limit: number): Promise<PaiMemory[]>;
  findMany(userId: string, ids: readonly string[]): Promise<PaiMemory[]>;
  count(userId: string): Promise<number>;
  update(userId: string, id: string, content: string, contentHash: string): Promise<PaiMemory | null>;
  delete(userId: string, id: string): Promise<boolean>;
  /** Apaga tudo do usuário e devolve os ids (para remover os vetores). */
  deleteAll(userId: string): Promise<string[]>;
}
export const MEMORIES_REPOSITORY = Symbol('PAI_MEMORIES_REPOSITORY');

export interface ChunksRepository {
  /** Ignora trechos cujo hash o usuário já tem; devolve só os novos. */
  insertMany(userId: string, source: string, items: readonly { content: string; contentHash: string }[]): Promise<PaiChunk[]>;
  list(userId: string, limit: number): Promise<PaiChunk[]>;
  listAll(): Promise<PaiChunk[]>;
  findMany(userId: string, ids: readonly string[]): Promise<PaiChunk[]>;
  delete(userId: string, id: string): Promise<boolean>;
  deleteAll(userId: string): Promise<string[]>;
}
export const CHUNKS_REPOSITORY = Symbol('PAI_CHUNKS_REPOSITORY');

export interface ApprovalsRepository {
  create(input: Omit<Approval, 'id' | 'status' | 'createdAt' | 'decidedAt'>): Promise<Approval>;
  find(userId: string, id: string): Promise<Approval | null>;
  /** Só muda se ainda estiver `pending` (decisão única); devolve se mudou. */
  decide(id: string, status: Exclude<ApprovalStatus, 'pending'>): Promise<boolean>;
  pendingFor(conversationId: string): Promise<Approval[]>;
}
export const APPROVALS_REPOSITORY = Symbol('PAI_APPROVALS_REPOSITORY');

export interface AuditRepository {
  record(entry: AuditEntry): Promise<void>;
}
export const AUDIT_REPOSITORY = Symbol('PAI_AUDIT_REPOSITORY');

export interface ConsentsRepository {
  find(userId: string): Promise<Date | null>;
  accept(userId: string): Promise<Date>;
}
export const CONSENTS_REPOSITORY = Symbol('PAI_CONSENTS_REPOSITORY');
