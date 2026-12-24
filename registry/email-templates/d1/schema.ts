import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { EmailBlock, EmailStyle } from "../blocks";

const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;

/** Email templates. `created_by` and `updated_by` are your own user ids, as text. */
export const emailTemplates = sqliteTable("email_templates", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  subject: text("subject").notNull(),
  preview: text("preview").notNull().default(""),
  lang: text("lang").notNull(),
  style: text("style").$type<EmailStyle>().notNull(),
  blocks: text("blocks", { mode: "json" }).$type<EmailBlock[]>().notNull(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(now),
});
