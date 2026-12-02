import {sql} from "drizzle-orm";
import {check,index,integer,sqliteTable,text,unique} from "drizzle-orm/sqlite-core";
import type {AnySQLiteColumn} from "drizzle-orm/sqlite-core";
import {accountMembers} from "./schema";
import {fieldShifts,fieldTanks} from "./field-roster";
import {fieldMedia} from "./field-media";

export const fieldPartners = sqliteTable("field_partners",{
  id:text("id").primaryKey().notNull(),
  tankId:text("tank_id").notNull().references(()=>fieldTanks.id),
  type:text("type").notNull(),
  name:text("name").notNull(),
  contact:text("contact").notNull().default(""),
  createdBy:text("created_by").notNull().references(()=>accountMembers.id)
},t=>[
  index("field_partners_tank").on(t.tankId,t.type),
  check("field_partner_type",sql`type IN ('hire_agency','supplier','sponsor')`)
]);

export const fieldHireBookings = sqliteTable("field_hire_bookings",{
  id:text("id").primaryKey().notNull(),
  tankId:text("tank_id").notNull().references(()=>fieldTanks.id),
  partnerId:text("partner_id").notNull().references(()=>fieldPartners.id),
  startDate:text("start_date").notNull(),
  endDate:text("end_date").notNull()
},t=>[
  index("field_hire_window").on(t.tankId,t.startDate,t.endDate),
  check("field_hire_booking_dates",sql`start_date<=end_date`)
]);

export const fieldHireReviews = sqliteTable("field_hire_reviews",{
  id:text("id").primaryKey().notNull(),
  partnerId:text("partner_id").notNull().references(()=>fieldPartners.id),
  driverId:text("driver_id").notNull().references(()=>accountMembers.id),
  reviewerId:text("reviewer_id").notNull().references(()=>accountMembers.id),
  licenceId:text("licence_id").notNull().references(()=>fieldMedia.id),
  evidence:text("evidence").notNull(),
  validFrom:text("valid_from").notNull(),
  validUntil:text("valid_until").notNull(),
  reviewedAt:text("reviewed_at").notNull()
},t=>[
  index("field_hire_driver").on(t.partnerId,t.driverId,t.validUntil),
  check("field_hire_review_dates",sql`valid_from<=valid_until`)
]);

export const fieldStockItems = sqliteTable("field_stock_items",{
  id:text("id").primaryKey().notNull(),
  tankId:text("tank_id").notNull().references(()=>fieldTanks.id),
  name:text("name").notNull(),
  unit:text("unit").notNull(),
  qty:integer("qty").notNull(),
  version:integer("version").notNull().default(1)
},t=>[
  unique().on(t.tankId,t.name,t.unit),
  check("field_nonnegative_qty",sql`qty>=0`)
]);

export const fieldStockEvents = sqliteTable("field_stock_events",{
  id:text("id").primaryKey().notNull(),
  shiftId:text("shift_id").notNull().references(()=>fieldShifts.id),
  itemId:text("item_id").notNull().references(()=>fieldStockItems.id),
  actorId:text("actor_id").notNull().references(()=>accountMembers.id),
  type:text("type").notNull(),
  beforeQty:integer("before_qty").notNull(),
  afterQty:integer("after_qty").notNull(),
  targetTank:text("target_tank").references(()=>fieldTanks.id),
  reviewOf:text("review_of").unique().references(():AnySQLiteColumn=>fieldStockEvents.id),
  note:text("note").notNull().default(""),
  recordedAt:text("recorded_at").notNull()
},t=>[
  index("field_stock_audit").on(t.itemId,t.recordedAt),
  check("field_stock_event_type",sql`type IN ('initial','count','transfer','review')`),
  check("field_stock_before_qty",sql`before_qty>=0`),
  check("field_stock_after_qty",sql`after_qty>=0`)
]);
