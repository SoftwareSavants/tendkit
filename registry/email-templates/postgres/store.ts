import { asc, count, desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { EmailTemplateStore } from "../store";
import { emailTemplates } from "./schema";

// Any Drizzle Postgres database: postgres-js, node-postgres, Neon, PGlite, …
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<PgQueryResultHKT, any, any>;

export function createPostgresEmailTemplateStore(db: Db): EmailTemplateStore {
  return {
    async list() {
      return db.select().from(emailTemplates).orderBy(desc(emailTemplates.updatedAt), asc(emailTemplates.id));
    },

    async get(id) {
      const [row] = await db.select().from(emailTemplates).where(eq(emailTemplates.id, id)).limit(1);
      return row ?? null;
    },

    async count() {
      const [row] = await db.select({ total: count() }).from(emailTemplates);
      return row?.total ?? 0;
    },

    async insert(input, by, at) {
      const [row] = await db.insert(emailTemplates).values({ ...input, createdBy: by, updatedBy: by, createdAt: at, updatedAt: at }).returning();
      return row!;
    },

    async update(id, input, by, at) {
      const [row] = await db.update(emailTemplates).set({ ...input, updatedBy: by, updatedAt: at }).where(eq(emailTemplates.id, id)).returning();
      return row ?? null;
    },

    async delete(id) {
      const rows = await db.delete(emailTemplates).where(eq(emailTemplates.id, id)).returning({ id: emailTemplates.id });
      return rows.length > 0;
    },
  };
}
