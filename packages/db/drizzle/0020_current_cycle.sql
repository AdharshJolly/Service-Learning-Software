UPDATE "service_learning_cycles" SET "status" = 'COMPLETED' WHERE "status" = 'ACTIVE' AND "id" <> (SELECT "id" FROM "service_learning_cycles" WHERE "status" = 'ACTIVE' ORDER BY "start_date" DESC, "created_at" DESC LIMIT 1);--> statement-breakpoint
CREATE TYPE "public"."edit_access_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."domain_event_type" ADD VALUE 'EDIT_ACCESS_REQUESTED';--> statement-breakpoint
ALTER TYPE "public"."domain_event_type" ADD VALUE 'EDIT_ACCESS_APPROVED';--> statement-breakpoint
ALTER TYPE "public"."domain_event_type" ADD VALUE 'EDIT_ACCESS_REJECTED';--> statement-breakpoint
CREATE TABLE "edit_access_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"cycle_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"status" "edit_access_status" DEFAULT 'PENDING' NOT NULL,
	"duration_minutes" integer,
	"expires_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "edit_access_requests" ADD CONSTRAINT "edit_access_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edit_access_requests" ADD CONSTRAINT "edit_access_requests_cycle_id_service_learning_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."service_learning_cycles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edit_access_requests" ADD CONSTRAINT "edit_access_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "edit_access_requests_one_pending_unique" ON "edit_access_requests" USING btree ("user_id") WHERE status = 'PENDING';--> statement-breakpoint
CREATE INDEX "edit_access_requests_user_idx" ON "edit_access_requests" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "edit_access_requests_status_idx" ON "edit_access_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "service_learning_cycles_one_active_unique" ON "service_learning_cycles" USING btree ("status") WHERE status = 'ACTIVE';