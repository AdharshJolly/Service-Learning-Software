DO $$ BEGIN
 CREATE TYPE "report_format" AS ENUM('PDF', 'PPTX');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "report_type" AS ENUM('TEAM', 'FACULTY');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "report_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL,
	"format" "report_format" NOT NULL,
	"mime_type" varchar(100) NOT NULL,
	"size_bytes" integer NOT NULL,
	"content_sha256" varchar(64) NOT NULL,
	"storage_key" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_type" "report_type" NOT NULL,
	"team_id" uuid,
	"faculty_id" uuid,
	"generated_by_user_id" uuid NOT NULL,
	"generated_at" timestamp with time zone NOT NULL,
	"data_cutoff" timestamp with time zone NOT NULL,
	"schema_version" integer NOT NULL,
	"renderer_version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"snapshot_sha256" varchar(64) NOT NULL,
	"idempotency_key" varchar(128),
	"request_fingerprint" varchar(64) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "report_artifacts_report_format_unique" ON "report_artifacts" ("report_id","format");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "report_artifacts_storage_key_unique" ON "report_artifacts" ("storage_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reports_team_idx" ON "reports" ("team_id","generated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reports_faculty_idx" ON "reports" ("faculty_id","generated_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reports_user_idempotency_key_unique" ON "reports" ("generated_by_user_id","idempotency_key") WHERE "idempotency_key" IS NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "report_artifacts" ADD CONSTRAINT "report_artifacts_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "reports"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "reports" ADD CONSTRAINT "reports_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "reports" ADD CONSTRAINT "reports_faculty_id_faculty_profiles_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "faculty_profiles"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "reports" ADD CONSTRAINT "reports_generated_by_user_id_users_id_fk" FOREIGN KEY ("generated_by_user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

--> statement-breakpoint
-- Hand-written (as in 0007): drizzle-kit 0.20 does not emit CHECK constraints or index predicates.
ALTER TABLE "reports" ADD CONSTRAINT "reports_scope_valid" CHECK (("report_type" = 'TEAM' AND "team_id" IS NOT NULL AND "faculty_id" IS NULL) OR ("report_type" = 'FACULTY' AND "team_id" IS NULL));--> statement-breakpoint
ALTER TABLE "report_artifacts" ADD CONSTRAINT "report_artifacts_size_valid" CHECK ("size_bytes" > 0);--> statement-breakpoint
-- Reports are immutable snapshots (ADR 19): the database refuses UPDATE and DELETE on both tables, so no code path
-- (present or future) can rewrite history. TRUNCATE is not row-level and is how test databases are reset.
CREATE OR REPLACE FUNCTION "reports_forbid_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Rows in % are immutable', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "reports_immutable" BEFORE UPDATE OR DELETE ON "reports" FOR EACH ROW EXECUTE FUNCTION "reports_forbid_mutation"();--> statement-breakpoint
CREATE TRIGGER "report_artifacts_immutable" BEFORE UPDATE OR DELETE ON "report_artifacts" FOR EACH ROW EXECUTE FUNCTION "reports_forbid_mutation"();
