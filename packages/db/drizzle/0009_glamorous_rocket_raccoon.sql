DO $$ BEGIN
 CREATE TYPE "domain_event_type" AS ENUM('PROJECT_SUBMITTED', 'PROJECT_APPROVED', 'PROJECT_REJECTED', 'PROJECT_STARTED', 'WEEKLY_UPDATE_SUBMITTED', 'WEEKLY_UPDATE_REVIEWED', 'WEEKLY_UPDATE_REVISION_REQUESTED', 'WEEKLY_UPDATE_RESUBMITTED', 'FIELD_VISIT_RECORDED', 'EVIDENCE_UPLOADED', 'EVIDENCE_DELETED', 'COMMUNITY_ADDED', 'COMMUNITY_UPDATED');
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "domain_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" "domain_event_type" NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"actor_display_name" varchar(255) NOT NULL,
	"team_id" uuid NOT NULL,
	"entity_type" varchar(40) NOT NULL,
	"entity_id" uuid NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"type" "domain_event_type" NOT NULL,
	"title" varchar(255) NOT NULL,
	"body" text NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"actor_display_name" varchar(255) NOT NULL,
	"entity_type" varchar(40) NOT NULL,
	"entity_id" uuid NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	"source_event_id" uuid NOT NULL,
	"dedupe_key" varchar(255) NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "domain_events_team_idx" ON "domain_events" ("team_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_recipient_dedupe_unique" ON "notifications" ("recipient_user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_recipient_chrono_idx" ON "notifications" ("recipient_user_id","created_at","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_recipient_unread_idx" ON "notifications" ("recipient_user_id") WHERE "read_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_source_event_idx" ON "notifications" ("source_event_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "notifications" ADD CONSTRAINT "notifications_source_event_id_domain_events_id_fk" FOREIGN KEY ("source_event_id") REFERENCES "domain_events"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- Hand-written (as in 0007/0008): drizzle-kit 0.20 does not emit index predicates or triggers.
-- Domain events are immutable (ADR 25): the database refuses UPDATE and DELETE. TRUNCATE is how test databases are reset.
CREATE OR REPLACE FUNCTION "domain_events_forbid_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Rows in % are immutable', TG_TABLE_NAME USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "domain_events_immutable" BEFORE UPDATE OR DELETE ON "domain_events" FOR EACH ROW EXECUTE FUNCTION "domain_events_forbid_mutation"();--> statement-breakpoint
-- A notification is immutable except for being read: read_at may move from NULL to a timestamp, once. Nothing else changes, nothing is deleted.
CREATE OR REPLACE FUNCTION "notifications_guard_update"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Rows in notifications cannot be deleted' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF (NEW.id, NEW.recipient_user_id, NEW.type, NEW.title, NEW.body, NEW.actor_user_id, NEW.actor_display_name, NEW.entity_type, NEW.entity_id, NEW.metadata, NEW.created_at, NEW.source_event_id, NEW.dedupe_key)
     IS DISTINCT FROM
     (OLD.id, OLD.recipient_user_id, OLD.type, OLD.title, OLD.body, OLD.actor_user_id, OLD.actor_display_name, OLD.entity_type, OLD.entity_id, OLD.metadata, OLD.created_at, OLD.source_event_id, OLD.dedupe_key) THEN
    RAISE EXCEPTION 'Only read_at of a notification can change' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at THEN
    RAISE EXCEPTION 'A notification cannot be marked unread or re-read' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "notifications_guard" BEFORE UPDATE OR DELETE ON "notifications" FOR EACH ROW EXECUTE FUNCTION "notifications_guard_update"();
