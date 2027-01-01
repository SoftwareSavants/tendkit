import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSupportHandler, type SupportCustomer, type SupportHandlerOptions, type SupportService } from "../registry/support/handler";
import { diskStorage } from "../registry/support/storage/disk";
import { SUPPORT_PERMISSIONS } from "../registry/support/roles";
import { createSupportClient, createSupportPortalClient, getSupportSession } from "../registry/support-ui/fetch-client";
import { DRAFT, setupAi } from "./ai-helpers";
import { HOUR, emailCapabilities, fakeChannel, inbound, setup } from "./helpers";

const ORIGIN = "https://app.acme.test";
const CRON_SECRET = "cron-secret-for-tests-0123456789abcdef";
const FILES_SECRET = "files-secret-for-tests-0123456789abcdef";

/** Who each test session is, on the portal. */
const customers = new Map<string, SupportCustomer>([
  ["usr_emma", { customerId: "cus_northwind", userId: "usr_emma", email: "emma@northwind.test", name: "Emma Clarke" }],
  ["usr_yusuf", { customerId: "cus_northwind", userId: "usr_yusuf", email: "yusuf@northwind.test", name: "Yusuf" }],
  ["usr_yusuf_admin", { customerId: "cus_northwind", userId: "usr_yusuf", email: "yusuf@northwind.test", name: "Yusuf", seesAll: true }],
  ["usr_lucas", { customerId: "cus_lumen", userId: "usr_lucas", email: "lucas@lumen.test", name: "Lucas" }],
]);

/** The session cookie: an agent's id or a customer's user id. */
const session = (request: Request) => /(?:^|;\s*)session=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1] ?? null;

function mount(support: SupportService, options: Partial<SupportHandlerOptions> = {}) {
  const logs: { level: string; message: string; data?: Record<string, unknown> }[] = [];
  const handler = createSupportHandler({
    support,
    agent: async (request) => {
      const id = session(request);
      return id ? { id } : null;
    },
    customer: async (request) => customers.get(session(request) ?? "") ?? null,
    cronSecret: CRON_SECRET,
    log: (level, message, data) => void logs.push({ level, message, data }),
    ...options,
  });
  /** fetch for the clients: straight into the handler, signed in as `as`. */
  const fetchAs = (as: string | null) => async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    if (as) headers.set("cookie", `session=${as}`);
    return handler(new Request(new URL(url, ORIGIN), { ...init, headers }));
  };
  return {
    handler,
    logs,
    fetchAs,
    inbox: (as = "agent_a", ai = false) => createSupportClient({ ai, fetch: fetchAs(as) }),
    portal: (as = "usr_emma") => createSupportPortalClient({ fetch: fetchAs(as) }),
  };
}

/** A call as your own pages make it: POST, the header, the session cookie. */
function call(path: string, body?: unknown, options: { as?: string | null; method?: string } = {}) {
  const headers = new Headers({ "x-tendkit": "1", "sec-fetch-site": "same-origin" });
  const as = options.as === undefined ? "agent_a" : options.as;
  if (as) headers.set("cookie", `session=${as}`);
  if (body !== undefined && !(body instanceof FormData)) headers.set("content-type", "application/json");
  const payload = body === undefined || body instanceof FormData || typeof body === "string" ? body : JSON.stringify(body);
  return new Request(`${ORIGIN}/api/support/${path}`, { method: options.method ?? "POST", headers, body: payload });
}

const read = async (response: Response) => ({ status: response.status, body: await response.json() });

async function receive(t: { support: { ingest: SupportService["ingest"] }; now: () => Date }, partial: Parameters<typeof inbound>[0] = {}) {
  const result = await t.support.ingest("email", { type: "message", message: inbound({ receivedAt: t.now(), ...partial }) });
  return (result as { ticketId: string }).ticketId;
}

describe("the clients over the route", () => {
  it("run the inbox and the portal end to end, with dates as ISO strings", async () => {
    const t = await setup();
    const app = mount(t.support);
    const ticketId = await receive(t);
    const inbox = app.inbox();

    expect(await inbox.counts()).toMatchObject({ open: 1, unassigned: 1, mine: 0 });
    expect((await inbox.listTickets({ status: "open", page: 1, pageSize: 25 })).items.map((item) => item.id)).toEqual([ticketId]);
    const detail = await inbox.getTicket(ticketId);
    expect(detail.ticket.createdAt).toBe("2026-11-03T09:00:00.000Z");

    const file = await inbox.upload({ ticketId, file: new File(["%PDF-1.7 invoice"], "Invoice 1042.pdf", { type: "application/pdf" }) });
    expect(file).toEqual({ id: expect.any(String), filename: "Invoice 1042.pdf", contentType: "application/pdf", size: 16 });
    expect(await inbox.reply({ ticketId, text: "Here is the invoice.", attachmentIds: [file.id], status: "waiting" })).toEqual({
      id: expect.any(String),
      deliveryStatus: "sent",
    });
    expect(t.email.sent.at(-1)!.attachments!.map((a) => [a.filename, new TextDecoder().decode(a.content)])).toEqual([["Invoice 1042.pdf", "%PDF-1.7 invoice"]]);

    // The reply assigned it to its sender: "me" is whoever is signed in.
    const waiting = { status: "waiting", assignee: "me", page: 1, pageSize: 25 } as const;
    expect((await inbox.listTickets(waiting)).total).toBe(1);
    expect((await app.inbox("agent_k").listTickets(waiting)).total).toBe(0);
    const stats = await inbox.stats!({ from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-11-04T00:00:00Z"), responseTargetMinutes: 60 });
    expect(stats).toMatchObject({ from: "2026-11-01T00:00:00.000Z", current: { opened: 1 } });

    const portal = app.portal("usr_emma");
    expect((await portal.list()).items.map((item) => item.id)).toEqual([ticketId]);
    const answer = (await portal.get(ticketId)).messages.find((m) => m.kind === "outbound")!;
    expect(answer).toMatchObject({ author: "Daniel", attachments: [{ id: file.id, filename: "Invoice 1042.pdf" }] });
    expect(await portal.attachmentUrl({ id: file.id })).toMatch(/^https:\/\/files\.test\/.+Invoice_1042\.pdf$/);
    await portal.reply({ ticketId, text: "Thanks, that's the one." });
    expect((await inbox.getTicket(ticketId)).ticket.status).toBe("open");

    // Customers attach files too: to a reply, and to a new request.
    const photo = await portal.upload!({ file: new File(["png"], "Card error.png", { type: "image/png" }) });
    expect(photo).toEqual({ id: expect.any(String), filename: "Card error.png", contentType: "image/png", size: 3 });
    await portal.reply({ ticketId, text: "The card is refused now.", attachmentIds: [photo.id] });
    const scan = await portal.upload!({ file: new File(["pdf"], "scan.pdf", { type: "application/pdf" }) });
    const created = await portal.create({ subject: "A second card", text: "Here is its contract.", attachmentIds: [scan.id] });
    for (const [id, file] of [[ticketId, photo], [created.id, scan]] as const) {
      const last = (await inbox.getTicket(id)).timeline.flatMap((entry) => (entry.type === "message" ? [entry.message] : [])).at(-1)!;
      expect(last.attachments).toMatchObject([{ id: file.id, filename: file.filename }]);
    }
  });
});

describe("security", () => {
  it("takes who is acting from the session, never from the request", async () => {
    const t = await setup({ acknowledgement: undefined });
    const app = mount(t.support);
    const ticketId = await receive(t);
    const lucasTicket = await receive(t, { from: "lucas@lumen.test", subject: "Invoice question" });

    // agent_a, naming agent_k in every field that could say who acted.
    const sent = await read(await app.handler(call("agent/reply", { ticketId, text: "On it.", agentId: "agent_k", actorId: "agent_k", authorId: "agent_k" })));
    await app.handler(call("agent/setStatus", { ticketId, status: "solved", actorId: "agent_k" }));
    const form = new FormData();
    form.set("ticketId", ticketId);
    form.set("uploadedBy", "agent_k");
    form.set("file", new File(["hi"], "hello.txt", { type: "text/plain" }));
    const uploaded = await read(await app.handler(call("agent/upload", form)));

    const detail = await t.support.getTicket(ticketId, "agent_a");
    const message = detail.timeline.find((entry) => entry.type === "message" && entry.message.id === sent.body.id);
    expect(message?.type === "message" && message.message.authorId).toBe("agent_a");
    const events = detail.timeline.flatMap((entry) => (entry.type === "event" ? [entry.event.actorId] : []));
    expect(events.length).toBeGreaterThan(0);
    expect(new Set(events)).toEqual(new Set(["agent_a"]));
    expect((await t.store.getAttachment(uploaded.body.id))!.uploadedBy).toBe("agent_a");

    // Emma, naming Lucas's account and person.
    const spoofed = { customerId: "cus_lumen", userId: "usr_lucas", email: "lucas@lumen.test", name: "Lucas", readerId: "usr_lucas", onlyOwn: false };
    const created = await read(await app.handler(call("portal/create", { ...spoofed, subject: "Card declined", text: "Our card was declined." }, { as: "usr_emma" })));
    const filed = await t.support.getTicket(created.body.id, "agent_a");
    expect(filed.ticket.customerId).toBe("cus_northwind");
    expect(filed.contact.identities).toEqual([{ kind: "email", value: "emma@northwind.test" }]);
    const listed = await read(await app.handler(call("portal/list", spoofed, { as: "usr_emma" })));
    expect(listed.body.items.map((item: { id: string }) => item.id).sort()).toEqual([ticketId, created.body.id].sort());
    expect(listed.body.items.map((item: { id: string }) => item.id)).not.toContain(lucasTicket);
  });

  it("shows customers only their own requests and files", async () => {
    const t = await setup({ acknowledgement: undefined });
    const app = mount(t.support);
    const ticketId = await receive(t);
    const inbox = app.inbox();
    const shared = await inbox.upload({ ticketId, file: new File(["receipt"], "receipt.txt", { type: "text/plain" }) });
    await inbox.reply({ ticketId, text: "Your receipt is attached.", attachmentIds: [shared.id], status: "waiting" });
    const internal = await inbox.upload({ ticketId, file: new File(["notes"], "internal.txt", { type: "text/plain" }) });
    await inbox.addNote({ ticketId, text: "Refund approved by finance.", attachmentIds: [internal.id] });

    const emma = app.portal("usr_emma");
    expect((await emma.list()).items.map((item) => item.id)).toEqual([ticketId]);
    expect(await emma.attachmentUrl({ id: shared.id })).toContain("receipt.txt");
    await expect(emma.attachmentUrl({ id: internal.id })).rejects.toMatchObject({ status: 404 });

    // Another account: nothing of Northwind's, by any route.
    const lucas = app.portal("usr_lucas");
    expect((await lucas.list()).items).toEqual([]);
    await expect(lucas.get(ticketId)).rejects.toMatchObject({ status: 404, message: "Request not found." });
    await expect(lucas.attachmentUrl({ id: shared.id })).rejects.toMatchObject({ status: 404 });
    await expect(lucas.reply({ ticketId, text: "Hello?" })).rejects.toMatchObject({ status: 404 });

    // Emma's colleague sees her request only once he sees the whole account, and never the note's file.
    const yusuf = app.portal("usr_yusuf");
    expect((await yusuf.list()).items).toEqual([]);
    await expect(yusuf.get(ticketId)).rejects.toMatchObject({ status: 404 });
    await expect(yusuf.attachmentUrl({ id: shared.id })).rejects.toMatchObject({ status: 404 });
    await expect(yusuf.reply({ ticketId, text: "Any news?" })).rejects.toMatchObject({ status: 404 });
    const admin = app.portal("usr_yusuf_admin");
    expect((await admin.list()).items.map((item) => item.id)).toEqual([ticketId]);
    expect((await admin.get(ticketId)).ticket.id).toBe(ticketId);
    expect(await admin.attachmentUrl({ id: shared.id })).toContain("receipt.txt");
    await expect(admin.attachmentUrl({ id: internal.id })).rejects.toMatchObject({ status: 404 });
    await admin.reply({ ticketId, text: "Emma is away this week, I'm following up." });

    // Nor can one send a file another uploaded: whose it is comes from the session.
    const form = new FormData();
    form.set("userId", "usr_yusuf");
    form.set("uploadedBy", "usr_yusuf");
    form.set("file", new File(["mine"], "mine.txt", { type: "text/plain" }));
    const mine = await read(await app.handler(call("portal/upload", form, { as: "usr_emma" })));
    await expect(admin.reply({ ticketId, text: "See this.", attachmentIds: [mine.body.id] })).rejects.toMatchObject({ status: 400, message: "Attachment not found." });
    await emma.reply({ ticketId, text: "See this.", attachmentIds: [mine.body.id] });
    expect((await app.handler(call("portal/upload", form, { as: null }))).status).toBe(401);
  });

  it("lets in only your support team, and the portal only signed-in customers", async () => {
    const t = await setup();
    const app = mount(t.support);
    expect(await read(await app.handler(call("agent/counts", undefined, { as: null })))).toEqual({
      status: 401,
      body: { error: { code: "unauthorized", message: "Sign in to use the support inbox." } },
    });
    expect((await app.handler(call("agent/counts", undefined, { as: "usr_emma" }))).status).toBe(403);
    expect((await app.handler(call("agent/listAgents", undefined, { as: "agent_x" }))).status).toBe(403);
    expect((await app.handler(call("agent/counts"))).status).toBe(200);
    expect(await getSupportSession({ fetch: app.fetchAs("agent_k") })).toEqual({ id: "agent_k", ai: false, role: "admin", permissions: [...SUPPORT_PERMISSIONS] });
    await expect(getSupportSession({ fetch: app.fetchAs("usr_emma") })).rejects.toMatchObject({ status: 403 });

    expect((await app.handler(call("portal/list", undefined, { as: null }))).status).toBe(401);
    expect((await app.handler(call("portal/list", undefined, { as: "usr_emma" }))).status).toBe(200);
    const inboxOnly = mount(t.support, { customer: undefined });
    expect((await inboxOnly.handler(call("portal/list", undefined, { as: "usr_emma" }))).status).toBe(404);

    // An empty id from your session code is a bug, never a way in.
    const broken = mount(t.support, { agent: async () => ({ id: "" }), customer: async () => ({ customerId: "", userId: "", email: "" }) });
    expect((await broken.handler(call("agent/listAgents"))).status).toBe(500);
    expect((await broken.handler(call("portal/list", undefined, { as: "usr_emma" }))).status).toBe(500);
  });

  it("refuses calls another site could make, and allows no CORS", async () => {
    const t = await setup();
    const app = mount(t.support);
    const request = (headers: Record<string, string>, path = "agent/counts", method = "POST") =>
      new Request(`${ORIGIN}/api/support/${path}`, { method, headers: { cookie: "session=agent_a", ...headers } });

    // A form or an image on another site can't add the header.
    expect(await read(await app.handler(request({})))).toEqual({
      status: 403,
      body: { error: { code: "forbidden", message: "Requests need the header x-tendkit: 1. The Tendkit clients send it." } },
    });
    expect((await app.handler(request({ cookie: "session=usr_emma" }, "portal/list"))).status).toBe(403);
    // A script on another site is refused on the browser's word for where it runs.
    expect((await app.handler(request({ "x-tendkit": "1", "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await app.handler(request({ "x-tendkit": "1", "sec-fetch-site": "cross-site", cookie: "session=usr_emma" }, "portal/list"))).status).toBe(403);
    expect((await app.handler(request({ "x-tendkit": "1", "sec-fetch-site": "same-origin" }))).status).toBe(200);

    const preflight = await app.handler(
      request({ origin: "https://elsewhere.test", "access-control-request-method": "POST", "access-control-request-headers": "x-tendkit" }, "agent/counts", "OPTIONS")
    );
    expect(preflight.status).toBe(405);
    const get = await app.handler(request({ "x-tendkit": "1" }, "agent/counts", "GET"));
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
    for (const response of [preflight, get, await app.handler(request({ "x-tendkit": "1" }))]) {
      expect([...response.headers.keys()].filter((name) => name.startsWith("access-control-"))).toEqual([]);
    }
  });

  it("runs scheduled work only for the cron secret", async () => {
    const t = await setup();
    const app = mount(t.support);
    const cron = (authorization?: string, method = "GET") =>
      app.handler(new Request(`${ORIGIN}/api/support/cron`, { method, headers: authorization ? { authorization } : {} }));

    expect((await cron()).status).toBe(401);
    expect((await cron("Bearer wrong")).status).toBe(401);
    expect((await cron(`Bearer ${CRON_SECRET}x`)).status).toBe(401);
    expect((await cron(CRON_SECRET)).status).toBe(401);
    expect(await read(await cron(`Bearer ${CRON_SECRET}`))).toEqual({ status: 200, body: { channels: {}, staleFailed: 0 } });
    expect((await cron(`Bearer ${CRON_SECRET}`, "POST")).status).toBe(200);
    expect((await cron(`Bearer ${CRON_SECRET}`, "DELETE")).status).toBe(405);

    const noCron = mount(t.support, { cronSecret: undefined });
    expect((await noCron.handler(new Request(`${ORIGIN}/api/support/cron`, { headers: { authorization: `Bearer ${CRON_SECRET}` } }))).status).toBe(404);
  });

  it("hands webhooks to the channel untouched", async () => {
    let seen: { method: string; body: string; signature: string | null } | null = null;
    const email = fakeChannel({
      async webhook(request) {
        seen = { method: request.method, body: await request.text(), signature: request.headers.get("webhook-signature") };
        return { events: [], response: new Response("accepted", { status: 202 }) };
      },
    });
    const t = await setup({}, [email.channel]);
    const app = mount(t.support);
    const body = '{"type":"email.received","data":{"id":"evt_1"}}';
    const response = await app.handler(new Request(`${ORIGIN}/api/support/webhooks/email`, { method: "POST", headers: { "webhook-signature": "v1,abc" }, body }));
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("accepted");
    expect(seen).toEqual({ method: "POST", body, signature: "v1,abc" });
    expect((await app.handler(new Request(`${ORIGIN}/api/support/webhooks/sms`, { method: "POST", body }))).status).toBe(404);
    expect((await app.handler(new Request(`${ORIGIN}/api/support/webhooks/email`, { method: "PUT", body }))).status).toBe(405);
  });
});

describe("requests and errors", () => {
  it("routes only the methods it has, by POST", async () => {
    const t = await setup();
    const app = mount(t.support);
    for (const path of ["agent/deleteEverything", "agent/constructor", "agent/__proto__", "agent/ai", "agent/listTickets/extra", "portal/listTickets", "files", "elsewhere"]) {
      expect((await app.handler(call(path, {}))).status, path).toBe(404);
    }
    expect((await app.handler(new Request(`${ORIGIN}/api/other/agent/counts`, { method: "POST" }))).status).toBe(404);
    // Without `ai` on the service, the AI routes don't exist.
    expect(await read(await app.handler(call("agent/ai/getSettings")))).toEqual({
      status: 404,
      body: { error: { code: "not_found", message: "AI isn't set up for the support inbox." } },
    });
  });

  it("checks every field it takes and drops the rest", async () => {
    const t = await setup();
    const app = mount(t.support);
    const ticketId = await receive(t);
    const refused: [string, unknown, string][] = [
      ["agent/getTicket", { id: "1 OR 1=1" }, '"id" must be a UUID.'],
      ["agent/getTicket", {}, 'Missing "id".'],
      ["agent/getTicket", ["not", "an", "object"], "The request body must be an object."],
      ["agent/reply", { ticketId, text: 42 }, '"text" must be a string.'],
      ["agent/reply", { ticketId, text: "x".repeat(20_001) }, '"text" must be 20,000 characters or fewer.'],
      ["agent/reply", { ticketId, text: "Hi", cc: [{ address: ["emma@northwind.test"] }] }, '"cc[0].address" must be a string.'],
      ["agent/reply", { ticketId, text: "Hi", attachmentIds: Array(21).fill(ticketId) }, '"attachmentIds" can have at most 20 items.'],
      ["agent/setStatus", { ticketId, status: "closed" }, '"status" must be one of "open", "waiting", "solved", "spam".'],
      ["agent/listTickets", { page: 0, pageSize: 25 }, '"page" must be a whole number from 1 to 100000.'],
      ["agent/stats", { from: "last week", to: "2026-11-04T00:00:00Z" }, '"from" must be an ISO 8601 date, such as 2026-11-03T09:00:00Z.'],
      ["agent/stats", { from: "2026-11-01T00:00:00", to: "2026-11-04T00:00:00Z" }, '"from" must be an ISO 8601 date, such as 2026-11-03T09:00:00Z.'],
      ["agent/assign", { ticketId, assigneeId: "usr_emma" }, "Choose someone on the support team."],
      ["agent/linkCustomer", { ticketId, customerId: " " }, '"customerId" can\'t be empty.'],
      ["agent/startTicket", { to: { contactId: "emma" }, text: "Hi" }, '"to.contactId" must be a UUID.'],
    ];
    for (const [path, body, message] of refused) {
      expect(await read(await app.handler(call(path, body))), path).toEqual({ status: 400, body: { error: { code: "invalid", message } } });
    }
    expect((await read(await app.handler(call("agent/reply", "{ticketId:")))).body.error.message).toBe("The request body must be JSON.");

    // Ids are matched the same on every database, whatever their case.
    expect((await app.handler(call("agent/getTicket", { id: ticketId.toUpperCase() }))).status).toBe(200);
    // Dates arrive as ISO strings and reach the service as dates.
    const stats = await read(await app.handler(call("agent/stats", { from: "2026-11-01", to: "2026-11-04T00:00:00+00:00", responseTargetMinutes: 60 })));
    expect(stats.body).toMatchObject({ from: "2026-11-01T00:00:00.000Z", to: "2026-11-04T00:00:00.000Z", responseTargetMinutes: 60, current: { opened: 1 } });
    // A malformed id is refused before the database sees it: no error was logged.
    expect(app.logs).toEqual([]);
  });

  it("answers service errors with their status and message, and hides anything else", async () => {
    const email = fakeChannel({ capabilities: { ...emailCapabilities, replyWindowHours: 24 } });
    const t = await setup({}, [email.channel]);
    const app = mount(t.support, { maxUploadBytes: 1024 });
    const ticketId = await receive(t);

    expect(await read(await app.handler(call("agent/getTicket", { id: crypto.randomUUID() })))).toEqual({
      status: 404,
      body: { error: { code: "not_found", message: "Ticket not found" } },
    });
    expect((await read(await app.handler(call("agent/addNote", { ticketId, text: "  " })))).body).toEqual({
      error: { code: "invalid", message: "Write a note first." },
    });
    await expect(app.inbox().upload({ ticketId, file: new File([new Uint8Array(2048)], "scan.png", { type: "image/png" }) })).rejects.toMatchObject({
      status: 413,
      message: "Files can be up to 1 KB.",
    });
    const huge = new Request(`${ORIGIN}/api/support/agent/addNote`, {
      method: "POST",
      headers: { cookie: "session=agent_a", "x-tendkit": "1", "content-type": "application/json" },
      body: JSON.stringify({ ticketId, text: "x".repeat(1_100_000) }),
    });
    expect((await read(await app.handler(huge))).status).toBe(413);
    t.advance(25 * HOUR);
    expect(await read(await app.handler(call("agent/reply", { ticketId, text: "Still there?" })))).toEqual({
      status: 409,
      body: { error: { code: "reply_window_closed", message: "The customer hasn't written in the last 24 hours." } },
    });

    const failing = mount(t.support, {
      agent: async () => {
        throw new Error("connect ECONNREFUSED 10.0.0.5:5432");
      },
    });
    const response = await failing.handler(call("agent/counts"));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: { code: "internal", message: "Something went wrong. Try again." } });
    expect(text).not.toContain("10.0.0.5");
    expect(failing.logs).toMatchObject([{ level: "error", message: "request failed", data: { path: "/api/support/agent/counts" } }]);
    expect(String(failing.logs[0]!.data!.error)).toContain("ECONNREFUSED");
  });
});

describe("send later over the route", () => {
  it("schedules, lists, edits, sends and cancels as the signed-in agent, with dates as ISO strings", async () => {
    const t = await setup({ acknowledgement: undefined });
    const app = mount(t.support);
    const ticketId = await receive(t);
    t.advance(HOUR);
    const daniel = app.inbox("agent_a");
    const priya = app.inbox("agent_k");

    // Naming Priya as the author changes nothing: Daniel is signed in.
    const scheduled = await read(
      await app.handler(call("agent/scheduleReply", { ticketId, text: "Hi Emma, it left on Monday.", sendAt: "2026-11-04T09:00:00+01:00", agentId: "agent_k", authorId: "agent_k" }))
    );
    expect(scheduled).toEqual({ status: 200, body: { id: expect.any(String), sendAt: "2026-11-04T08:00:00.000Z" } });
    const { id } = scheduled.body;
    expect((await daniel.listTickets({ status: "open", page: 1, pageSize: 25 })).items[0]).toMatchObject({ id: ticketId, scheduledAt: "2026-11-04T08:00:00.000Z" });
    expect((await priya.getTicket(ticketId)).scheduledReplies).toEqual([
      expect.objectContaining({ id, authorId: "agent_a", author: expect.objectContaining({ name: "Daniel Kim" }), sendAt: "2026-11-04T08:00:00.000Z", state: "scheduled" }),
    ]);

    // Priya edits it and sends it now: it goes as Daniel's.
    expect(await priya.editScheduledReply!({ id, text: "Hi Emma, it left on Monday and arrives Thursday.", sendAt: new Date("2026-11-04T10:00:00Z") })).toEqual({
      id,
      sendAt: "2026-11-04T10:00:00.000Z",
    });
    expect(await priya.sendScheduledReply!({ id })).toEqual({ id: expect.any(String), deliveryStatus: "sent" });
    expect(t.email.sent.at(-1)!.text).toBe("Hi Emma, it left on Monday and arrives Thursday.\n\nDaniel");
    await expect(priya.cancelScheduledReply!({ id })).rejects.toMatchObject({ status: 404, message: "This scheduled reply was sent or cancelled." });

    const next = await priya.scheduleReply!({ ticketId, text: "Anything else?", attachmentIds: [], status: "waiting", sendAt: new Date("2026-11-05T09:00:00Z") });
    expect((await priya.getTicket(ticketId)).scheduledReplies).toMatchObject([{ id: next.id, authorId: "agent_k" }]);
    expect(await daniel.cancelScheduledReply!({ id: next.id })).toEqual({ ok: true });
    expect((await daniel.getTicket(ticketId)).scheduledReplies).toEqual([]);

    const refused: [string, unknown, string][] = [
      ["agent/scheduleReply", { ticketId, text: "Later." }, 'Missing "sendAt".'],
      ["agent/scheduleReply", { ticketId, text: "Later.", sendAt: "tomorrow at 9" }, '"sendAt" must be an ISO 8601 date, such as 2026-11-03T09:00:00Z.'],
      ["agent/scheduleReply", { ticketId, text: "Later.", sendAt: "2026-11-04T09:00:00Z", status: "spam" }, '"status" must be one of "open", "waiting", "solved".'],
      ["agent/scheduleReply", { ticketId, text: "Later.", sendAt: "2026-11-03T08:00:00Z" }, "Choose a time in the future."],
      ["agent/editScheduledReply", { id: "42", text: "Later." }, '"id" must be a UUID.'],
      ["agent/editScheduledReply", { id: next.id, sendAt: 1_793_000_000_000 }, '"sendAt" must be an ISO 8601 date, such as 2026-11-03T09:00:00Z.'],
      ["agent/sendScheduledReply", {}, 'Missing "id".'],
    ];
    for (const [path, body, message] of refused) {
      expect(await read(await app.handler(call(path, body))), path).toEqual({ status: 400, body: { error: { code: "invalid", message } } });
    }
  });
});

describe("business hours and SLAs over the route", () => {
  it("save them as the signed-in agent, with every field checked, and show a ticket's clocks", async () => {
    const t = await setup();
    const app = mount(t.support);
    const daniel = app.inbox("agent_a");
    const week = [[], [{ from: "09:00", to: "17:00" }], [], [], [], [], []];
    expect(await read(await app.handler(call("agent/updateBusinessHours", { enabled: true, timeZone: "Europe/Paris", week, holidays: ["2026-12-25"], updatedBy: "agent_k" })))).toEqual({
      status: 200,
      body: { enabled: true, timeZone: "Europe/Paris", week, holidays: ["2026-12-25"] },
    });
    const sla = await daniel.updateSlaSettings!({
      enabled: true,
      targets: { firstReply: 60, nextReply: 120, resolution: null },
      rules: [{ name: "WhatsApp", when: { channel: "whatsapp" }, targets: { firstReply: 15 } }],
      warnAt: 80,
      escalate: { assignTo: "agent_k", raiseUrgency: false },
    });
    expect(sla).toMatchObject({ enabled: true, rules: [{ name: "WhatsApp", when: { channel: "whatsapp" }, targets: { firstReply: 15 } }] });
    expect(await daniel.getBusinessHours!()).toMatchObject({ timeZone: "Europe/Paris" });
    expect((await t.store.listAudit({ action: "settings.business_hours", limit: 5 }))[0]).toMatchObject({ agentId: "agent_a" });

    const ticketId = await receive(t);
    expect((await daniel.getTicket(ticketId)).sla).toMatchObject({ rule: null, clocks: [{ target: "firstReply", minutes: 60, state: "running" }] });

    const refused: [string, unknown, string][] = [
      ["agent/updateBusinessHours", { week: [[{ from: "09:00" }]] }, 'Missing "week[0][0].to".'],
      ["agent/updateBusinessHours", { week: [[], [], [], [], [], [], [], []] }, '"week" can have at most 7 items.'],
      ["agent/updateBusinessHours", { holidays: ["Christmas"] }, '"Christmas" isn\'t a date. Write holidays as YYYY-MM-DD.'],
      ["agent/updateSlaSettings", { targets: { firstReply: 0, nextReply: null, resolution: null } }, '"targets.firstReply" must be a whole number from 1 to 43200.'],
      ["agent/updateSlaSettings", { warnAt: 20 }, '"warnAt" must be a whole number from 50 to 95.'],
      ["agent/updateSlaSettings", { rules: [{ name: "Fast", when: { urgency: "now" }, targets: {} }] }, '"rules[0].when.urgency" must be one of "low", "normal", "high", "urgent".'],
    ];
    for (const [path, body, message] of refused) {
      expect(await read(await app.handler(call(path, body))), `${path} ${JSON.stringify(body)}`).toEqual({ status: 400, body: { error: { code: "invalid", message } } });
    }
    expect((await read(await app.handler(call("agent/getSlaSettings", undefined, { as: "usr_emma" })))).status).toBe(403);
  });
});

describe("follow-ups over the route", () => {
  it("save the team's settings and change a ticket's, as the signed-in agent, with every field checked", async () => {
    const t = await setup();
    const app = mount(t.support);
    const daniel = app.inbox("agent_a");
    const priya = app.inbox("agent_k");
    expect(await daniel.getFollowUpSettings!()).toMatchObject({ enabled: false, started: false, solveAfterDays: 0 });

    const steps = [{ days: 3, text: "Hi {name}, any news?" }, { days: 4, text: "Hi {name}, closing this for now.", translations: [{ locale: "fr", text: "Bonjour {name}, nous fermons cette demande." }] }];
    // Fields the route doesn't know, such as who is saving, are dropped: Daniel is signed in.
    expect(await read(await app.handler(call("agent/updateFollowUpSettings", { enabled: true, steps, solveAfterDays: 2, agentId: "agent_k", updatedBy: "agent_k" })))).toEqual({
      status: 200,
      body: {
        enabled: true,
        started: false,
        steps: [
          { days: 3, text: "Hi {name}, any news?", translations: [] },
          { days: 4, text: "Hi {name}, closing this for now.", translations: [{ locale: "fr", text: "Bonjour {name}, nous fermons cette demande." }] },
        ],
        solveAfterDays: 2,
      },
    });
    expect(await priya.getFollowUpSettings!()).toMatchObject({ enabled: true, solveAfterDays: 2 });

    const ticketId = await receive(t);
    t.advance(HOUR);
    await daniel.reply({ ticketId, text: "Could you send the payout reference?", attachmentIds: [], status: "waiting" });
    expect((await daniel.listTickets({ status: "waiting", page: 1, pageSize: 25 })).items[0]).toMatchObject({ id: ticketId, followUpAt: "2026-11-06T10:00:00.000Z" });
    expect((await daniel.getTicket(ticketId)).followUp).toMatchObject({ next: { action: "send", step: 1, of: 2, at: "2026-11-06T10:00:00.000Z" }, off: false });

    // Priya moves the next one, then turns them off; the events are hers, whatever the body says.
    expect(await priya.setFollowUp!({ ticketId, at: new Date("2026-11-05T15:00:00Z") })).toMatchObject({ changed: true, next: { step: 1, at: "2026-11-05T15:00:00.000Z" } });
    expect(await read(await app.handler(call("agent/setFollowUp", { ticketId, off: true, agentId: "agent_a" }, { as: "agent_k" })))).toMatchObject({ status: 200, body: { off: true, next: null } });
    expect((await t.store.listEvents(ticketId)).filter((e) => e.type === "follow_ups_changed").map((e) => e.actorId)).toEqual(["agent_k", "agent_k"]);
    expect((await t.store.getFollowUps([ticketId]))[0]).toMatchObject({ off: true, changedBy: "agent_k" });

    const refused: [string, unknown, string][] = [
      ["agent/updateFollowUpSettings", { steps: [{ days: 31, text: "Hi." }] }, '"steps[0].days" must be a whole number from 1 to 30.'],
      ["agent/updateFollowUpSettings", { steps: [...steps, ...steps] }, '"steps" can have at most 3 items.'],
      ["agent/updateFollowUpSettings", { steps: [{ days: 2 }] }, 'Missing "steps[0].text".'],
      ["agent/updateFollowUpSettings", { steps: [{ days: 2, text: "Hi.", translations: [{ locale: "", text: "Salut." }] }] }, '"steps[0].translations[0].locale" can\'t be empty.'],
      ["agent/updateFollowUpSettings", { enabled: "yes" }, '"enabled" must be true or false.'],
      ["agent/updateFollowUpSettings", { solveAfterDays: -1 }, '"solveAfterDays" must be a whole number from 0 to 30.'],
      ["agent/updateFollowUpSettings", { steps: [] }, "Add at least one follow-up."],
      ["agent/setFollowUp", { ticketId: "42" }, '"ticketId" must be a UUID.'],
      ["agent/setFollowUp", { ticketId, at: "next week" }, '"at" must be an ISO 8601 date, such as 2026-11-03T09:00:00Z.'],
      ["agent/setFollowUp", { ticketId, off: "no" }, '"off" must be true or false.'],
    ];
    for (const [path, body, message] of refused) {
      expect(await read(await app.handler(call(path, body))), `${path} ${JSON.stringify(body)}`).toEqual({ status: 400, body: { error: { code: "invalid", message } } });
    }
    expect((await read(await app.handler(call("agent/getFollowUpSettings", undefined, { as: null })))).status).toBe(401);
    expect((await read(await app.handler(call("agent/getFollowUpSettings", undefined, { as: "usr_emma" })))).status).toBe(403);
  });
});

describe("downloads from diskStorage", () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "tendkit-files-"));
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  const bytes = (value: string) => new TextEncoder().encode(value);
  const text = (value: Uint8Array) => new TextDecoder().decode(value);

  async function withDisk() {
    const storage = diskStorage({ directory, secret: FILES_SECRET });
    const t = await setup({ storage });
    const app = mount(t.support, { files: storage });
    return { t, app, storage, ticketId: await receive(t) };
  }

  it("serves uploads as downloads through signed links, never as pages", async () => {
    const { t, app, ticketId } = await withDisk();
    const inbox = app.inbox();
    const page = await inbox.upload({ ticketId, file: new File(["<script>alert(1)</script>"], "Café menu.html", { type: "text/html" }) });
    const photo = await inbox.upload({ ticketId, file: new File([new Uint8Array([137, 80, 78, 71])], "receipt.png", { type: "image/png" }) });

    const link = await inbox.attachmentUrl({ id: page.id });
    expect(link).toMatch(/^\/api\/support\/files\?key=/);
    const response = await app.handler(new Request(new URL(link, ORIGIN)));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<script>alert(1)</script>");
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="Caf_ menu.html"; filename*=UTF-8''Caf%C3%A9%20menu.html`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-store",
    });
    const image = await app.handler(new Request(new URL(await inbox.attachmentUrl({ id: photo.id }), ORIGIN)));
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(image.headers.get("content-disposition")).toMatch(/^attachment;/);

    // What's on disk goes out with the reply.
    await inbox.reply({ ticketId, text: "The menu, as asked.", attachmentIds: [page.id], status: "waiting" });
    expect(text(t.email.sent.at(-1)!.attachments![0]!.content)).toBe("<script>alert(1)</script>");
  });

  it("refuses links that were changed or have expired", async () => {
    const { app, storage, ticketId } = await withDisk();
    const inbox = app.inbox();
    const mine = await inbox.upload({ ticketId, file: new File(["statement"], "statement.pdf", { type: "application/pdf" }) });
    const other = await inbox.upload({ ticketId, file: new File(["payroll"], "payroll.pdf", { type: "application/pdf" }) });
    const link = new URL(await inbox.attachmentUrl({ id: mine.id }), ORIGIN);
    const otherKey = new URL(await inbox.attachmentUrl({ id: other.id }), ORIGIN).searchParams.get("key")!;
    const fetchFile = (url: URL) => app.handler(new Request(url));
    const changed = (name: string, value: string) => {
      const url = new URL(link);
      url.searchParams.set(name, value);
      return url;
    };

    expect((await fetchFile(link)).status).toBe(200);
    const signature = link.searchParams.get("signature")!;
    expect((await fetchFile(changed("signature", `${signature.slice(0, -1)}${signature.endsWith("0") ? "1" : "0"}`))).status).toBe(404);
    expect((await fetchFile(changed("key", otherKey))).status).toBe(404);
    expect((await fetchFile(changed("filename", "statement.html"))).status).toBe(404);
    expect((await fetchFile(changed("expires", String(Number(link.searchParams.get("expires")) + 3600)))).status).toBe(404);
    const expired = new URL(await storage.url(link.searchParams.get("key")!, { filename: "statement.pdf", expiresInSeconds: -1 }), ORIGIN);
    expect(await read(await fetchFile(expired))).toEqual({ status: 404, body: { error: { code: "not_found", message: "This link has expired. Open the file again." } } });
  });

  it("keeps every key inside its folder", async () => {
    const storage = diskStorage({ directory: join(directory, "files"), secret: FILES_SECRET });
    await storage.put("../../outside.txt", bytes("inside after all"), "text/plain");
    expect(existsSync(join(directory, "outside.txt"))).toBe(false);
    expect(text(await storage.get("../../outside.txt"))).toBe("inside after all");

    // Even a link signed for a key that climbs out only reaches files inside.
    writeFileSync(join(directory, "secret.txt"), "not for download");
    const climbing = new URL(await storage.url("../secret.txt", { filename: "secret.txt", expiresInSeconds: 60 }), ORIGIN);
    expect(await storage.open(climbing)).toBeNull();
    await expect(storage.put("/etc/passwd", bytes("x"), "text/plain")).rejects.toThrow("Invalid storage key");
    await expect(storage.put("new//x.txt", bytes("x"), "text/plain")).rejects.toThrow("Invalid storage key");
    expect(() => diskStorage({ directory, secret: "short" })).toThrow("at least 32 characters");
  });
});

describe("with AI", () => {
  const ANSWER = { kind: "answer", text: "Your last payout of $1,240.00 was sent on Monday.", sources: ["fact:1", "docs/payouts.md"], confident: true };

  it("gives the settings screen its sources and actions, and the Ask switch only where there is a portal", async () => {
    const t = await setupAi();
    const app = mount(t.support);
    const settings = await app.inbox("agent_a", true).ai!.getSettings();
    expect(settings).toMatchObject({ guidance: "Never promise a payout date we can't see.", topics: ["payouts", "billing"], actions: [], selfServe: false });
    expect(settings.sources).toEqual([{ id: "docs", articles: 2, syncedAt: "2026-11-03T09:00:00.000Z" }]);
    expect(await mount(t.support, { customer: undefined }).inbox("agent_a", true).ai!.getSettings()).not.toHaveProperty("selfServe");
    expect(await getSupportSession({ fetch: app.fetchAs("agent_a") })).toEqual({ id: "agent_a", ai: true, role: "admin", permissions: [...SUPPORT_PERMISSIONS] });

    const insights = await app.inbox("agent_a", true).ai!.insights!({ from: new Date("2026-10-27T00:00:00Z"), to: new Date("2026-11-04T00:00:00Z") });
    expect(insights).toHaveProperty("topics");
    expect((await app.handler(call("agent/ai/insights", { from: "2026-10-27", to: "next week" }))).status).toBe(400);
  });

  it("answers in the portal with only what the customer may see of the sources", async () => {
    const t = await setupAi({ main: (model) => (model.system.includes("customer portal") ? ANSWER : DRAFT) });
    await t.support.ai.updateSettings({ selfServe: true, actorId: "agent_a" });
    const app = mount(t.support);
    const emma = app.portal("usr_emma");
    expect((await emma.list()).ask).toBe(true);

    const answer = await emma.ask!({ question: "When will my payout arrive?" });
    expect(answer).toEqual({
      sessionId: expect.any(String),
      kind: "answer",
      text: ANSWER.text,
      sources: [
        { type: "fact", id: "fact:1", title: "Last payout" },
        { type: "knowledge", id: "docs/payouts.md", title: "Payout timing", url: "https://acme.test/docs/payouts" },
      ],
    });
    // Naming another account in the request reads only Emma's.
    await app.handler(call("portal/ask", { question: "And their balance?", customerId: "cus_lumen", userId: "usr_lucas" }, { as: "usr_emma" }));
    expect(t.described).toEqual(["cus_northwind", "cus_northwind"]);

    await emma.rateAnswer!({ sessionId: answer.sessionId!, helpful: false });
    const { id } = await emma.escalate!({ sessionId: answer.sessionId! });
    expect((await emma.get(id)).ticket.id).toBe(id);
  });
});
