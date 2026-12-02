CREATE TABLE `account_members` (
  `id` text PRIMARY KEY NOT NULL,
  `subject` text NOT NULL,
  `name` text NOT NULL,
  `email` text NOT NULL,
  `status` text NOT NULL,
  `role` text,
  `version` integer NOT NULL DEFAULT 1,
  `owner_bootstrap` integer NOT NULL DEFAULT 0,
  CONSTRAINT `account_members_status_role` CHECK ((status = 'active' AND role IS NOT NULL AND role IN ('admin','organiser','driver','bochur')) OR (status IN ('pending','revoked') AND role IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_members_subject_idx` ON `account_members` (`subject`);
