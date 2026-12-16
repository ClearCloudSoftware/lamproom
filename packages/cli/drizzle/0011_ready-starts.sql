CREATE TABLE `ready_starts` (
	`project_id` text PRIMARY KEY NOT NULL,
	`auto` integer NOT NULL,
	`cap` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `tasks` ADD `held` text;