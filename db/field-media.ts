import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { accountMembers } from "./schema";
import { fieldShifts } from "./field-roster";

export const fieldExpenses = sqliteTable("field_expenses", {
  id: text("id").primaryKey(), ownerId: text("owner_id").notNull().references(() => accountMembers.id),
  shiftId: text("shift_id").notNull().references(() => fieldShifts.id), purpose: text("purpose").notNull(),
  requestedCents: integer("requested_cents").notNull(), actualCents: integer("actual_cents"),
  currency: text("currency").notNull().default("AUD"), payeePerson: text("payee_person"), profileRef: text("profile_ref"),
  receiptId: text("receipt_id").references((): AnySQLiteColumn => fieldMedia.id),
  lastEvent: text("last_event"), status: text("status").notNull(), version: integer("version").notNull().default(1),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull()
}, t => [
  index("field_expense_shift").on(t.shiftId,t.ownerId),
  check("field_expense_positive",sql`requested_cents>0`),
  check("field_expense_status",sql`status IN ('requested','preapproved','submitted','approved','declined','paid')`)
]);

export const fieldMedia = sqliteTable("field_media", {
  id: text("id").primaryKey(), kind: text("kind").notNull(), ownerId: text("owner_id").notNull().references(() => accountMembers.id),
  shiftId: text("shift_id").references(() => fieldShifts.id), expenseId: text("expense_id").references((): AnySQLiteColumn => fieldExpenses.id),
  mime: text("mime").notNull(), bytes: integer("bytes").notNull(), sha256: text("sha256").notNull(),
  capturedAt: text("captured_at"), createdAt: text("created_at").notNull(), completedAt: text("completed_at"),
  consent: text("consent"), consentNote: text("consent_note"), lastEvent: text("last_event"), expiresOn: text("expires_on"), decision: text("decision")
}, t => [
  index("field_media_owner").on(t.ownerId,t.kind,t.createdAt), index("field_media_shift").on(t.shiftId,t.kind),
  check("field_media_kind",sql`kind IN ('licence','receipt','walkaround','outreach')`), check("field_media_bytes",sql`bytes>0`),
  check("field_media_consent",sql`consent IN ('team','publication','withdrawn')`),
  check("field_media_decision",sql`decision IN ('approved','declined')`),
  check("field_media_shift_scope",sql`(kind='licence')=(shift_id IS NULL)`),
  check("field_media_expense_scope",sql`(kind='receipt')=(expense_id IS NOT NULL)`),
  check("field_media_consent_scope",sql`(kind='outreach')=(consent IS NOT NULL)`)
]);

export const fieldMediaParts=sqliteTable("field_media_parts",{
  mediaId:text("media_id").notNull().references(()=>fieldMedia.id),part:integer("part").notNull(),
  bytes:integer("bytes").notNull(),sha256:text("sha256").notNull()
},t=>[primaryKey({columns:[t.mediaId,t.part]}),check("field_media_part_positive",sql`part>=0`)]);

export const fieldDocumentEvents=sqliteTable("field_document_events",{
  id:text("id").primaryKey(),mediaId:text("media_id").references(()=>fieldMedia.id),expenseId:text("expense_id").references(()=>fieldExpenses.id),
  actorId:text("actor_id").notNull().references(()=>accountMembers.id),action:text("action").notNull(),
  fingerprint:text("fingerprint").notNull(),recordedAt:text("recorded_at").notNull()
},()=>[check("field_document_event_target",sql`(media_id IS NULL)!=(expense_id IS NULL)`)]);

export const fieldArchiveJobs=sqliteTable("field_archive_jobs",{
  mediaId:text("media_id").primaryKey().references(()=>fieldMedia.id),requestedBy:text("requested_by").notNull().references(()=>accountMembers.id),
  drive:text("drive").notNull(),folder:text("folder").notNull(),state:text("state").notNull().default("pending"),session:text("session"),
  remoteId:text("remote_id"),uploadedBytes:integer("uploaded_bytes").notNull().default(0),lease:text("lease"),
  leaseUntil:integer("lease_until").notNull().default(0),nextAttempt:integer("next_attempt").notNull().default(0),
  error:text("error"),verifiedAt:text("verified_at"),createdAt:text("created_at").notNull()
});
