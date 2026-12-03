import {sql} from 'drizzle-orm';
import {check,index,integer,sqliteTable,text,unique,uniqueIndex} from 'drizzle-orm/sqlite-core';
import {accountMembers} from './schema';
import {fieldReminders} from './field-status';

export const fieldWaSubscriptions=sqliteTable('field_wa_subscriptions',{
  memberId:text('member_id').primaryKey().references(()=>accountMembers.id,{onDelete:'cascade'}),phone:text('phone').notNull().default(''),
  state:text('state').notNull(),codeHash:text('code_hash'),verifyUntil:integer('verify_until'),consentAt:integer('consent_at'),
  activatedAt:integer('activated_at'),organiserAlerts:integer('organiser_alerts').notNull().default(0),version:integer('version').notNull().default(1)
},t=>[uniqueIndex('field_wa_active_phone').on(t.phone).where(sql`state='active'`),
  check('field_wa_subscription_state',sql`state IN ('pending','active','off')`),check('field_wa_help_opt_in',sql`organiser_alerts IN (0,1)`)]);

export const fieldWaOutbox=sqliteTable('field_wa_outbox',{
  id:text('id').primaryKey().default(sql`(lower(hex(randomblob(16))))`),reminderId:text('reminder_id').notNull().references(()=>fieldReminders.id,{onDelete:'cascade'}),
  recipientId:text('recipient_id').notNull().references(()=>accountMembers.id,{onDelete:'cascade'}),subscriptionVersion:integer('subscription_version').notNull(),
  state:text('state').notNull().default('pending'),body:text('body').notNull().default(''),validUntil:integer('valid_until').notNull(),
  attempts:integer('attempts').notNull().default(0),nextAt:integer('next_at').notNull().default(0),
  startedAt:integer('started_at'),leaseId:text('lease_id').unique(),providerId:text('provider_id').unique(),updatedAt:integer('updated_at').notNull().default(sql`(unixepoch())`)
},t=>[unique().on(t.reminderId,t.subscriptionVersion),index('field_wa_pending').on(t.state,t.nextAt),
  check('field_wa_delivery_state',sql`state IN ('pending','sending','unknown','accepted','sent','delivered','read','failed','retry','cancelled')`)]);

export const fieldWaRetryReceipts=sqliteTable('field_wa_retry_receipts',{
  leaseId:text('lease_id').primaryKey(),
  jobId:text('job_id').notNull().references(()=>fieldWaOutbox.id,{onDelete:'cascade'})
});

export const fieldWaIncoming=sqliteTable('field_wa_incoming',{
  messageId:text('message_id').primaryKey(),memberId:text('member_id').notNull().references(()=>accountMembers.id,{onDelete:'cascade'}),
  reminderId:text('reminder_id').references(()=>fieldReminders.id,{onDelete:'set null'}),body:text('body').notNull(),
  receivedAt:integer('received_at').notNull(),processed:integer('processed').notNull().default(0)
});

export const fieldWaHeartbeat=sqliteTable('field_wa_heartbeat',{
  singleton:integer('singleton').primaryKey(),state:text('state').notNull(),engine:text('engine'),seenAt:integer('seen_at').notNull(),codes:integer('codes').notNull().default(0),goodAt:integer('good_at')
},t=>[check('field_wa_heartbeat_codes',sql`codes IN (0,1)`),check('field_wa_singleton',sql`singleton=1`),
  check('field_wa_heartbeat_state',sql`state IN ('paired','unpaired','unavailable')`),
  check('field_wa_heartbeat_engine',sql`engine IS NULL OR engine='GOWS'`),
  check('field_wa_verified_pair',sql`state<>'paired' OR (engine IS NOT NULL AND engine='GOWS')`)]);
