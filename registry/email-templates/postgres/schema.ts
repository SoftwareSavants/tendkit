import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { EmailBlock, EmailStyle } from "../blocks";

/** Email templates. `created_by` and `updated_by` are your own user ids, as text. */
export const emailTemplates = pgTable("email_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  subject: text("subject").notNull(),
  preview: text("preview").notNull().default(""),
  lang: text("lang").notNull(),
  style: text("style").$type<EmailStyle>().notNull(),
  blocks: jsonb("blocks").$type<EmailBlock[]>().notNull(),
  createdBy: text("created_by"),
  updatedBy: text("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
