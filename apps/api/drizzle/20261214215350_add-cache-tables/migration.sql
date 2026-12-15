CREATE TABLE "cache_entries" (
	"namespace" text,
	"key_hash" text,
	"value" jsonb NOT NULL,
	"agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cache_entries_pkey" PRIMARY KEY("namespace","key_hash")
);
--> statement-breakpoint
CREATE TABLE "cache_epochs" (
	"namespace" text PRIMARY KEY,
	"epoch" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "cache_entries_expires_idx" ON "cache_entries" ("expires_at");--> statement-breakpoint
CREATE INDEX "cache_entries_agent_idx" ON "cache_entries" ("agent_id");--> statement-breakpoint
ALTER TABLE "cache_entries" ADD CONSTRAINT "cache_entries_agent_id_agents_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE;