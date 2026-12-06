DROP INDEX IF EXISTS "weekly_updates_tmp_idx";--> statement-breakpoint
ALTER TABLE "weekly_updates" ADD COLUMN "week_number" integer NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "weekly_updates_team_week_idx" ON "weekly_updates" ("team_id","week_number");