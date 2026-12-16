CREATE TABLE `support_agent_tokens` (
	`token` text PRIMARY KEY NOT NULL,
	`ticket_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`purpose` text NOT NULL,
	`message_id` text NOT NULL,
	`suggestion_id` text,
	`last_email_id` text,
	`pending_text` text,
	`pending_since` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`attempted_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `support_tickets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `support_agent_tokens_created_idx` ON `support_agent_tokens` (`created_at`);--> statement-breakpoint
CREATE INDEX `support_agent_tokens_pending_idx` ON `support_agent_tokens` (`pending_since`);