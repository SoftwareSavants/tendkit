/**
 * The install test's sign-in, standing in for an app's own: a session cookie holding a user id and
 * its HMAC under SESSION_SECRET. It replaces the starter's lib/support/auth.ts, as the recipes in
 * /docs/directory do.
 */

import type { SupportCustomer } from "@/lib/support/handler";
import { USERS } from "./directory";

async function signedInUser(request: Request) {
  const secret = process.env.SESSION_SECRET;
  const cookie = /(?:^|;\s*)session=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1];
  if (!secret || !cookie) return null;
  const [id = "", signature = ""] = decodeURIComponent(cookie).split(".");
  if (!/^[0-9a-f]{64}$/.test(signature)) return null;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const mac = Uint8Array.from(signature.match(/../g)!, (pair) => parseInt(pair, 16));
  if (!(await crypto.subtle.verify("HMAC", key, mac, encoder.encode(id)))) return null;
  return USERS.find((user) => user.id === id) ?? null;
}

export async function agent(request: Request) {
  const user = await signedInUser(request);
  return user ? { id: user.id } : null;
}

export async function customer(request: Request): Promise<SupportCustomer | null> {
  const user = await signedInUser(request);
  if (!user?.customerId) return null;
  return { customerId: user.customerId, userId: user.id, email: user.email, name: user.name };
}
