CREATE TYPE "run_step_decision" AS ENUM('final_answer', 'tool_calls', 'error');--> statement-breakpoint
CREATE TYPE "run_stop_reason" AS ENUM('goal_achieved', 'max_iterations', 'timeout', 'error');--> statement-breakpoint
CREATE TABLE "agent_run_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"run_id" uuid NOT NULL,
	"iteration" integer NOT NULL,
	"decision" "run_step_decision" NOT NULL,
	"thought" text,
	"tool_calls" jsonb NOT NULL,
	"observations" jsonb NOT NULL,
	"transitions" jsonb NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	CONSTRAINT "agent_run_steps_run_iteration_unique" UNIQUE("run_id","iteration")
);
--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "goal" text;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "iterations" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD COLUMN "stop_reason" "run_stop_reason";--> statement-breakpoint
-- Runs anteriores ao loop: objetivo = entrada, nenhum passo registrado, motivo derivado do status.
UPDATE "agent_runs" SET "goal" = "input", "stop_reason" = CASE WHEN "status" = 'completed' THEN 'goal_achieved'::"run_stop_reason" ELSE 'error'::"run_stop_reason" END;--> statement-breakpoint
ALTER TABLE "agent_runs" ALTER COLUMN "goal" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_runs" ALTER COLUMN "stop_reason" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_run_steps" ADD CONSTRAINT "agent_run_steps_run_id_agent_runs_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_stop_reason_consistent" CHECK (("status" = 'completed' and "stop_reason" = 'goal_achieved') or ("status" = 'failed' and "stop_reason" <> 'goal_achieved'));