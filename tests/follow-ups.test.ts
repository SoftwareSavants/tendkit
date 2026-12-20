import { describe, expect, it } from "vitest";
import type { Channel } from "../registry/support/channel";
import { checkFollowUpSettings, fillFollowUp, followUpTemplate, inDaytime, FOLLOW_UP_DEFAULTS, type FollowUpSettings } from "../registry/support/follow-ups";
import { DAY, HOUR, emailCapabilities, fakeChannel, inbound, setup } from "./helpers";

/* Follow-ups: what goes to a customer who went quiet, and when. */

type Setup = Awaited<ReturnType<typeof setup>>;

const STEPS: FollowUpSettings["steps"] = [
  { days: 3, text: "Hi {name}, {agent} here about {ticket}. Did the payout arrive?", translations: [{ locale: "fr", text: "Bonjour {name}, ici {agent}. Le virement est-il arrivé ?" }] },
  { days: 4, text: "Hi {name}, we'll close this for now. Reply here if you still need help.", translations: [] },
];

/** Follow-ups on for replies, two steps, solving as the last one goes. */
async function withFollowUps(t: Setup, settings: Partial<FollowUpSettings> = {}) {
  await t.support.updateFollowUpSettings({ agentId: "agent_a", enabled: true, steps: STEPS, solveAfterDays: 0, ...settings });
}

/** A customer's email, arriving now. */
async function receive(t: Setup, partial: Parameters<typeof inbound>[0] = {}) {
  const result = await t.support.ingest("email", { type: "message", message: inbound({ receivedAt: t.now(), ...partial }) });
  return (result as { ticketId: string }).ticketId;
}

async function customerWritesAgain(t: Setup, ticketId: string, text: string) {
  const { replyToken } = (await t.store.getTicket(ticketId))!;
  await receive(t, { to: [{ address: `support+t-${replyToken}@in.acme.test` }], subject: "Re: Payout not received", text });
}

/** Emma writes, and an hour later Daniel answers: the ticket waits on her from 10:00. */
async function waitingTicket(t: Setup) {
  const ticketId = await receive(t);
  t.advance(HOUR);
  await t.support.reply({ ticketId, agentId: "agent_a", text: "Could you send me the payout reference?" });
  return ticketId;
}

const at = (iso: string) => new Date(iso);
const sentFollowUps = (t: Setup, from: number) => t.email.sent.slice(from).map((m) => m.text);
const events = async (t: Setup, ticketId: string, type: string) => (await t.store.listEvents(ticketId)).filter((e) => e.type === type);
/** Moves the clock to `iso` and runs the scheduler. */
async function runAt(t: Setup, iso: string) {
  t.advance(new Date(iso).getTime() - t.now().getTime());
  return t.support.runScheduled();
}

describe("follow-up settings", () => {
  it("start off, with two steps ready, and refuse what can't be sent", async () => {
    const t = await setup();
    expect(await t.support.getFollowUpSettings()).toEqual(FOLLOW_UP_DEFAULTS);
    expect(FOLLOW_UP_DEFAULTS).toMatchObject({ enabled: false, started: false, solveAfterDays: 0 });

    const step = { days: 3, text: "Hi {name}.", translations: [] };
    const refused = async (settings: Partial<FollowUpSettings>) =>
      t.support.updateFollowUpSettings({ agentId: "agent_a", ...settings }).then(
        () => null,
        (error: Error) => error.message
      );
    expect(await refused({ steps: [] })).toBe("Add at least one follow-up.");
    expect(await refused({ steps: [step, step, step, step] })).toBe("Add at most 3 follow-ups.");
    expect(await refused({ steps: [{ ...step, days: 0 }] })).toBe("Follow-up 1: choose 1 to 30 days.");
    expect(await refused({ steps: [step, { ...step, days: 31 }] })).toBe("Follow-up 2: choose 1 to 30 days.");
    expect(await refused({ steps: [{ ...step, text: "   " }] })).toBe("Follow-up 1: write its message.");
    expect(await refused({ steps: [{ ...step, translations: [{ locale: "French", text: "Bonjour" }] }] })).toBe('Follow-up 1: "French" isn\'t a language code, such as "fr" or "pt-BR".');
    expect(await refused({ solveAfterDays: 31 })).toBe("Solve the ticket 0 to 30 days after the last follow-up.");
    await expect(t.support.updateFollowUpSettings({ agentId: "", enabled: true })).rejects.toMatchObject({ code: "forbidden" });

    // What's given replaces what's saved; texts are trimmed and empty translations dropped.
    const saved = await t.support.updateFollowUpSettings({
      agentId: "agent_a",
      enabled: true,
      steps: [{ days: 2, text: "  Hi {name}.  ", translations: [{ locale: "PT_br", text: " Olá {name}. " }, { locale: "fr", text: " " }] }],
    });
    expect(saved).toEqual({ enabled: true, started: false, steps: [{ days: 2, text: "Hi {name}.", translations: [{ locale: "pt-br", text: "Olá {name}." }] }], solveAfterDays: 0 });
    expect(await t.support.updateFollowUpSettings({ agentId: "agent_k", solveAfterDays: null })).toEqual({ ...saved, solveAfterDays: null });
    expect(await t.support.getFollowUpSettings()).toEqual({ ...saved, solveAfterDays: null });
  });

  it("pick the customer's language, fill the placeholders, and keep follow-ups out of the night", () => {
    const step = { text: "Hi {name}, about {ticket}: {agent}", translations: [{ locale: "fr", text: "Bonjour {name}" }, { locale: "pt-br", text: "Olá {name}" }] };
    expect(followUpTemplate(step, "fr-CA")).toBe("Bonjour {name}");
    expect(followUpTemplate(step, "pt-BR")).toBe("Olá {name}");
    expect(followUpTemplate(step, "pt")).toBe("Olá {name}");
    expect(followUpTemplate(step, "de")).toBe(step.text);
    expect(followUpTemplate(step, null)).toBe(step.text);

    expect(fillFollowUp("Hi {name}, about {ticket}. {agent}", { name: "Emma Clarke", agent: "Daniel Kim", ticket: "Payout not received" })).toBe("Hi Emma, about Payout not received. Daniel");
    // Nothing to fill: the placeholder goes, with the space before it.
    expect(fillFollowUp("Hi {name}, any news?", { name: null })).toBe("Hi, any news?");

    expect(checkFollowUpSettings({ ...FOLLOW_UP_DEFAULTS, solveAfterDays: 0.5 })).toEqual({ error: "Solve the ticket 0 to 30 days after the last follow-up." });

    // 2:00 in New York waits for 9:00 there; 23:00 for 9:00 the next day; the afternoon stays.
    expect(inDaytime(at("2026-11-06T07:00:00Z"), "America/New_York")).toEqual(at("2026-11-06T14:00:00Z"));
    expect(inDaytime(at("2026-11-07T04:00:00Z"), "America/New_York")).toEqual(at("2026-11-07T14:00:00Z"));
    expect(inDaytime(at("2026-11-06T19:30:00Z"), "America/New_York")).toEqual(at("2026-11-06T19:30:00Z"));
    expect(inDaytime(at("2026-11-06T20:00:00Z"), "Europe/Paris")).toEqual(at("2026-11-07T08:00:00Z"));
  });
});

describe("follow-ups", () => {
  it("send each step once when it's due, threaded and signed, even when runs overlap, and solve with the last", async () => {
    const t = await setup();
    await withFollowUps(t);
    const ticketId = await waitingTicket(t);
    const repliedAt = t.now();

    const detail = await t.support.getTicket(ticketId, "agent_a");
    expect(detail.followUp).toEqual({ next: { action: "send", step: 1, of: 2, at: at("2026-11-06T10:00:00Z"), solve: false }, off: false, changed: false, stopped: null, sent: 0, held: false });
    const list = await t.support.listTickets({ status: "waiting", sort: "recent", limit: 10, offset: 0 }, "agent_a");
    expect(list.items[0]).toMatchObject({ id: ticketId, followUpAt: at("2026-11-06T10:00:00Z") });

    const before = t.email.sent.length;
    expect(await runAt(t, "2026-11-06T09:59:00Z")).not.toHaveProperty("followUps");
    expect(t.email.sent).toHaveLength(before);

    t.advance(60_000);
    const runs = await Promise.all([t.support.runScheduled(), t.support.runScheduled(), t.support.runScheduled()]);
    expect(runs.map((r) => (r as { followUps?: { sent: number } }).followUps?.sent ?? 0).sort()).toEqual([0, 0, 1]);
    expect(sentFollowUps(t, before)).toEqual(["Hi Emma, Daniel here about Payout not received. Did the payout arrive?\n\nDaniel"]);
    const first = t.email.sent.at(-1)!;
    expect(first).toMatchObject({ to: [{ address: "emma@northwind.test" }], subject: "Re: Payout not received" });
    // Threaded on the customer's email, like a reply.
    expect(first.inReplyTo).toMatch(/@mail\.test>$/);

    const after = await t.support.getTicket(ticketId, "agent_a");
    const message = after.timeline.flatMap((e) => (e.type === "message" && e.message.kind === "outbound" ? [e.message] : [])).at(-1)!;
    expect(message).toMatchObject({ authorId: null, auto: false, deliveryStatus: "sent" });
    expect(await events(t, ticketId, "follow_up_sent")).toEqual([expect.objectContaining({ actorId: null, data: { messageId: message.id, step: 1, of: 2 } })]);
    expect(after.ticket).toMatchObject({ status: "waiting", assigneeId: "agent_a" });
    // The next counts from this one.
    expect(after.followUp).toMatchObject({ next: { action: "send", step: 2, of: 2, at: at("2026-11-10T10:00:00Z"), solve: true }, sent: 1 });

    await t.support.runScheduled();
    expect(t.email.sent).toHaveLength(before + 1);

    await runAt(t, "2026-11-10T10:00:00Z");
    expect(sentFollowUps(t, before + 1)).toEqual(["Hi Emma, we'll close this for now. Reply here if you still need help.\n\nDaniel"]);
    const solved = await t.support.getTicket(ticketId, "agent_a");
    expect(solved.ticket).toMatchObject({ status: "solved", solvedAt: at("2026-11-10T10:00:00Z") });
    expect(await events(t, ticketId, "status_changed")).toContainEqual(expect.objectContaining({ actorId: null, data: { from: "waiting", to: "solved", by: "follow_ups" } }));
    expect(t.notifications.filter((n) => n.type === "ticket.solved_by_follow_ups")).toEqual([expect.objectContaining({ ticket: expect.objectContaining({ id: ticketId, status: "solved" }), followUps: 2 })]);
    expect(solved.followUp).toMatchObject({ next: null, sent: 2 });

    await runAt(t, "2026-11-20T10:00:00Z");
    expect(t.email.sent).toHaveLength(before + 2);
    expect(repliedAt).toEqual(at("2026-11-03T10:00:00Z"));
  });

  it("solve a quiet ticket days after the last step without sending anything, or leave it waiting", async () => {
    const t = await setup();
    await withFollowUps(t, { steps: [STEPS[0]!], solveAfterDays: 2 });
    const ticketId = await waitingTicket(t);
    const before = t.email.sent.length;
    await runAt(t, "2026-11-06T10:00:00Z");
    expect(t.email.sent).toHaveLength(before + 1);
    expect((await t.support.getTicket(ticketId, "agent_a")).followUp?.next).toEqual({ action: "solve", step: 2, of: 1, at: at("2026-11-08T10:00:00Z") });

    await runAt(t, "2026-11-08T09:59:00Z");
    expect((await t.store.getTicket(ticketId))!.status).toBe("waiting");
    expect(await runAt(t, "2026-11-08T10:00:00Z")).toMatchObject({ followUps: { sent: 0, solved: 1, skipped: 0 } });
    expect((await t.store.getTicket(ticketId))!.status).toBe("solved");
    expect(t.email.sent).toHaveLength(before + 1);

    // Without solving, the ticket keeps waiting after the last step.
    const w = await setup();
    await withFollowUps(w, { steps: [STEPS[0]!], solveAfterDays: null });
    const quiet = await waitingTicket(w);
    await runAt(w, "2026-11-06T10:00:00Z");
    await runAt(w, "2026-12-01T10:00:00Z");
    expect((await w.store.getTicket(quiet))!.status).toBe("waiting");
    expect(await events(w, quiet, "follow_up_sent")).toHaveLength(1);
    expect((await w.support.getTicket(quiet, "agent_a")).followUp).toMatchObject({ next: null, sent: 1 });
  });

  it("stop when the customer writes, and start again from the team's next reply", async () => {
    const t = await setup();
    await withFollowUps(t);
    const ticketId = await waitingTicket(t);
    await runAt(t, "2026-11-06T10:00:00Z");
    expect(await events(t, ticketId, "follow_up_sent")).toHaveLength(1);

    t.advance(HOUR);
    await customerWritesAgain(t, ticketId, "Not yet, still waiting.");
    expect((await t.support.getTicket(ticketId, "agent_a")).followUp?.next).toBeNull();
    const before = t.email.sent.length;
    await runAt(t, "2026-11-12T10:00:00Z");
    expect(t.email.sent).toHaveLength(before);

    // Daniel answers: the count starts again at the first step, three days from his reply.
    await t.support.reply({ ticketId, agentId: "agent_a", text: "Thanks, I've asked the bank." });
    expect((await t.support.getTicket(ticketId, "agent_a")).followUp).toMatchObject({ next: { step: 1, at: at("2026-11-15T10:00:00Z") }, sent: 0 });
    await runAt(t, "2026-11-15T10:00:00Z");
    expect(sentFollowUps(t, before + 1)).toEqual(["Hi Emma, Daniel here about Payout not received. Did the payout arrive?\n\nDaniel"]);
    expect((await events(t, ticketId, "follow_up_sent")).map((e) => e.data.step)).toEqual([1, 1]);
  });

  it("count from the team's latest reply: a reply between steps starts again at the first", async () => {
    const t = await setup();
    await withFollowUps(t);
    const ticketId = await waitingTicket(t);
    await runAt(t, "2026-11-06T10:00:00Z");

    // Priya adds something two days later, with no answer from Emma.
    t.advance(2 * DAY);
    await t.support.reply({ ticketId, agentId: "agent_k", text: "One more thing: check your spam folder too." });
    // Step 2 would have been due four days after step 1. It isn't: the next is step 1, three days after Priya's reply.
    const before = t.email.sent.length;
    await runAt(t, "2026-11-10T10:00:00Z");
    expect(t.email.sent).toHaveLength(before);
    await runAt(t, "2026-11-11T10:00:00Z");
    expect(sentFollowUps(t, before)).toEqual(["Hi Emma, Daniel here about Payout not received. Did the payout arrive?\n\nDaniel"]);
    expect((await events(t, ticketId, "follow_up_sent")).map((e) => e.data.step)).toEqual([1, 1]);
  });

  it("let an agent turn them off on a ticket, back on, and move the next one", async () => {
    const t = await setup();
    await withFollowUps(t);
    const ticketId = await waitingTicket(t);

    const off = await t.support.setFollowUp({ ticketId, agentId: "agent_k", off: true });
    expect(off).toMatchObject({ off: true, next: null });
    expect((await t.support.listTickets({ status: "waiting", sort: "recent", limit: 10, offset: 0 }, "agent_a")).items[0]).toMatchObject({ followUpAt: null });
    const before = t.email.sent.length;
    await runAt(t, "2026-11-08T10:00:00Z");
    expect(t.email.sent).toHaveLength(before);
    // Off stays off through the team's next reply.
    await t.support.reply({ ticketId, agentId: "agent_a", text: "Any news?" });
    await runAt(t, "2026-11-12T10:00:00Z");
    expect(t.email.sent).toHaveLength(before + 1);

    expect(await t.support.setFollowUp({ ticketId, agentId: "agent_a", off: false })).toMatchObject({ off: false, next: { step: 1, at: at("2026-11-11T10:00:00Z") } });
    await expect(t.support.setFollowUp({ ticketId, agentId: "agent_a", at: new Date(t.now().getTime() - HOUR) })).rejects.toThrow("Choose a time in the future.");
    await expect(t.support.setFollowUp({ ticketId, agentId: "agent_a", at: new Date(t.now().getTime() + 31 * DAY) })).rejects.toThrow("Choose a time within the next 30 days.");
    const moved = await t.support.setFollowUp({ ticketId, agentId: "agent_a", at: at("2026-11-13T15:00:00Z") });
    expect(moved).toMatchObject({ changed: true, next: { action: "send", step: 1, at: at("2026-11-13T15:00:00Z") } });
    expect((await events(t, ticketId, "follow_ups_changed")).map((e) => [e.actorId, e.data])).toEqual([
      ["agent_k", { off: true }],
      ["agent_a", { off: false }],
      ["agent_a", { at: "2026-11-13T15:00:00.000Z" }],
    ]);

    await runAt(t, "2026-11-13T14:59:00Z");
    expect(t.email.sent).toHaveLength(before + 1);
    await runAt(t, "2026-11-13T15:00:00Z");
    expect(t.email.sent).toHaveLength(before + 2);
    // The chosen time was for that follow-up only: the next is on the team's schedule.
    expect((await t.support.getTicket(ticketId, "agent_a")).followUp).toMatchObject({ changed: false, next: { step: 2, at: at("2026-11-17T15:00:00Z") } });

    // Nothing to move on a ticket that isn't waiting on the customer.
    const open = await receive(t, { from: "yusuf@northwind.test", subject: "Invoice" });
    await expect(t.support.setFollowUp({ ticketId: open, agentId: "agent_a", at: new Date(t.now().getTime() + DAY) })).rejects.toThrow(/No follow-up is coming on this ticket/);
    await expect(t.support.setFollowUp({ ticketId, agentId: "", off: true })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("take back a step whose run stopped halfway, and send it only if it never went", async () => {
    const t = await setup();
    await withFollowUps(t);
    const ticketId = await waitingTicket(t);
    t.advance(3 * DAY);
    // A run claimed step 1 and stopped before sending it.
    const row = await t.store.startFollowUp(ticketId, at("2026-11-03T10:00:00Z"), t.now());
    expect(await t.store.claimFollowUp(ticketId, { baseAt: row!.baseAt, step: 0 }, t.now())).toMatchObject({ state: "sending" });
    expect(await t.store.claimFollowUp(ticketId, { baseAt: row!.baseAt, step: 0 }, t.now())).toBeNull();
    const before = t.email.sent.length;
    await t.support.runScheduled();
    expect(t.email.sent).toHaveLength(before);
    // Ten minutes on, nothing went out since the claim: it's given back, then sent.
    t.advance(11 * 60_000);
    await t.support.runScheduled();
    await t.support.runScheduled();
    expect(t.email.sent).toHaveLength(before + 1);
    expect((await t.store.getFollowUps([ticketId]))[0]).toMatchObject({ state: "idle", step: 1 });

    // Step 2 claimed by a run that stopped after sending it: it counts as gone.
    t.advance(4 * DAY);
    const claimed = await t.store.claimFollowUp(ticketId, { baseAt: row!.baseAt, step: 1 }, t.now());
    expect(claimed).not.toBeNull();
    await t.store.updateTicket(ticketId, { lastOutboundAt: t.now() });
    t.advance(11 * 60_000);
    await t.support.runScheduled();
    await t.support.runScheduled();
    expect(t.email.sent).toHaveLength(before + 1);
    expect((await t.store.getFollowUps([ticketId]))[0]).toMatchObject({ state: "idle", step: 2 });
  });

  it("wait while a reply is scheduled on the ticket, then count from it", async () => {
    const t = await setup();
    await withFollowUps(t);
    const ticketId = await waitingTicket(t);
    t.advance(2 * DAY);
    await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Following up from our side: the bank confirmed.", sendAt: at("2026-11-07T09:00:00Z") });
    expect((await t.support.getTicket(ticketId, "agent_a")).followUp).toMatchObject({ held: true, next: null });
    expect((await t.support.listTickets({ status: "waiting", sort: "recent", limit: 10, offset: 0 }, "agent_a")).items[0]).toMatchObject({ scheduledAt: at("2026-11-07T09:00:00Z"), followUpAt: null });

    const before = t.email.sent.length;
    await runAt(t, "2026-11-06T10:00:00Z");
    expect(t.email.sent).toHaveLength(before);
    await runAt(t, "2026-11-07T09:00:00Z");
    expect(sentFollowUps(t, before)).toEqual(["Following up from our side: the bank confirmed.\n\nDaniel"]);
    expect((await t.support.getTicket(ticketId, "agent_a")).followUp).toMatchObject({ held: false, next: { step: 1, at: at("2026-11-10T09:00:00Z") } });
    await runAt(t, "2026-11-10T09:00:00Z");
    expect(t.email.sent).toHaveLength(before + 2);
  });

  it("wait until 9:00 in the team's time zone when a step falls at night", async () => {
    const t = await setup({ timeZone: "America/New_York" });
    await withFollowUps(t);
    const ticketId = await receive(t);
    // Daniel answers at midnight in New York: three days later is the middle of the night there.
    t.advance(20 * HOUR);
    await t.support.reply({ ticketId, agentId: "agent_a", text: "Could you send me the payout reference?" });
    expect((await t.support.getTicket(ticketId, "agent_a")).followUp?.next).toMatchObject({ step: 1, at: at("2026-11-07T14:00:00Z") });

    const before = t.email.sent.length;
    await runAt(t, "2026-11-07T05:00:00Z");
    await runAt(t, "2026-11-07T13:59:00Z");
    expect(t.email.sent).toHaveLength(before);
    await runAt(t, "2026-11-07T14:00:00Z");
    expect(t.email.sent).toHaveLength(before + 1);
  });

  it("skip a channel whose reply window has closed, once, and say why", async () => {
    const sms: Channel = {
      ...fakeChannel().channel,
      id: "sms",
      kind: "sms",
      identityKind: "phone",
      address: "+14155550100",
      replyAddress: undefined,
      capabilities: { ...emailCapabilities, subject: false, replyWindowHours: 24 },
    };
    const sent: string[] = [];
    const t = await setup({}, [{ ...sms, send: async (message) => (sent.push(message.text), { providerMessageId: `sms-${sent.length}` }) }]);
    await withFollowUps(t);
    const result = await t.support.ingest("sms", { type: "message", message: inbound({ from: "+14155550123", to: [{ address: "+14155550100" }], subject: undefined, receivedAt: t.now() }) });
    const ticketId = (result as { ticketId: string }).ticketId;
    t.advance(HOUR);
    await t.support.reply({ ticketId, agentId: "agent_a", text: "What's the payout reference?" });

    expect(await runAt(t, "2026-11-06T10:00:00Z")).toMatchObject({ followUps: { sent: 0, solved: 0, skipped: 1 } });
    await runAt(t, "2026-11-10T10:00:00Z");
    await runAt(t, "2026-11-20T10:00:00Z");
    expect(sent).toEqual(["What's the payout reference?"]);
    expect(await events(t, ticketId, "follow_up_skipped")).toEqual([expect.objectContaining({ data: { step: 1, of: 2, reason: "reply_window_closed" } })]);
    expect((await t.support.getTicket(ticketId, "agent_a")).followUp).toMatchObject({ next: null, stopped: "reply_window_closed" });
    expect((await t.store.getTicket(ticketId))!.status).toBe("waiting");
  });

  it("write in the customer's language, signed by the agent on the ticket", async () => {
    const t = await setup();
    await withFollowUps(t);
    const ticketId = await receive(t, { from: "lucas@lumen.test", subject: "Virement" });
    t.advance(HOUR);
    await t.support.reply({ ticketId, agentId: "agent_k", text: "Pouvez-vous m'envoyer la référence ?" });
    const before = t.email.sent.length;
    await runAt(t, "2026-11-06T10:00:00Z");
    expect(sentFollowUps(t, before)).toEqual(["Bonjour Lucas, ici Priya. Le virement est-il arrivé ?\n\nPriya"]);
  });

  it("nudge people who never answered a conversation the team started, only when that's switched on", async () => {
    const t = await setup();
    await withFollowUps(t);
    const { ticket } = await t.support.startTicket({ agentId: "agent_a", to: { address: "ops@northwind.test", name: "Ops team" }, subject: "Your new payout schedule", text: "From next week, payouts go out on Mondays." });
    expect((await t.support.getTicket(ticket.id, "agent_a")).followUp).toBeNull();
    const before = t.email.sent.length;
    await runAt(t, "2026-11-08T10:00:00Z");
    expect(t.email.sent).toHaveLength(before);

    // Switched on later: what is already due goes at the next run.
    await t.support.updateFollowUpSettings({ agentId: "agent_a", started: true });
    await t.support.runScheduled();
    expect(t.email.sent.slice(before)).toEqual([expect.objectContaining({ to: [{ address: "ops@northwind.test", name: "Ops team" }], subject: "Re: Your new payout schedule", text: "Hi Ops, Daniel here about Your new payout schedule. Did the payout arrive?\n\nDaniel" })]);

    // Conversations started by the team only: replies get none.
    const w = await setup();
    await withFollowUps(w, { enabled: false, started: true });
    const replied = await waitingTicket(w);
    await runAt(w, "2026-11-20T10:00:00Z");
    expect(await events(w, replied, "follow_up_sent")).toEqual([]);
  });

  it("don't solve when the last follow-up didn't go out, and never send that step again", async () => {
    let failing = false;
    const email = fakeChannel();
    const t = await setup({}, [{ ...email.channel, send: async (message) => (failing ? Promise.reject(new Error("provider is down")) : email.channel.send(message)) }]);
    await withFollowUps(t, { steps: [STEPS[0]!] });
    const ticketId = await waitingTicket(t);
    failing = true;
    await runAt(t, "2026-11-06T10:00:00Z");
    failing = false;
    await runAt(t, "2026-11-08T10:00:00Z");
    const detail = await t.support.getTicket(ticketId, "agent_a");
    expect(detail.ticket.status).toBe("waiting");
    expect(detail.timeline.flatMap((e) => (e.type === "message" && e.message.kind === "outbound" && !e.message.auto && !e.message.authorId ? [e.message.deliveryStatus] : []))).toEqual(["failed"]);
    expect(await events(t, ticketId, "follow_up_sent")).toHaveLength(1);
  });
});
