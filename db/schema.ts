import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const demoWorkspace = sqliteTable("demo_workspace", {
  id: integer("id").primaryKey(),
  version: integer("version").notNull(),
  payload: text("payload").notNull()
});


export const accountPositions = sqliteTable("account_positions", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  nameKey: text("name_key").notNull(),
  baseRole: text("base_role").notNull(),
  builtin: integer("builtin").notNull().default(0),
  version: integer("version").notNull().default(1),
  tank: text("tank").notNull().default(""),
  grantsJson: text("grants_json")
}, table => [
  uniqueIndex("account_positions_name_idx").on(table.nameKey),
  check("account_positions_base", sql`(base_role IN ('organiser','driver','bochur') AND id!='admin') OR (base_role='admin' AND id='admin' AND builtin=1)`)
]);

export const accountMembers = sqliteTable("account_members", {
  id: text("id").primaryKey(),
  subject: text("subject").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  status: text("status").notNull(),
  role: text("role"),
  version: integer("version").notNull().default(1),
  positionId: text("position_id").references(() => accountPositions.id),
  profileName: text("profile_name"),
  ownerBootstrap: integer("owner_bootstrap").notNull().default(0)
}, table => [
  uniqueIndex("account_members_subject_idx").on(table.subject),
  check("account_members_status_role", sql`(status = 'active' AND role IS NOT NULL AND role IN ('admin','organiser','driver','bochur')) OR (status IN ('pending','revoked') AND role IS NULL)`)
]);

export const crewInvites = sqliteTable("crew_invites", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  email: text("email"),
  phone: text("phone"),
  name: text("name").notNull().default(""),
  role: text("role").notNull(),
  positionId: text("position_id").notNull(),
  status: text("status").notNull().default("pending"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
  acceptedBy: text("accepted_by"),
  acceptanceId: text("acceptance_id")
}, table => [
  uniqueIndex("crew_invites_token_idx").on(table.tokenHash),
  uniqueIndex("crew_invites_pending_idx").on(table.email).where(sql`status='pending' AND email IS NOT NULL`),
  uniqueIndex("crew_invites_pending_phone_idx").on(table.phone).where(sql`status='pending' AND phone IS NOT NULL`),
  check("crew_invites_email_text", sql`email IS NULL OR length(email) > 0`),
  check("crew_invites_phone_text", sql`phone IS NULL OR length(phone) > 0`),
  check("crew_invites_contact", sql`email IS NOT NULL OR phone IS NOT NULL`),
  check("crew_invites_state", sql`status IN ('pending','accepted','revoked','expired')`)
]);

export const accountContacts = sqliteTable("account_contacts", {
  memberId: text("member_id").notNull().references(() => accountMembers.id),
  kind: text("kind").notNull(),
  value: text("value").notNull(),
  verifiedAt: integer("verified_at"),
  createdAt: integer("created_at").notNull(),
  linkHash: text("link_hash"),
  linkExpiresAt: integer("link_expires_at")
}, table => [
  primaryKey({name: "account_contacts_pk", columns: [table.kind, table.value]}),
  uniqueIndex("account_contacts_member_kind_idx").on(table.memberId, table.kind),
  uniqueIndex("account_contacts_link_idx").on(table.linkHash),
  check("account_contacts_kind", sql`kind IN ('phone','email')`),
  check("account_contacts_value", sql`length(value) > 0`)
]);

export const accountChallenges = sqliteTable("account_challenges", {
  id: text("id").primaryKey(),
  purpose: text("purpose").notNull(),
  contactKind: text("contact_kind").notNull(),
  contactMac: text("contact_mac").notNull(),
  memberId: text("member_id").references(() => accountMembers.id),
  inviteId: text("invite_id"),
  browserMac: text("browser_mac").notNull(),
  codeMac: text("code_mac").notNull(),
  attempts: integer("attempts").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
  verifiedAt: integer("verified_at"),
  deliver: integer("deliver").notNull().default(0),
  sessionId: text("session_id")
}, table => [
  index("account_challenges_contact_idx").on(table.contactMac, table.expiresAt),
  index("account_challenges_expiry_idx").on(table.expiresAt),
  check("account_challenges_purpose", sql`purpose IN ('signin','invite','check','contact','recovery','recovery_new')`),
  check("account_challenges_kind", sql`contact_kind IN ('phone','email')`),
  check("account_challenges_attempts", sql`attempts >= 0 AND attempts <= 5`),
  check("account_challenges_deliver", sql`deliver IN (0,1)`)
]);

export const accountSendCounts = sqliteTable("account_send_counts", {
  scope: text("scope").notNull(),
  window: text("window").notNull(),
  bucket: integer("bucket").notNull(),
  count: integer("count").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
  expiresAt: integer("expires_at").notNull()
}, table => [
  primaryKey({name: "account_send_counts_pk", columns: [table.scope, table.window, table.bucket]}),
  index("account_send_counts_expiry_idx").on(table.expiresAt),
  check("account_send_counts_window", sql`window IN ('minute','hour','day')`),
  check("account_send_counts_count", sql`count >= 0`)
]);

export const accountSessions = sqliteTable("account_sessions", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  memberId: text("member_id").notNull().references(() => accountMembers.id),
  createdAt: integer("created_at").notNull(),
  lastUsedAt: integer("last_used_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  checkedAt: integer("checked_at"),
  checkedFallback: integer("checked_fallback").notNull().default(0),
  signedInKind: text("signed_in_kind"),
  recoveryAt: integer("recovery_at"),
  recoveryKind: text("recovery_kind")
}, table => [
  uniqueIndex("account_sessions_token_idx").on(table.tokenHash),
  index("account_sessions_member_idx").on(table.memberId),
  index("account_sessions_expiry_idx").on(table.expiresAt),
  check("account_sessions_fallback", sql`checked_fallback IN (0,1)`),
  check("account_sessions_kind", sql`signed_in_kind IS NULL OR signed_in_kind IN ('phone','email')`),
  check("account_sessions_recovery", sql`recovery_kind IS NULL OR recovery_kind IN ('phone','email')`)
]);

export const accountCodeJobs = sqliteTable("account_code_jobs", {
  id: text("id").primaryKey(),
  challengeId: text("challenge_id").notNull().references(() => accountChallenges.id, { onDelete: "cascade" }),
  sealedPhone: text("sealed_phone"),
  sealedCode: text("sealed_code"),
  status: text("status").notNull().default("queued"),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  claimedAt: integer("claimed_at")
}, table => [
  uniqueIndex("account_code_jobs_challenge_idx").on(table.challengeId),
  index("account_code_jobs_queue_idx").on(table.status, table.expiresAt),
  check("account_code_jobs_status", sql`status IN ('queued','claimed','expired')`),
  check("account_code_jobs_erased", sql`status = 'queued' OR (sealed_phone IS NULL AND sealed_code IS NULL)`)
]);

// Its cancellation triggers are only in 0012; Drizzle cannot declare triggers.
export const accountRecoveries = sqliteTable("account_recoveries", {
  id: text("id").primaryKey(),
  memberId: text("member_id").notNull().references(() => accountMembers.id),
  kind: text("kind").notNull(),
  lostValue: text("lost_value").notNull(),
  lostVerifiedAt: integer("lost_verified_at").notNull(),
  lostMac: text("lost_mac").notNull(),
  remainingValue: text("remaining_value").notNull(),
  remainingVerifiedAt: integer("remaining_verified_at").notNull(),
  newValue: text("new_value").notNull(),
  state: text("state").notNull(),
  createdAt: integer("created_at").notNull(),
  openedAt: integer("opened_at"),
  completedAt: integer("completed_at"),
  receipt: text("receipt"),
  noticeTo: text("notice_to").notNull().default("[]"),
  noticeName: text("notice_name").notNull().default(""),
  noticeSingle: integer("notice_single").notNull().default(0),
  noticeAccepted: integer("notice_accepted").notNull().default(0),
  noticeRefused: integer("notice_refused").notNull().default(0),
  noticeTriedAt: integer("notice_tried_at"),
  noticeSentAt: integer("notice_sent_at")
}, table => [
  uniqueIndex("account_recoveries_open_idx").on(table.memberId).where(sql`state IN ('pending','open')`),
  index("account_recoveries_lost_idx").on(table.lostMac),
  check("account_recoveries_kind", sql`kind IN ('phone','email')`),
  check("account_recoveries_state", sql`state IN ('pending','open','cancelled','completed')`),
  check("account_recoveries_opened", sql`state <> 'open' OR opened_at IS NOT NULL`)
]);

export * from "./field-roster";
export * from "./field-custody";
export * from "./field-status";
export * from "./field-whatsapp";
export * from "./field-media";
export * from "./field-outreach";
export * from "./field-fleet";
