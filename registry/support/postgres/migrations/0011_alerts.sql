ALTER TABLE "support_ticket_insights" ADD COLUMN "alert_message_id" uuid;--> statement-breakpoint
ALTER TABLE "support_ticket_insights" ADD COLUMN "alert_type" text;--> statement-breakpoint
ALTER TABLE "support_ticket_insights" ADD COLUMN "alert_owed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "support_ticket_insights_alert_idx" ON "support_ticket_insights" USING btree ("alert_message_id","alert_owed_at");