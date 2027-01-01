import type { EmailContent, EmailTemplate } from "@/lib/email-templates/blocks";
import type { EmailTemplatesConfig } from "@/lib/email-templates/service";

/** A template as the screens get it: dates may arrive as ISO strings. */
export type TemplateRow = Omit<EmailTemplate, "createdAt" | "updatedAt"> & { createdAt: Date | string; updatedAt: Date | string };

/**
 * What the screens call. `createEmailTemplatesClient` implements it over
 * `createEmailTemplatesHandler`; over tRPC, oRPC or your own API, write these methods yourself.
 */
export type EmailTemplatesClient = {
  /** `canEdit: false`: templates open and can't be changed. */
  config(): Promise<EmailTemplatesConfig & { canEdit?: boolean }>;
  list(): Promise<TemplateRow[]>;
  get(id: string): Promise<TemplateRow>;
  /** Without `id`, a new template. The message of an error it throws is shown as it is. */
  save(input: { id?: string | null; name: string; content: EmailContent }): Promise<TemplateRow>;
  delete(id: string): Promise<unknown>;
};

/** The client over `createEmailTemplatesHandler`, called from your own origin. */
export function createEmailTemplatesClient(options: { baseUrl?: string; fetch?: typeof fetch } = {}): EmailTemplatesClient {
  const base = (options.baseUrl ?? "/api/email-templates").replace(/\/+$/, "");
  const send = options.fetch ?? ((url, init) => fetch(url, init));
  async function call<T>(method: string, input: unknown = {}): Promise<T> {
    const response = await send(`${base}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-tendkit": "1" },
      body: JSON.stringify(input),
    });
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!response.ok) throw new Error(body?.error?.message ?? "Something went wrong. Try again.");
    return body as T;
  }
  return {
    config: () => call("config"),
    list: () => call("list"),
    get: (id) => call("get", { id }),
    save: (input) => call("save", input),
    delete: (id) => call("delete", { id }),
  };
}
