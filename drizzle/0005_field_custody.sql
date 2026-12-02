CREATE TABLE field_custody (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_id TEXT NOT NULL UNIQUE REFERENCES field_shifts(id),
  tank_id TEXT NOT NULL REFERENCES field_tanks(id),
  driver_id TEXT NOT NULL REFERENCES account_members(id),
  driver_name TEXT NOT NULL,
  received_at TEXT NOT NULL,
  released_at TEXT CHECK(released_at IS NULL OR released_at>=received_at),
  mode TEXT NOT NULL CHECK(mode IN ('inspect','accept')),
  prior_shift_id TEXT REFERENCES field_custody(shift_id),
  prior_report_id TEXT,
  stock_snapshot TEXT NOT NULL CHECK(json_valid(stock_snapshot)),
  return_recipient TEXT,
  return_mode TEXT CHECK(return_mode IN ('inspect','accept')),
  return_odometer INTEGER,
  return_fuel TEXT,
  return_condition TEXT,
  return_media_id TEXT REFERENCES field_media(id),
  return_media_sha256 TEXT,
  return_captured_at TEXT,
  return_uploaded_at TEXT,
  inspection_shift_id TEXT NOT NULL REFERENCES field_shifts(id),
  inspection_driver_name TEXT NOT NULL,
  inspection_recorded_at TEXT NOT NULL,
  media_captured_at TEXT,
  media_uploaded_at TEXT NOT NULL,
  condition_note TEXT NOT NULL,
  odometer INTEGER NOT NULL CHECK(odometer>=0),
  fuel TEXT NOT NULL,
  media_id TEXT NOT NULL REFERENCES field_media(id),
  media_sha256 TEXT NOT NULL,
  dispute_note TEXT NOT NULL DEFAULT '',
  CHECK((return_recipient IS NULL AND return_mode IS NULL AND return_odometer IS NULL AND return_media_id IS NULL) OR (released_at IS NOT NULL AND return_mode IS NOT NULL AND return_odometer>=odometer AND return_fuel IS NOT NULL AND return_condition IS NOT NULL AND return_media_id IS NOT NULL AND return_media_sha256 IS NOT NULL AND return_uploaded_at IS NOT NULL)),
  CHECK((mode='inspect' AND inspection_shift_id=shift_id) OR
        (mode='accept' AND prior_shift_id IS NOT NULL AND inspection_shift_id<>shift_id))
);
--> statement-breakpoint
CREATE UNIQUE INDEX field_custody_one_holder ON field_custody(tank_id) WHERE released_at IS NULL;
--> statement-breakpoint
CREATE INDEX field_custody_tank_timeline ON field_custody(tank_id,received_at,sequence);
--> statement-breakpoint
CREATE TRIGGER field_custody_preserve_receipt BEFORE UPDATE OF sequence,shift_id,tank_id,driver_id,driver_name,received_at,
 mode,prior_shift_id,prior_report_id,stock_snapshot,inspection_shift_id,inspection_driver_name,inspection_recorded_at,media_captured_at,media_uploaded_at,condition_note,odometer,fuel,media_id,media_sha256,dispute_note ON field_custody
 BEGIN SELECT RAISE(ABORT,'field_custody_locked'); END;
--> statement-breakpoint
CREATE TRIGGER field_custody_preserve_release BEFORE UPDATE OF released_at ON field_custody
 WHEN OLD.released_at IS NOT NULL OR NEW.released_at IS NULL
 BEGIN SELECT RAISE(ABORT,'field_custody_locked'); END;
--> statement-breakpoint
CREATE TRIGGER field_custody_preserve_history BEFORE DELETE ON field_custody
 BEGIN SELECT RAISE(ABORT,'field_custody_locked'); END;
--> statement-breakpoint
CREATE TRIGGER field_custody_preserve_assignment BEFORE UPDATE OF tank_id,driver_id,driver_status,date,start_time,end_time ON field_shifts
 WHEN EXISTS(SELECT 1 FROM field_custody WHERE shift_id=OLD.id) AND
   (NEW.tank_id IS NOT OLD.tank_id OR NEW.driver_id IS NOT OLD.driver_id OR NEW.driver_status IS NOT OLD.driver_status OR
    NEW.date IS NOT OLD.date OR NEW.start_time IS NOT OLD.start_time OR NEW.end_time IS NOT OLD.end_time)
 BEGIN SELECT RAISE(ABORT,'field_custody_locked'); END;
--> statement-breakpoint
CREATE TABLE field_custody_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  shift_id TEXT NOT NULL REFERENCES field_custody(shift_id),
  kind TEXT NOT NULL CHECK(kind IN ('dispute','decision','hold','lift_hold')),
  parent_id TEXT REFERENCES field_custody_events(id),
  actor_id TEXT NOT NULL REFERENCES account_members(id),
  actor_name TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  note TEXT NOT NULL,
  outcome TEXT,
  evidence_id TEXT NOT NULL REFERENCES field_media(id),
  evidence_sha256 TEXT NOT NULL,
  CHECK((kind IN ('decision','lift_hold'))=(parent_id IS NOT NULL)),
  CHECK((kind='decision')=(outcome IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX field_custody_case_history ON field_custody_events(shift_id,sequence);
--> statement-breakpoint
CREATE UNIQUE INDEX field_custody_one_response ON field_custody_events(parent_id) WHERE parent_id IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER field_custody_immutable_event BEFORE UPDATE ON field_custody_events
 BEGIN SELECT RAISE(ABORT,'field_custody_locked'); END;
--> statement-breakpoint
CREATE TRIGGER field_custody_keep_event BEFORE DELETE ON field_custody_events
 BEGIN SELECT RAISE(ABORT,'field_custody_locked'); END;
--> statement-breakpoint
CREATE TRIGGER field_custody_receipt_dispute AFTER INSERT ON field_custody WHEN NEW.dispute_note<>''
 BEGIN INSERT INTO field_custody_events(id,shift_id,kind,actor_id,actor_name,recorded_at,note,evidence_id,evidence_sha256)
 VALUES('receipt-'||NEW.shift_id,NEW.shift_id,'dispute',NEW.driver_id,NEW.driver_name,NEW.received_at,NEW.dispute_note,NEW.media_id,NEW.media_sha256); END;
--> statement-breakpoint
CREATE TRIGGER field_custody_preserve_return BEFORE UPDATE OF return_recipient,return_mode,return_odometer,return_fuel,return_condition,return_media_id,return_media_sha256,return_captured_at,return_uploaded_at ON field_custody
 WHEN OLD.released_at IS NOT NULL OR NEW.released_at IS NULL
 BEGIN SELECT RAISE(ABORT,'field_custody_locked'); END;
--> statement-breakpoint
CREATE TRIGGER field_custody_onboard_stock AFTER INSERT ON field_custody
 BEGIN
 INSERT INTO field_stock_events(id,shift_id,item_id,actor_id,type,before_qty,after_qty,note,recorded_at)
 SELECT 'receipt-'||lower(hex(randomblob(16))),NEW.shift_id,json_extract(j.value,'$.id'),NEW.driver_id,'count',
        json_extract(j.value,'$.expected'),json_extract(j.value,'$.counted'),'Key receipt stocktake',NEW.received_at FROM json_each(NEW.stock_snapshot) j;
 UPDATE field_stock_items SET qty=(SELECT json_extract(j.value,'$.counted') FROM json_each(NEW.stock_snapshot) j WHERE json_extract(j.value,'$.id')=field_stock_items.id),version=version+1
 WHERE tank_id=NEW.tank_id AND id IN(SELECT json_extract(value,'$.id') FROM json_each(NEW.stock_snapshot));
 END;
