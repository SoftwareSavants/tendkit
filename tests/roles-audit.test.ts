import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createSupportHandler } from "../registry/support/handler";
import { createD1Store } from "../registry/support/d1/store";
import { createPostgresStore } from "../registry/support/postgres/store";
import { DEFAULT_PERMISSIONS, SUPPORT_PERMISSIONS, roleOf, type SupportRole } from "../registry/support/roles";
import type { SupportStore } from "../registry/support/store";
import type { SupportDirectory, SupportNotification } from "../registry/support/service";
import { getSupportSession, createSupportClient } from "../registry/support-ui/fetch-client";
import { DAY, createSqliteDb, createTestDb, inbound, setup, storeKind, testDirectory } from "./helpers";

/* Roles and the audit log, on both stores (TENDKIT_STORE=d1 for SQLite). */

const CONTEXT = { ip: "203.0.113.7", userAgent: "Mozilla/5.0 (Macintosh) Test" };

/** The test team with roles: Daniel is an admin, Priya an agent, Alex a viewer. Change them with `roles`. */
function team(initial: Record<string, SupportRole | null> = { agent_a: "admin", agent_k: "agent", agent_v: "viewer" }) {
  const roles = { ...initial };
  const directory: SupportDirectory = {
    ...testDirectory,
    async listAgents() {
      return [
        { id: "agent_a", name: "Daniel Kim", email: "daniel@acme.test", role: roles.agent_a ?? null },
        { id: "agent_k", name: "Priya Patel", email: "priya@acme.test", role: roles.agent_k ?? null },
        { id: "agent_v", name: "Alex Morgan", email: "alex@acme.test", role: roles.agent_v ?? null },
      ];
    },
  };
  return { directory, roles };
}

async function receive(t: Awaited<ReturnType<typeof setup>>, partial: Parameters<typeof inbound>[0] = {}) {
  const result = await t.support.ingest("email", { type: "message", message: inbound({ receivedAt: t.now(), ...partial }) });
  return (result as { ticketId: string }).ticketId;
}

const audit = (t: Awaited<ReturnType<typeof setup>>, filters: { action?: string; actor?: string; target?: string } = {}) =>
  t.support.listAudit({ agentId: "agent_a", limit: 200, ...filters }).then((page) => page.items);

describe("the permission matrix", () => {
  it("lets each role do what it allows and refuses the rest with forbidden, recording each refusal", async () => {
    const { directory } = team();
    const t = await setup({ directory });
    const ticketId = await receive(t);
    const forbidden = { code: "forbidden" };

    // The viewer reads every ticket and writes notes; every other write is refused.
    await expect(t.support.getTicket(ticketId, "agent_v")).resolves.toMatchObject({ ticket: { id: ticketId } });
    await expect(t.support.addNote({ ticketId, agentId: "agent_v", text: "The bank confirmed the transfer." })).resolves.toBeTruthy();
    const refusedForViewer = [
      t.support.reply({ ticketId, agentId: "agent_v", text: "On it." }),
      t.support.scheduleReply({ ticketId, agentId: "agent_v", text: "On it.", sendAt: new Date(t.now().getTime() + DAY) }),
      t.support.assign({ ticketId, assigneeId: "agent_v", actorId: "agent_v" }),
      t.support.setStatus({ ticketId, status: "solved", actorId: "agent_v" }),
      t.support.setStatus({ ticketId, status: "spam", actorId: "agent_v" }),
      t.support.linkCustomer({ ticketId, customerId: "cus_lumen", actorId: "agent_v" }),
      t.support.changeContact({ ticketId, address: "lucas@lumen.test", actorId: "agent_v" }),
      t.support.setFollowUp({ ticketId, agentId: "agent_v", off: true }),
      t.support.startTicket({ agentId: "agent_v", channelId: "email", to: { address: "emma@northwind.test" }, subject: "Hello", text: "Hi Emma" }),
      t.support.uploadAttachment({ ticketId: null, filename: "a.txt", contentType: "text/plain", bytes: new TextEncoder().encode("a"), uploadedBy: "agent_v" }),
    ];
    for (const call of refusedForViewer) await expect(call).rejects.toMatchObject(forbidden);
    await expect(t.support.reply({ ticketId, agentId: "agent_v", text: "On it." })).rejects.toThrow("Viewers can't reply to customers. Ask an admin.");

    // The agent does the day-to-day work, but not settings or the audit log.
    await t.support.assign({ ticketId, assigneeId: "agent_k", actorId: "agent_k" });
    await t.support.reply({ ticketId, agentId: "agent_k", text: "It left on Monday." });
    await t.support.setStatus({ ticketId, status: "solved", actorId: "agent_k" });
    for (const call of [
      t.support.updateFollowUpSettings({ agentId: "agent_k", enabled: true }),
      t.support.updateAuditSettings({ agentId: "agent_k", retentionDays: 90 }),
      t.support.listAudit({ agentId: "agent_k" }),
      t.support.exportAudit({ agentId: "agent_k" }),
    ]) {
      await expect(call).rejects.toMatchObject(forbidden);
    }

    // Nobody outside the team, and no actor at all, gets through.
    await expect(t.support.setStatus({ ticketId, status: "open", actorId: "mallory" })).rejects.toThrow("Only your support team can do this.");
    await expect(t.support.setStatus({ ticketId, status: "open", actorId: "" })).rejects.toMatchObject(forbidden);

    const denied = await audit(t, { action: "access.denied" });
    expect(denied.filter((e) => e.agentId === "agent_v")).toHaveLength(refusedForViewer.length + 1);
    expect(denied.find((e) => e.agentId === "agent_k" && e.data.permission === "settings")).toMatchObject({ data: { role: "agent" } });
    expect(denied.find((e) => e.agentId === "mallory")).toMatchObject({ data: { reason: "not_on_team" } });
    // The ticket is as the agent left it: nothing the viewer tried went through.
    expect((await t.support.getTicket(ticketId, "agent_a")).ticket).toMatchObject({ status: "solved", assigneeId: "agent_k", customerId: "cus_northwind" });
  });

  it("holds AI writes to the same matrix: settings are for admins, Copilot for agents, stopping Autopilot for anyone who replies", async () => {
    const { setupAi } = await import("./ai-helpers");
    const { directory } = team();
    const t = await setupAi({ support: { directory } });
    const ticketId = await t.receive();
    await expect(t.support.ai.updateSettings({ guidance: "Be brief.", actorId: "agent_k" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(t.support.ai.syncKnowledge({ actorId: "agent_k" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(t.support.ai.refine({ ticketId, text: "Hi", instruction: "shorter", actorId: "agent_v" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(t.support.ai.draft({ ticketId, actorId: "agent_v" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(t.support.ai.draft({ ticketId, actorId: "agent_k" })).resolves.toBeTruthy();
    await expect(t.support.ai.refine({ ticketId, text: "Hi", instruction: "shorter", actorId: "agent_k" })).resolves.toBeTruthy();

    // An admin's change is recorded with what it was and what it became; guidance by its length only.
    t.advance(60_000);
    await t.support.ai.updateSettings({ guidance: "Never promise a date.", draftOnArrival: false, actorId: "agent_a", context: CONTEXT });
    const [changed] = await t.support.listAudit({ agentId: "agent_a", action: "settings.ai" }).then((p) => p.items);
    expect(changed).toMatchObject({
      agentId: "agent_a",
      ip: CONTEXT.ip,
      data: { guidance: { from: { characters: 41 }, to: { characters: 21 } }, draftOnArrival: { from: true, to: false } },
    });
    expect(JSON.stringify(changed!.data)).not.toContain("Never promise");
  });

  it("follows the overrides it's given, and admins always keep everything", async () => {
    const { directory } = team();
    const t = await setup({ directory, permissions: { assign: ["agent", "viewer"], audit: [] } });
    const ticketId = await receive(t);
    await t.support.assign({ ticketId, assigneeId: "agent_v", actorId: "agent_v" });
    await expect(t.support.reply({ ticketId, agentId: "agent_v", text: "Hi" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(t.support.listAudit({ agentId: "agent_a" })).resolves.toBeTruthy();
    expect(t.support.access({ id: "agent_v", name: "Alex", email: "alex@acme.test", role: "viewer" })).toEqual({ role: "viewer", permissions: ["note", "upload", "assign"] });
  });
});

describe("a directory without roles", () => {
  it("works as before: everyone is an admin, unless defaultRole says otherwise; an unknown role reads only", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    await t.support.reply({ ticketId, agentId: "agent_k", text: "It left on Monday." });
    await t.support.updateFollowUpSettings({ agentId: "agent_k", enabled: true });
    await expect(t.support.listAudit({ agentId: "agent_k" })).resolves.toMatchObject({ items: expect.any(Array) });
    expect(t.support.access({ id: "agent_k", name: "Priya", email: "priya@acme.test" })).toEqual({ role: "admin", permissions: [...SUPPORT_PERMISSIONS] });

    const agents = await setup({ defaultRole: "agent" });
    const second = await receive(agents);
    await agents.support.reply({ ticketId: second, agentId: "agent_k", text: "On it." });
    await expect(agents.support.updateFollowUpSettings({ agentId: "agent_k", enabled: true })).rejects.toMatchObject({ code: "forbidden" });

    expect(roleOf({ role: "owner" as SupportRole })).toBe("viewer");
    expect(roleOf({ role: null })).toBe("admin");
    expect(Object.entries(DEFAULT_PERMISSIONS).flatMap(([permission, roles]) => (roles.includes("viewer") ? [permission] : []))).toEqual(["note", "upload"]);
  });
});

describe("email and roles", () => {
  const fromPriya = (to: string, text: string) => ({
    type: "message" as const,
    message: inbound({ from: "priya@acme.test", to: [{ address: to }], subject: "Re: #1 · Payout not received", text }),
  });

  it("gives a viewer no reply address, and holds an emailed reply as a note when the role changed since the alert", async () => {
    const { directory, roles } = team({ agent_a: "admin", agent_k: "agent", agent_v: "viewer" });
    const t = await setup({ directory });
    const ticketId = await receive(t);
    type Arrival = Extract<SupportNotification, { type: "ticket.created" }>;
    const alert = t.notifications.find((n): n is Arrival => n.type === "ticket.created")!;
    expect(await alert.replyAddresses("agent_v")).toBeNull();
    const { reply } = (await alert.replyAddresses("agent_k"))!;
    expect(reply).toMatch(/^support\+a-/);

    roles.agent_k = "viewer";
    const sent = t.email.sent.length;
    expect(await t.support.ingest("email", fromPriya(reply!, "Hi Emma, it left on Monday."))).toMatchObject({ result: "not_sent", reason: "not_allowed", ticketId });
    expect(t.email.sent.length).toBe(sent); // Nothing to the customer; Priya is told through notify.
    expect(t.notifications.at(-1)).toMatchObject({ type: "reply.not_sent", agentId: "agent_k", reason: "not_allowed", noted: true });
    const detail = await t.support.getTicket(ticketId, "agent_a");
    expect(detail.timeline.filter((e) => e.type === "message" && e.message.kind === "outbound" && !e.message.auto)).toHaveLength(0);
    expect(detail.timeline.find((e) => e.type === "message" && e.message.kind === "note")).toMatchObject({ message: { text: expect.stringContaining("it left on Monday"), authorId: "agent_k" } });
    expect(await audit(t, { action: "reply.held" })).toMatchObject([{ actor: "email", agentId: "agent_k", data: { reason: "not_allowed", noted: true } }]);
  });
});

describe("the audit log", () => {
  it("records agent writes with who, what and where from, never the message text", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    await t.support.reply({ ticketId, agentId: "agent_a", text: "Your payout left on Monday.", context: CONTEXT });
    t.advance(60_000);
    await t.support.addNote({ ticketId, agentId: "agent_k", text: "Checked with the bank." });
    t.advance(60_000);
    await t.support.assign({ ticketId, assigneeId: "agent_k", actorId: "agent_a" });
    t.advance(60_000);
    await t.support.setStatus({ ticketId, status: "solved", actorId: "agent_k" });

    const entries = await audit(t, { target: ticketId });
    expect(entries.map((e) => e.action)).toEqual(["ticket.status_changed", "ticket.assigned", "ticket.noted", "ticket.replied"]);
    expect(entries.at(-1)).toMatchObject({ actor: "agent", agentId: "agent_a", agent: { id: "agent_a", name: "Daniel Kim" }, ticketId, ip: CONTEXT.ip, userAgent: CONTEXT.userAgent });
    expect(entries[0]).toMatchObject({ agentId: "agent_k", data: { status: { from: "waiting", to: "solved" } } });
    expect(JSON.stringify(entries)).not.toMatch(/payout left|with the bank/);
  });

  it("records settings with before and after", async () => {
    const t = await setup();
    await t.support.updateFollowUpSettings({ agentId: "agent_a", enabled: true, context: CONTEXT });
    t.advance(60_000);
    await t.support.updateAuditSettings({ agentId: "agent_a", retentionDays: 90, views: false });
    const [auditSettings, followUps] = await audit(t, { action: "settings." });
    expect(followUps).toMatchObject({ action: "settings.follow_ups", ip: CONTEXT.ip, data: { enabled: { from: false, to: true } } });
    expect(auditSettings).toMatchObject({ action: "settings.audit", data: { retentionDays: { from: 365, to: 90 }, views: { from: true, to: false } } });
    await expect(t.support.updateAuditSettings({ agentId: "agent_a", retentionDays: 7 })).rejects.toMatchObject({ code: "invalid" });
    expect(await t.support.getAuditSettings()).toEqual({ retentionDays: 90, views: false });
  });

  it("records ticket views once per agent per ticket every 30 minutes, until views are turned off", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    await t.support.getTicket(ticketId, "agent_a", CONTEXT);
    await t.support.getTicket(ticketId, "agent_a");
    t.advance(1000);
    await t.support.getTicket(ticketId, "agent_k");
    t.advance(29 * 60_000);
    await t.support.getTicket(ticketId, "agent_a");
    t.advance(2 * 60_000);
    await t.support.getTicket(ticketId, "agent_a");
    expect((await audit(t, { action: "ticket.viewed" })).map((e) => e.agentId)).toEqual(["agent_a", "agent_k", "agent_a"]);

    await t.support.updateAuditSettings({ agentId: "agent_a", views: false });
    t.advance(DAY);
    await t.support.getTicket(ticketId, "agent_a");
    expect(await audit(t, { action: "ticket.viewed" })).toHaveLength(3);
  });

  it("filters by actor, action, target and dates, pages with a cursor, and is for admins only", async () => {
    const { directory } = team();
    const t = await setup({ directory });
    const first = await receive(t);
    const second = await receive(t, { from: "lucas@lumen.test", subject: "Invoice question" });
    await t.support.assign({ ticketId: first, assigneeId: "agent_k", actorId: "agent_k" });
    t.advance(DAY);
    await t.support.assign({ ticketId: second, assigneeId: "agent_k", actorId: "agent_k" });
    t.advance(60_000);
    await t.support.setStatus({ ticketId: second, status: "solved", actorId: "agent_a" });

    expect((await audit(t, { actor: "agent_k" })).map((e) => e.ticketId)).toEqual([second, first]);
    expect((await audit(t, { action: "ticket.assigned", target: second })).map((e) => e.agentId)).toEqual(["agent_k"]);
    const dayTwo = await t.support.listAudit({ agentId: "agent_a", from: new Date(t.now().getTime() - 2 * 60_000), action: "ticket." });
    expect(dayTwo.items.map((e) => e.action)).toEqual(["ticket.status_changed", "ticket.assigned"]);
    expect(await t.support.listAudit({ agentId: "agent_a", to: new Date(t.now().getTime() - 2 * 60_000), action: "ticket." }).then((p) => p.items.length)).toBe(1);

    const page1 = await t.support.listAudit({ agentId: "agent_a", action: "ticket.", limit: 2 });
    const page2 = await t.support.listAudit({ agentId: "agent_a", action: "ticket.", limit: 2, cursor: page1.next });
    expect(page1.items).toHaveLength(2);
    expect(page2).toMatchObject({ items: [{ ticketId: first }], next: null });
    await expect(t.support.listAudit({ agentId: "agent_a", cursor: "nonsense" })).rejects.toMatchObject({ code: "invalid" });

    for (const agentId of ["agent_k", "agent_v"]) await expect(t.support.listAudit({ agentId })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("records a refused sign-in once per person every 30 minutes, however often they call", async () => {
    const t = await setup();
    for (let i = 0; i < 5; i++) await t.support.recordRefusedSignIn({ agentId: "usr_mallory", context: CONTEXT });
    t.advance(1000);
    await t.support.recordRefusedSignIn({ agentId: "usr_lucas" });
    t.advance(29 * 60_000);
    await t.support.recordRefusedSignIn({ agentId: "usr_mallory" });
    t.advance(2 * 60_000);
    await t.support.recordRefusedSignIn({ agentId: "usr_mallory" });
    const refused = await audit(t, { action: "access.refused" });
    expect(refused.map((e) => e.agentId)).toEqual(["usr_mallory", "usr_lucas", "usr_mallory"]);
    expect(refused.at(-1)).toMatchObject({ targetId: "usr_mallory", ip: CONTEXT.ip, data: { reason: "not_on_team" } });
  });

  it("exports CSV, and records the export with its filters", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    await t.support.setStatus({ ticketId, status: "solved", actorId: "agent_k" });
    const file = await t.support.exportAudit({ agentId: "agent_a", action: "ticket.", context: CONTEXT });
    expect(file).toMatchObject({ filename: "audit-2026-11-03.csv", rows: 1, truncated: false });
    const [header, row] = file.csv.trim().split("\r\n");
    expect(header).toBe("at,actor,agent_id,agent,action,target_type,target_id,ticket_id,data,ip,user_agent");
    expect(row).toContain("ticket.status_changed");
    expect(row).toContain("Priya");
    expect(await audit(t, { action: "audit.exported" })).toMatchObject([{ agentId: "agent_a", ip: CONTEXT.ip, data: { rows: 1, filters: { action: "ticket." } } }]);
  });

  it("deletes entries older than the retention when the scheduled work runs", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    await t.support.setStatus({ ticketId, status: "solved", actorId: "agent_a" });
    await t.support.updateAuditSettings({ agentId: "agent_a", retentionDays: 30 });
    t.advance(29 * DAY);
    await t.support.setStatus({ ticketId, status: "open", actorId: "agent_a" });
    t.advance(2 * DAY);
    const summary = await t.support.runScheduled();
    expect(summary).toMatchObject({ auditDeleted: 2 });
    expect((await audit(t)).map((e) => e.action)).toEqual(["ticket.status_changed"]);
  });

  it("never breaks the action it records, even when the table is missing", async () => {
    const logs: string[] = [];
    const store = await storeWithoutAudit();
    const t = await setup({ store, log: (_level, message) => void logs.push(message) });
    const ticketId = await receive(t);
    await t.support.reply({ ticketId, agentId: "agent_a", text: "It left on Monday." });
    await t.support.setStatus({ ticketId, status: "solved", actorId: "agent_a" });
    await t.support.getTicket(ticketId, "agent_a");
    const detail = await t.support.getTicket(ticketId, "agent_a");
    expect(detail.ticket.status).toBe("solved");
    expect(detail.timeline.filter((e) => e.type === "message" && e.message.kind === "outbound" && !e.message.auto)).toHaveLength(1);
    expect(logs).toContain("audit: an entry couldn't be recorded (is 0014_audit applied?)");
  });

  it("keeps entries as written: the table refuses updates", async () => {
    if (storeKind === "d1") {
      const db = createSqliteDb();
      await db.run(sql`insert into support_audit (id, at, actor, action, data) values ('a1', 0, 'system', 'ticket.viewed', '{}')`);
      const error = await db.run(sql`update support_audit set action = 'x'`).catch((e: Error) => e);
      expect(String((error as { cause?: Error }).cause?.message ?? error)).toMatch(/append-only/);
    } else {
      const db = await createTestDb();
      await db.execute(sql`insert into support_audit (actor, action) values ('system', 'ticket.viewed')`);
      const error = await db.execute(sql`update support_audit set action = 'x'`).catch((e: Error & { cause?: Error }) => e);
      expect(String((error as { cause?: Error }).cause?.message ?? error)).toMatch(/append-only/);
    }
  });
});

/** A migrated store whose support_audit table was dropped, as if 0014 never ran. */
async function storeWithoutAudit(): Promise<SupportStore> {
  if (storeKind === "d1") {
    const db = createSqliteDb();
    await db.run(sql`drop table support_audit`);
    return createD1Store(db);
  }
  const db = await createTestDb();
  await db.execute(sql`drop table support_audit`);
  return createPostgresStore(db);
}

describe("the handler", () => {
  const ORIGIN = "https://app.acme.test";
  function mount(t: Awaited<ReturnType<typeof setup>>) {
    const handler = createSupportHandler({
      support: t.support,
      agent: async (request) => {
        const id = /session=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1];
        return id ? { id } : null;
      },
      log: () => {},
    });
    const fetchAs = (as: string) => async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set("cookie", `session=${as}`);
      headers.set("x-forwarded-for", "198.51.100.4, 10.0.0.1");
      headers.set("user-agent", "Acme Browser");
      return handler(new Request(new URL(url, ORIGIN), { ...init, headers }));
    };
    return { fetchAs };
  }

  it("gives the session its role and permissions, refuses writes by role, records refused sign-ins, and serves the audit log to admins", async () => {
    const { directory } = team();
    const t = await setup({ directory });
    const ticketId = await receive(t);
    const app = mount(t);

    expect(await getSupportSession({ fetch: app.fetchAs("agent_v") })).toEqual({ id: "agent_v", ai: false, role: "viewer", permissions: ["note", "upload"] });
    expect(await getSupportSession({ fetch: app.fetchAs("agent_a") })).toMatchObject({ role: "admin", permissions: [...SUPPORT_PERMISSIONS] });

    const viewer = createSupportClient({ fetch: app.fetchAs("agent_v") });
    await expect(viewer.reply({ ticketId, text: "Hi", attachmentIds: [], status: "waiting" })).rejects.toMatchObject({ status: 403, code: "forbidden" });
    await viewer.addNote({ ticketId, text: "Looking into it.", attachmentIds: [] });
    await expect(viewer.listAudit!({})).rejects.toMatchObject({ status: 403 });

    await expect(getSupportSession({ fetch: app.fetchAs("usr_mallory") })).rejects.toMatchObject({ status: 403 });

    const admin = createSupportClient({ fetch: app.fetchAs("agent_a") });
    const { items } = await admin.listAudit!({});
    expect(items.find((e) => e.action === "access.refused")).toMatchObject({ agentId: "usr_mallory", ip: "198.51.100.4", userAgent: "Acme Browser" });
    expect(items.find((e) => e.action === "ticket.noted")).toMatchObject({ agentId: "agent_v", ip: "198.51.100.4", at: expect.any(String) });
    const file = await admin.exportAudit!({ action: "access." });
    expect(file.csv).toContain("usr_mallory");
    expect(await admin.updateAuditSettings!({ retentionDays: 400 })).toEqual({ retentionDays: 400, views: true });
    expect(await admin.getAuditSettings!()).toEqual({ retentionDays: 400, views: true });
  });
});
