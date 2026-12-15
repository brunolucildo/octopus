CREATE TYPE "run_status" AS ENUM('completed', 'failed');--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"agent_id" uuid NOT NULL,
	"origin" text DEFAULT 'manual' NOT NULL,
	"status" "run_status" NOT NULL,
	"input" text NOT NULL,
	"output" text,
	"error" text,
	"duration_ms" integer NOT NULL,
	"model" text NOT NULL,
	"temperature" numeric(2,1) NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	CONSTRAINT "agent_runs_outcome_consistent" CHECK (("status" = 'completed' and "output" is not null and "error" is null) or ("status" = 'failed' and "error" is not null and "output" is null))
);
--> statement-breakpoint
CREATE INDEX "agent_runs_agent_started_idx" ON "agent_runs" ("agent_id","started_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_agent_id_agents_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE;