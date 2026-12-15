import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, gt, isNull, lt } from 'drizzle-orm';
import type { Database } from '../../../db/database.js';
import { sessions } from '../../../db/schema.js';
import type { SessionsRepository, StoredSession } from '../application/ports/sessions.repository.js';

@Injectable()
export class DrizzleSessionsRepository implements SessionsRepository {
  constructor(
    @InjectDrizzle()
    private readonly db: Database,
  ) {}

  async create(session: StoredSession): Promise<void> {
    await this.db.insert(sessions).values(session);
  }

  async findActive(id: string, now: Date): Promise<StoredSession | null> {
    const [row] = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, id), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
      .limit(1);
    return row ?? null;
  }

  async revoke(id: string, at: Date): Promise<void> {
    await this.db
      .update(sessions)
      .set({ revokedAt: at })
      .where(and(eq(sessions.id, id), isNull(sessions.revokedAt)));
  }

  async purgeExpired(olderThan: Date): Promise<number> {
    const removed = await this.db.delete(sessions).where(lt(sessions.expiresAt, olderThan)).returning({ id: sessions.id });
    return removed.length;
  }
}
