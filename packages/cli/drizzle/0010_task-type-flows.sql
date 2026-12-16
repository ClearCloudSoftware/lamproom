CREATE TABLE `task_type_flows` (
	`project_id` text NOT NULL,
	`type` text NOT NULL,
	`flow` text NOT NULL,
	PRIMARY KEY(`project_id`, `type`)
);
