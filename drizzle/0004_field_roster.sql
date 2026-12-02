CREATE TABLE field_tanks (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100),
  seats INTEGER NOT NULL CHECK(seats BETWEEN 1 AND 100),
  capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 999),
  organiser_id TEXT NOT NULL REFERENCES account_members(id)
);
--> statement-breakpoint
CREATE TABLE field_shifts (
  id TEXT PRIMARY KEY NOT NULL,
  tank_id TEXT NOT NULL REFERENCES field_tanks(id),
  driver_id TEXT REFERENCES account_members(id),
  driver_status TEXT NOT NULL DEFAULT 'open',
  cover_needed INTEGER NOT NULL DEFAULT 0 CHECK(cover_needed IN (0,1)),
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  pickup TEXT NOT NULL,
  destination TEXT NOT NULL,
  return_to TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  CHECK(start_time<end_time),
  CHECK((driver_status='open' AND driver_id IS NULL) OR (driver_status IN ('assigned','accepted') AND driver_id IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX field_shift_tank_date ON field_shifts(tank_id,date);
--> statement-breakpoint
CREATE INDEX field_shift_driver_date ON field_shifts(driver_id,date);
--> statement-breakpoint
CREATE TABLE field_crew (
  shift_id TEXT NOT NULL REFERENCES field_shifts(id),
  member_id TEXT NOT NULL REFERENCES account_members(id),
  travel TEXT NOT NULL CHECK(travel IN ('ride','meet')),
  status TEXT NOT NULL CHECK(status IN ('assigned','accepted','standby')),
  PRIMARY KEY(shift_id,member_id)
);
--> statement-breakpoint
CREATE INDEX field_crew_member ON field_crew(member_id,shift_id);
--> statement-breakpoint
CREATE TABLE field_roster_requests (
  actor_id TEXT NOT NULL REFERENCES account_members(id),
  request_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  result_id TEXT NOT NULL,
  guard INTEGER NOT NULL CHECK(guard=1),
  PRIMARY KEY(actor_id,request_id)
);

--> statement-breakpoint
CREATE TABLE field_driver_offers (
  shift_id TEXT NOT NULL REFERENCES field_shifts(id),
  driver_id TEXT NOT NULL REFERENCES account_members(id),
  status TEXT NOT NULL CHECK(status IN ('standby','offered','declined','accepted','closed')),
  PRIMARY KEY(shift_id,driver_id)
);
--> statement-breakpoint
CREATE INDEX field_driver_offers_inbox ON field_driver_offers(driver_id,status);
