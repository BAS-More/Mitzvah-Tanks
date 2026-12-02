import { sql } from "drizzle-orm";
import { check, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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
  email: text("email").notNull(),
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
  uniqueIndex("crew_invites_pending_idx").on(table.email).where(sql`status='pending'`),
  check("crew_invites_state", sql`status IN ('pending','accepted','revoked','expired')`)
]);

export * from "./field-roster";
export * from "./field-custody";
export * from "./field-status";
export * from "./field-whatsapp";
export * from "./field-media";
export * from "./field-outreach";
export * from "./field-fleet";
