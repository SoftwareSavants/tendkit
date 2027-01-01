import { defineConfig } from "drizzle-kit";

// Generates the reference migration for the email templates (SQLite / D1).
export default defineConfig({
  dialect: "sqlite",
  schema: "./registry/email-templates/d1/schema.ts",
  out: "./registry/email-templates/d1/migrations",
});
