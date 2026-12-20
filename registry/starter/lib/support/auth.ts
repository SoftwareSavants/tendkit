/**
 * Who is signed in, for the support route: an agent in the inbox, a customer in the portal.
 *
 * Until you connect your auth, everyone is the development agent and customer from ./directory,
 * and only under `next dev`. Anywhere else (`next start`, a deploy) both answer null, so the
 * inbox and the portal stay locked until this file reads your real session.
 *
 * Replace this file and ./directory.ts with the recipe for your auth (Better Auth, Supabase Auth,
 * Clerk, Auth.js or your own tables): https://tendkit.softwaresavants.dev/docs/directory
 */

import { DEVELOPMENT_AGENT, DEVELOPMENT_CUSTOMER, DEVELOPMENT_CUSTOMER_USER } from "@/lib/support/directory";
import type { SupportCustomer } from "@/lib/support/handler";

const development = process.env.NODE_ENV === "development";

/** The signed-in user's id, or null. Only the agents your directory lists get into the inbox. */
export async function agent(_request: Request): Promise<{ id: string } | null> {
  if (!development) return locked();
  return { id: DEVELOPMENT_AGENT.id };
}

/** The signed-in customer, for the portal, or null. */
export async function customer(_request: Request): Promise<SupportCustomer | null> {
  if (!development) return locked();
  return {
    customerId: DEVELOPMENT_CUSTOMER.id,
    userId: DEVELOPMENT_CUSTOMER_USER.id,
    email: DEVELOPMENT_CUSTOMER_USER.email,
    name: DEVELOPMENT_CUSTOMER_USER.name,
  };
}

let warned = false;

function locked() {
  if (!warned) {
    warned = true;
    console.error(
      "[support] lib/support/auth.ts has no sign-in yet, so the inbox and the portal are locked. Connect your auth: https://tendkit.softwaresavants.dev/docs/directory"
    );
  }
  return null;
}
