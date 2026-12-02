CREATE TABLE field_wa_subscriptions (
  member_id TEXT PRIMARY KEY REFERENCES account_members(id) ON DELETE CASCADE,
  phone TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL CHECK(state IN ('pending','active','off')),
  code_hash TEXT, verify_until INTEGER, consent_at INTEGER, activated_at INTEGER,
  organiser_alerts INTEGER NOT NULL DEFAULT 0 CHECK(organiser_alerts IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX field_wa_active_phone ON field_wa_subscriptions(phone) WHERE state='active';
--> statement-breakpoint
CREATE TABLE field_wa_outbox (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  reminder_id TEXT NOT NULL REFERENCES field_reminders(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES account_members(id) ON DELETE CASCADE,
  subscription_version INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','unknown','accepted','sent','delivered','read','failed','retry','cancelled')),
  body TEXT NOT NULL DEFAULT '', valid_until INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER, lease_id TEXT UNIQUE, provider_id TEXT UNIQUE, updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(reminder_id,subscription_version)
);
--> statement-breakpoint
CREATE INDEX field_wa_pending ON field_wa_outbox(state,next_at);
--> statement-breakpoint
CREATE TABLE field_wa_retry_receipts (
  lease_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES field_wa_outbox(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TRIGGER field_wa_save_retry_receipt AFTER UPDATE OF state ON field_wa_outbox
WHEN NEW.state='retry' AND OLD.state IN ('sending','unknown')
BEGIN
  INSERT INTO field_wa_retry_receipts(lease_id,job_id) VALUES(NEW.lease_id,NEW.id);
END;
--> statement-breakpoint
CREATE TABLE field_wa_incoming (
  message_id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES account_members(id) ON DELETE CASCADE,
  reminder_id TEXT REFERENCES field_reminders(id) ON DELETE SET NULL, body TEXT NOT NULL,
  received_at INTEGER NOT NULL, processed INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TRIGGER field_wa_cancel_pending AFTER UPDATE OF cancelled_at,acknowledged_at ON field_reminders
WHEN NEW.cancelled_at IS NOT NULL OR NEW.acknowledged_at IS NOT NULL
BEGIN
  UPDATE field_wa_outbox SET state='cancelled',body='',updated_at=unixepoch()
    WHERE reminder_id=NEW.id AND state IN ('pending','retry');
END;
--> statement-breakpoint
CREATE TRIGGER field_wa_end_subscription AFTER UPDATE OF state,version ON field_wa_subscriptions
WHEN NEW.state<>'active' OR NEW.version<>OLD.version
BEGIN
  UPDATE field_wa_outbox SET state='cancelled',body='',updated_at=unixepoch()
    WHERE recipient_id=NEW.member_id AND state IN ('pending','retry');
END;
--> statement-breakpoint
CREATE TRIGGER field_wa_membership_revoked AFTER UPDATE OF status ON account_members WHEN NEW.status<>'active'
BEGIN
  UPDATE field_wa_subscriptions SET state='off',phone='',code_hash=NULL,verify_until=NULL,version=version+1 WHERE member_id=NEW.id;
END;
