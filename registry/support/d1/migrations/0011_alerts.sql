ALTER TABLE `support_ticket_insights` ADD `alert_message_id` text;--> statement-breakpoint
ALTER TABLE `support_ticket_insights` ADD `alert_type` text;--> statement-breakpoint
ALTER TABLE `support_ticket_insights` ADD `alert_owed_at` integer;--> statement-breakpoint
CREATE INDEX `support_ticket_insights_alert_idx` ON `support_ticket_insights` (`alert_message_id`,`alert_owed_at`);