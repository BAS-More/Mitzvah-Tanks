import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import { accountMembers } from './schema';
import { fieldTanks, fieldShifts } from './field-roster';
import { fieldMedia } from './field-media';

export const fieldCustody = sqliteTable('field_custody', {
  sequence: integer('sequence').primaryKey({ autoIncrement: true }),
  shiftId: text('shift_id').notNull().unique().references(() => fieldShifts.id),
  tankId: text('tank_id').notNull().references(() => fieldTanks.id),
  driverId: text('driver_id').notNull().references(() => accountMembers.id),
  driverName: text('driver_name').notNull(),
  receivedAt: text('received_at').notNull(),
  releasedAt: text('released_at'),
  mode: text('mode').notNull(),
  priorShiftId: text('prior_shift_id').references((): AnySQLiteColumn => fieldCustody.shiftId),
  priorReportId: text('prior_report_id'),
  stockSnapshot: text('stock_snapshot').notNull(),
  returnRecipient: text('return_recipient'),
  returnMode: text('return_mode'),
  returnOdometer: integer('return_odometer'),
  returnFuel: text('return_fuel'),
  returnCondition: text('return_condition'),
  returnMediaId: text('return_media_id').references(() => fieldMedia.id),
  returnMediaSha256: text('return_media_sha256'),
  returnCapturedAt: text('return_captured_at'),
  returnUploadedAt: text('return_uploaded_at'),
  inspectionShiftId: text('inspection_shift_id').notNull().references(() => fieldShifts.id),
  inspectionDriverName: text('inspection_driver_name').notNull(),
  inspectionRecordedAt: text('inspection_recorded_at').notNull(),
  mediaCapturedAt: text('media_captured_at'),
  mediaUploadedAt: text('media_uploaded_at').notNull(),
  conditionNote: text('condition_note').notNull(),
  odometer: integer('odometer').notNull(),
  fuel: text('fuel').notNull(),
  mediaId: text('media_id').notNull().references(() => fieldMedia.id),
  mediaSha256: text('media_sha256').notNull(),
  disputeNote: text('dispute_note').notNull().default('')
}, t => [
  check('field_custody_stock',sql`json_valid(stock_snapshot)`),
  check('field_custody_return_mode',sql`return_mode IN ('inspect','accept')`),
  check('field_custody_return',sql`(return_recipient IS NULL AND return_mode IS NULL AND return_odometer IS NULL AND return_media_id IS NULL) OR (released_at IS NOT NULL AND return_mode IS NOT NULL AND return_odometer>=odometer AND return_fuel IS NOT NULL AND return_condition IS NOT NULL AND return_media_id IS NOT NULL AND return_media_sha256 IS NOT NULL AND return_uploaded_at IS NOT NULL)`),
  check('field_custody_interval',sql`released_at IS NULL OR released_at>=received_at`),
  check('field_custody_mode',sql`mode IN ('inspect','accept')`),
  check('field_custody_odometer',sql`odometer>=0`),
  check('field_custody_inspection',sql`(mode='inspect' AND inspection_shift_id=shift_id) OR (mode='accept' AND prior_shift_id IS NOT NULL AND inspection_shift_id<>shift_id)`),
  uniqueIndex('field_custody_one_holder').on(t.tankId).where(sql`released_at IS NULL`),
  index('field_custody_tank_timeline').on(t.tankId,t.receivedAt,t.sequence)
]);

export const fieldCustodyEvents = sqliteTable('field_custody_events', {
  sequence: integer('sequence').primaryKey({ autoIncrement: true }),
  id: text('id').notNull().unique(),
  shiftId: text('shift_id').notNull().references(() => fieldCustody.shiftId),
  kind: text('kind').notNull(),
  parentId: text('parent_id').references((): AnySQLiteColumn => fieldCustodyEvents.id),
  actorId: text('actor_id').notNull().references(() => accountMembers.id),
  actorName: text('actor_name').notNull(),
  recordedAt: text('recorded_at').notNull(),
  note: text('note').notNull(),
  outcome: text('outcome'),
  evidenceId: text('evidence_id').notNull().references(() => fieldMedia.id),
  evidenceSha256: text('evidence_sha256').notNull()
}, t => [
  check('field_custody_event_kind',sql`kind IN ('dispute','decision','hold','lift_hold')`),
  check('field_custody_event_parent',sql`(kind IN ('decision','lift_hold'))=(parent_id IS NOT NULL)`),
  check('field_custody_event_outcome',sql`(kind='decision')=(outcome IS NOT NULL)`),
  index('field_custody_case_history').on(t.shiftId,t.sequence),
  uniqueIndex('field_custody_one_response').on(t.parentId).where(sql`parent_id IS NOT NULL`)
]);
