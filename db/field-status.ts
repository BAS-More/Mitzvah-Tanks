import {sql} from 'drizzle-orm';
import {check,index,integer,primaryKey,real,sqliteTable,text,uniqueIndex} from 'drizzle-orm/sqlite-core';
import {accountMembers} from './schema';
import {fieldShifts} from './field-roster';

const shift = () => text('shift_id').notNull().references(()=>fieldShifts.id,{onDelete:'cascade'});
const member = () => text('member_id').notNull().references(()=>accountMembers.id,{onDelete:'cascade'});

export const fieldStatusReceipts=sqliteTable('field_status_receipts',{
  shiftId:shift(),memberId:member(),eventId:text('event_id').notNull()
},t=>[primaryKey({columns:[t.shiftId,t.memberId,t.eventId]})]);

export const fieldTravelPlans=sqliteTable('field_travel_plans',{
  shiftId:shift(),memberId:member(),driveMinutes:integer('drive_minutes').notNull(),leadMinutes:integer('lead_minutes').notNull()
},t=>[primaryKey({columns:[t.shiftId,t.memberId]}),check('field_travel_duration',sql`drive_minutes BETWEEN 0 AND 1440`),
  check('field_travel_lead',sql`lead_minutes BETWEEN 0 AND 720`)]);

export const fieldCheckins=sqliteTable('field_checkins',{
  shiftId:shift(),memberId:member(),status:text('status').notNull(),place:text('place').notNull().default(''),
  eta:text('eta').notNull().default(''),driveMinutes:integer('drive_minutes'),eventId:text('event_id').notNull(),updatedAt:text('updated_at').notNull()
},t=>[primaryKey({columns:[t.shiftId,t.memberId]}),check('field_checkin_status',sql`status IN ('on_the_way','arrived','moving','waiting','late','help')`),
  check('field_checkin_estimate',sql`drive_minutes BETWEEN 0 AND 1440`)]);

export const fieldLocations=sqliteTable('field_locations',{
  shiftId:shift().primaryKey(),memberId:member(),consentId:text('consent_id').notNull(),expiresAt:integer('expires_at').notNull(),
  latitude:real('latitude'),longitude:real('longitude'),accuracy:real('accuracy'),observedAt:integer('observed_at')
},t=>[index('field_location_expiry').on(t.expiresAt),check('field_coordinate_range',sql`(latitude IS NULL AND longitude IS NULL) OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)`)]);

export const fieldReminders=sqliteTable('field_reminders',{
  id:text('id').primaryKey().default(sql`(lower(hex(randomblob(16))))`),shiftId:shift(),
  recipientId:text('recipient_id').notNull().references(()=>accountMembers.id,{onDelete:'cascade'}),kind:text('kind').notNull(),
  sourceId:text('source_id').notNull().default(''),lastEvent:text('last_event').notNull().default(''),detailPlace:text('detail_place').notNull().default(''),
  createdAt:integer('created_at').notNull().default(sql`(unixepoch())`),acknowledgedAt:integer('acknowledged_at'),cancelledAt:integer('cancelled_at')
},t=>[index('field_reminders_recipient').on(t.recipientId,t.cancelledAt,t.acknowledgedAt),
  check('field_reminder_kind',sql`kind IN ('assignment','pickup','removed','handover','help')`),
  uniqueIndex('field_current_reminder').on(t.shiftId,t.recipientId,t.kind,t.sourceId).where(sql`cancelled_at IS NULL`)]);
