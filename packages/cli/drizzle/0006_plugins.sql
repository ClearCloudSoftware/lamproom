CREATE TABLE `plugins` (
	`name` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`commit` text NOT NULL,
	`installed_at` text NOT NULL,
	`latest` text,
	`checked_at` text
);
