CREATE TABLE `account_positions` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `name_key` text NOT NULL,
  `base_role` text NOT NULL,
  `builtin` integer NOT NULL DEFAULT 0,
  `version` integer NOT NULL DEFAULT 1,
  `tank` text NOT NULL DEFAULT '',
  `grants_json` text,
  CONSTRAINT `account_positions_base` CHECK ((base_role IN ('organiser','driver','bochur') AND id!='admin') OR (base_role='admin' AND id='admin' AND builtin=1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_positions_name_idx` ON `account_positions` (`name_key`);
--> statement-breakpoint
ALTER TABLE `account_members` ADD `position_id` text REFERENCES `account_positions`(`id`);
--> statement-breakpoint
ALTER TABLE `account_members` ADD `profile_name` text;
