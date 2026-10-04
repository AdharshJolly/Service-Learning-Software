CREATE TABLE IF NOT EXISTS "project_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"from_status" "project_status",
	"to_status" "project_status" NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"comment" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "updated_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_status_history_project_idx" ON "project_status_history" ("project_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "faculty_assignments_faculty_id_idx" ON "faculty_assignments" ("faculty_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_members_student_id_idx" ON "team_members" ("student_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_status_history" ADD CONSTRAINT "project_status_history_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_status_history" ADD CONSTRAINT "project_status_history_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
