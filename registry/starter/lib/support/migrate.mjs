/**
 * Creates and updates the support tables: `node lib/support/migrate.mjs`
 *
 * Runs each SQL file in lib/support/postgres in order, once, on DATABASE_URL (read from the
 * environment, else .env.local, else .env). Each file runs in a transaction and is recorded in
 * support_migrations, so running it again applies only the new files: run it after taking an
 * update that adds one.
 *
 * Use drizzle-kit for your own tables already? Generate migrations from the support schema there
 * instead: https://tendkit.softwaresavants.dev/docs/installation#drizzle-kit
 */

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import postgres from "postgres";

for (const file of [".env.local", ".env"]) {
  // Values already in the environment win.
  if (existsSync(file)) process.loadEnvFile(file);
}

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error("Set DATABASE_URL in .env.local, or in the environment.");
  process.exit(1);
}

const folder = new URL("./postgres/", import.meta.url);
const files = (await readdir(folder)).filter((name) => /^\d{4}_\w+\.sql$/.test(name)).sort();
const sql = postgres(url, { max: 1, onnotice: () => {} });

try {
  // One migration run at a time, even when two deploys start together.
  await sql`select pg_advisory_lock(hashtext('support_migrations'))`;
  await sql`create table if not exists support_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const applied = new Set((await sql`select name from support_migrations`).map((row) => row.name));
  const pending = files.filter((name) => !applied.has(name));
  for (const name of pending) {
    const text = await readFile(new URL(name, folder), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into support_migrations (name) values (${name})`;
    });
    console.log(`Applied ${name}`);
  }
  console.log(pending.length ? `Support tables are up to date (${pending.length} applied).` : "Support tables are up to date.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await sql.end();
}
