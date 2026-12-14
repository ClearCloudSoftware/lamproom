CREATE TABLE `project_notices` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`file` text NOT NULL,
	`location` text NOT NULL,
	`tasks` integer NOT NULL,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `notices_by_project` ON `project_notices` (`project_id`);--> statement-breakpoint
CREATE TABLE `task_sources` (
	`project_id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`jql` text,
	`sync` text,
	`every_min` integer,
	`last_sync_at` text,
	`set_at` text NOT NULL
);
