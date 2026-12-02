CREATE TABLE field_visitor_invites (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  shift_id TEXT NOT NULL REFERENCES field_shifts(id),
  issuer_id TEXT NOT NULL REFERENCES account_members(id),
  stop TEXT NOT NULL,
  meeting TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
--> statement-breakpoint
CREATE INDEX field_visitor_invites_by_shift ON field_visitor_invites(shift_id, issuer_id, expires_at);
--> statement-breakpoint
CREATE TABLE field_followups (
  invite_id TEXT PRIMARY KEY NOT NULL REFERENCES field_visitor_invites(id),
  owner_id TEXT NOT NULL REFERENCES account_members(id),
  name TEXT NOT NULL,
  channel TEXT NOT NULL CONSTRAINT field_followup_channel CHECK(channel IN ('Phone','WhatsApp','Email')),
  contact TEXT NOT NULL,
  request TEXT NOT NULL,
  note TEXT NOT NULL,
  consent_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'New' CONSTRAINT field_followup_status CHECK(status IN ('New','In progress','Contacted','Closed')),
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE INDEX field_followups_by_owner ON field_followups(owner_id, status);
--> statement-breakpoint
CREATE TABLE field_outreach_activities (
  id TEXT PRIMARY KEY NOT NULL,
  shift_id TEXT NOT NULL REFERENCES field_shifts(id),
  member_id TEXT NOT NULL REFERENCES account_members(id),
  kind TEXT NOT NULL CONSTRAINT field_outreach_kind CHECK(kind IN ('Tefillin','Conversation','Torah learning','Other outreach')),
  quantity INTEGER NOT NULL CONSTRAINT field_outreach_quantity CHECK(quantity BETWEEN 1 AND 9999),
  first_time INTEGER NOT NULL CONSTRAINT field_outreach_first CHECK(first_time BETWEEN 0 AND quantity AND (kind='Tefillin' OR first_time=0)),
  stop TEXT NOT NULL,
  note TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX field_outreach_activities_by_shift ON field_outreach_activities(shift_id, member_id);
