CREATE TABLE "support_agent_tokens" (
	"token" text PRIMARY KEY NOT NULL,
	"ticket_id" uuid NOT NULL,
	"agent_id" text NOT NULL,
	"purpose" text NOT NULL,
	"message_id" uuid NOT NULL,
	"suggestion_id" uuid,
	"last_email_id" text,
	"pending_text" text,
	"pending_since" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"attempted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "support_agent_tokens" ADD CONSTRAINT "support_agent_tokens_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_agent_tokens_created_idx" ON "support_agent_tokens" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "support_agent_tokens_pending_idx" ON "support_agent_tokens" USING btree ("pending_since");