export type MessageRole = 'user' | 'assistant';
export type TurnMode = 'text' | 'audio';

export type Conversation = { id: string; userId: string; title: string; createdAt: Date; updatedAt: Date };
export type StoredMessage = {
  id: string;
  conversationId: string;
  role: MessageRole;
  mode: TurnMode;
  content: string;
  createdAt: Date;
};

export const MEMORY_KINDS = ['fact', 'preference', 'pattern'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type PaiMemory = {
  id: string;
  userId: string;
  kind: MemoryKind;
  content: string;
  confidence: number;
  sourceMessageId: string | null;
  createdAt: Date;
  updatedAt: Date;
};
export type PaiChunk = { id: string; userId: string; source: string; content: string; createdAt: Date };

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired';
export type Approval = {
  id: string;
  userId: string;
  conversationId: string;
  sql: string;
  params: unknown[];
  summary: string;
  mode: TurnMode;
  status: ApprovalStatus;
  createdAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
};
export type PendingApprovalView = { approvalId: string; sql: string; summary: string; expiresAt: Date };

export type AuditOutcome = 'ok' | 'denied' | 'error' | 'rejected';
export type AuditEntry = {
  userId: string;
  conversationId: string | null;
  sql: string;
  params: unknown[];
  durationMs: number;
  rows: number | null;
  outcome: AuditOutcome;
};
