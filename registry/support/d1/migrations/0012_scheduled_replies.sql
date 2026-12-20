CREATE TABLE `support_scheduled_replies` (
	`id` text PRIMARY KEY NOT NULL,
	`ticket_id` text NOT NULL,
	`author_id` text NOT NULL,
	`text` text NOT NULL,
	`attachment_ids` text DEFAULT '[]' NOT NULL,
	`status` text,
	`cc` text,
	`suggestion_id` text,
	`send_at` integer NOT NULL,
	`state` text DEFAULT 'scheduled' NOT NULL,
	`claimed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `support_tickets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `support_scheduled_replies_due_idx` ON `support_scheduled_replies` (`state`,`send_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `support_scheduled_replies_ticket_author` ON `support_scheduled_replies` (`ticket_id`,`author_id`);