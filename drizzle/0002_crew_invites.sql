CREATE TABLE `crew_invites` (
  `id` text PRIMARY KEY NOT NULL,
  `token_hash` text NOT NULL,
  `email` text NOT NULL,
  `name` text NOT NULL DEFAULT '',
  `role` text NOT NULL,
  `position_id` text NOT NULL,
  `status` text NOT NULL DEFAULT 'pending',
  `created_by` text NOT NULL,
  `created_at` text NOT NULL,
  `expires_at` text NOT NULL,
  `accepted_by` text,
  `acceptance_id` text,
  CONSTRAINT `crew_invites_state` CHECK (status IN ('pending','accepted','revoked','expired'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crew_invites_token_idx` ON `crew_invites` (`token_hash`);
--> statement-breakpoint
CREATE UNIQUE INDEX `crew_invites_pending_idx` ON `crew_invites` (`email`) WHERE status='pending';
