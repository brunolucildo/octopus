ALTER TYPE "run_status" ADD VALUE 'awaiting_approval';--> statement-breakpoint
ALTER TYPE "run_stop_reason" ADD VALUE 'rejected';--> statement-breakpoint
ALTER TYPE "run_stop_reason" ADD VALUE 'approval_expired';--> statement-breakpoint
ALTER TYPE "run_stop_reason" ADD VALUE 'interrupted';