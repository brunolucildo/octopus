import { Inject, Injectable } from '@nestjs/common';
import { ConversationNotFoundError } from '../domain/errors.js';
import type { Approval, Conversation, StoredMessage } from '../domain/types.js';
import {
  APPROVALS_REPOSITORY,
  CONSENTS_REPOSITORY,
  CONVERSATIONS_REPOSITORY,
  type ApprovalsRepository,
  type ConsentsRepository,
  type ConversationsRepository,
} from './ports/repositories.js';

export type ConversationDetail = {
  conversation: Conversation;
  messages: StoredMessage[];
  /** Aprovações ainda válidas: a tela reapresenta o cartão ao recarregar (R8). */
  pendingApprovals: Approval[];
};

/** Histórico por usuário (R13) e consentimento do aviso de privacidade (R23). */
@Injectable()
export class PersonalConversationsService {
  constructor(
    @Inject(CONVERSATIONS_REPOSITORY) private readonly conversations: ConversationsRepository,
    @Inject(APPROVALS_REPOSITORY) private readonly approvals: ApprovalsRepository,
    @Inject(CONSENTS_REPOSITORY) private readonly consents: ConsentsRepository,
  ) {}

  list(userId: string): Promise<Conversation[]> {
    return this.conversations.list(userId);
  }

  async detail(userId: string, id: string, now: Date = new Date()): Promise<ConversationDetail> {
    const conversation = await this.conversations.find(userId, id);
    if (conversation === null) throw new ConversationNotFoundError();
    const [messages, pending] = await Promise.all([this.conversations.allMessages(id), this.approvals.pendingFor(id)]);
    return { conversation, messages, pendingApprovals: pending.filter((approval) => approval.expiresAt.getTime() > now.getTime()) };
  }

  async remove(userId: string, id: string): Promise<void> {
    if (!(await this.conversations.delete(userId, id))) throw new ConversationNotFoundError();
  }

  async consent(userId: string): Promise<{ accepted: boolean; acceptedAt: Date | null }> {
    const acceptedAt = await this.consents.find(userId);
    return { accepted: acceptedAt !== null, acceptedAt };
  }

  async acceptConsent(userId: string): Promise<{ accepted: true; acceptedAt: Date }> {
    return { accepted: true, acceptedAt: await this.consents.accept(userId) };
  }
}
