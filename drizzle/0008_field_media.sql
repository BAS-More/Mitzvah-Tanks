CREATE TABLE field_expenses (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES account_members(id),
  shift_id TEXT NOT NULL REFERENCES field_shifts(id), purpose TEXT NOT NULL,
  requested_cents INTEGER NOT NULL CHECK(requested_cents>0),
  actual_cents INTEGER, currency TEXT NOT NULL DEFAULT 'AUD', payee_person TEXT, profile_ref TEXT, receipt_id TEXT REFERENCES field_media(id), last_event TEXT,
  status TEXT NOT NULL CHECK(status IN ('requested','preapproved','submitted','approved','declined','paid')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE INDEX field_expense_shift ON field_expenses(shift_id,owner_id);
--> statement-breakpoint
CREATE TABLE field_media (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('licence','receipt','walkaround','outreach')),
  owner_id TEXT NOT NULL REFERENCES account_members(id), shift_id TEXT REFERENCES field_shifts(id),
  expense_id TEXT REFERENCES field_expenses(id), mime TEXT NOT NULL, bytes INTEGER NOT NULL CHECK(bytes>0),
  sha256 TEXT NOT NULL, captured_at TEXT, created_at TEXT NOT NULL, completed_at TEXT,
  consent TEXT CHECK(consent IN ('team','publication','withdrawn')), consent_note TEXT,
  last_event TEXT, expires_on TEXT, decision TEXT CHECK(decision IN ('approved','declined')),
  CHECK ((kind='licence' AND shift_id IS NULL) OR (kind!='licence' AND shift_id IS NOT NULL)),
  CHECK ((kind='receipt')=(expense_id IS NOT NULL)),
  CHECK ((kind='outreach')=(consent IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX field_media_owner ON field_media(owner_id,kind,created_at);
--> statement-breakpoint
CREATE INDEX field_media_shift ON field_media(shift_id,kind);
--> statement-breakpoint
CREATE TABLE field_media_parts (
  media_id TEXT NOT NULL REFERENCES field_media(id), part INTEGER NOT NULL CHECK(part>=0),
  bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY(media_id,part)
);
--> statement-breakpoint
CREATE TABLE field_document_events (
  id TEXT PRIMARY KEY, media_id TEXT REFERENCES field_media(id), expense_id TEXT REFERENCES field_expenses(id),
  actor_id TEXT NOT NULL REFERENCES account_members(id), action TEXT NOT NULL, fingerprint TEXT NOT NULL, recorded_at TEXT NOT NULL,
  CHECK ((media_id IS NULL)!=(expense_id IS NULL))
);
--> statement-breakpoint
CREATE TABLE field_archive_jobs (
  media_id TEXT PRIMARY KEY REFERENCES field_media(id), requested_by TEXT NOT NULL REFERENCES account_members(id),
  drive TEXT NOT NULL, folder TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
  session TEXT, remote_id TEXT, uploaded_bytes INTEGER NOT NULL DEFAULT 0,
  lease TEXT, lease_until INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0,
  error TEXT, verified_at TEXT, created_at TEXT NOT NULL
);
