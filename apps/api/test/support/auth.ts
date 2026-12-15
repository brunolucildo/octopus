import type { TestingModuleBuilder } from '@nestjs/testing';
import { EmailAlreadyRegisteredError } from '../../src/modules/auth/domain/errors.js';
import type { AuthUser, User } from '../../src/modules/auth/domain/user.js';
import {
  SESSION_AUTHENTICATOR,
  type SessionAuthenticator,
} from '../../src/modules/auth/application/ports/session-authenticator.js';
import type { SessionsRepository, StoredSession } from '../../src/modules/auth/application/ports/sessions.repository.js';
import type { UsersRepository } from '../../src/modules/auth/application/ports/users.repository.js';

/** Usuário que os e2e de outros módulos assumem; o guard global continua ativo, só a sessão é simulada. */
export const TEST_USER: AuthUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'tester@example.com',
  name: 'Tester',
};

export const testSessionAuthenticator: SessionAuthenticator = { authenticate: async () => TEST_USER };

/** Substitui só a resolução da sessão: os e2e de agentes, runs, RAG e cache não precisam de login real. */
export function withTestAuth(builder: TestingModuleBuilder): TestingModuleBuilder {
  return builder.overrideProvider(SESSION_AUTHENTICATOR).useValue(testSessionAuthenticator);
}

export class InMemoryUsersRepository implements UsersRepository {
  readonly users = new Map<string, User>();

  async findByEmail(email: string): Promise<User | null> {
    return [...this.users.values()].find((user) => user.email === email) ?? null;
  }

  async findById(id: string): Promise<User | null> {
    return this.users.get(id) ?? null;
  }

  async create(user: User): Promise<User> {
    if (await this.findByEmail(user.email)) throw new EmailAlreadyRegisteredError();
    this.users.set(user.id, user);
    return user;
  }
}

export class InMemorySessionsRepository implements SessionsRepository {
  readonly sessions = new Map<string, StoredSession>();

  async create(session: StoredSession): Promise<void> {
    this.sessions.set(session.id, session);
  }

  async findActive(id: string, now: Date): Promise<StoredSession | null> {
    const session = this.sessions.get(id);
    if (!session || session.revokedAt !== null || session.expiresAt.getTime() <= now.getTime()) return null;
    return session;
  }

  async revoke(id: string, at: Date): Promise<void> {
    const session = this.sessions.get(id);
    if (session && session.revokedAt === null) this.sessions.set(id, { ...session, revokedAt: at });
  }

  async purgeExpired(olderThan: Date): Promise<number> {
    let removed = 0;
    for (const [id, session] of this.sessions) {
      if (session.expiresAt.getTime() < olderThan.getTime()) {
        this.sessions.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}
