/**
 * The API route for the support screens and the portal, your channels' webhooks and your
 * scheduler. Mount it once, behind your own sign-in:
 *
 *   // app/api/support/[...tendkit]/route.ts
 *   const handler = createSupportHandler({ support, agent, customer, cronSecret: process.env.CRON_SECRET });
 *   export const GET = handler;
 *   export const POST = handler;
 *
 *   POST /agent/<method>      the inbox: every SupportClient method
 *   POST /agent/ai/<method>   AI: every SupportAiClient method, when createSupport has `ai`
 *   POST /agent/session       the signed-in agent: { id, ai, role, permissions }
 *   POST /portal/<method>     the portal: every SupportPortalClient method, with `customer`
 *   GET|POST /webhooks/<id>   a channel's webhook, passed on untouched
 *   GET|POST /cron            runScheduled, with Authorization: Bearer <cronSecret>
 *   GET /files                downloads signed by diskStorage, with `files`
 *
 * It takes a Request and returns a Response, using only fetch and WebCrypto: it runs on Workers,
 * Node, Bun and Deno, under Next.js, Hono or any router that hands over the Request.
 *
 * Who is calling comes from `agent()` and `customer()`, never from the request: every agent id,
 * customer id and user id the service sees is set here, and each input is rebuilt field by field.
 * The service checks each agent's role on every write; a signed-in person who isn't on the team
 * is refused with 403, and the refusal goes in the audit log with the request's address.
 * Agent and portal calls must carry the header `x-tendkit: 1`, which a page on another site can't
 * send without CORS, and this route never allows CORS.
 */

import { FOLLOW_UP_MAX_DAYS, FOLLOW_UP_MAX_STEPS, FOLLOW_UP_MAX_TEXT, FOLLOW_UP_MAX_TRANSLATIONS } from "./follow-ups";
import { HOURS_MAX_HOLIDAYS, HOURS_MAX_RANGES } from "./hours";
import { SLA_MAX_MINUTES, SLA_MAX_NAME, SLA_MAX_RULES } from "./sla";
import { LIBRARY_LIMITS, type MacroAction } from "./library";
import { SupportError, type Support } from "./service";
import type { RequestContext } from "./audit";
import type { SupportPermission, SupportRole } from "./roles";
import type { Agent, Urgency } from "./types";

type Log = (level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>) => void;

/** The signed-in customer, from your session. */
export type SupportCustomer = {
  /** Their account in your product: the id your directory files tickets under. */
  customerId: string;
  /** The person signed in. */
  userId: string;
  /** Where your team's replies go. Writing a request needs one. */
  email: string;
  name?: string | null;
  /** The language they use your product in, such as "fr", for the labels the Ask box names. */
  locale?: string | null;
  /** Sees every request of their account, not only their own: an account admin, say. Default false. */
  seesAll?: boolean;
};

/** Downloads the route serves at `<basePath>/files`, from links your storage signed. `diskStorage` is one. */
export interface SupportFiles {
  /** The file a link points to, or null when the link was changed, has expired or the file is gone. */
  open(url: URL): Promise<{ body: Uint8Array; contentType: string; filename: string } | null>;
}

export type SupportHandlerOptions = {
  /** Your service, or a function that creates it for a request (on Workers, from the request's bindings). */
  support: SupportService | ((request: Request) => SupportService | Promise<SupportService>);
  /**
   * The signed-in agent's id, from your session, or null when nobody is signed in. Only ids that
   * `directory.listAgents()` returns get in.
   */
  agent(request: Request): Promise<{ id: string } | null>;
  /** The signed-in customer, from your session, or null. Leave it out and there are no portal routes. */
  customer?(request: Request): Promise<SupportCustomer | null>;
  /** What your scheduler sends as `Authorization: Bearer <secret>`. Leave it out and there is no cron route. */
  cronSecret?: string;
  /** Where the route is mounted. Default "/api/support". */
  basePath?: string;
  /** The largest file an upload may carry. Default 25 MB. */
  maxUploadBytes?: number;
  /** Serves the download links of `diskStorage`: pass the storage itself. */
  files?: SupportFiles;
  /** Where unexpected errors go. Defaults to the console. */
  log?: Log;
  /**
   * Where a request came from, for the audit log. Defaults to the first of `cf-connecting-ip`,
   * `x-real-ip` and `x-forwarded-for` (its first address), and `user-agent`. Those headers say
   * what your host or proxy put there: behind one that doesn't set them, a caller can.
   */
  requestContext?(request: Request): RequestContext;
};

/** What `createSupport` returns, with or without `ai`. */
export type SupportService = Omit<Support, "ai"> & { ai?: SupportAiMethods };

const JSON_LIMIT = 1_000_000;
/** Room for the multipart boundaries and fields around an uploaded file. */
const FORM_OVERHEAD = 64 * 1024;
const UPLOAD_LIMIT = 25 * 1024 * 1024;

const ERROR_STATUS: Record<SupportError["code"], number> = {
  invalid: 400,
  forbidden: 403,
  not_found: 404,
  reply_window_closed: 409,
  too_large: 413,
};

export function createSupportHandler(options: SupportHandlerOptions): (request: Request) => Promise<Response> {
  const base = (options.basePath ?? "/api/support").replace(/\/+$/, "");
  const maxUploadBytes = options.maxUploadBytes ?? UPLOAD_LIMIT;
  const log: Log = options.log ?? ((level, message, data) => console[level](`[support] ${message}`, data ?? ""));
  const cronAllowed = options.cronSecret ? bearerCheck(options.cronSecret) : null;
  const getSupport = (request: Request) => (typeof options.support === "function" ? options.support(request) : options.support);
  const contextOf = (request: Request): RequestContext => {
    const given = options.requestContext ? options.requestContext(request) : defaultContext(request);
    return { ip: given.ip?.trim().slice(0, 100) || null, userAgent: given.userAgent?.trim().slice(0, 300) || null };
  };

  /** The body as a method's check expects it: JSON, or the fields of a multipart upload. */
  async function readInput(request: Request, body: Body): Promise<unknown> {
    if (body === "none") return undefined;
    const form = body === "form";
    const tooLarge = form ? `Files can be up to ${size(maxUploadBytes)}.` : "The request is too large.";
    const bytes = await readBody(request, form ? maxUploadBytes + FORM_OVERHEAD : JSON_LIMIT);
    if (!bytes) throw new SupportError("too_large", tooLarge);
    if (!form) {
      if (!bytes.byteLength) return {};
      try {
        return JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw new InvalidInput("The request body must be JSON.");
      }
    }
    let fields: FormData;
    try {
      fields = await new Response(bytes, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    } catch {
      throw new InvalidInput("Send the file as multipart/form-data.");
    }
    const entries = [...fields];
    if (entries.some(([, value]) => typeof value !== "string" && value.size > maxUploadBytes)) throw new SupportError("too_large", tooLarge);
    return Object.fromEntries(entries);
  }

  async function run<C>(request: Request, method: Method<C>, call: C) {
    const result = await method.call(await readInput(request, method.body), call);
    return reply(200, result === undefined ? { ok: true } : result);
  }

  /** The signed-in agent, or the response that refuses them. */
  async function signInAgent(request: Request): Promise<AgentCall | Response> {
    const refused = refuse(request);
    if (refused) return refused;
    const support = await getSupport(request);
    const signedIn = await options.agent(request);
    if (!signedIn) return problem(401, "unauthorized", "Sign in to use the support inbox.");
    if (typeof signedIn.id !== "string" || !signedIn.id) throw new Error("agent() must return the signed-in agent's id, or null.");
    const team = await support.listAgents();
    const agent = team.find((a) => a.id === signedIn.id);
    const context = contextOf(request);
    if (!agent) {
      await support.recordRefusedSignIn({ agentId: signedIn.id, context });
      return problem(403, "forbidden", "Only your support team can use the inbox.");
    }
    return { support, agent, team, portal: Boolean(options.customer), context, ...support.access(agent) };
  }

  async function agentRoute(request: Request, path: string[]) {
    if (path[0] === "ai") {
      const method = path.length === 2 ? lookup(aiMethods, path[1]) : undefined;
      if (!method) return notFound();
      const call = await signInAgent(request);
      if (call instanceof Response) return call;
      if (!call.support.ai) return problem(404, "not_found", "AI isn't set up for the support inbox.");
      return run(request, method, { ...call, ai: call.support.ai });
    }
    const method = path.length === 1 ? lookup(agentMethods, path[0]) : undefined;
    if (!method) return notFound();
    const call = await signInAgent(request);
    if (call instanceof Response) return call;
    return run(request, method, call);
  }

  async function portalRoute(request: Request, path: string[]) {
    const method = path.length === 1 ? lookup(portalMethods, path[0]) : undefined;
    if (!method || !options.customer) return notFound();
    const refused = refuse(request);
    if (refused) return refused;
    const support = await getSupport(request);
    const signedIn = await options.customer(request);
    if (!signedIn) return problem(401, "unauthorized", "Sign in to see your requests.");
    const who = customerFrom(signedIn);
    return run(request, method, { support, who, onlyUserId: who.seesAll ? null : who.userId });
  }

  async function webhook(request: Request, segment: string) {
    if (request.method !== "GET" && request.method !== "POST") return notAllowed("GET, POST");
    let channelId: string;
    try {
      channelId = decodeURIComponent(segment);
    } catch {
      return notFound();
    }
    // Untouched: channels check their signature against the raw body.
    return (await getSupport(request)).handleWebhook(channelId, request);
  }

  async function cron(request: Request, allowed: (header: string | null) => Promise<boolean>) {
    if (request.method !== "GET" && request.method !== "POST") return notAllowed("GET, POST");
    if (!(await allowed(request.headers.get("authorization")))) {
      return problem(401, "unauthorized", "Send the cron secret as Authorization: Bearer <secret>.");
    }
    return reply(200, await (await getSupport(request)).runScheduled());
  }

  async function download(request: Request, url: URL, files: SupportFiles) {
    if (request.method !== "GET" && request.method !== "HEAD") return notAllowed("GET, HEAD");
    const file = await files.open(url);
    if (!file) return problem(404, "not_found", "This link has expired. Open the file again.");
    return new Response(file.body as unknown as ArrayBuffer, {
      headers: {
        "content-type": safeType(file.contentType),
        "content-disposition": attachment(file.filename),
        "content-length": String(file.body.byteLength),
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, no-store",
      },
    });
  }

  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(`${base}/`)) return notFound();
    const [area, ...path] = url.pathname.slice(base.length + 1).split("/");
    try {
      if (area === "agent") return await agentRoute(request, path);
      if (area === "portal") return await portalRoute(request, path);
      if (area === "webhooks" && path.length === 1) return await webhook(request, path[0] ?? "");
      if (area === "cron" && !path.length && cronAllowed) return await cron(request, cronAllowed);
      if (area === "files" && !path.length && options.files) return await download(request, url, options.files);
      return notFound();
    } catch (error) {
      if (error instanceof InvalidInput) return problem(400, "invalid", error.message);
      if (error instanceof SupportError) return problem(ERROR_STATUS[error.code] ?? 400, error.code, error.message);
      log("error", "request failed", { path: url.pathname, error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
      return problem(500, "internal", "Something went wrong. Try again.");
    }
  };
}

// ---------------------------------------------------------------- requests

function defaultContext(request: Request): RequestContext {
  const header = (name: string) => request.headers.get(name)?.trim() || null;
  const forwarded = header("x-forwarded-for")?.split(",")[0]?.trim() || null;
  return { ip: header("cf-connecting-ip") ?? header("x-real-ip") ?? forwarded, userAgent: header("user-agent") };
}

/** Agent and portal calls: POST only, and only from your own pages. */
function refuse(request: Request) {
  if (request.method !== "POST") return notAllowed("POST");
  if (request.headers.get("x-tendkit") !== "1") return problem(403, "forbidden", "Requests need the header x-tendkit: 1. The Tendkit clients send it.");
  if (request.headers.get("sec-fetch-site") === "cross-site") return problem(403, "forbidden", "Requests from other sites are refused.");
  return null;
}

/** The body, or null when it is larger than `limit` bytes. Reading stops there. */
async function readBody(request: Request, limit: number) {
  if (Number(request.headers.get("content-length")) > limit) return null;
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

type Customer = { customerId: string; userId: string; email: string; name: string | null; locale: string | null; seesAll: boolean };

function customerFrom(value: SupportCustomer): Customer {
  // An empty id would switch the customer filter off and list every account's tickets.
  if (typeof value.customerId !== "string" || !value.customerId || typeof value.userId !== "string" || !value.userId) {
    throw new Error("customer() must return a customerId and a userId, or null.");
  }
  return {
    customerId: value.customerId,
    userId: value.userId,
    email: typeof value.email === "string" ? value.email.trim() : "",
    name: value.name?.trim() || null,
    locale: value.locale || null,
    seesAll: value.seesAll === true,
  };
}

function emailOf(who: Customer) {
  if (!who.email) throw new SupportError("invalid", "Add an email address to your account first.");
  return who.email;
}

/** Compares the header with the secret in constant time: both are signed with a random key, and verify compares. */
function bearerCheck(secret: string) {
  const encoder = new TextEncoder();
  const prepare = async () => {
    const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    return { key, expected: await crypto.subtle.sign("HMAC", key, encoder.encode(`Bearer ${secret}`)) };
  };
  // Made on the first request: Workers allow no random values at startup.
  let ready: ReturnType<typeof prepare> | undefined;
  return async (header: string | null) => {
    ready ??= prepare();
    const { key, expected } = await ready;
    return crypto.subtle.verify("HMAC", key, expected, encoder.encode(header ?? ""));
  };
}

// --------------------------------------------------------------- responses

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
  });
}

function problem(status: number, code: string, message: string, headers?: Record<string, string>) {
  return reply(status, { error: { code, message } }, headers);
}

const notFound = () => problem(404, "not_found", "Not found.");
const notAllowed = (allow: string) => problem(405, "method_not_allowed", `Use ${allow.replace(", ", " or ")}.`, { allow });

const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${Math.round(bytes / 1024 / 1024)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const SAFE_TYPE = /^(?:image\/(?:png|jpeg|gif|webp|avif|heic|heif|bmp)|application\/pdf|text\/(?:plain|csv)|audio\/[\w.+-]+|video\/[\w.+-]+)$/;

/** Images, PDF, plain text, CSV, audio and video keep their type; anything else (HTML, SVG, …) is sent as bytes. */
function safeType(type: string) {
  const essence = (type.split(";")[0] ?? "").trim().toLowerCase();
  return SAFE_TYPE.test(essence) ? essence : "application/octet-stream";
}

/** Always a download, named twice: plain ASCII for old clients, UTF-8 (RFC 5987) for the rest. */
function attachment(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\%]/g, "_").trim() || "file";
  let encoded: string;
  try {
    encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  } catch {
    encoded = encodeURIComponent(ascii);
  }
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

// ------------------------------------------------------------ input checks

/** Thrown by the checks below; answered with a 400 and its message. */
class InvalidInput extends Error {}

/** Checks one value of the request and returns it typed. `path` names it in the message. */
type Check<T> = (value: unknown, path: string) => T;

const label = (path: string) => (path ? `"${path}"` : "The request body");

function present(value: unknown, path: string) {
  if (value === undefined) throw new InvalidInput(`Missing ${label(path)}.`);
}

function text(max: number): Check<string> {
  return (value, path) => {
    present(value, path);
    if (typeof value !== "string") throw new InvalidInput(`${label(path)} must be a string.`);
    if (value.length > max) throw new InvalidInput(`${label(path)} must be ${max.toLocaleString("en-US")} characters or fewer.`);
    return value;
  };
}

/** A string with something in it, such as the id of a customer in your product. */
function filled(max: number): Check<string> {
  return (value, path) => {
    const result = text(max)(value, path);
    if (!result.trim()) throw new InvalidInput(`${label(path)} can't be empty.`);
    return result;
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The ids Tendkit creates. A malformed one is refused here, before a database can choke on it. */
function uuid(value: unknown, path: string) {
  present(value, path);
  if (typeof value !== "string" || !UUID.test(value)) throw new InvalidInput(`${label(path)} must be a UUID.`);
  return value.toLowerCase();
}

function bool(value: unknown, path: string) {
  present(value, path);
  if (typeof value !== "boolean") throw new InvalidInput(`${label(path)} must be true or false.`);
  return value;
}

function int(min: number, max: number): Check<number> {
  return (value, path) => {
    present(value, path);
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      throw new InvalidInput(`${label(path)} must be a whole number from ${min} to ${max}.`);
    }
    return value;
  };
}

function num(min: number, max: number): Check<number> {
  return (value, path) => {
    present(value, path);
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new InvalidInput(`${label(path)} must be a number from ${min} to ${max}.`);
    }
    return value;
  };
}

function oneOf<T extends string>(...values: T[]): Check<T> {
  return (value, path) => {
    present(value, path);
    if (!values.includes(value as T)) {
      const quoted = values.map((v) => `"${v}"`);
      throw new InvalidInput(`${label(path)} must be ${quoted.length > 2 ? `one of ${quoted.join(", ")}` : quoted.join(" or ")}.`);
    }
    return value as T;
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** A date as JSON carries one: an ISO 8601 string. */
function date(value: unknown, path: string) {
  present(value, path);
  const parsed = typeof value === "string" && ISO_DATE.test(value) ? new Date(value) : null;
  if (!parsed || !Number.isFinite(parsed.getTime())) throw new InvalidInput(`${label(path)} must be an ISO 8601 date, such as 2026-11-03T09:00:00Z.`);
  return parsed;
}

/** A file from a multipart upload. */
function file(value: unknown, path: string) {
  present(value, path);
  if (typeof value !== "object" || value === null || typeof (value as Blob).arrayBuffer !== "function") {
    throw new InvalidInput(`${label(path)} must be a file.`);
  }
  return value as Blob & { name?: string };
}

function list<T>(item: Check<T>, max: number): Check<T[]> {
  return (value, path) => {
    present(value, path);
    if (!Array.isArray(value)) throw new InvalidInput(`${label(path)} must be an array.`);
    if (value.length > max) throw new InvalidInput(`${label(path)} can have at most ${max} items.`);
    return value.map((entry, i) => item(entry, `${path}[${i}]`));
  };
}

function optional<T>(check: Check<T>): Check<T | undefined> {
  return (value, path) => (value === undefined ? undefined : check(value, path));
}

function nullable<T>(check: Check<T>): Check<T | null> {
  return (value, path) => (value === null ? null : check(value, path));
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Any JSON object, passed on as it is: an action's input, which the action checks against its own schema. */
function record(value: unknown, path: string) {
  present(value, path);
  if (!isRecord(value)) throw new InvalidInput(`${label(path)} must be an object.`);
  return value;
}

/** Takes the fields of `fields` and nothing else: anything more in the request is dropped. */
function shape<S extends Record<string, Check<unknown>>>(fields: S): Check<{ [K in keyof S]: ReturnType<S[K]> }> {
  return (value, path) => {
    const source = record(value, path);
    const result: Record<string, unknown> = {};
    for (const [key, check] of Object.entries(fields)) {
      result[key] = check(Object.hasOwn(source, key) ? source[key] : undefined, path ? `${path}.${key}` : key);
    }
    return result as { [K in keyof S]: ReturnType<S[K]> };
  };
}

// ----------------------------------------------------------------- methods

type Body = "none" | "json" | "form";
type Method<C> = { body: Body; call(input: unknown, c: C): Promise<unknown> };

type AgentCall = {
  support: SupportService;
  agent: Agent;
  team: Agent[];
  /** The portal is mounted. */
  portal: boolean;
  /** Where the request came from, for the audit log. */
  context: RequestContext;
  role: SupportRole;
  permissions: SupportPermission[];
};
type AiCall = AgentCall & { ai: SupportAiMethods };
type PortalCall = { support: SupportService; who: Customer; /** Null when they see every request of their account. */ onlyUserId: string | null };

/** A method whose input `check` reads before `run` sees it. */
function method<C, I>(check: Check<I>, run: (input: I, c: C) => unknown, body: Body = "json"): Method<C> {
  return { body, call: async (input, c) => run(check(input, ""), c) };
}

/** A method without input: the body isn't read. */
function plain<C>(run: (c: C) => unknown): Method<C> {
  return { body: "none", call: async (_, c) => run(c) };
}

function lookup<C>(table: Record<string, Method<C>>, name: string | undefined) {
  return name !== undefined && Object.hasOwn(table, name) ? table[name] : undefined;
}

const address = shape({ address: text(320), name: optional(nullable(text(200))) });
const attachmentIds = optional(list(uuid, 20));
/** The three SLA targets, in business minutes, each checked with `wrap` (nullable, optional). */
const slaTargets = <T>(wrap: (check: Check<number>) => Check<T>) => ({
  firstReply: wrap(int(1, SLA_MAX_MINUTES)),
  nextReply: wrap(int(1, SLA_MAX_MINUTES)),
  resolution: wrap(int(1, SLA_MAX_MINUTES)),
});
const recipient = (value: unknown, path: string) =>
  isRecord(value) && Object.hasOwn(value, "contactId") ? shape({ contactId: uuid })(value, path) : shape({ address: text(320), name: optional(nullable(text(200))) })(value, path);
const instruction = (value: unknown, path: string) =>
  isRecord(value) ? shape({ custom: text(2000) })(value, path) : oneOf("shorter", "friendlier", "formal", "translate")(value, path);
const articleFrom = (value: unknown, path: string) =>
  isRecord(value) && Object.hasOwn(value, "gapId") ? shape({ gapId: uuid })(value, path) : shape({ ticketIds: list(uuid, 6) })(value, path);

const auditFilters = {
  actor: optional(text(200)),
  action: optional(text(100)),
  target: optional(text(200)),
  from: optional(date),
  to: optional(date),
};

/** One macro action, by its `type`: only the fields that type takes. */
function macroAction(value: unknown, path: string): MacroAction {
  const type = shape({ type: oneOf("reply", "note", "addTags", "removeTags", "setField", "assign", "status") })(value, path).type;
  const tags = list(text(LIBRARY_LIMITS.tag * 2), LIBRARY_LIMITS.ticketTags);
  switch (type) {
    case "reply":
    case "note":
      return { type, text: text(LIBRARY_LIMITS.body)((value as Record<string, unknown>).text, `${path}.text`) };
    case "addTags":
    case "removeTags":
      return { type, tags: tags((value as Record<string, unknown>).tags, `${path}.tags`) };
    case "setField": {
      const input = shape({ key: text(LIBRARY_LIMITS.fieldKey), value: nullable(text(LIBRARY_LIMITS.textValue)) })(value, path);
      return { type, key: input.key, value: input.value };
    }
    case "assign":
      return { type, assignee: shape({ assignee: nullable(text(200)) })(value, path).assignee };
    case "status":
      return { type, status: shape({ status: oneOf("open", "waiting", "solved") })(value, path).status };
  }
}
const fieldValue = (value: unknown, path: string) => (typeof value === "number" ? num(-1e15, 1e15)(value, path) : nullable(text(LIBRARY_LIMITS.textValue))(value, path));

const scheduledInfo = ({ id, sendAt }: { id: string; sendAt: Date }) => ({ id, sendAt });
const fileInfo = ({ id, filename, contentType, size }: { id: string; filename: string; contentType: string; size: number }) => ({ id, filename, contentType, size });
const nameOf = (upload: { name?: string }) => (typeof upload.name === "string" && upload.name.trim() ? upload.name.slice(-255) : "file");
const bytesOf = async (upload: Blob) => new Uint8Array(await upload.arrayBuffer());

/** The inbox: `SupportClient`. */
const agentMethods: Record<string, Method<AgentCall>> = {
  session: plain((c) => ({ id: c.agent.id, ai: Boolean(c.support.ai), role: c.role, permissions: c.permissions })),
  listTickets: method(
    shape({
      status: optional(oneOf("open", "waiting", "solved", "spam")),
      assignee: optional(nullable(text(200))),
      search: optional(text(200)),
      topic: optional(text(100)),
      channel: optional(text(100)),
      customerId: optional(text(200)),
      createdFrom: optional(date),
      createdTo: optional(date),
      sort: optional(oneOf("priority")),
      tag: optional(text(100)),
      field: optional(shape({ key: text(LIBRARY_LIMITS.fieldKey), value: text(LIBRARY_LIMITS.textValue) })),
      page: int(1, 100_000),
      pageSize: int(1, 100),
    }),
    (query, c) =>
      c.support.listTickets(
        {
          status: query.status,
          assigneeId: query.assignee === "me" ? c.agent.id : query.assignee,
          search: query.search,
          topic: query.topic,
          channelId: query.channel,
          customerId: query.customerId,
          createdFrom: query.createdFrom,
          createdTo: query.createdTo,
          tag: query.tag,
          field: query.field,
          sort: query.status === "open" ? (query.sort ?? "waiting") : query.status === "solved" ? "solved" : "recent",
          limit: query.pageSize,
          offset: (query.page - 1) * query.pageSize,
        },
        c.agent.id
      )
  ),
  counts: plain((c) => c.support.counts(c.agent.id)),
  getTicket: method(shape({ id: uuid }), ({ id }, c) => c.support.getTicket(id, c.agent.id, c.context)),
  reply: method(
    shape({
      ticketId: uuid,
      text: text(20_000),
      attachmentIds,
      status: optional(oneOf("open", "waiting", "solved")),
      cc: optional(list(address, 20)),
      suggestionId: optional(nullable(uuid)),
    }),
    async (input, c) => {
      const { message } = await c.support.reply({
        ticketId: input.ticketId,
        agentId: c.agent.id,
        text: input.text,
        attachmentIds: input.attachmentIds,
        status: input.status,
        cc: input.cc,
        suggestionId: input.suggestionId,
        context: c.context,
      });
      return { id: message.id, deliveryStatus: message.deliveryStatus };
    }
  ),
  scheduleReply: method(
    shape({
      ticketId: uuid,
      text: text(20_000),
      attachmentIds,
      status: optional(oneOf("open", "waiting", "solved")),
      cc: optional(list(address, 20)),
      suggestionId: optional(nullable(uuid)),
      sendAt: date,
    }),
    async (input, c) => scheduledInfo(await c.support.scheduleReply({ ...input, agentId: c.agent.id, context: c.context }))
  ),
  editScheduledReply: method(
    shape({
      id: uuid,
      text: optional(text(20_000)),
      attachmentIds,
      status: optional(nullable(oneOf("open", "waiting", "solved"))),
      cc: optional(nullable(list(address, 20))),
      sendAt: optional(date),
    }),
    async (input, c) => scheduledInfo(await c.support.editScheduledReply({ ...input, agentId: c.agent.id, context: c.context }))
  ),
  sendScheduledReply: method(shape({ id: uuid }), async ({ id }, c) => {
    const { message } = await c.support.sendScheduledReply({ id, agentId: c.agent.id, context: c.context });
    return { id: message.id, deliveryStatus: message.deliveryStatus };
  }),
  cancelScheduledReply: method(shape({ id: uuid }), async ({ id }, c) => {
    await c.support.cancelScheduledReply({ id, agentId: c.agent.id, context: c.context });
  }),
  getFollowUpSettings: plain((c) => c.support.getFollowUpSettings()),
  updateFollowUpSettings: method(
    shape({
      enabled: optional(bool),
      started: optional(bool),
      steps: optional(
        list(
          shape({
            days: int(1, FOLLOW_UP_MAX_DAYS),
            text: text(FOLLOW_UP_MAX_TEXT),
            translations: optional(list(shape({ locale: filled(35), text: text(FOLLOW_UP_MAX_TEXT) }), FOLLOW_UP_MAX_TRANSLATIONS)),
          }),
          FOLLOW_UP_MAX_STEPS
        )
      ),
      solveAfterDays: optional(nullable(int(0, FOLLOW_UP_MAX_DAYS))),
    }),
    (input, c) =>
      c.support.updateFollowUpSettings({
        enabled: input.enabled,
        started: input.started,
        steps: input.steps?.map((step) => ({ days: step.days, text: step.text, translations: step.translations ?? [] })),
        solveAfterDays: input.solveAfterDays,
        agentId: c.agent.id,
        context: c.context,
      })
  ),
  setFollowUp: method(shape({ ticketId: uuid, off: optional(bool), at: optional(nullable(date)) }), (input, c) =>
    c.support.setFollowUp({ ticketId: input.ticketId, agentId: c.agent.id, off: input.off, at: input.at, context: c.context })
  ),
  getBusinessHours: plain((c) => c.support.getBusinessHours()),
  updateBusinessHours: method(
    shape({
      enabled: optional(bool),
      timeZone: optional(nullable(filled(64))),
      week: optional(list(list(shape({ from: filled(5), to: filled(5) }), HOURS_MAX_RANGES), 7)),
      holidays: optional(list(filled(10), HOURS_MAX_HOLIDAYS)),
    }),
    (input, c) =>
      c.support.updateBusinessHours({
        enabled: input.enabled,
        timeZone: input.timeZone,
        week: input.week,
        holidays: input.holidays,
        agentId: c.agent.id,
        context: c.context,
      })
  ),
  getSlaSettings: plain((c) => c.support.getSlaSettings()),
  updateSlaSettings: method(
    shape({
      enabled: optional(bool),
      targets: optional(shape(slaTargets(nullable))),
      rules: optional(
        list(
          shape({
            name: text(SLA_MAX_NAME),
            when: shape({ urgency: optional(oneOf("low", "normal", "high", "urgent")), channel: optional(text(200)), tier: optional(text(200)) }),
            targets: shape(slaTargets((check) => optional(nullable(check)))),
          }),
          SLA_MAX_RULES
        )
      ),
      warnAt: optional(nullable(int(50, 95))),
      escalate: optional(shape({ assignTo: nullable(text(200)), raiseUrgency: bool })),
    }),
    (input, c) =>
      c.support.updateSlaSettings({
        enabled: input.enabled,
        targets: input.targets,
        rules: input.rules?.map((rule) => ({
          name: rule.name,
          when: Object.fromEntries(Object.entries(rule.when).filter(([, v]) => v !== undefined)),
          targets: Object.fromEntries(Object.entries(rule.targets).filter(([, v]) => v !== undefined)),
        })),
        warnAt: input.warnAt,
        escalate: input.escalate,
        agentId: c.agent.id,
        context: c.context,
      })
  ),
  listSavedReplies: plain((c) => c.support.listSavedReplies({ agentId: c.agent.id })),
  saveSavedReply: method(
    shape({
      id: optional(nullable(uuid)),
      title: text(LIBRARY_LIMITS.title),
      body: text(LIBRARY_LIMITS.body),
      shortcut: optional(nullable(text(LIBRARY_LIMITS.shortcut + 1))),
      personal: optional(bool),
    }),
    (input, c) => c.support.saveSavedReply({ ...input, agentId: c.agent.id, context: c.context })
  ),
  deleteSavedReply: method(shape({ id: uuid }), async (input, c) => {
    await c.support.deleteSavedReply({ id: input.id, agentId: c.agent.id, context: c.context });
    return { ok: true };
  }),
  listMacros: plain((c) => c.support.listMacros()),
  saveMacro: method(
    shape({ id: optional(nullable(uuid)), name: text(LIBRARY_LIMITS.title), actions: list(macroAction, LIBRARY_LIMITS.macroActions) }),
    (input, c) => c.support.saveMacro({ ...input, agentId: c.agent.id, context: c.context })
  ),
  deleteMacro: method(shape({ id: uuid }), async (input, c) => {
    await c.support.deleteMacro({ id: input.id, agentId: c.agent.id, context: c.context });
    return { ok: true };
  }),
  applyMacro: method(shape({ ticketId: uuid, macroId: uuid, fillReply: optional(bool) }), async (input, c) => {
    const result = await c.support.applyMacro({ ...input, agentId: c.agent.id, context: c.context });
    return { reply: result.reply, status: result.status, tags: result.tags, applied: result.applied };
  }),
  listTags: plain((c) => c.support.listTags()),
  updateTags: method(shape({ tags: list(text(LIBRARY_LIMITS.tag * 2), LIBRARY_LIMITS.teamTags) }), async (input, c) => ({
    tags: await c.support.updateTags({ tags: input.tags, agentId: c.agent.id, context: c.context }),
  })),
  setTags: method(
    shape({ ticketId: uuid, add: optional(list(text(LIBRARY_LIMITS.tag * 2), LIBRARY_LIMITS.ticketTags)), remove: optional(list(text(LIBRARY_LIMITS.tag * 2), LIBRARY_LIMITS.ticketTags)) }),
    async (input, c) => ({ tags: await c.support.setTags({ ...input, agentId: c.agent.id, context: c.context }) })
  ),
  listFields: plain((c) => c.support.listFields()),
  saveField: method(
    shape({
      key: optional(nullable(text(LIBRARY_LIMITS.fieldKey))),
      label: text(LIBRARY_LIMITS.fieldLabel),
      type: oneOf("text", "choice", "number", "date"),
      appliesTo: oneOf("ticket", "customer"),
      choices: optional(list(text(LIBRARY_LIMITS.choice), LIBRARY_LIMITS.choices)),
      position: optional(int(0, 10_000)),
    }),
    (input, c) => c.support.saveField({ ...input, agentId: c.agent.id, context: c.context })
  ),
  deleteField: method(shape({ key: text(LIBRARY_LIMITS.fieldKey) }), async (input, c) => {
    await c.support.deleteField({ key: input.key, agentId: c.agent.id, context: c.context });
    return { ok: true };
  }),
  setField: method(shape({ ticketId: uuid, key: text(LIBRARY_LIMITS.fieldKey), value: fieldValue }), (input, c) =>
    c.support.setField({ ...input, agentId: c.agent.id, context: c.context })
  ),
  addNote: method(shape({ ticketId: uuid, text: text(20_000), attachmentIds }), async (input, c) => {
    const note = await c.support.addNote({ ticketId: input.ticketId, agentId: c.agent.id, text: input.text, attachmentIds: input.attachmentIds, context: c.context });
    return { id: note.id };
  }),
  assign: method(shape({ ticketId: uuid, assigneeId: nullable(text(200)) }), async (input, c) => {
    if (input.assigneeId !== null && !c.team.some((a) => a.id === input.assigneeId)) {
      throw new SupportError("invalid", "Choose someone on the support team.");
    }
    await c.support.assign({ ticketId: input.ticketId, assigneeId: input.assigneeId, actorId: c.agent.id, context: c.context });
  }),
  setStatus: method(shape({ ticketId: uuid, status: oneOf("open", "waiting", "solved", "spam") }), async (input, c) => {
    await c.support.setStatus({ ticketId: input.ticketId, status: input.status, actorId: c.agent.id, context: c.context });
  }),
  linkCustomer: method(shape({ ticketId: uuid, customerId: nullable(filled(200)) }), async (input, c) => {
    await c.support.linkCustomer({ ticketId: input.ticketId, customerId: input.customerId, actorId: c.agent.id, context: c.context });
  }),
  changeContact: method(shape({ ticketId: uuid, address: text(320) }), async (input, c) => {
    await c.support.changeContact({ ticketId: input.ticketId, address: input.address, actorId: c.agent.id, context: c.context });
  }),
  retry: method(shape({ messageId: uuid }), async (input, c) => {
    const message = await c.support.retry({ messageId: input.messageId, agentId: c.agent.id, context: c.context });
    return { id: message.id, deliveryStatus: message.deliveryStatus };
  }),
  upload: method(
    shape({ ticketId: uuid, file }),
    async (input, c) =>
      fileInfo(
        await c.support.uploadAttachment({
          ticketId: input.ticketId,
          filename: nameOf(input.file),
          contentType: input.file.type,
          bytes: await bytesOf(input.file),
          uploadedBy: c.agent.id,
          context: c.context,
        })
      ),
    "form"
  ),
  uploadForNewTicket: method(
    shape({ file }),
    async (input, c) =>
      fileInfo(
        await c.support.uploadAttachment({
          ticketId: null,
          filename: nameOf(input.file),
          contentType: input.file.type,
          bytes: await bytesOf(input.file),
          uploadedBy: c.agent.id,
          context: c.context,
        })
      ),
    "form"
  ),
  attachmentUrl: method(shape({ id: uuid }), async ({ id }, c) => ({ url: await c.support.attachmentUrl(id, {}) })),
  listAgents: plain((c) => c.team.map(({ id, name }) => ({ id, name }))),
  searchCustomers: method(shape({ query: text(100) }), async ({ query }, c) =>
    query.trim() ? (await c.support.searchCustomers(query.trim())).map(({ id, name }) => ({ id, name })) : []
  ),
  startTicket: method(
    shape({
      channelId: optional(text(100)),
      to: recipient,
      customerId: optional(nullable(filled(200))),
      cc: optional(list(address, 20)),
      subject: optional(text(200)),
      text: text(20_000),
      attachmentIds,
    }),
    async (input, c) => {
      const { ticket } = await c.support.startTicket({
        channelId: input.channelId,
        to: input.to,
        customerId: input.customerId,
        cc: input.cc,
        subject: input.subject,
        text: input.text,
        attachmentIds: input.attachmentIds,
        agentId: c.agent.id,
        context: c.context,
      });
      return { ticketId: ticket.id };
    }
  ),
  listChannels: plain((c) =>
    c.support.listChannels().map((ch) => ({
      id: ch.id,
      kind: ch.kind,
      address: ch.address,
      startBlockedReason: ch.startBlockedReason,
      default: ch.default,
      capabilities: { subject: ch.capabilities.subject, attachments: ch.capabilities.attachments, maxTextLength: ch.capabilities.maxTextLength },
    }))
  ),
  listContacts: method(shape({ customerId: optional(text(200)), search: optional(text(200)) }), (input, c) =>
    c.support.listContacts({ customerId: input.customerId, search: input.search })
  ),
  stats: method(shape({ from: date, to: date, responseTargetMinutes: optional(nullable(num(0, 100_000))) }), (input, c) =>
    c.support.stats({ from: input.from, to: input.to, responseTargetMinutes: input.responseTargetMinutes })
  ),
  listAudit: method(shape({ ...auditFilters, cursor: optional(nullable(text(100))), limit: optional(int(1, 200)) }), (input, c) =>
    c.support.listAudit({ ...input, agentId: c.agent.id, context: c.context })
  ),
  exportAudit: method(shape(auditFilters), (input, c) => c.support.exportAudit({ ...input, agentId: c.agent.id, context: c.context })),
  getAuditSettings: plain((c) => c.support.getAuditSettings()),
  updateAuditSettings: method(shape({ retentionDays: optional(int(1, 100_000)), views: optional(bool) }), (input, c) =>
    c.support.updateAuditSettings({ retentionDays: input.retentionDays, views: input.views, agentId: c.agent.id, context: c.context })
  ),
};

/** The signed-in agent and where the request came from: what every AI write takes. */
const who = (c: AgentCall) => ({ actorId: c.agent.id, context: c.context });

/** AI: `SupportAiClient`. */
const aiMethods: Record<string, Method<AiCall>> = {
  getSettings: plain(async (c) => {
    const settings = await c.ai.getSettings();
    return {
      guidance: settings.guidance,
      topics: settings.topics,
      draftOnArrival: settings.draftOnArrival,
      sources: await c.ai.listKnowledgeSources(),
      actions: await c.ai.listActions(),
      // The switch for the portal's Ask box shows only where there is a portal.
      ...(c.portal ? { selfServe: settings.selfServe } : {}),
    };
  }),
  updateSettings: method(
    shape({ guidance: optional(text(50_000)), topics: optional(list(text(200), 100)), draftOnArrival: optional(bool), selfServe: optional(bool) }),
    (input, c) =>
      c.ai.updateSettings({ guidance: input.guidance, topics: input.topics, draftOnArrival: input.draftOnArrival, selfServe: input.selfServe, ...who(c) })
  ),
  syncKnowledge: plain((c) => c.ai.syncKnowledge(who(c))),
  refine: method(shape({ ticketId: uuid, text: text(20_000), instruction, language: optional(text(35)) }), (input, c) =>
    c.ai.refine({ ticketId: input.ticketId, text: input.text, instruction: input.instruction, language: input.language, ...who(c) })
  ),
  writeUp: method(shape({ ticketId: uuid, notes: text(20_000) }), (input, c) => c.ai.writeUp({ ticketId: input.ticketId, notes: input.notes, ...who(c) })),
  translate: method(shape({ messageId: uuid, to: optional(text(35)) }), (input, c) => c.ai.translate({ messageId: input.messageId, to: input.to })),
  transcribe: method(
    shape({ audio: file, language: optional(text(35)) }),
    async (input, c) => ({ text: (await c.ai.transcribe({ audio: input.audio, language: input.language, ...who(c) })).text }),
    "form"
  ),
  draft: method(shape({ ticketId: uuid }), (input, c) => c.ai.draft({ ticketId: input.ticketId, ...who(c) })),
  discardSuggestion: method(shape({ id: uuid }), async (input, c) => {
    await c.ai.discardSuggestion(input.id, c.agent.id, c.context);
  }),
  answerQuestions: method(
    shape({ ticketId: uuid, suggestionId: uuid, answers: list(shape({ question: text(300), answer: text(20_000), remember: bool }), 4) }),
    (input, c) =>
      c.ai.answerQuestions({
        ticketId: input.ticketId,
        suggestionId: input.suggestionId,
        answers: input.answers.map((a) => ({ question: a.question, answer: a.answer, remember: a.remember })),
        ...who(c),
      })
  ),
  setInsight: method(shape({ ticketId: uuid, topic: optional(text(100)), urgency: optional(oneOf("urgent", "high", "normal", "low")) }), (input, c) =>
    c.ai.setInsight({ ticketId: input.ticketId, topic: input.topic, urgency: input.urgency, ...who(c) })
  ),
  listApprovedAnswers: plain(async (c) => (await c.ai.listApprovedAnswers()).map(({ id, title, text, language }) => ({ id, title, text, language }))),
  saveApprovedAnswer: method(
    shape({
      id: optional(uuid),
      title: text(300),
      text: text(20_000),
      language: optional(nullable(text(35))),
      ticketId: optional(nullable(uuid)),
      gapId: optional(nullable(uuid)),
    }),
    async (input, c) => {
      const saved = await c.ai.saveApprovedAnswer({
        id: input.id,
        title: input.title,
        text: input.text,
        language: input.language,
        ticketId: input.ticketId,
        gapId: input.gapId,
        ...who(c),
      });
      return { id: saved.id, title: saved.title, text: saved.text, language: saved.language };
    }
  ),
  deleteApprovedAnswer: method(shape({ id: uuid }), async (input, c) => {
    await c.ai.deleteApprovedAnswer(input.id, c.agent.id, c.context);
  }),
  generaliseAnswer: method(shape({ ticketId: uuid, text: text(20_000) }), (input, c) =>
    c.ai.generaliseAnswer({ ticketId: input.ticketId, text: input.text, ...who(c) })
  ),
  listGuidanceSuggestions: plain((c) => c.ai.listGuidanceSuggestions()),
  decideGuidanceSuggestion: method(shape({ id: uuid, accept: bool, rule: optional(text(2000)) }), async (input, c) => {
    await c.ai.decideGuidanceSuggestion({ id: input.id, accept: input.accept, rule: input.rule, ...who(c) });
  }),
  listGaps: plain(async (c) =>
    (await c.ai.listGaps()).map(({ id, theme, count, lastSeenAt, tickets }) => ({ id, theme, count, lastSeenAt, tickets }))
  ),
  dismissGap: method(shape({ id: uuid }), async (input, c) => {
    await c.ai.dismissGap({ id: input.id, ...who(c) });
  }),
  draftArticle: method(articleFrom, (input, c) =>
    c.ai.draftArticle("gapId" in input ? { gapId: input.gapId, ...who(c) } : { ticketIds: input.ticketIds, ...who(c) })
  ),
  listActions: method(shape({ ticketId: uuid }), (input, c) => c.ai.ticketActions({ ticketId: input.ticketId })),
  runAction: method(
    shape({ ticketId: uuid, action: filled(63), input: record, suggestionId: optional(nullable(uuid)), text: optional(text(20_000)) }),
    async (input, c) => {
      const { run, text: rewritten } = await c.ai.runAction({
        ticketId: input.ticketId,
        action: input.action,
        input: input.input,
        suggestionId: input.suggestionId,
        text: input.text,
        ...who(c),
      });
      return { run: { id: run.id, status: run.status, summary: run.summary, data: run.data ?? null }, text: rewritten };
    }
  ),
  declineAction: method(shape({ ticketId: uuid, suggestionId: uuid, action: filled(63), text: optional(text(20_000)) }), async (input, c) => {
    const result = await c.ai.declineAction({
      ticketId: input.ticketId,
      suggestionId: input.suggestionId,
      action: input.action,
      text: input.text,
      ...who(c),
    });
    return { text: result.text };
  }),
  setActionEnabled: method(shape({ name: filled(63), enabled: bool }), (input, c) => c.ai.setActionEnabled({ name: input.name, enabled: input.enabled, ...who(c) })),
  getAutopilot: plain((c) => c.ai.getAutopilot()),
  setAutopilotTopic: method(shape({ topic: filled(100), on: bool, mode: optional(oneOf("hold", "immediate")) }), (input, c) =>
    c.ai.setAutopilotTopic({ topic: input.topic, on: input.on, mode: input.mode, ...who(c) })
  ),
  setAutopilot: method(
    shape({ stopped: optional(bool), minDrafts: optional(nullable(int(1, 10_000))), minRate: optional(nullable(num(0, 1))) }),
    (input, c) => c.ai.setAutopilot({ stopped: input.stopped, minDrafts: input.minDrafts, minRate: input.minRate, ...who(c) })
  ),
  autopilotExamples: method(shape({ topic: filled(100), only: optional(oneOf("changed")) }), (input, c) =>
    c.ai.autopilotExamples({ topic: input.topic, only: input.only })
  ),
  holdAutopilotReply: method(shape({ suggestionId: uuid }), async (input, c) => {
    await c.ai.holdAutopilotReply({ suggestionId: input.suggestionId, ...who(c) });
  }),
  flagAutopilotReply: method(shape({ suggestionId: uuid, note: optional(text(2000)) }), async (input, c) => {
    await c.ai.flagAutopilotReply({ suggestionId: input.suggestionId, note: input.note, ...who(c) });
  }),
  insights: method(shape({ from: date, to: date }), (input, c) => c.ai.insights({ from: input.from, to: input.to })),
  listSpikes: plain((c) => c.ai.listSpikes()),
  acknowledgeSpike: method(shape({ id: uuid }), async (input, c) => {
    await c.ai.acknowledgeSpike({ id: input.id, ...who(c) });
  }),
  draftOpening: method(
    shape({ intent: text(2000), customerId: optional(nullable(filled(200))), contactId: optional(nullable(uuid)), channelId: optional(text(100)) }),
    (input, c) => c.ai.draftOpening({ intent: input.intent, customerId: input.customerId, contactId: input.contactId, channelId: input.channelId, ...who(c) })
  ),
  listOutreach: method(shape({ sent: optional(bool) }), (input, c) => c.ai.listOutreach({ sent: input.sent })),
  sendOutreach: method(shape({ id: uuid, subject: optional(text(200)), text: optional(text(20_000)) }), async (input, c) => {
    const sent = await c.ai.sendOutreach({ id: input.id, subject: input.subject, text: input.text, ...who(c) });
    return { ticketId: sent.ticketId };
  }),
  dismissOutreach: method(shape({ id: uuid }), async (input, c) => {
    await c.ai.dismissOutreach({ id: input.id, ...who(c) });
  }),
  holdOutreach: method(shape({ id: uuid }), async (input, c) => {
    await c.ai.holdOutreach({ id: input.id, ...who(c) });
  }),
  flagOutreach: method(shape({ id: uuid, note: optional(text(2000)) }), async (input, c) => {
    await c.ai.flagOutreach({ id: input.id, note: input.note, ...who(c) });
  }),
  getOutreachKinds: plain((c) => c.ai.getOutreachKinds()),
  setOutreachKind: method(shape({ kind: filled(60), on: bool }), (input, c) => c.ai.setOutreachKind({ kind: input.kind, on: input.on, ...who(c) })),
  previewBroadcast: method(shape({ spikeId: uuid }), (input, c) => c.ai.previewBroadcast({ spikeId: input.spikeId, ...who(c) })),
  draftBroadcast: method(shape({ spikeId: uuid, intent: text(2000) }), async (input, c) => {
    const draft = await c.ai.draftBroadcast({ spikeId: input.spikeId, intent: input.intent, ...who(c) });
    return { subject: draft.subject, text: draft.text };
  }),
  sendBroadcast: method(shape({ spikeId: uuid, subject: text(200), text: text(20_000) }), (input, c) =>
    c.ai.sendBroadcast({ spikeId: input.spikeId, subject: input.subject, text: input.text, ...who(c) })
  ),
};

/** The portal: `SupportPortalClient`. Always the signed-in customer's own requests. */
const portalMethods: Record<string, Method<PortalCall>> = {
  list: plain((c) => c.support.portal.list({ customerId: c.who.customerId, userId: c.onlyUserId, readerId: c.who.userId })),
  get: method(shape({ id: uuid }), (input, c) =>
    c.support.portal.get({ ticketId: input.id, customerId: c.who.customerId, userId: c.onlyUserId, readerId: c.who.userId })
  ),
  upload: method(
    shape({ file }),
    async (input, c) =>
      c.support.portal.upload({
        userId: c.who.userId,
        filename: nameOf(input.file),
        contentType: input.file.type,
        bytes: await bytesOf(input.file),
      }),
    "form"
  ),
  create: method(shape({ subject: text(200), text: text(10_000), attachmentIds: optional(list(uuid, 20)) }), async (input, c) => {
    const created = await c.support.portal.create({
      customerId: c.who.customerId,
      userId: c.who.userId,
      email: emailOf(c.who),
      name: c.who.name,
      locale: c.who.locale,
      subject: input.subject,
      text: input.text,
      attachmentIds: input.attachmentIds,
    });
    return { id: created.id };
  }),
  reply: method(shape({ ticketId: uuid, text: text(10_000), attachmentIds: optional(list(uuid, 20)) }), async (input, c) => {
    const message = await c.support.portal.reply({
      ticketId: input.ticketId,
      customerId: c.who.customerId,
      userId: c.who.userId,
      email: emailOf(c.who),
      name: c.who.name,
      onlyOwn: c.onlyUserId !== null,
      text: input.text,
      attachmentIds: input.attachmentIds,
    });
    return { id: message.id };
  }),
  attachmentUrl: method(shape({ id: uuid }), async (input, c) => ({
    url: await c.support.attachmentUrl(input.id, { customerId: c.who.customerId, userId: c.onlyUserId }),
  })),
  ask: method(shape({ question: text(2000), sessionId: optional(nullable(uuid)) }), async (input, c) => {
    const result = await c.support.portal.ask({
      customerId: c.who.customerId,
      userId: c.who.userId,
      question: input.question,
      sessionId: input.sessionId,
      language: c.who.locale,
    });
    if (result.kind !== "answer") return result;
    return {
      sessionId: result.sessionId,
      kind: result.kind,
      text: result.text,
      // Help articles keep their links. Anything else (the account's facts, approved answers) only says what it was.
      sources: result.sources.map((source) => (source.type === "knowledge" ? source : { type: source.type, id: source.id, title: source.title })),
    };
  }),
  rateAnswer: method(shape({ sessionId: uuid, helpful: bool }), async (input, c) => {
    await c.support.portal.rateAnswer({ customerId: c.who.customerId, userId: c.who.userId, sessionId: input.sessionId, helpful: input.helpful });
  }),
  escalate: method(shape({ sessionId: uuid, text: optional(text(10_000)) }), async (input, c) => {
    const created = await c.support.portal.escalate({
      customerId: c.who.customerId,
      userId: c.who.userId,
      email: emailOf(c.who),
      name: c.who.name,
      locale: c.who.locale,
      sessionId: input.sessionId,
      text: input.text?.trim() ? input.text : undefined,
    });
    return { id: created.id };
  }),
};

/** The `support.ai` methods this route calls, as `supportAi()` defines them. */
/** The agent behind an AI call, and where the request came from. */
type Who = { actorId: string; context?: RequestContext | null };

type SupportAiMethods = {
  getSettings(): Promise<{ guidance: string; topics: string[]; draftOnArrival: boolean; selfServe: boolean }>;
  updateSettings(patch: { guidance?: string; topics?: string[]; draftOnArrival?: boolean; selfServe?: boolean } & Who): Promise<unknown>;
  listKnowledgeSources(): Promise<unknown>;
  syncKnowledge(input: Who): Promise<unknown>;
  listActions(): Promise<unknown>;
  refine(input: { ticketId: string; text: string; instruction: "shorter" | "friendlier" | "formal" | "translate" | { custom: string }; language?: string } & Who): Promise<unknown>;
  writeUp(input: { ticketId: string; notes: string } & Who): Promise<unknown>;
  translate(input: { messageId: string; to?: string }): Promise<unknown>;
  transcribe(input: { audio: Blob; language?: string } & Who): Promise<{ text: string }>;
  draft(input: { ticketId: string } & Who): Promise<unknown>;
  discardSuggestion(id: string, actorId: string, context?: RequestContext | null): Promise<unknown>;
  answerQuestions(input: { ticketId: string; suggestionId: string; answers: { question: string; answer: string; remember: boolean }[] } & Who): Promise<unknown>;
  setInsight(input: { ticketId: string; topic?: string; urgency?: Urgency } & Who): Promise<unknown>;
  listApprovedAnswers(): Promise<{ id: string; title: string; text: string; language: string | null }[]>;
  saveApprovedAnswer(input: {
    id?: string;
    title: string;
    text: string;
    language?: string | null;
    ticketId?: string | null;
    gapId?: string | null;
  } & Who): Promise<{ id: string; title: string; text: string; language: string | null }>;
  deleteApprovedAnswer(id: string, actorId: string, context?: RequestContext | null): Promise<unknown>;
  generaliseAnswer(input: { ticketId: string; text: string } & Who): Promise<unknown>;
  listGuidanceSuggestions(): Promise<unknown>;
  decideGuidanceSuggestion(input: { id: string; accept: boolean; rule?: string } & Who): Promise<unknown>;
  listGaps(): Promise<{ id: string; theme: string; count: number; lastSeenAt: Date | null; tickets: unknown[] }[]>;
  dismissGap(input: { id: string } & Who): Promise<unknown>;
  draftArticle(input: ({ gapId: string } | { ticketIds: string[] }) & Who): Promise<unknown>;
  ticketActions(input: { ticketId: string }): Promise<unknown>;
  runAction(input: {
    ticketId: string;
    action: string;
    input: unknown;
    suggestionId?: string | null;
    text?: string;
  } & Who): Promise<{ run: { id: string; status: string; summary: string | null; data?: unknown }; text: string | null }>;
  declineAction(input: { ticketId: string; suggestionId: string; action: string; text?: string } & Who): Promise<{ text: string | null }>;
  setActionEnabled(input: { name: string; enabled: boolean } & Who): Promise<unknown>;
  getAutopilot(): Promise<unknown>;
  setAutopilotTopic(input: { topic: string; on: boolean; mode?: "hold" | "immediate" } & Who): Promise<unknown>;
  setAutopilot(input: { stopped?: boolean; minDrafts?: number | null; minRate?: number | null } & Who): Promise<unknown>;
  autopilotExamples(input: { topic: string; only?: "changed" }): Promise<unknown>;
  holdAutopilotReply(input: { suggestionId: string } & Who): Promise<unknown>;
  flagAutopilotReply(input: { suggestionId: string; note?: string } & Who): Promise<unknown>;
  insights(input: { from: Date; to: Date }): Promise<unknown>;
  listSpikes(): Promise<unknown>;
  acknowledgeSpike(input: { id: string } & Who): Promise<unknown>;
  draftOpening(input: { intent: string; customerId?: string | null; contactId?: string | null; channelId?: string } & Who): Promise<unknown>;
  listOutreach(input: { sent?: boolean }): Promise<unknown>;
  sendOutreach(input: { id: string; subject?: string; text?: string } & Who): Promise<{ ticketId: string }>;
  dismissOutreach(input: { id: string } & Who): Promise<unknown>;
  holdOutreach(input: { id: string } & Who): Promise<unknown>;
  flagOutreach(input: { id: string; note?: string } & Who): Promise<unknown>;
  getOutreachKinds(): Promise<unknown>;
  setOutreachKind(input: { kind: string; on: boolean } & Who): Promise<unknown>;
  previewBroadcast(input: { spikeId: string } & Who): Promise<unknown>;
  draftBroadcast(input: { spikeId: string; intent: string } & Who): Promise<{ subject: string; text: string }>;
  sendBroadcast(input: { spikeId: string; subject: string; text: string } & Who): Promise<unknown>;
};
