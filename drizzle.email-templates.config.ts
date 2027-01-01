import { defineConfig } from "drizzle-kit";

// Generates the reference migration for the email templates (Postgres).
export default defineConfig({
  dialect: "postgresql",
  schema: "./registry/email-templates/postgres/schema.ts",
  out: "./registry/email-templates/postgres/migrations",
});
