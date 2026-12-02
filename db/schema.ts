import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const demoWorkspace = sqliteTable("demo_workspace", {
  id: integer("id").primaryKey(),
  version: integer("version").notNull(),
  payload: text("payload").notNull()
});
