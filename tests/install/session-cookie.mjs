/** Prints the install test's session cookie for a user id: node tests/install/session-cookie.mjs user_emma */

import { createHmac } from "node:crypto";

const [id] = process.argv.slice(2);
const secret = process.env.SESSION_SECRET;
if (!id || !secret) throw new Error("Usage: SESSION_SECRET=… node session-cookie.mjs <user id>");
console.log(`session=${encodeURIComponent(`${id}.${createHmac("sha256", secret).update(id).digest("hex")}`)}`);
