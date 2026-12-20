CREATE TABLE "support_follow_ups" (
	"ticket_id" uuid PRIMARY KEY NOT NULL,
	"base_at" timestamp with time zone NOT NULL,
	"step" integer DEFAULT 0 NOT NULL,
	"last_sent_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"next_at" timestamp with time zone,
	"off" boolean DEFAULT false NOT NULL,
	"changed_by" text,
	"stopped" text,
	"state" text DEFAULT 'idle' NOT NULL,
	"claimed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "support_settings" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"follow_ups" jsonb,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "support_follow_ups" ADD CONSTRAINT "support_follow_ups_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_follow_ups_next_idx" ON "support_follow_ups" USING btree ("next_at");