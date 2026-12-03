-- Phone/email sign-in. All times in the new tables are integer epoch milliseconds.
CREATE TABLE `account_contacts` (
  `member_id` text NOT NULL REFERENCES `account_members`(`id`),
  `kind` text NOT NULL,
  `value` text NOT NULL,
  `verified_at` integer,
  `created_at` integer NOT NULL,
  `link_hash` text,
  `link_expires_at` integer,
  CONSTRAINT `account_contacts_pk` PRIMARY KEY (`kind`,`value`),
  CONSTRAINT `account_contacts_kind` CHECK (kind IN ('phone','email')),
  CONSTRAINT `account_contacts_value` CHECK (length(value) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_contacts_member_kind_idx` ON `account_contacts` (`member_id`,`kind`);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_contacts_link_idx` ON `account_contacts` (`link_hash`);
--> statement-breakpoint
CREATE TABLE `account_challenges` (
  `id` text PRIMARY KEY NOT NULL,
  `purpose` text NOT NULL,
  `contact_kind` text NOT NULL,
  `contact_mac` text NOT NULL,
  `member_id` text REFERENCES `account_members`(`id`),
  `invite_id` text,
  `browser_mac` text NOT NULL,
  `code_mac` text NOT NULL,
  `attempts` integer NOT NULL DEFAULT 0,
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  `used_at` integer,
  `verified_at` integer,
  `deliver` integer NOT NULL DEFAULT 0,
  `session_id` text,
  CONSTRAINT `account_challenges_purpose` CHECK (purpose IN ('signin','invite','check','contact')),
  CONSTRAINT `account_challenges_kind` CHECK (contact_kind IN ('phone','email')),
  CONSTRAINT `account_challenges_attempts` CHECK (attempts >= 0 AND attempts <= 5),
  CONSTRAINT `account_challenges_deliver` CHECK (deliver IN (0,1))
);
--> statement-breakpoint
CREATE INDEX `account_challenges_contact_idx` ON `account_challenges` (`contact_mac`,`expires_at`);
--> statement-breakpoint
CREATE INDEX `account_challenges_expiry_idx` ON `account_challenges` (`expires_at`);
--> statement-breakpoint
CREATE TABLE `account_send_counts` (
  `scope` text NOT NULL,
  `window` text NOT NULL,
  `bucket` integer NOT NULL,
  `count` integer NOT NULL DEFAULT 0,
  `updated_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  CONSTRAINT `account_send_counts_pk` PRIMARY KEY (`scope`,`window`,`bucket`),
  CONSTRAINT `account_send_counts_window` CHECK (window IN ('minute','hour','day')),
  CONSTRAINT `account_send_counts_count` CHECK (count >= 0)
);
--> statement-breakpoint
CREATE INDEX `account_send_counts_expiry_idx` ON `account_send_counts` (`expires_at`);
--> statement-breakpoint
CREATE TABLE `account_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `token_hash` text NOT NULL,
  `member_id` text NOT NULL REFERENCES `account_members`(`id`),
  `created_at` integer NOT NULL,
  `last_used_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  `checked_at` integer,
  `signed_in_kind` text,
  CONSTRAINT `account_sessions_kind` CHECK (signed_in_kind IS NULL OR signed_in_kind IN ('phone','email'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_sessions_token_idx` ON `account_sessions` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `account_sessions_member_idx` ON `account_sessions` (`member_id`);
--> statement-breakpoint
CREATE INDEX `account_sessions_expiry_idx` ON `account_sessions` (`expires_at`);
--> statement-breakpoint
CREATE TABLE `account_code_jobs` (
  `id` text PRIMARY KEY NOT NULL,
  `challenge_id` text NOT NULL REFERENCES `account_challenges`(`id`) ON DELETE CASCADE,
  `sealed_phone` text,
  `sealed_code` text,
  `status` text NOT NULL DEFAULT 'queued',
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  `claimed_at` integer,
  CONSTRAINT `account_code_jobs_status` CHECK (status IN ('queued','claimed','expired')),
  CONSTRAINT `account_code_jobs_erased` CHECK (status = 'queued' OR (sealed_phone IS NULL AND sealed_code IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_code_jobs_challenge_idx` ON `account_code_jobs` (`challenge_id`);
--> statement-breakpoint
CREATE INDEX `account_code_jobs_queue_idx` ON `account_code_jobs` (`status`,`expires_at`);
--> statement-breakpoint
CREATE TABLE `crew_invites_new` (
  `id` text PRIMARY KEY NOT NULL,
  `token_hash` text NOT NULL,
  `email` text,
  `phone` text,
  `name` text NOT NULL DEFAULT '',
  `role` text NOT NULL,
  `position_id` text NOT NULL,
  `status` text NOT NULL DEFAULT 'pending',
  `created_by` text NOT NULL,
  `created_at` text NOT NULL,
  `expires_at` text NOT NULL,
  `accepted_by` text,
  `acceptance_id` text,
  CONSTRAINT `crew_invites_state` CHECK (status IN ('pending','accepted','revoked','expired')),
  CONSTRAINT `crew_invites_email_text` CHECK (email IS NULL OR length(email) > 0),
  CONSTRAINT `crew_invites_phone_text` CHECK (phone IS NULL OR length(phone) > 0),
  CONSTRAINT `crew_invites_contact` CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
--> statement-breakpoint
INSERT INTO `crew_invites_new` (`id`,`token_hash`,`email`,`name`,`role`,`position_id`,`status`,`created_by`,`created_at`,`expires_at`,`accepted_by`,`acceptance_id`)
  SELECT `id`,`token_hash`,`email`,`name`,`role`,`position_id`,`status`,`created_by`,`created_at`,`expires_at`,`accepted_by`,`acceptance_id` FROM `crew_invites`;
--> statement-breakpoint
DROP TABLE `crew_invites`;
--> statement-breakpoint
ALTER TABLE `crew_invites_new` RENAME TO `crew_invites`;
--> statement-breakpoint
CREATE UNIQUE INDEX `crew_invites_token_idx` ON `crew_invites` (`token_hash`);
--> statement-breakpoint
CREATE UNIQUE INDEX `crew_invites_pending_idx` ON `crew_invites` (`email`) WHERE status='pending' AND email IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `crew_invites_pending_phone_idx` ON `crew_invites` (`phone`) WHERE status='pending' AND phone IS NOT NULL;
--> statement-breakpoint
ALTER TABLE `field_wa_heartbeat` ADD COLUMN `codes` integer NOT NULL DEFAULT 0 CONSTRAINT `field_wa_heartbeat_codes` CHECK (codes IN (0,1));
