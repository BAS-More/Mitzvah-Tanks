import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { accountMembers } from "./schema";

export const fieldTanks = sqliteTable("field_tanks", {
  id: text("id").primaryKey().notNull(),
  name: text("name").notNull(),
  seats: integer("seats").notNull(),
  capacity: integer("capacity").notNull(),
  organiserId: text("organiser_id").notNull().references(() => accountMembers.id)
}, () => [
  check("field_tank_name", sql`length(trim(name)) BETWEEN 1 AND 100`),
  check("field_tank_seats", sql`seats BETWEEN 1 AND 100`),
  check("field_tank_capacity", sql`capacity BETWEEN 1 AND 999`)
]);

export const fieldShifts = sqliteTable("field_shifts", {
  id: text("id").primaryKey().notNull(),
  tankId: text("tank_id").notNull().references(() => fieldTanks.id),
  driverId: text("driver_id").references(() => accountMembers.id),
  driverStatus: text("driver_status").notNull().default("open"),
  coverNeeded: integer("cover_needed").notNull().default(0),
  date: text("date").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  pickup: text("pickup").notNull(),
  destination: text("destination").notNull(),
  returnTo: text("return_to").notNull(),
  version: integer("version").notNull().default(1)
}, t => [
  index("field_shift_tank_date").on(t.tankId,t.date),
  index("field_shift_driver_date").on(t.driverId,t.date),
  check("field_shift_version", sql`version>0`),
  check("field_shift_time", sql`start_time<end_time`),
  check("field_shift_driver", sql`(driver_status='open' AND driver_id IS NULL) OR (driver_status IN ('assigned','accepted') AND driver_id IS NOT NULL)`)
]);

export const fieldCrew = sqliteTable("field_crew", {
  shiftId: text("shift_id").notNull().references(() => fieldShifts.id),
  memberId: text("member_id").notNull().references(() => accountMembers.id),
  travel: text("travel").notNull(),
  status: text("status").notNull()
}, t => [
  primaryKey({columns:[t.shiftId,t.memberId]}),
  index("field_crew_member").on(t.memberId,t.shiftId),
  check("field_crew_travel", sql`travel IN ('ride','meet')`),
  check("field_crew_status", sql`status IN ('assigned','accepted','standby')`)
]);

export const fieldRosterRequests = sqliteTable("field_roster_requests", {
  actorId: text("actor_id").notNull().references(() => accountMembers.id),
  requestId: text("request_id").notNull(),
  payload: text("payload").notNull(),
  resultId: text("result_id").notNull(),
  guard: integer("guard").notNull()
}, t => [
  primaryKey({columns:[t.actorId,t.requestId]}),
  check("field_request_guard", sql`guard=1`)
]);

export const fieldDriverOffers = sqliteTable("field_driver_offers", {
  shiftId: text("shift_id").notNull().references(() => fieldShifts.id),
  driverId: text("driver_id").notNull().references(() => accountMembers.id),
  status: text("status").notNull()
}, t => [
  primaryKey({columns:[t.shiftId,t.driverId]}),
  index("field_driver_offers_inbox").on(t.driverId,t.status),
  check("field_offer_state", sql`status IN ('standby','offered','declined','accepted','closed')`)
]);
