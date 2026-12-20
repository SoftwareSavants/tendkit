import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The starter imports its own files as an app would, by the @/ alias.
  resolve: {
    alias: [{ find: /^@\/lib\/support\/(auth|directory|db|outbox)$/, replacement: fileURLToPath(new URL("./registry/starter/lib/support/$1.ts", import.meta.url)) }],
  },
  // CI runners have two cores: more workers starve each other and the runner is shut down.
  test: { include: ["tests/**/*.test.ts"], testTimeout: 20_000, maxWorkers: process.env.CI ? 2 : undefined },
});
