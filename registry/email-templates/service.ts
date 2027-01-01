/**
 * Email templates your team writes and your app sends.
 *
 *   const templates = createEmailTemplates({ store: createPostgresEmailTemplateStore(db), brand: { name: "Acme" } });
 *   const email = await templates.render(id, { firstName: "Emma" });
 *   if (!email.missing.length) await send({ to, subject: email.subject, html: email.html, text: email.text });
 *
 * It never sends anything itself, and it doesn't know who may do what: check that in your app
 * before calling it, or mount `createEmailTemplatesHandler`, which asks you.
 */

import { checkEmailContent, EMAIL_LIMITS, VARIABLE_KEY, type EmailContent, type EmailTemplate, type EmailVariable } from "./blocks";
import { renderEmail, type EmailBrand, type RenderedEmail } from "./render";
import type { EmailTemplateStore } from "./store";

/** A ready-made email to start a template from. */
export type EmailStarter = EmailContent & { id: string; name: string };

export type EmailTemplatesOptions = {
  store: EmailTemplateStore;
  brand: EmailBrand;
  /**
   * What your app fills in for each person. The editor offers them, and a template that uses
   * another is refused. Leave it out and any `{variable}` is taken.
   */
  variables?: EmailVariable[];
  /** Offered under "New template". See `starters.ts`. */
  starters?: EmailStarter[];
  now?: () => Date;
};

/** What the editor needs besides the templates. */
export type EmailTemplatesConfig = { brand: EmailBrand; variables: EmailVariable[]; starters: EmailStarter[] };

export class EmailTemplateError extends Error {
  constructor(
    readonly code: "invalid" | "not_found",
    message: string
  ) {
    super(message);
    this.name = "EmailTemplateError";
  }
}

export type EmailTemplates = ReturnType<typeof createEmailTemplates>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const gone = () => new EmailTemplateError("not_found", "This template doesn't exist anymore.");

export function createEmailTemplates({ store, brand, variables, starters = [], now = () => new Date() }: EmailTemplatesOptions) {
  // A mistake in the setup is found when the app starts, not when an email goes out.
  renderEmail({ subject: "", preview: "", lang: "en", style: "card", blocks: [] }, { brand });
  for (const { key } of variables ?? []) {
    if (!VARIABLE_KEY.test(key)) throw new Error(`createEmailTemplates: "${key}" can't be a variable. Use letters, digits and underscores, with one dot at most.`);
  }
  for (const starter of starters) {
    const checked = checkEmailContent(starter, variables);
    if ("error" in checked) throw new Error(`createEmailTemplates: the starter "${starter.id}" can't be used. ${checked.error}`);
  }

  async function get(id: string): Promise<EmailTemplate> {
    // A malformed id is refused here, before a database can choke on it.
    const template = UUID.test(id) ? await store.get(id) : null;
    if (!template) throw gone();
    return template;
  }

  return {
    config(): EmailTemplatesConfig {
      return { brand, variables: variables ?? [], starters };
    },

    list: () => store.list(),
    get,

    /** Creates a template, or with `id`, changes that one. Everything about the content is checked. */
    async save(input: { id?: string | null; name: string; content: unknown; userId?: string | null }): Promise<EmailTemplate> {
      const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim() : "";
      if (!name || name.length > EMAIL_LIMITS.name) throw new EmailTemplateError("invalid", `Give the template a name of up to ${EMAIL_LIMITS.name} characters.`);
      const checked = checkEmailContent(input.content, variables);
      if ("error" in checked) throw new EmailTemplateError("invalid", checked.error);
      const by = input.userId ?? null;
      if (input.id) {
        const saved = UUID.test(input.id) ? await store.update(input.id, { name, ...checked.content }, by, now()) : null;
        if (!saved) throw gone();
        return saved;
      }
      if ((await store.count()) >= EMAIL_LIMITS.templates) {
        throw new EmailTemplateError("invalid", `You can keep up to ${EMAIL_LIMITS.templates} templates. Delete one first.`);
      }
      return store.insert({ name, ...checked.content }, by, now());
    },

    async delete(id: string) {
      if (!UUID.test(id) || !(await store.delete(id))) throw gone();
    },

    /** The email for one person. Look at `missing` before you send it. */
    async render(id: string, values: Record<string, string> = {}): Promise<RenderedEmail> {
      return renderEmail(await get(id), { brand, values });
    },
  };
}
