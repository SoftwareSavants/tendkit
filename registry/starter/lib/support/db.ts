/**
 * The Postgres database the support tables live in, over DATABASE_URL.
 *
 * Already have a Drizzle client for Postgres? Return it instead: `export const db = () => yourDb;`
 * Any Drizzle Postgres driver works (postgres.js, node-postgres, Neon, PGlite).
 */

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

type Database = ReturnType<typeof drizzle>;

// Kept on globalThis so reloads in development reuse one pool instead of opening another.
const cache = globalThis as typeof globalThis & { supportDb?: Database };

export function db(): Database {
  if (cache.supportDb) return cache.supportDb;
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("Set DATABASE_URL in your environment (.env.local in development).");
  // Behind a transaction pooler (Supabase on port 6543, PgBouncer), add `prepare: false`.
  return (cache.supportDb = drizzle(postgres(url, { max: 10 })));
}
