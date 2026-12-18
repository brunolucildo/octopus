CREATE TABLE "pai_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"sql" text NOT NULL,
	"params" jsonb DEFAULT '[]' NOT NULL,
	"summary" text NOT NULL,
	"mode" text DEFAULT 'text' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "pai_approvals_status_check" CHECK ("status" in ('pending', 'approved', 'rejected', 'expired')),
	CONSTRAINT "pai_approvals_mode_check" CHECK ("mode" in ('text', 'audio'))
);
--> statement-breakpoint
CREATE TABLE "pai_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"source" text NOT NULL,
	"content" text NOT NULL,
	"content_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pai_chunks_user_hash_unique" UNIQUE("user_id","content_hash")
);
--> statement-breakpoint
CREATE TABLE "pai_consents" (
	"user_id" uuid PRIMARY KEY,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pai_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pai_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"content" text NOT NULL,
	"content_hash" text NOT NULL,
	"confidence" numeric(3,2) DEFAULT '0.7' NOT NULL,
	"source_message_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pai_memories_user_hash_unique" UNIQUE("user_id","content_hash"),
	CONSTRAINT "pai_memories_kind_check" CHECK ("kind" in ('fact', 'preference', 'pattern'))
);
--> statement-breakpoint
CREATE TABLE "pai_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"mode" text DEFAULT 'text' NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pai_messages_role_check" CHECK ("role" in ('user', 'assistant')),
	CONSTRAINT "pai_messages_mode_check" CHECK ("mode" in ('text', 'audio'))
);
--> statement-breakpoint
CREATE TABLE "personal_ai_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"conversation_id" uuid,
	"sql" text NOT NULL,
	"params" jsonb DEFAULT '[]' NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"rows" integer,
	"outcome" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_ai_audit_outcome_check" CHECK ("outcome" in ('ok', 'denied', 'error', 'rejected'))
);
--> statement-breakpoint
CREATE INDEX "pai_approvals_conversation_idx" ON "pai_approvals" ("conversation_id");--> statement-breakpoint
CREATE INDEX "pai_chunks_user_created_idx" ON "pai_chunks" ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "pai_conversations_user_updated_idx" ON "pai_conversations" ("user_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "pai_memories_user_updated_idx" ON "pai_memories" ("user_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "pai_messages_conversation_created_idx" ON "pai_messages" ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "personal_ai_audit_user_created_idx" ON "personal_ai_audit" ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "pai_approvals" ADD CONSTRAINT "pai_approvals_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pai_approvals" ADD CONSTRAINT "pai_approvals_conversation_id_pai_conversations_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "pai_conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pai_chunks" ADD CONSTRAINT "pai_chunks_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pai_consents" ADD CONSTRAINT "pai_consents_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pai_conversations" ADD CONSTRAINT "pai_conversations_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pai_memories" ADD CONSTRAINT "pai_memories_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pai_messages" ADD CONSTRAINT "pai_messages_conversation_id_pai_conversations_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "pai_conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "personal_ai_audit" ADD CONSTRAINT "personal_ai_audit_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;