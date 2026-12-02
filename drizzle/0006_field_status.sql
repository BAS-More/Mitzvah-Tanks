CREATE TABLE field_status_receipts (
  shift_id TEXT NOT NULL REFERENCES field_shifts(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES account_members(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL, PRIMARY KEY(shift_id,member_id,event_id)
);
--> statement-breakpoint
CREATE TABLE field_travel_plans (
  shift_id TEXT NOT NULL REFERENCES field_shifts(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES account_members(id) ON DELETE CASCADE,
  drive_minutes INTEGER NOT NULL CHECK(drive_minutes BETWEEN 0 AND 1440),
  lead_minutes INTEGER NOT NULL CHECK(lead_minutes BETWEEN 0 AND 720),
  PRIMARY KEY(shift_id,member_id)
);
--> statement-breakpoint
CREATE TABLE field_checkins (
  shift_id TEXT NOT NULL REFERENCES field_shifts(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES account_members(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('on_the_way','arrived','moving','waiting','late','help')),
  place TEXT NOT NULL DEFAULT '', eta TEXT NOT NULL DEFAULT '', drive_minutes INTEGER CHECK(drive_minutes BETWEEN 0 AND 1440),
  event_id TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(shift_id,member_id)
);
--> statement-breakpoint
CREATE TABLE field_locations (
  shift_id TEXT PRIMARY KEY REFERENCES field_shifts(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES account_members(id) ON DELETE CASCADE,
  consent_id TEXT NOT NULL, expires_at INTEGER NOT NULL,
  latitude REAL, longitude REAL, accuracy REAL, observed_at INTEGER,
  CHECK((latitude IS NULL AND longitude IS NULL) OR
        (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180))
);
--> statement-breakpoint
CREATE INDEX field_location_expiry ON field_locations(expires_at);
--> statement-breakpoint
CREATE TABLE field_reminders (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  shift_id TEXT NOT NULL REFERENCES field_shifts(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES account_members(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('assignment','pickup','removed','handover','help')),
  source_id TEXT NOT NULL DEFAULT '', last_event TEXT NOT NULL DEFAULT '', detail_place TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  acknowledged_at INTEGER, cancelled_at INTEGER
);
--> statement-breakpoint
CREATE INDEX field_reminders_recipient ON field_reminders(recipient_id,cancelled_at,acknowledged_at);
--> statement-breakpoint
CREATE UNIQUE INDEX field_current_reminder ON field_reminders(shift_id,recipient_id,kind,source_id) WHERE cancelled_at IS NULL;
--> statement-breakpoint
CREATE TRIGGER field_driver_added AFTER INSERT ON field_shifts WHEN NEW.driver_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) SELECT NEW.id,NEW.driver_id,'assignment' WHERE NEW.driver_id IS NOT NULL;
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) SELECT NEW.id,NEW.driver_id,'pickup' WHERE NEW.driver_id IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER field_driver_replaced AFTER UPDATE OF driver_id ON field_shifts WHEN OLD.driver_id IS NOT NEW.driver_id
BEGIN
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=OLD.id AND recipient_id=OLD.driver_id AND kind IN ('assignment','pickup','handover') AND cancelled_at IS NULL;
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=OLD.id AND recipient_id=OLD.driver_id AND kind='removed' AND cancelled_at IS NULL;
  INSERT INTO field_reminders(shift_id,recipient_id,kind) SELECT OLD.id,OLD.driver_id,'removed' WHERE OLD.driver_id IS NOT NULL AND EXISTS(SELECT 1 FROM field_shifts WHERE id=OLD.id);
  DELETE FROM field_travel_plans WHERE shift_id=OLD.id AND member_id=OLD.driver_id;
  DELETE FROM field_checkins WHERE shift_id=OLD.id AND member_id=OLD.driver_id;
  DELETE FROM field_locations WHERE shift_id=OLD.id;
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=NEW.id AND recipient_id=NEW.driver_id AND kind='removed' AND cancelled_at IS NULL;
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) SELECT NEW.id,NEW.driver_id,'assignment' WHERE NEW.driver_id IS NOT NULL;
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) SELECT NEW.id,NEW.driver_id,'pickup' WHERE NEW.driver_id IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER field_crew_reminder_added AFTER INSERT ON field_crew WHEN NEW.status IN ('assigned','accepted')
BEGIN
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=NEW.shift_id AND recipient_id=NEW.member_id AND kind='removed' AND cancelled_at IS NULL;
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) SELECT NEW.shift_id,NEW.member_id,'assignment' WHERE NEW.member_id IS NOT NULL;
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) SELECT NEW.shift_id,NEW.member_id,'pickup' WHERE NEW.member_id IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER field_crew_promoted AFTER UPDATE OF status ON field_crew WHEN OLD.status='standby' AND NEW.status IN ('assigned','accepted')
BEGIN
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=NEW.shift_id AND recipient_id=NEW.member_id AND kind='removed' AND cancelled_at IS NULL;
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) SELECT NEW.shift_id,NEW.member_id,'assignment' WHERE NEW.member_id IS NOT NULL;
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) SELECT NEW.shift_id,NEW.member_id,'pickup' WHERE NEW.member_id IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER field_crew_demoted AFTER UPDATE OF status ON field_crew WHEN OLD.status IN ('assigned','accepted') AND NEW.status='standby'
BEGIN
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=OLD.shift_id AND recipient_id=OLD.member_id AND kind IN ('assignment','pickup','handover') AND cancelled_at IS NULL;
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=OLD.shift_id AND recipient_id=OLD.member_id AND kind='removed' AND cancelled_at IS NULL;
  INSERT INTO field_reminders(shift_id,recipient_id,kind) SELECT OLD.shift_id,OLD.member_id,'removed' WHERE OLD.member_id IS NOT NULL AND EXISTS(SELECT 1 FROM field_shifts WHERE id=OLD.shift_id);
  DELETE FROM field_travel_plans WHERE shift_id=OLD.shift_id AND member_id=OLD.member_id;
  DELETE FROM field_checkins WHERE shift_id=OLD.shift_id AND member_id=OLD.member_id;
END;
--> statement-breakpoint
CREATE TRIGGER field_crew_removed AFTER DELETE ON field_crew WHEN OLD.status IN ('assigned','accepted')
BEGIN
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=OLD.shift_id AND recipient_id=OLD.member_id AND kind IN ('assignment','pickup','handover') AND cancelled_at IS NULL;
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=OLD.shift_id AND recipient_id=OLD.member_id AND kind='removed' AND cancelled_at IS NULL;
  INSERT INTO field_reminders(shift_id,recipient_id,kind) SELECT OLD.shift_id,OLD.member_id,'removed' WHERE OLD.member_id IS NOT NULL AND EXISTS(SELECT 1 FROM field_shifts WHERE id=OLD.shift_id);
  DELETE FROM field_travel_plans WHERE shift_id=OLD.shift_id AND member_id=OLD.member_id;
  DELETE FROM field_checkins WHERE shift_id=OLD.shift_id AND member_id=OLD.member_id;
END;
--> statement-breakpoint
CREATE TRIGGER field_moved_shift AFTER UPDATE OF date,start_time,end_time,pickup,return_to,tank_id ON field_shifts WHEN OLD.date<>NEW.date OR OLD.start_time<>NEW.start_time OR OLD.end_time<>NEW.end_time OR OLD.pickup<>NEW.pickup OR OLD.return_to<>NEW.return_to OR OLD.tank_id<>NEW.tank_id
BEGIN
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=NEW.id AND kind IN ('assignment','pickup','handover') AND cancelled_at IS NULL;
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind)
    SELECT NEW.id,a.id,k.kind FROM (SELECT NEW.driver_id AS id WHERE NEW.driver_id IS NOT NULL
    UNION SELECT member_id FROM field_crew WHERE shift_id=NEW.id AND status IN ('accepted','assigned')) a
    CROSS JOIN (SELECT 'assignment' AS kind UNION ALL SELECT 'pickup') k;
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind)
    SELECT shift_id,driver_id,'handover' FROM field_custody WHERE shift_id=NEW.id AND released_at IS NULL;
  DELETE FROM field_locations WHERE shift_id=NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER field_custody_started_notice AFTER INSERT ON field_custody WHEN NEW.received_at IS NOT NULL AND NEW.released_at IS NULL
BEGIN
  INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind) VALUES(NEW.shift_id,NEW.driver_id,'handover');
END;
--> statement-breakpoint
CREATE TRIGGER field_release_ends_sharing AFTER UPDATE OF released_at ON field_custody WHEN NEW.released_at IS NOT NULL
BEGIN
  DELETE FROM field_locations WHERE shift_id=NEW.shift_id;
  UPDATE field_reminders SET acknowledged_at=COALESCE(acknowledged_at,unixepoch()) WHERE shift_id=NEW.shift_id AND recipient_id=NEW.driver_id AND kind='handover' AND cancelled_at IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER field_revocation_stops_sharing AFTER UPDATE OF status,role,position_id ON account_members WHEN NEW.status<>'active' OR NEW.role IS NOT OLD.role OR NEW.position_id IS NOT OLD.position_id
BEGIN
  DELETE FROM field_locations WHERE member_id=OLD.id;
END;
--> statement-breakpoint
INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind)
SELECT a.shift_id,a.member_id,k.kind FROM (
  SELECT id AS shift_id,driver_id AS member_id FROM field_shifts WHERE driver_id IS NOT NULL
  UNION SELECT shift_id,member_id FROM field_crew WHERE status IN ('assigned','accepted')
) a CROSS JOIN (SELECT 'assignment' AS kind UNION ALL SELECT 'pickup') k;
--> statement-breakpoint
INSERT OR IGNORE INTO field_reminders(shift_id,recipient_id,kind)
SELECT shift_id,driver_id,'handover' FROM field_custody WHERE received_at IS NOT NULL AND released_at IS NULL;
--> statement-breakpoint
CREATE TRIGGER field_travel_add AFTER INSERT ON field_travel_plans
BEGIN
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=NEW.shift_id AND recipient_id=NEW.member_id AND kind='pickup' AND cancelled_at IS NULL;
  INSERT INTO field_reminders(shift_id,recipient_id,kind) VALUES(NEW.shift_id,NEW.member_id,'pickup');
END;
--> statement-breakpoint
CREATE TRIGGER field_travel_change AFTER UPDATE OF drive_minutes,lead_minutes ON field_travel_plans WHEN OLD.drive_minutes<>NEW.drive_minutes OR OLD.lead_minutes<>NEW.lead_minutes
BEGIN
  UPDATE field_reminders SET cancelled_at=unixepoch() WHERE shift_id=NEW.shift_id AND recipient_id=NEW.member_id AND kind='pickup' AND cancelled_at IS NULL;
  INSERT INTO field_reminders(shift_id,recipient_id,kind) VALUES(NEW.shift_id,NEW.member_id,'pickup');
END;
