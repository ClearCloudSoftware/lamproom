CREATE TABLE `flow_versions` (
	`path` text NOT NULL,
	`version` integer NOT NULL,
	`hash` text NOT NULL,
	`text` text NOT NULL,
	`saved_at` text NOT NULL,
	`by` text NOT NULL,
	PRIMARY KEY(`path`, `version`)
);
