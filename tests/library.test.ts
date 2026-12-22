import { describe, expect, it } from "vitest";
import { createSupportHandler } from "../registry/support/handler";
import { checkFieldValue, checkMacro, normalizeTag, renderTemplate, templateValues } from "../registry/support/library";
import type { SupportDirectory } from "../registry/support/service";
import type { SupportRole } from "../registry/support/roles";
import { createSupportClient } from "../registry/support-ui/fetch-client";
import { DAY, inbound, setup, testDirectory } from "./helpers";

/* Saved replies, macros, tags and custom fields, on both stores (TENDKIT_STORE=d1 for SQLite). */

type Setup = Awaited<ReturnType<typeof setup>>;

/** Daniel is an admin, Priya an agent, Alex a viewer. */
function team(roles: Record<string, SupportRole> = { agent_a: "admin", agent_k: "agent", agent_v: "viewer" }): SupportDirectory {
  return {
    ...testDirectory,
    async listAgents() {
      return [
        { id: "agent_a", name: "Daniel Kim", email: "daniel@acme.test", role: roles.agent_a },
        { id: "agent_k", name: "Priya Patel", email: "priya@acme.test", role: roles.agent_k },
        { id: "agent_v", name: "Alex Morgan", email: "alex@acme.test", role: roles.agent_v },
      ];
    },
  };
}

async function receive(t: Setup, partial: Parameters<typeof inbound>[0] = {}) {
  const result = await t.support.ingest("email", { type: "message", message: inbound({ receivedAt: t.now(), ...partial }) });
  return (result as { ticketId: string }).ticketId;
}

const audit = (t: Setup, action: string) => t.store.listAudit({ action, limit: 20 });

describe("templates", () => {
  const values = templateValues({
    contact: { name: "Emma Clarke" },
    customer: { name: "Northwind Coffee" },
    agent: { name: "Priya Patel" },
    ticket: { number: 42, subject: "Payout not received" },
    fields: [
      { key: "plan", value: "Pro" },
      { key: "order_id", value: null },
    ],
  });

  it("fills the documented variables, the aliases and custom fields", () => {
    const text = "Hi {customer.firstName} ({customer.name}, {customer.company}), about {ticket.subject} {ticket.number} on {field.plan}. {agent.firstName} / {agent.name}";
    expect(renderTemplate(text, values)).toBe("Hi Emma (Emma Clarke, Northwind Coffee), about Payout not received #42 on Pro. Priya / Priya Patel");
    expect(renderTemplate("Hi {name}, re {ticket}.", values)).toBe("Hi Emma, re #42.");
  });

  it("writes around a known variable with nothing to fill it, and leaves unknown ones for the agent to see", () => {
    const anonymous = templateValues({ contact: { name: null }, customer: null, agent: { name: "Priya Patel" }, ticket: { number: 7, subject: null } });
    expect(renderTemplate("Hi {customer.firstName},\nThanks.", anonymous)).toBe("Hi,\nThanks.");
    // A typo, and a field without a value on this ticket, stay as written.
    expect(renderTemplate("Order {field.order_id} for {custmer.name}.", values)).toBe("Order {field.order_id} for {custmer.name}.");
    // Braces that aren't a variable are text.
    expect(renderTemplate("Use {} or { name } or {1abc}.", values)).toBe("Use {} or { name } or {1abc}.");
  });
});

describe("tags, values and macros, checked", () => {
  it("normalizes tags and refuses what can't be one", () => {
    expect(normalizeTag("  Refund   Request ")).toBe("refund request");
    expect(normalizeTag("VIP")).toBe("vip");
    expect(normalizeTag("a,b")).toBeNull();
    expect(normalizeTag("   ")).toBeNull();
    expect(normalizeTag("x".repeat(51))).toBeNull();
  });

  it("keeps a field's values in its format", () => {
    const number = { label: "Seats", type: "number" as const, choices: [] };
    expect(checkFieldValue(number, " 12.50 ")).toEqual({ value: "12.5" });
    expect(checkFieldValue(number, "12 seats")).toEqual({ error: "Seats must be a number." });
    const date = { label: "Renewal", type: "date" as const, choices: [] };
    expect(checkFieldValue(date, "2026-02-29")).toMatchObject({ error: expect.stringContaining("YYYY-MM-DD") });
    expect(checkFieldValue(date, "2028-02-29")).toEqual({ value: "2028-02-29" });
    const choice = { label: "Plan", type: "choice" as const, choices: ["Starter", "Pro"] };
    expect(checkFieldValue(choice, "pro")).toMatchObject({ error: 'Plan must be one of "Starter", "Pro".' });
    expect(checkFieldValue(choice, "")).toEqual({ value: null });
  });

  it("refuses a macro that repeats a single-use action or names what doesn't exist", () => {
    const context = { fields: [{ key: "plan", label: "Plan", type: "choice" as const, choices: ["Pro"] }], agentIds: ["agent_a"] };
    const check = (actions: Parameters<typeof checkMacro>[0]["actions"]) => checkMacro({ name: "Refund", actions }, context);
    expect(check([{ type: "status", status: "solved" }, { type: "status", status: "open" }])).toEqual({ error: "A macro can only set the status once." });
    expect(check([{ type: "setField", key: "tier", value: "x" }])).toEqual({ error: 'There\'s no field "tier". Create it first.' });
    expect(check([{ type: "assign", assignee: "agent_z" }])).toEqual({ error: "Choose someone on your team to assign to." });
    expect(check([{ type: "addTags", tags: [" Refund ", "refund"] }])).toEqual({ macro: { name: "Refund", actions: [{ type: "addTags", tags: ["refund"] }] } });
  });
});

describe("saved replies", () => {
  it("are the team's or one agent's own, and only admins manage the team's", async () => {
    const t = await setup({ directory: team() });
    const shared = await t.support.saveSavedReply({ agentId: "agent_a", title: "Payout timing", body: "Hi {name}, payouts land in 2 business days.", shortcut: "/Payout" });
    expect(shared).toMatchObject({ ownerId: null, shortcut: "payout", createdBy: "agent_a" });
    // An agent keeps their own, but can't add to, change or delete the team's.
    const mine = await t.support.saveSavedReply({ agentId: "agent_k", title: "My sign-off", body: "Talk soon, {agent.firstName}", personal: true });
    await expect(t.support.saveSavedReply({ agentId: "agent_k", title: "Refunds", body: "Refunds take 5 days." })).rejects.toMatchObject({ code: "forbidden" });
    await expect(t.support.saveSavedReply({ agentId: "agent_k", id: shared.id, title: "Payout timing", body: "Changed" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(t.support.deleteSavedReply({ agentId: "agent_k", id: shared.id })).rejects.toMatchObject({ code: "forbidden" });
    // Making a personal reply the team's needs the permission too.
    await expect(t.support.saveSavedReply({ agentId: "agent_k", id: mine.id, title: "My sign-off", body: "Talk soon", personal: false })).rejects.toMatchObject({ code: "forbidden" });

    // Each agent sees the team's and their own; someone else's personal reply doesn't exist for them.
    expect((await t.support.listSavedReplies({ agentId: "agent_k" })).map((r) => r.title)).toEqual(["My sign-off", "Payout timing"]);
    expect((await t.support.listSavedReplies({ agentId: "agent_a" })).map((r) => r.title)).toEqual(["Payout timing"]);
    await expect(t.support.deleteSavedReply({ agentId: "agent_a", id: mine.id })).rejects.toMatchObject({ code: "not_found" });

    // Shortcuts are unique among what an agent sees.
    await expect(t.support.saveSavedReply({ agentId: "agent_k", title: "Mine", body: "x", shortcut: "payout", personal: true })).rejects.toThrow('"Payout timing" already uses /payout.');
    await t.support.deleteSavedReply({ agentId: "agent_k", id: mine.id });
    expect((await audit(t, "saved_reply.")).map((e) => e.action).sort()).toEqual(["saved_reply.created", "saved_reply.created", "saved_reply.deleted"]);
  });
});

describe("tags and fields on tickets", () => {
  it("tags tickets, suggests the team's list, and filters the inbox by tag", async () => {
    const t = await setup({ directory: team() });
    const first = await receive(t);
    const second = await receive(t, { from: "lucas@lumen.test", subject: "Export failed" });
    await t.support.updateTags({ agentId: "agent_a", tags: ["Refund", "vip", "refund"] });
    await expect(t.support.updateTags({ agentId: "agent_k", tags: ["billing"] })).rejects.toMatchObject({ code: "forbidden" });

    expect(await t.support.setTags({ ticketId: first, agentId: "agent_k", add: [" VIP ", "late payout"] })).toEqual(["vip", "late payout"]);
    expect(await t.support.setTags({ ticketId: second, agentId: "agent_k", add: ["vip"] })).toEqual(["vip"]);
    expect(await t.support.setTags({ ticketId: first, agentId: "agent_k", add: ["refund"], remove: ["VIP"] })).toEqual(["late payout", "refund"]);
    await expect(t.support.setTags({ ticketId: first, agentId: "agent_v", add: ["x"] })).rejects.toMatchObject({ code: "forbidden" });

    expect(await t.support.listTags()).toEqual([
      { tag: "late payout", team: false, tickets: 1 },
      { tag: "refund", team: true, tickets: 1 },
      { tag: "vip", team: true, tickets: 1 },
    ]);
    const tagged = await t.support.listTickets({ tag: "Refund", sort: "recent", limit: 10, offset: 0 }, "agent_a");
    expect(tagged.items.map((i) => i.id)).toEqual([first]);
    expect(tagged.items[0]!.tags).toEqual(["late payout", "refund"]);
    expect((await t.support.getTicket(second, "agent_a")).tags).toEqual(["vip"]);
    // The clock is frozen, so look the change up by what it did rather than by order.
    const changes = (await audit(t, "ticket.tagged")).map((e) => ({ agentId: e.agentId, ticketId: e.ticketId, data: e.data }));
    expect(changes).toContainEqual({ agentId: "agent_k", ticketId: first, data: { added: ["refund"], removed: ["vip"] } });
    expect(changes).toHaveLength(3);
  });

  it("keeps ticket fields per ticket and customer fields per customer, and filters by either", async () => {
    const t = await setup({ directory: team() });
    const first = await receive(t);
    const second = await receive(t, { subject: "Invoice address" });
    const other = await receive(t, { from: "lucas@lumen.test" });
    const plan = await t.support.saveField({ agentId: "agent_a", label: "Plan", type: "choice", appliesTo: "customer", choices: ["Starter", "Pro", "Pro"] });
    const order = await t.support.saveField({ agentId: "agent_a", label: "Order ID", type: "text", appliesTo: "ticket" });
    expect([plan.key, plan.choices, order.key, order.position]).toEqual(["plan", ["Starter", "Pro"], "order_id", 1]);
    await expect(t.support.saveField({ agentId: "agent_a", key: "plan", label: "Plan", type: "text", appliesTo: "customer" })).rejects.toThrow("can't change");
    await expect(t.support.saveField({ agentId: "agent_k", label: "Region", type: "text", appliesTo: "ticket" })).rejects.toMatchObject({ code: "forbidden" });

    await t.support.setField({ ticketId: first, key: "plan", value: "Pro", agentId: "agent_k" });
    await t.support.setField({ ticketId: first, key: "order_id", value: " A-1001 ", agentId: "agent_k" });
    await expect(t.support.setField({ ticketId: first, key: "plan", value: "Gold", agentId: "agent_k" })).rejects.toMatchObject({ code: "invalid" });

    // Northwind's plan shows on its other ticket; the order is this ticket's alone.
    const view = await t.support.getTicket(second, "agent_a");
    expect(view.fields.map((f) => [f.key, f.value])).toEqual([
      ["plan", "Pro"],
      ["order_id", null],
    ]);
    expect(view.variables).toMatchObject({ "field.plan": "Pro", "customer.firstName": "Emma", "agent.name": "Daniel Kim", "ticket.number": `#${view.ticket.number}` });
    expect(view.variables).not.toHaveProperty("field.order_id");

    const byPlan = await t.support.listTickets({ field: { key: "plan", value: "Pro" }, sort: "recent", limit: 10, offset: 0 }, "agent_a");
    expect(byPlan.items.map((i) => i.id).sort()).toEqual([first, second].sort());
    const byOrder = await t.support.listTickets({ field: { key: "order_id", value: "A-1001" }, sort: "recent", limit: 10, offset: 0 }, "agent_a");
    expect(byOrder.items.map((i) => i.id)).toEqual([first]);
    expect((await t.support.listTickets({ field: { key: "gone", value: "x" }, sort: "recent", limit: 10, offset: 0 }, "agent_a")).total).toBe(0);
    expect(other).toBeTruthy();

    expect((await audit(t, "customer.field_set"))[0]).toMatchObject({ targetType: "customer", targetId: "cus_northwind", data: { plan: { from: null, to: "Pro" } } });
    await t.support.deleteField({ key: "order_id", agentId: "agent_a" });
    expect((await t.support.getTicket(first, "agent_a")).fields.map((f) => f.key)).toEqual(["plan"]);
  });

  it("refuses a customer field on a ticket without a customer", async () => {
    const t = await setup({ directory: team() });
    const ticketId = await receive(t, { from: "someone@unknown.test" });
    await t.support.saveField({ agentId: "agent_a", label: "Plan", type: "choice", appliesTo: "customer", choices: ["Pro"] });
    await expect(t.support.setField({ ticketId, key: "plan", value: "Pro", agentId: "agent_a" })).rejects.toThrow("Link this ticket to a customer first.");
  });
});

describe("macros", () => {
  async function refundMacro(t: Setup) {
    await t.support.saveField({ agentId: "agent_a", label: "Reason", type: "choice", appliesTo: "ticket", choices: ["Refund", "Bug"] });
    return t.support.saveMacro({
      agentId: "agent_a",
      name: "Refund on its way",
      actions: [
        { type: "reply", text: "Hi {name}, your refund for {ticket} is on its way. {agent.firstName}" },
        { type: "addTags", tags: ["Refund"] },
        { type: "setField", key: "reason", value: "Refund" },
        { type: "assign", assignee: "me" },
        { type: "status", status: "solved" },
        { type: "note", text: "Refund started for {customer.company} ({field.reason})." },
      ],
    });
  }

  it("fills the reply box and keeps its status for the reply, applying the rest at once", async () => {
    const t = await setup({ directory: team() });
    const ticketId = await receive(t);
    const macro = await refundMacro(t);
    await expect(t.support.saveMacro({ agentId: "agent_k", name: "Mine", actions: [{ type: "status", status: "solved" }] })).rejects.toMatchObject({ code: "forbidden" });

    const result = await t.support.applyMacro({ ticketId, macroId: macro.id, agentId: "agent_k", fillReply: true });
    const number = result.ticket.number;
    expect(result).toMatchObject({ reply: `Hi Emma, your refund for #${number} is on its way. Priya`, status: "solved", tags: ["refund"] });
    expect(result.applied).toEqual(["addTags", "setField", "assign", "note"]);
    // Nothing went to the customer, and the status waits for the reply.
    expect(t.email.sent).toHaveLength(1);
    const detail = await t.support.getTicket(ticketId, "agent_a");
    expect(detail.ticket).toMatchObject({ status: "open", assigneeId: "agent_k" });
    expect(detail.fields.find((f) => f.key === "reason")?.value).toBe("Refund");
    const note = detail.timeline.find((e) => e.type === "message" && e.message.kind === "note");
    expect(note?.type === "message" && note.message.text).toBe("Refund started for Northwind Coffee (Refund).");
    expect((await audit(t, "macro.applied"))[0]).toMatchObject({ agentId: "agent_k", ticketId, data: { name: "Refund on its way", applied: "addTags, setField, assign, note", reply: true } });
  });

  it("applies only ticket actions in bulk, and refuses the whole macro when one action isn't allowed", async () => {
    const t = await setup({ directory: team() });
    const ticketId = await receive(t);
    const macro = await refundMacro(t);
    // A viewer can write the note but not tag, assign or solve: nothing changes.
    await expect(t.support.applyMacro({ ticketId, macroId: macro.id, agentId: "agent_v" })).rejects.toMatchObject({ code: "forbidden" });
    expect((await t.support.getTicket(ticketId, "agent_a")).tags).toEqual([]);

    const result = await t.support.applyMacro({ ticketId, macroId: macro.id, agentId: "agent_a" });
    expect(result).toMatchObject({ reply: null, status: null, applied: ["addTags", "setField", "assign", "status", "note"] });
    expect(result.ticket).toMatchObject({ status: "solved", assigneeId: "agent_a" });
    expect(t.email.sent).toHaveLength(1);
  });

  it("can't delete a field a macro still sets", async () => {
    const t = await setup({ directory: team() });
    await refundMacro(t);
    await expect(t.support.deleteField({ key: "reason", agentId: "agent_a" })).rejects.toThrow('"Refund on its way" sets this field. Change it first.');
  });
});

describe("insights and the handler", () => {
  it("counts the period's tags and choice fields", async () => {
    const t = await setup({ directory: team() });
    const first = await receive(t);
    const second = await receive(t, { from: "lucas@lumen.test" });
    await t.support.saveField({ agentId: "agent_a", label: "Plan", type: "choice", appliesTo: "customer", choices: ["Starter", "Pro"] });
    await t.support.setTags({ ticketId: first, agentId: "agent_a", add: ["refund", "vip"] });
    await t.support.setTags({ ticketId: second, agentId: "agent_a", add: ["refund"] });
    await t.support.setField({ ticketId: first, key: "plan", value: "Pro", agentId: "agent_a" });
    await t.support.setField({ ticketId: second, key: "plan", value: "Starter", agentId: "agent_a" });
    const stats = await t.support.stats({ from: new Date(t.now().getTime() - DAY), to: new Date(t.now().getTime() + DAY) });
    expect(stats.tags).toEqual([
      { tag: "refund", tickets: 2, before: 0 },
      { tag: "vip", tickets: 1, before: 0 },
    ]);
    expect(stats.fields).toEqual([
      {
        key: "plan",
        label: "Plan",
        appliesTo: "customer",
        values: [
          { value: "Starter", tickets: 1 },
          { value: "Pro", tickets: 1 },
        ],
      },
    ]);
  });

  it("serves the library to the screens, checking every input", async () => {
    const t = await setup({ directory: team() });
    const ticketId = await receive(t);
    const handler = createSupportHandler({ support: t.support, agent: async (request) => ({ id: request.headers.get("x-agent") ?? "agent_a" }) });
    const client = (as: string) =>
      createSupportClient({ fetch: (url, init) => handler(new Request(new URL(url, "https://app.acme.test"), { ...init, headers: { ...(init.headers as Record<string, string>), "x-agent": as } })) });
    const admin = client("agent_a");
    const macro = await admin.saveMacro!({ name: "Tag VIP", actions: [{ type: "addTags", tags: ["vip"] }, { type: "status", status: "waiting" }] });
    expect(await admin.applyMacro!({ ticketId, macroId: macro.id })).toMatchObject({ reply: null, tags: ["vip"], applied: ["addTags", "status"] });
    expect(await admin.setTags!({ ticketId, add: ["Late payout"] })).toEqual({ tags: ["vip", "late payout"] });
    await expect(admin.saveMacro!({ name: "Bad", actions: [{ type: "explode" } as never] })).rejects.toMatchObject({ status: 400 });
    await expect(client("agent_k").updateTags!({ tags: ["x"] })).rejects.toMatchObject({ status: 403 });
    const list = await admin.listTickets({ tag: "vip", status: "waiting", page: 1, pageSize: 10 });
    expect(list.items.map((i) => i.id)).toEqual([ticketId]);
  });
});
