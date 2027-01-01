import type { EmailTemplate } from "@/registry/email-templates/blocks";
import { createEmailTemplates } from "@/registry/email-templates/service";
import { emailStarters } from "@/registry/email-templates/starters";
import type { EmailTemplateStore } from "@/registry/email-templates/store";
import type { EmailTemplatesClient } from "@/registry/email-templates-ui/client";

/** The demo's email templates: the real service over a store in memory. */
export function createDemoTemplatesClient(): EmailTemplatesClient {
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rows = new Map<string, EmailTemplate>();
  const store: EmailTemplateStore = {
    list: async () => [...rows.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
    get: async (id) => rows.get(id) ?? null,
    count: async () => rows.size,
    insert: async (input, by, at) => {
      const row = { ...input, id: crypto.randomUUID(), createdBy: by, updatedBy: by, createdAt: at, updatedAt: at };
      rows.set(row.id, row);
      return row;
    },
    update: async (id, input, by, at) => {
      const row = rows.get(id);
      if (!row) return null;
      const next = { ...row, ...input, updatedBy: by, updatedAt: at };
      rows.set(id, next);
      return next;
    },
    delete: async (id) => rows.delete(id),
  };
  const templates = createEmailTemplates({
    store,
    brand: { name: "Acme", color: "#1d4ed8", footer: ["Acme Inc., 100 Market Street, San Francisco", "You're receiving this because you have an Acme account."] },
    variables: [
      { key: "firstName", label: "First name", sample: "Emma" },
      { key: "company", label: "Company", sample: "Northwind Coffee" },
    ],
    starters: emailStarters,
  });
  const seeded = Promise.all(emailStarters.slice(0, 2).map(({ id: _, name, ...content }) => store.insert({ name, ...content }, null, yesterday)));
  return {
    config: async () => templates.config(),
    list: async () => (await seeded, templates.list()),
    get: (id) => templates.get(id),
    save: (input) => templates.save(input),
    delete: (id) => templates.delete(id),
  };
}
