CREATE TYPE "agent_status" AS ENUM('active', 'inactive');--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL UNIQUE,
	"description" text,
	"instructions" text NOT NULL,
	"trigger" jsonb,
	"status" "agent_status" DEFAULT 'active'::"agent_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
