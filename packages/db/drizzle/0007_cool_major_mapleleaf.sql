DO $$ BEGIN
 CREATE TYPE "evidence_type" AS ENUM('PHOTO', 'DOCUMENT');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 CREATE TYPE "location_source" AS ENUM('DEVICE', 'MANUAL');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_id" uuid NOT NULL,
	"uploaded_by_id" uuid NOT NULL,
	"type" "evidence_type" NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"mime_type" varchar(100) NOT NULL,
	"size_bytes" integer NOT NULL,
	"content_sha256" varchar(64) NOT NULL,
	"storage_key" varchar(255) NOT NULL,
	"caption" varchar(1000),
	"captured_at" timestamp,
	"latitude" double precision,
	"longitude" double precision,
	"location_source" "location_source",
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp,
	"deleted_by_user_id" uuid
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "field_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"created_by_id" uuid NOT NULL,
	"visited_at" timestamp NOT NULL,
	"title" varchar(255) NOT NULL,
	"purpose" text NOT NULL,
	"outcome" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "communities" ADD COLUMN "updated_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evidence_visit_idx" ON "evidence" ("visit_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "evidence_storage_key_unique" ON "evidence" ("storage_key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "evidence_visit_content_unique" ON "evidence" ("visit_id","content_sha256") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "field_visits_project_idx" ON "field_visits" ("project_id","visited_at");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "evidence" ADD CONSTRAINT "evidence_visit_id_field_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "field_visits"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "evidence" ADD CONSTRAINT "evidence_uploaded_by_id_student_profiles_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "student_profiles"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "evidence" ADD CONSTRAINT "evidence_deleted_by_user_id_users_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "field_visits" ADD CONSTRAINT "field_visits_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "field_visits" ADD CONSTRAINT "field_visits_created_by_id_student_profiles_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "student_profiles"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;

--> statement-breakpoint
-- Hand-written: drizzle-kit 0.20 does not emit CHECK constraints or index predicates (kept in schema.ts for documentation).
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_coordinates_valid" CHECK (("latitude" IS NULL AND "longitude" IS NULL AND "location_source" IS NULL) OR ("latitude" IS NOT NULL AND "longitude" IS NOT NULL AND "location_source" IS NOT NULL AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180));--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_size_valid" CHECK ("size_bytes" > 0);
