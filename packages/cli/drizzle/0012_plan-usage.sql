CREATE TABLE `plan_usage` (
	`agent` text NOT NULL,
	`window` text NOT NULL,
	`used_pct` real,
	`resets_at` text,
	`label` text,
	`source` text NOT NULL,
	`seen_at` text NOT NULL,
	PRIMARY KEY(`agent`, `window`)
);
