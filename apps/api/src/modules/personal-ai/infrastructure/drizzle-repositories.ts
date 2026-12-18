import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../../db/database.js';
import {
  paiApprovals,
  paiChunks,
  paiConsents,
  paiConversations,
  paiMemories,
  paiMessages,
  personalAiAudit,
} from '../../../db/schema.js';
import type {
  ApprovalsRepository,
  AuditRepository,
  ChunksRepository,
  ConsentsRepository,
  ConversationsRepository,
  MemoriesRepository,
  MemoryWriteInput,
} from '../application/ports/repositories.js';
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
} from '../domain/types.js';

const toConversation = (row: typeof paiConversations.$inferSelect): Conversation => ({ ...row });
const toMessage = (row: typeof paiMessages.$inferSelect): StoredMessage => ({
  id: row.id,
  conversationId: row.conversationId,
  role: row.role as MessageRole,
  mode: row.mode as TurnMode,
  content: row.content,
  createdAt: row.createdAt,
});
const toMemory = (row: typeof paiMemories.$inferSelect): PaiMemory => ({ ...row, kind: row.kind as MemoryKind });
const toChunk = (row: typeof paiChunks.$inferSelect): PaiChunk => ({ ...row });
const toApproval = (row: typeof paiApprovals.$inferSelect): Approval => ({
  ...row,
  mode: row.mode as TurnMode,
  status: row.status as ApprovalStatus,
});

@Injectable()
export class DrizzleConversationsRepository implements ConversationsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(userId: string, title: string): Promise<Conversation> {
    const [row] = await this.db.insert(paiConversations).values({ userId, title }).returning();
    if (!row) throw new Error('Falha ao criar a conversa.');
    return toConversation(row);
  }

  async find(userId: string, id: string): Promise<Conversation | null> {
    const [row] = await this.db
      .select()
      .from(paiConversations)
      .where(and(eq(paiConversations.id, id), eq(paiConversations.userId, userId)))
      .limit(1);
    return row ? toConversation(row) : null;
  }

  async list(userId: string): Promise<Conversation[]> {
    const rows = await this.db
      .select()
      .from(paiConversations)
      .where(eq(paiConversations.userId, userId))
      .orderBy(desc(paiConversations.updatedAt))
      .limit(200);
    return rows.map(toConversation);
  }

  async delete(userId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(paiConversations)
      .where(and(eq(paiConversations.id, id), eq(paiConversations.userId, userId)))
      .returning({ id: paiConversations.id });
    return rows.length > 0;
  }

  async touch(id: string): Promise<void> {
    await this.db.update(paiConversations).set({ updatedAt: new Date() }).where(eq(paiConversations.id, id));
  }

  async addMessage(conversationId: string, role: MessageRole, mode: TurnMode, content: string): Promise<StoredMessage> {
    const [row] = await this.db.insert(paiMessages).values({ conversationId, role, mode, content }).returning();
    if (!row) throw new Error('Falha ao gravar a mensagem.');
    return toMessage(row);
  }

  async recentMessages(conversationId: string, limit: number): Promise<StoredMessage[]> {
    const rows = await this.db
      .select()
      .from(paiMessages)
      .where(eq(paiMessages.conversationId, conversationId))
      .orderBy(desc(paiMessages.createdAt), desc(paiMessages.id))
      .limit(limit);
    return rows.reverse().map(toMessage);
  }

  async allMessages(conversationId: string): Promise<StoredMessage[]> {
    const rows = await this.db
      .select()
      .from(paiMessages)
      .where(eq(paiMessages.conversationId, conversationId))
      .orderBy(asc(paiMessages.createdAt), asc(paiMessages.id));
    return rows.map(toMessage);
  }
}

@Injectable()
export class DrizzleMemoriesRepository implements MemoriesRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async upsert(input: MemoryWriteInput): Promise<{ memory: PaiMemory; created: boolean }> {
    const [row] = await this.db
      .insert(paiMemories)
      .values(input)
      .onConflictDoUpdate({
        target: [paiMemories.userId, paiMemories.contentHash],
        set: { confidence: sql`greatest(${paiMemories.confidence}, ${input.confidence})`, updatedAt: new Date() },
      })
      .returning();
    if (!row) throw new Error('Falha ao gravar a memória.');
    // `xmax = 0` só vale para linha recém-inserida; sem acesso a ele, compara as datas.
    return { memory: toMemory(row), created: row.createdAt.getTime() === row.updatedAt.getTime() };
  }

  async list(userId: string, limit: number): Promise<PaiMemory[]> {
    const rows = await this.db
      .select()
      .from(paiMemories)
      .where(eq(paiMemories.userId, userId))
      .orderBy(desc(paiMemories.updatedAt), desc(paiMemories.id))
      .limit(limit);
    return rows.map(toMemory);
  }

  async findMany(userId: string, ids: readonly string[]): Promise<PaiMemory[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select()
      .from(paiMemories)
      .where(and(eq(paiMemories.userId, userId), inArray(paiMemories.id, [...ids])));
    return rows.map(toMemory);
  }

  async count(userId: string): Promise<number> {
    const [row] = await this.db.select({ total: sql<number>`count(*)::int` }).from(paiMemories).where(eq(paiMemories.userId, userId));
    return row?.total ?? 0;
  }

  async update(userId: string, id: string, content: string, contentHash: string): Promise<PaiMemory | null> {
    const [row] = await this.db
      .update(paiMemories)
      .set({ content, contentHash, updatedAt: new Date() })
      .where(and(eq(paiMemories.id, id), eq(paiMemories.userId, userId)))
      .returning();
    return row ? toMemory(row) : null;
  }

  async delete(userId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(paiMemories)
      .where(and(eq(paiMemories.id, id), eq(paiMemories.userId, userId)))
      .returning({ id: paiMemories.id });
    return rows.length > 0;
  }

  async deleteAll(userId: string): Promise<string[]> {
    const rows = await this.db.delete(paiMemories).where(eq(paiMemories.userId, userId)).returning({ id: paiMemories.id });
    return rows.map((row) => row.id);
  }
}

@Injectable()
export class DrizzleChunksRepository implements ChunksRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async insertMany(userId: string, source: string, items: readonly { content: string; contentHash: string }[]): Promise<PaiChunk[]> {
    if (items.length === 0) return [];
    const rows = await this.db
      .insert(paiChunks)
      .values(items.map((item) => ({ userId, source, content: item.content, contentHash: item.contentHash })))
      .onConflictDoNothing({ target: [paiChunks.userId, paiChunks.contentHash] })
      .returning();
    return rows.map(toChunk);
  }

  async list(userId: string, limit: number): Promise<PaiChunk[]> {
    const rows = await this.db.select().from(paiChunks).where(eq(paiChunks.userId, userId)).orderBy(desc(paiChunks.createdAt)).limit(limit);
    return rows.map(toChunk);
  }

  async listAll(): Promise<PaiChunk[]> {
    return (await this.db.select().from(paiChunks)).map(toChunk);
  }

  async findMany(userId: string, ids: readonly string[]): Promise<PaiChunk[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select()
      .from(paiChunks)
      .where(and(eq(paiChunks.userId, userId), inArray(paiChunks.id, [...ids])));
    return rows.map(toChunk);
  }

  async delete(userId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(paiChunks)
      .where(and(eq(paiChunks.id, id), eq(paiChunks.userId, userId)))
      .returning({ id: paiChunks.id });
    return rows.length > 0;
  }

  async deleteAll(userId: string): Promise<string[]> {
    const rows = await this.db.delete(paiChunks).where(eq(paiChunks.userId, userId)).returning({ id: paiChunks.id });
    return rows.map((row) => row.id);
  }
}

@Injectable()
export class DrizzleApprovalsRepository implements ApprovalsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(input: Omit<Approval, 'id' | 'status' | 'createdAt' | 'decidedAt'>): Promise<Approval> {
    const [row] = await this.db.insert(paiApprovals).values(input).returning();
    if (!row) throw new Error('Falha ao gravar a aprovação.');
    return toApproval(row);
  }

  async find(userId: string, id: string): Promise<Approval | null> {
    const [row] = await this.db
      .select()
      .from(paiApprovals)
      .where(and(eq(paiApprovals.id, id), eq(paiApprovals.userId, userId)))
      .limit(1);
    return row ? toApproval(row) : null;
  }

  async decide(id: string, status: Exclude<ApprovalStatus, 'pending'>): Promise<boolean> {
    const rows = await this.db
      .update(paiApprovals)
      .set({ status, decidedAt: new Date() })
      .where(and(eq(paiApprovals.id, id), eq(paiApprovals.status, 'pending')))
      .returning({ id: paiApprovals.id });
    return rows.length > 0;
  }

  async pendingFor(conversationId: string): Promise<Approval[]> {
    const rows = await this.db
      .select()
      .from(paiApprovals)
      .where(and(eq(paiApprovals.conversationId, conversationId), eq(paiApprovals.status, 'pending')));
    return rows.map(toApproval);
  }
}

@Injectable()
export class DrizzleAuditRepository implements AuditRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.db.insert(personalAiAudit).values(entry);
  }
}

@Injectable()
export class DrizzleConsentsRepository implements ConsentsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async find(userId: string): Promise<Date | null> {
    const [row] = await this.db.select().from(paiConsents).where(eq(paiConsents.userId, userId)).limit(1);
    return row?.acceptedAt ?? null;
  }

  async accept(userId: string): Promise<Date> {
    const [row] = await this.db
      .insert(paiConsents)
      .values({ userId })
      .onConflictDoUpdate({ target: paiConsents.userId, set: { userId } })
      .returning();
    if (!row) throw new Error('Falha ao gravar o consentimento.');
    return row.acceptedAt;
  }
}
