ALTER TABLE "report_jobs" ADD COLUMN "locked_by" varchar(64);--> statement-breakpoint
ALTER TABLE "report_jobs" ADD COLUMN "lease_expires_at" timestamp with time zone;