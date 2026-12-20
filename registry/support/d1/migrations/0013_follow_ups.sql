CREATE TABLE `support_follow_ups` (
	`ticket_id` text PRIMARY KEY NOT NULL,
	`base_at` integer NOT NULL,
	`step` integer DEFAULT 0 NOT NULL,
	`last_sent_at` integer,
	`due_at` integer,
	`next_at` integer,
	`off` integer DEFAULT false NOT NULL,
	`changed_by` text,
	`stopped` text,
	`state` text DEFAULT 'idle' NOT NULL,
	`claimed_at` integer,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `support_tickets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `support_follow_ups_next_idx` ON `support_follow_ups` (`next_at`);--> statement-breakpoint
CREATE TABLE `support_settings` (
	`id` text PRIMARY KEY DEFAULT 'default' NOT NULL,
	`follow_ups` text,
	`updated_by` text,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
