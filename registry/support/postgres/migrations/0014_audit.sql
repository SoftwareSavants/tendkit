CREATE TABLE "support_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"agent_id" text,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"ticket_id" uuid,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" text,
	"user_agent" text
);
--> statement-breakpoint
ALTER TABLE "support_settings" ADD COLUMN "audit" jsonb;--> statement-breakpoint
CREATE INDEX "support_audit_at_idx" ON "support_audit" USING btree ("at","id");--> statement-breakpoint
CREATE INDEX "support_audit_agent_idx" ON "support_audit" USING btree ("agent_id","at");--> statement-breakpoint
CREATE INDEX "support_audit_action_idx" ON "support_audit" USING btree ("action","at");--> statement-breakpoint
CREATE INDEX "support_audit_target_idx" ON "support_audit" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "support_audit_ticket_idx" ON "support_audit" USING btree ("ticket_id","at");--> statement-breakpoint
-- The audit log takes inserts only: an update is refused. Rows are deleted only past the retention.
CREATE FUNCTION "support_audit_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'support_audit is append-only'; END $$;--> statement-breakpoint
CREATE TRIGGER "support_audit_no_update" BEFORE UPDATE ON "support_audit" FOR EACH ROW EXECUTE FUNCTION "support_audit_append_only"();
