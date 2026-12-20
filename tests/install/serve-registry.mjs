/**
 * Serves this checkout's public/r, so an install takes the registry as committed here instead of
 * production's. Registry dependencies are production URLs; they're rewritten to this server.
 *
 *   node tests/install/serve-registry.mjs [port]     # default 4100
 *   npx shadcn@latest add http://localhost:4100/r/starter.json
 */

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, normalize } from "node:path";

const PRODUCTION = "https://tendkit.softwaresavants.dev/r/";
const port = Number(process.argv[2] ?? 4100);
const root = join(import.meta.dirname, "../../public/r");
const origin = `http://localhost:${port}/r/`;

createServer(async (request, response) => {
  const path = normalize(new URL(request.url ?? "/", origin).pathname);
  if (!path.startsWith("/r/") || !path.endsWith(".json")) return response.writeHead(404).end();
  try {
    const json = await readFile(join(root, path.slice(3)), "utf8");
    response.writeHead(200, { "content-type": "application/json" }).end(json.replaceAll(PRODUCTION, origin));
  } catch {
    response.writeHead(404).end();
  }
}).listen(port, () => console.log(`Registry from public/r at ${origin}`));
