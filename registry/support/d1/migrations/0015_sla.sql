CREATE TABLE `support_sla` (
	`ticket_id` text PRIMARY KEY NOT NULL,
	`rule` text,
	`clocks` text NOT NULL,
	`due_at` integer,
	`due_target` text,
	`check_at` integer,
	`status` text NOT NULL,
	`message_at` integer NOT NULL,
	`first_reply` text,
	`resolution` text,
	`next_replies_met` integer DEFAULT 0 NOT NULL,
	`next_replies_breached` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `support_tickets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `support_sla_check_idx` ON `support_sla` (`check_at`);--> statement-breakpoint
ALTER TABLE `support_settings` ADD `hours` text;--> statement-breakpoint
ALTER TABLE `support_settings` ADD `sla` text;