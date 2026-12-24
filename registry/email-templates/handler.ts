/**
 * The template screens' API as one fetch handler (Request in, Response out): mount it in a
 * Next.js route, on Hono, or anywhere else that speaks fetch.
 *
 *   // app/api/email-templates/[...method]/route.ts
 *   export const POST = createEmailTemplatesHandler({ templates, user: async (request) => … });
 *
 * Who is calling comes only from your `user()`. Calls need POST and the header `x-tendkit: 1`,
 * which another site can't send, so a page elsewhere can't act as your signed-in user.
 */

import { EmailTemplateError, type EmailTemplates } from "./service";

export type EmailTemplatesHandlerOptions = {
  templates: EmailTemplates;
  /**
   * The signed-in member of your team, from your session. Null when nobody is, or when they
   * shouldn't see templates. `canEdit: false`: they can open templates and not change them.
   */
  user(request: Request): Promise<{ id: string; canEdit?: boolean } | null>;
  /** Where unexpected errors go. Defaults to the console. */
  log?: (message: string, error: unknown) => void;
};

const MAX_BODY = 1_000_000;

export function createEmailTemplatesHandler({ templates, user, log = (message, error) => console.error(`[email-templates] ${message}`, error) }: EmailTemplatesHandlerOptions) {
  return async function handle(request: Request): Promise<Response> {
    if (request.method !== "POST") return problem(405, "Use POST.");
    if (request.headers.get("x-tendkit") !== "1") return problem(403, "Requests need the header x-tendkit: 1.");
    if (request.headers.get("sec-fetch-site") === "cross-site") return problem(403, "Requests from other sites are refused.");
    try {
      const who = await user(request);
      if (!who) return problem(401, "Sign in to see the email templates.");
      const canEdit = who.canEdit !== false;
      if (Number(request.headers.get("content-length")) > MAX_BODY) return problem(413, "The template is too large.");
      const body = await request.text();
      if (body.length > MAX_BODY) return problem(413, "The template is too large.");
      const input = parse(body);
      if (!input) return problem(400, "The request body must be a JSON object.");
      const id = typeof input.id === "string" ? input.id : null;

      switch (new URL(request.url).pathname.split("/").pop()) {
        case "config":
          return reply(200, { ...templates.config(), canEdit });
        case "list":
          return reply(200, await templates.list());
        case "get":
          return reply(200, await templates.get(id ?? ""));
        case "save":
          if (!canEdit) return problem(403, "You can't change the email templates.");
          return reply(200, await templates.save({ id, name: input.name as string, content: input.content, userId: who.id }));
        case "delete":
          if (!canEdit) return problem(403, "You can't change the email templates.");
          await templates.delete(id ?? "");
          return reply(200, { ok: true });
        default:
          return problem(404, "Not found.");
      }
    } catch (error) {
      if (error instanceof EmailTemplateError) return problem(error.code === "not_found" ? 404 : 400, error.message);
      log("request failed", error);
      return problem(500, "Something went wrong. Try again.");
    }
  };
}

function parse(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = body ? JSON.parse(body) : {};
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

const problem = (status: number, message: string) => reply(status, { error: { message } });
