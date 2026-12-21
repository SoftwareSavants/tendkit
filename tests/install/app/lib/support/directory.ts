/**
 * The install test's directory, standing in for an app's users table. It replaces the starter's
 * lib/support/directory.ts, as the recipes in /docs/directory do.
 */

import type { SupportDirectory } from "@/lib/support/service";

export const USERS = [
  { id: "user_emma", name: "Emma Clarke", email: "emma@northwind.test", admin: true, role: "admin" as const, customerId: null },
  // On the team, read-only: sees tickets and writes notes.
  { id: "user_daniel", name: "Daniel Kim", email: "daniel@northwind.test", admin: true, role: "viewer" as const, customerId: null },
  { id: "user_priya", name: "Priya Patel", email: "priya@acme.test", admin: false, role: null, customerId: "acct_acme" },
];

const ACCOUNTS = [
  { id: "acct_acme", name: "Acme" },
  { id: "acct_globex", name: "Globex" },
];

export const directory: SupportDirectory = {
  async identify({ kind, value }) {
    const user = kind === "email" ? USERS.find((u) => u.email === value) : undefined;
    return user?.customerId ? { customerId: user.customerId, userId: user.id, name: user.name } : null;
  },
  async searchCustomers(query) {
    return ACCOUNTS.filter((a) => a.name.toLowerCase().includes(query.trim().toLowerCase()));
  },
  async getCustomers(ids) {
    return ACCOUNTS.filter((a) => ids.includes(a.id));
  },
  async listAgents() {
    return USERS.filter((u) => u.admin).map(({ id, name, email, role }) => ({ id, name, email, role }));
  },
};
