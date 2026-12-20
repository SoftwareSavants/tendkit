CREATE TABLE "support_scheduled_replies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"author_id" text NOT NULL,
	"text" text NOT NULL,
	"attachment_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text,
	"cc" jsonb,
	"suggestion_id" uuid,
	"send_at" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'scheduled' NOT NULL,
	"claimed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_scheduled_replies_ticket_author" UNIQUE("ticket_id","author_id")
);
--> statement-breakpoint
ALTER TABLE "support_scheduled_replies" ADD CONSTRAINT "support_scheduled_replies_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_scheduled_replies_due_idx" ON "support_scheduled_replies" USING btree ("state","send_at");