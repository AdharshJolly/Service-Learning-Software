DROP INDEX IF EXISTS "team_members_student_id_idx";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "team_members_student_id_unique" ON "team_members" ("student_id");