CREATE TABLE field_partners (
  id TEXT PRIMARY KEY NOT NULL, tank_id TEXT NOT NULL REFERENCES field_tanks(id),
  type TEXT NOT NULL CHECK(type IN ('hire_agency','supplier','sponsor')), name TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL REFERENCES account_members(id)
);
--> statement-breakpoint
CREATE INDEX field_partners_tank ON field_partners(tank_id,type);
--> statement-breakpoint
CREATE TABLE field_hire_bookings (
  id TEXT PRIMARY KEY NOT NULL, tank_id TEXT NOT NULL REFERENCES field_tanks(id),
  partner_id TEXT NOT NULL REFERENCES field_partners(id), start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  CHECK(start_date<=end_date)
);
--> statement-breakpoint
CREATE INDEX field_hire_window ON field_hire_bookings(tank_id,start_date,end_date);
--> statement-breakpoint
CREATE TABLE field_hire_reviews (
  id TEXT PRIMARY KEY NOT NULL, partner_id TEXT NOT NULL REFERENCES field_partners(id),
  driver_id TEXT NOT NULL REFERENCES account_members(id), reviewer_id TEXT NOT NULL REFERENCES account_members(id),
  licence_id TEXT NOT NULL REFERENCES field_media(id), evidence TEXT NOT NULL,
  valid_from TEXT NOT NULL, valid_until TEXT NOT NULL, reviewed_at TEXT NOT NULL, CHECK(valid_from<=valid_until)
);
--> statement-breakpoint
CREATE INDEX field_hire_driver ON field_hire_reviews(partner_id,driver_id,valid_until);
--> statement-breakpoint
CREATE TABLE field_stock_items (
  id TEXT PRIMARY KEY NOT NULL,tank_id TEXT NOT NULL REFERENCES field_tanks(id),
  name TEXT NOT NULL COLLATE NOCASE,unit TEXT NOT NULL COLLATE NOCASE,qty INTEGER NOT NULL CHECK(qty>=0),version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(tank_id,name,unit)
);
--> statement-breakpoint
CREATE TABLE field_stock_events (
  id TEXT PRIMARY KEY NOT NULL, shift_id TEXT NOT NULL REFERENCES field_shifts(id),
  item_id TEXT NOT NULL REFERENCES field_stock_items(id), actor_id TEXT NOT NULL REFERENCES account_members(id),
  type TEXT NOT NULL CHECK(type IN ('initial','count','transfer','review')),
  before_qty INTEGER NOT NULL CHECK(before_qty>=0),after_qty INTEGER NOT NULL CHECK(after_qty>=0),
  target_tank TEXT REFERENCES field_tanks(id), review_of TEXT UNIQUE REFERENCES field_stock_events(id),
  note TEXT NOT NULL DEFAULT '', recorded_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX field_stock_audit ON field_stock_events(item_id,recorded_at);
