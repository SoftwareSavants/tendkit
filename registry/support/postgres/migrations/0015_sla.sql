CREATE TABLE "support_sla" (
	"ticket_id" uuid PRIMARY KEY NOT NULL,
	"rule" text,
	"clocks" jsonb NOT NULL,
	"due_at" timestamp with time zone,
	"due_target" text,
	"check_at" timestamp with time zone,
	"status" text NOT NULL,
	"message_at" timestamp with time zone NOT NULL,
	"first_reply" text,
	"resolution" text,
	"next_replies_met" integer DEFAULT 0 NOT NULL,
	"next_replies_breached" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "support_settings" ADD COLUMN "hours" jsonb;--> statement-breakpoint
ALTER TABLE "support_settings" ADD COLUMN "sla" jsonb;--> statement-breakpoint
ALTER TABLE "support_sla" ADD CONSTRAINT "support_sla_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_sla_check_idx" ON "support_sla" USING btree ("check_at");