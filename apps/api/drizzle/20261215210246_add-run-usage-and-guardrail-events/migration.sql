ALTER TABLE "agent_run_steps" ADD COLUMN "usage" jsonb DEFAULT '{"inputTokens":0,"outputTokens":0,"estimated":false}' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "started_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "usage_input_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "usage_output_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "usage_estimated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "guardrail_events" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_started_by_user_id_users_id_fkey" FOREIGN KEY ("started_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL;