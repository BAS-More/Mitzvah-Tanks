import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { accountMembers } from './schema';
import { fieldShifts } from './field-roster';

export const fieldVisitorInvites = sqliteTable('field_visitor_invites', {
  id: text('id').primaryKey().notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  shiftId: text('shift_id').notNull().references(() => fieldShifts.id),
  issuerId: text('issuer_id').notNull().references(() => accountMembers.id),
  stop: text('stop').notNull(), meeting: text('meeting').notNull(),
  createdAt: text('created_at').notNull(), expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at')
}, t => [index('field_visitor_invites_by_shift').on(t.shiftId,t.issuerId,t.expiresAt)]);

export const fieldFollowups = sqliteTable('field_followups', {
  inviteId: text('invite_id').primaryKey().notNull().references(() => fieldVisitorInvites.id),
  ownerId: text('owner_id').notNull().references(() => accountMembers.id),
  name: text('name').notNull(), channel: text('channel').notNull(), contact: text('contact').notNull(),
  request: text('request').notNull(), note: text('note').notNull(), consentAt: text('consent_at').notNull(),
  status: text('status').notNull().default('New'), version: integer('version').notNull().default(1)
}, t => [
  index('field_followups_by_owner').on(t.ownerId,t.status),
  check('field_followup_channel',sql`channel IN ('Phone','WhatsApp','Email')`),
  check('field_followup_status',sql`status IN ('New','In progress','Contacted','Closed')`)
]);

export const fieldOutreachActivities = sqliteTable('field_outreach_activities', {
  id: text('id').primaryKey().notNull(), shiftId: text('shift_id').notNull().references(() => fieldShifts.id),
  memberId: text('member_id').notNull().references(() => accountMembers.id),
  kind: text('kind').notNull(), quantity: integer('quantity').notNull(), firstTime: integer('first_time').notNull(),
  stop: text('stop').notNull(), note: text('note').notNull(), recordedAt: text('recorded_at').notNull()
}, t => [
  index('field_outreach_activities_by_shift').on(t.shiftId,t.memberId),
  check('field_outreach_kind',sql`kind IN ('Tefillin','Conversation','Torah learning','Other outreach')`),
  check('field_outreach_quantity',sql`quantity BETWEEN 1 AND 9999`),
  check('field_outreach_first',sql`first_time BETWEEN 0 AND quantity AND (kind='Tefillin' OR first_time=0)`)
]);
