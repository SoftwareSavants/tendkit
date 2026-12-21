CREATE TABLE `support_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`actor` text NOT NULL,
	`agent_id` text,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`ticket_id` text,
	`data` text DEFAULT '{}' NOT NULL,
	`ip` text,
	`user_agent` text
);
--> statement-breakpoint
CREATE INDEX `support_audit_at_idx` ON `support_audit` (`at`,`id`);--> statement-breakpoint
CREATE INDEX `support_audit_agent_idx` ON `support_audit` (`agent_id`,`at`);--> statement-breakpoint
CREATE INDEX `support_audit_action_idx` ON `support_audit` (`action`,`at`);--> statement-breakpoint
CREATE INDEX `support_audit_target_idx` ON `support_audit` (`target_id`);--> statement-breakpoint
CREATE INDEX `support_audit_ticket_idx` ON `support_audit` (`ticket_id`,`at`);--> statement-breakpoint
ALTER TABLE `support_settings` ADD `audit` text;--> statement-breakpoint
-- The audit log takes inserts only: an update is refused. Rows are deleted only past the retention.
CREATE TRIGGER `support_audit_no_update` BEFORE UPDATE ON `support_audit` BEGIN SELECT RAISE(ABORT, 'support_audit is append-only'); END;
