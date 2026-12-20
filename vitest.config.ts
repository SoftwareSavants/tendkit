import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The starter imports its own files as an app would, by the @/ alias.
  resolve: {
    alias: [{ find: /^@\/lib\/support\/(auth|directory|db|outbox)$/, replacement: fileURLToPath(new URL("./registry/starter/lib/support/$1.ts", import.meta.url)) }],
  },
  // Each file's PGlite takes about 5 GB at its peak: on CI, files run one at a time so the runner doesn't run out of memory.
  test: { include: ["tests/**/*.test.ts"], testTimeout: 20_000, fileParallelism: !process.env.CI },
});
