/**
 * Who people are, for the support service: which customer an email belongs to, and who your
 * agents are. It reads nothing yet: it knows one agent and one customer, and only under
 * `next dev`, so you can try the inbox and the portal before connecting your auth.
 *
 * Replace this file and ./auth.ts with the recipe for your auth (Better Auth, Supabase Auth,
 * Clerk, Auth.js or your own tables): https://tendkit.softwaresavants.dev/docs/directory
 */

import type { SupportDirectory } from "@/lib/support/service";

/**
 * Development only. Your agents come from your users, such as those with an admin role. Each
 * one's `role` is "admin", "agent" or "viewer"; an agent without one is an admin.
 */
export const DEVELOPMENT_AGENT = { id: "dev-agent", name: "Emma Clarke", email: "emma@northwind.test", role: "admin" as const };

/** Development only. A customer is an account in your product: a user, or their organization. */
export const DEVELOPMENT_CUSTOMER = { id: "dev-customer-acme", name: "Acme" };
export const DEVELOPMENT_CUSTOMER_USER = { id: "dev-customer-user", name: "Priya Patel", email: "priya@acme.test" };

const development = process.env.NODE_ENV === "development";
const customers = development ? [DEVELOPMENT_CUSTOMER] : [];

export const directory: SupportDirectory = {
  // Email from a known address is filed under its customer. Match verified addresses only.
  async identify({ kind, value }) {
    if (!development || kind !== "email" || value !== DEVELOPMENT_CUSTOMER_USER.email) return null;
    return { customerId: DEVELOPMENT_CUSTOMER.id, userId: DEVELOPMENT_CUSTOMER_USER.id, name: DEVELOPMENT_CUSTOMER_USER.name };
  },

  // The inbox's customer picker.
  async searchCustomers(query) {
    return customers.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()));
  },

  async getCustomers(ids) {
    return customers.filter((c) => ids.includes(c.id));
  },

  // Your team: who gets into the inbox, who can be assigned, who gets alert emails, and each
  // one's role: "admin" (everything), "agent" (the day-to-day work) or "viewer" (reads, writes notes).
  async listAgents() {
    return development ? [DEVELOPMENT_AGENT] : [];
  },

  // Optional: a few lines about the account, next to each of its tickets.
  async describeCustomer(customerId) {
    if (customerId !== DEVELOPMENT_CUSTOMER.id) return [];
    return [
      { label: "Plan", value: "Team, monthly" },
      { label: "Customer since", value: "2024-03-12" },
    ];
  },
};
