-- Weekly reporting moves from admin-defined periods to project-derived weeks. Existing weekly data is dummy data and is discarded.
TRUNCATE TABLE "faculty_reviews", "weekly_updates" CASCADE;--> statement-breakpoint
ALTER TABLE "weekly_updates" DROP CONSTRAINT "weekly_updates_reporting_period_id_reporting_periods_id_fk";
--> statement-breakpoint
DROP TABLE "reporting_periods";--> statement-breakpoint
DROP INDEX IF EXISTS "weekly_updates_team_period_idx";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "weekly_updates_tmp_idx" ON "weekly_updates" ("team_id");--> statement-breakpoint
ALTER TABLE "weekly_updates" DROP COLUMN IF EXISTS "reporting_period_id";--> statement-breakpoint
DROP TYPE IF EXISTS "reporting_period_status";
