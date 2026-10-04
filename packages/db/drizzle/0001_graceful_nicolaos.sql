DO $$ BEGIN
 CREATE TYPE "reporting_period_status" AS ENUM('DRAFT', 'OPEN', 'CLOSED');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "weekly_update_status" AS ENUM('DRAFT', 'SUBMITTED', 'REVIEWED', 'NEEDS_REVISION');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "faculty_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"weekly_update_id" uuid NOT NULL,
	"faculty_id" uuid NOT NULL,
	"remarks" text NOT NULL,
	"reviewed_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "reporting_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cycle_id" uuid NOT NULL,
	"week_number" varchar(50) NOT NULL,
	"start_date" timestamp NOT NULL,
	"end_date" timestamp NOT NULL,
	"status" "reporting_period_status" DEFAULT 'DRAFT' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "weekly_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"reporting_period_id" uuid NOT NULL,
	"submitted_by_id" uuid,
	"summary" text NOT NULL,
	"work_completed" text NOT NULL,
	"challenges" text,
	"next_steps" text NOT NULL,
	"status" "weekly_update_status" DEFAULT 'DRAFT' NOT NULL,
	"submitted_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "weekly_updates_team_period_idx" ON "weekly_updates" ("team_id","reporting_period_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "faculty_reviews" ADD CONSTRAINT "faculty_reviews_weekly_update_id_weekly_updates_id_fk" FOREIGN KEY ("weekly_update_id") REFERENCES "weekly_updates"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "faculty_reviews" ADD CONSTRAINT "faculty_reviews_faculty_id_faculty_profiles_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "faculty_profiles"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "reporting_periods" ADD CONSTRAINT "reporting_periods_cycle_id_service_learning_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "service_learning_cycles"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_updates" ADD CONSTRAINT "weekly_updates_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_updates" ADD CONSTRAINT "weekly_updates_reporting_period_id_reporting_periods_id_fk" FOREIGN KEY ("reporting_period_id") REFERENCES "reporting_periods"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_updates" ADD CONSTRAINT "weekly_updates_submitted_by_id_student_profiles_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "student_profiles"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
