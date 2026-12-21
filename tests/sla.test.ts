import { describe, expect, it } from "vitest";
import type { SupportNotification } from "../registry/support/service";
import { SLA_DEFAULTS, type SlaSettings } from "../registry/support/sla";
import type { OpeningRange } from "../registry/support/hours";
import { HOUR, inbound, setup, testDirectory } from "./helpers";

/* SLA policies: targets counted in business hours, warnings, breaches and escalation. */

type Setup = Awaited<ReturnType<typeof setup>>;

const at = (iso: string) => new Date(iso);
const nineToFive: OpeningRange[] = [{ from: "09:00", to: "17:00" }];
const NEW_YORK_WEEKDAYS = { enabled: true, timeZone: "America/New_York", week: [[], nineToFive, nineToFive, nineToFive, nineToFive, nineToFive, []], holidays: [] };

async function withSla(t: Setup, settings: Partial<Omit<SlaSettings, "since">> = {}) {
  return t.support.updateSlaSettings({ agentId: "agent_a", enabled: true, targets: { firstReply: 60, nextReply: 30, resolution: 240 }, warnAt: null, ...settings });
}

async function receive(t: Setup, partial: Parameters<typeof inbound>[0] = {}) {
  const result = await t.support.ingest("email", { type: "message", message: inbound({ receivedAt: t.now(), ...partial }) });
  return (result as { ticketId: string }).ticketId;
}

async function customerWritesAgain(t: Setup, ticketId: string, text: string) {
  const { replyToken } = (await t.store.getTicket(ticketId))!;
  await receive(t, { to: [{ address: `support+t-${replyToken}@in.acme.test` }], subject: "Re: Payout not received", text });
}

async function runAt(t: Setup, iso: string) {
  t.advance(new Date(iso).getTime() - t.now().getTime());
  return t.support.runScheduled();
}

const slaNotes = (t: Setup) => t.notifications.filter((n): n is Extract<SupportNotification, { type: "sla.warning" | "sla.breached" }> => n.type.startsWith("sla."));
const clock = async (t: Setup, ticketId: string, target: string) => (await t.support.getTicket(ticketId, "agent_a")).sla?.clocks.find((c) => c.target === target);

describe("SLA settings", () => {
  it("start off, are for admins, and refuse targets that can't be kept", async () => {
    const t = await setup();
    expect(await t.support.getSlaSettings()).toEqual(SLA_DEFAULTS);
    const refused = (settings: Partial<SlaSettings>) =>
      t.support.updateSlaSettings({ agentId: "agent_a", ...settings }).then(
        () => null,
        (error: Error) => error.message
      );
    expect(await refused({ targets: { firstReply: 0, nextReply: null, resolution: null } })).toBe("The first reply target must be 1 minute to 30 days.");
    expect(await refused({ rules: [{ name: " ", when: {}, targets: { firstReply: 30 } }] })).toBe("Rule 1: choose an urgency, a channel or a tier.");
    expect(await refused({ rules: [{ name: "VIP", when: { tier: "vip" }, targets: { resolution: 50_000 } }] })).toBe("VIP: the resolution target must be 1 minute to 30 days.");
    expect(await refused({ warnAt: 99 })).toBe("Warn at 50 to 95 percent of a target.");
    expect(await refused({ escalate: { assignTo: "agent_z", raiseUrgency: false } })).toBe("Choose someone on your team to assign missed tickets to.");

    const saved = await withSla(t);
    expect(saved).toMatchObject({ enabled: true, since: t.now() });
    expect(await t.support.getSlaSettings()).toEqual(saved);
    expect((await t.store.listAudit({ action: "settings.sla", limit: 5 }))[0]).toMatchObject({ agentId: "agent_a", data: { enabled: { from: false, to: true } } });

    const agents = await setup({ defaultRole: "agent" });
    await expect(agents.support.updateSlaSettings({ agentId: "agent_a", enabled: true })).rejects.toMatchObject({ code: "forbidden" });
    await expect(agents.support.updateBusinessHours({ agentId: "agent_a", enabled: true })).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("SLA clocks", () => {
  it("change nothing while SLAs are off", async () => {
    const t = await setup();
    await t.support.updateBusinessHours({ agentId: "agent_a", ...NEW_YORK_WEEKDAYS, enabled: false });
    const ticketId = await receive(t);
    t.advance(HOUR);
    await t.support.reply({ ticketId, agentId: "agent_a", text: "Could you send the payout reference?" });
    expect(await runAt(t, "2026-11-04T09:00:00Z")).not.toHaveProperty("sla");
    const detail = await t.support.getTicket(ticketId, "agent_a");
    expect(detail).toMatchObject({ sla: null, nextOpeningAt: null });
    expect((await t.support.listTickets({ sort: "recent", limit: 5, offset: 0 }, "agent_a")).items[0]!.sla).toBeNull();
    expect(await t.store.getSlaStates([ticketId])).toEqual([]);
    expect((await t.support.stats({ from: at("2026-11-01T00:00:00Z"), to: at("2026-11-05T00:00:00Z") })).sla).toBeNull();
  });

  it("count in business hours, warn and breach once each even when runs overlap, and escalate as the system", async () => {
    const t = await setup();
    await t.support.updateBusinessHours({ agentId: "agent_a", ...NEW_YORK_WEEKDAYS });
    await withSla(t, { warnAt: 80, escalate: { assignTo: "agent_k", raiseUrgency: false } });
    // Tuesday 4:00 in New York: closed. The hour starts at 9:00 there, 14:00 UTC.
    const ticketId = await receive(t);
    expect(await clock(t, ticketId, "firstReply")).toMatchObject({ minutes: 60, state: "running", leftMinutes: 60, dueAt: at("2026-11-03T15:00:00Z") });
    expect((await t.support.listTickets({ sort: "recent", limit: 5, offset: 0 }, "agent_a")).items[0]!.sla).toMatchObject({ target: "firstReply", dueAt: at("2026-11-03T15:00:00Z") });

    await runAt(t, "2026-11-03T14:47:00Z");
    expect(slaNotes(t)).toEqual([]);
    await runAt(t, "2026-11-03T14:49:00Z");
    await runAt(t, "2026-11-03T14:55:00Z");
    expect(slaNotes(t).map((n) => [n.type, n.target, n.dueAt])).toEqual([["sla.warning", "firstReply", at("2026-11-03T15:00:00Z")]]);

    t.advance(2 * 60_000 + 6 * 60_000);
    const runs = await Promise.all([t.support.runScheduled(), t.support.runScheduled()]);
    expect(runs.map((r) => (r as { sla?: { breached: number } }).sla?.breached ?? 0).sort()).toEqual([0, 1]);
    const breached = slaNotes(t).filter((n) => n.type === "sla.breached");
    expect(breached).toHaveLength(1);
    expect(breached[0]).toMatchObject({ target: "firstReply", dueAt: at("2026-11-03T15:00:00Z"), escalated: { assignedTo: "agent_k", urgency: null }, ticket: { assigneeId: "agent_k" } });
    const events = await t.store.listEvents(ticketId);
    expect(events.filter((e) => e.type === "sla_breached").map((e) => e.data)).toEqual([{ target: "firstReply", dueAt: "2026-11-03T15:00:00.000Z", assignedTo: "agent_k" }]);
    expect(events.find((e) => e.type === "assigned")).toMatchObject({ actorId: null, data: { from: null, to: "agent_k", by: "sla" } });
    expect((await t.store.listAudit({ action: "sla.escalated", limit: 5 })).map((e) => [e.actor, e.agentId, e.ticketId])).toEqual([["system", null, ticketId]]);
    expect((await t.support.listTickets({ sort: "recent", limit: 5, offset: 0 }, "agent_a")).items[0]!.sla).toMatchObject({ target: "firstReply", state: "breached" });

    // Answered late: missed, and nothing more is said.
    await runAt(t, "2026-11-03T15:30:00Z");
    await t.support.reply({ ticketId, agentId: "agent_k", text: "Sorry for the wait. Looking into it now." });
    expect(await clock(t, ticketId, "firstReply")).toMatchObject({ state: "breached", metAt: at("2026-11-03T15:30:00Z"), breachedAt: at("2026-11-03T15:00:00Z") });
    await runAt(t, "2026-11-04T15:30:00Z");
    expect(slaNotes(t)).toHaveLength(2);
    const stats = await t.support.stats({ from: at("2026-11-03T00:00:00Z"), to: at("2026-11-04T00:00:00Z") });
    expect(stats.sla?.current.firstReply).toEqual({ met: 0, breached: 1 });
  });

  it("pause while waiting on the customer, start a next reply when they write, and carry resolution through a reopen", async () => {
    const t = await setup();
    await withSla(t);
    const ticketId = await receive(t);
    await runAt(t, "2026-11-03T09:20:00Z");
    await t.support.reply({ ticketId, agentId: "agent_a", text: "Could you send the payout reference?" });
    expect(await clock(t, ticketId, "firstReply")).toMatchObject({ state: "met", metAt: at("2026-11-03T09:20:00Z") });
    expect(await clock(t, ticketId, "resolution")).toMatchObject({ state: "paused", leftMinutes: null, dueAt: null });

    // Two hours later Emma answers: 20 minutes of resolution are gone, and a next reply is owed.
    await runAt(t, "2026-11-03T11:20:00Z");
    await customerWritesAgain(t, ticketId, "It's PO-1042.");
    await runAt(t, "2026-11-03T11:40:00Z");
    expect(await clock(t, ticketId, "nextReply")).toMatchObject({ state: "running", leftMinutes: 10, dueAt: at("2026-11-03T11:50:00Z") });
    expect(await clock(t, ticketId, "resolution")).toMatchObject({ state: "running", leftMinutes: 200 });

    await runAt(t, "2026-11-03T12:00:00Z");
    expect(slaNotes(t).map((n) => [n.type, n.target])).toEqual([["sla.breached", "nextReply"]]);
    await t.support.reply({ ticketId, agentId: "agent_a", text: "Found it: the payout went out today.", status: "solved" });
    expect(await clock(t, ticketId, "resolution")).toMatchObject({ state: "met", metAt: at("2026-11-03T12:00:00Z") });
    expect((await t.support.stats({ from: at("2026-11-03T00:00:00Z"), to: at("2026-11-04T00:00:00Z") })).sla?.current).toEqual({
      firstReply: { met: 1, breached: 0 },
      nextReply: { met: 0, breached: 1 },
      resolution: { met: 1, breached: 0 },
    });

    // She writes again: the ticket reopens and resolution carries on from 60 minutes used.
    await runAt(t, "2026-11-03T13:00:00Z");
    await customerWritesAgain(t, ticketId, "It hasn't arrived after all.");
    expect(await clock(t, ticketId, "resolution")).toMatchObject({ state: "running", leftMinutes: 180, metAt: null });
    const stats = await t.support.stats({ from: at("2026-11-03T00:00:00Z"), to: at("2026-11-04T00:00:00Z") });
    expect(stats.sla?.current.resolution).toEqual({ met: 0, breached: 0 });
    expect(stats.sla?.current.nextReply).toEqual({ met: 0, breached: 1 });
  });

  it("take the targets of the first rule that matches, by the customer's tier or the channel", async () => {
    const tiers: Record<string, string> = { cus_northwind: "Enterprise" };
    const t = await setup({
      directory: { ...testDirectory, getCustomers: async (ids) => (await testDirectory.getCustomers(ids)).map((c) => ({ ...c, tier: tiers[c.id] ?? null })) },
    });
    await withSla(t, {
      rules: [
        { name: "Enterprise", when: { tier: "enterprise" }, targets: { firstReply: 15 } },
        { name: "Email", when: { channel: "email" }, targets: { firstReply: 120, resolution: null } },
      ],
    });
    const emma = await receive(t);
    const lucas = await receive(t, { from: "lucas@lumen.test", subject: "Invoice in euros" });
    expect((await t.support.getTicket(emma, "agent_a")).sla).toMatchObject({
      rule: "Enterprise",
      clocks: [
        { target: "firstReply", minutes: 15 },
        { target: "resolution", minutes: 240 },
      ],
    });
    expect((await t.support.getTicket(lucas, "agent_a")).sla).toMatchObject({ rule: "Email", clocks: [{ target: "firstReply", minutes: 120 }] });
    expect((await t.support.getTicket(lucas, "agent_a")).sla?.clocks).toHaveLength(1);
  });

  it("start open tickets from the moment SLAs are switched on, and leave solved ones alone", async () => {
    const t = await setup();
    const open = await receive(t);
    const solved = await receive(t, { from: "lucas@lumen.test", subject: "Invoice in euros" });
    await t.support.setStatus({ ticketId: solved, status: "solved", actorId: "agent_a" });
    await runAt(t, "2026-11-03T12:00:00Z");
    await withSla(t);
    expect(await runAt(t, "2026-11-03T12:01:00Z")).not.toHaveProperty("sla");
    expect(await clock(t, open, "firstReply")).toMatchObject({ state: "running", dueAt: at("2026-11-03T13:00:00Z") });
    expect(await t.store.getSlaStates([solved])).toEqual([]);
  });
});

describe("business hours elsewhere", () => {
  it("send follow-ups at the next opening, and offer it for a reply sent later", async () => {
    const t = await setup();
    await t.support.updateBusinessHours({ agentId: "agent_a", ...NEW_YORK_WEEKDAYS });
    await t.support.updateFollowUpSettings({ agentId: "agent_a", enabled: true, steps: [{ days: 3, text: "Hi {name}, any news?", translations: [] }], solveAfterDays: null });
    const ticketId = await receive(t);
    t.advance(HOUR);
    await t.support.reply({ ticketId, agentId: "agent_a", text: "Could you send the payout reference?" });
    const detail = await t.support.getTicket(ticketId, "agent_a");
    // Friday 5:00 in New York, three days on: the follow-up waits for 9:00 there.
    expect(detail.followUp?.next).toMatchObject({ action: "send", at: at("2026-11-06T14:00:00Z") });
    expect(detail.nextOpeningAt).toEqual(at("2026-11-03T14:00:00Z"));
    t.advance(5 * HOUR);
    expect((await t.support.getTicket(ticketId, "agent_a")).nextOpeningAt).toBeNull();
  });
});
