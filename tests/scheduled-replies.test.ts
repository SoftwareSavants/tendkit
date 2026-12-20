import { describe, expect, it } from "vitest";
import { createSupport, SupportError, type SupportNotification } from "../registry/support/service";
import type { Channel } from "../registry/support/channel";
import { DRAFT, setupAi } from "./ai-helpers";
import { DAY, HOUR, emailCapabilities, fakeChannel, inbound, setup, testDirectory } from "./helpers";

/* Send later: replies that wait for a better time, from the inbox and from the alert email. */

type Setup = Awaited<ReturnType<typeof setup>>;

/** A customer's email, arriving now. */
async function receive(t: Pick<Setup, "support" | "now">, partial: Parameters<typeof inbound>[0] = {}) {
  const result = await t.support.ingest("email", { type: "message", message: inbound({ receivedAt: t.now(), ...partial }) });
  return (result as { ticketId: string }).ticketId;
}

/** Emma writing again on her ticket. */
async function customerWritesAgain(t: Setup, ticketId: string, text: string) {
  const { replyToken } = (await t.store.getTicket(ticketId))!;
  await receive(t, { to: [{ address: `support+t-${replyToken}@in.acme.test` }], subject: "Re: Payout not received", text });
}

const notSent = (notifications: SupportNotification[]) => notifications.filter((n) => n.type === "reply.not_sent");

const pdf = (name: string) => ({ ticketId: "", filename: name, contentType: "application/pdf", bytes: new Uint8Array([37, 80, 68, 70]), uploadedBy: "agent_a" });

describe("scheduling a reply", () => {
  it("shows it on the ticket and in the list, and sends it once when it's due, through reply, even when two runs overlap", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    t.advance(HOUR);
    const file = await t.support.uploadAttachment({ ...pdf("statement.pdf"), ticketId });
    const sendAt = new Date(t.now().getTime() + 14 * HOUR);
    const scheduled = await t.support.scheduleReply({
      ticketId,
      agentId: "agent_a",
      text: "  Hi Emma, your payout arrives today.  ",
      attachmentIds: [file.id],
      status: "solved",
      cc: [{ address: "ops@northwind.test", name: "Ops" }, { address: "support@acme.test" }],
      sendAt,
    });
    expect(scheduled).toMatchObject({ authorId: "agent_a", text: "Hi Emma, your payout arrives today.", state: "scheduled", sendAt, cc: [{ address: "ops@northwind.test", name: "Ops" }] });

    const detail = await t.support.getTicket(ticketId, "agent_k");
    expect(detail.scheduledReplies).toEqual([
      expect.objectContaining({ id: scheduled.id, author: expect.objectContaining({ name: "Daniel Kim" }), attachments: [expect.objectContaining({ filename: "statement.pdf" })] }),
    ]);
    // It isn't a message yet: not on the timeline, not in the portal, and the ticket still waits for an answer.
    expect(detail.timeline.filter((e) => e.type === "message" && e.message.kind !== "inbound")).toHaveLength(1);
    expect((await t.support.portal.get({ ticketId, customerId: "cus_northwind", readerId: "usr_emma" })).messages).toHaveLength(1);
    expect((await t.support.listTickets({ status: "open", sort: "waiting", limit: 10, offset: 0 }, "agent_k")).items[0]).toMatchObject({ id: ticketId, scheduledAt: sendAt });

    const sentBefore = t.email.sent.length;
    await t.support.runScheduled();
    expect(t.email.sent).toHaveLength(sentBefore);

    t.advance(14 * HOUR);
    const runs = await Promise.all([t.support.runScheduled(), t.support.runScheduled(), t.support.runScheduled()]);
    expect(t.email.sent).toHaveLength(sentBefore + 1);
    expect(runs.map((r) => (r as { scheduled?: { sent: number } }).scheduled?.sent ?? 0).sort()).toEqual([0, 0, 1]);
    expect(t.email.sent.at(-1)).toMatchObject({
      to: [{ address: "emma@northwind.test" }],
      cc: [{ address: "ops@northwind.test", name: "Ops" }],
      text: "Hi Emma, your payout arrives today.\n\nDaniel",
      attachments: [expect.objectContaining({ filename: "statement.pdf" })],
    });
    const after = await t.support.getTicket(ticketId, "agent_a");
    expect(after.ticket).toMatchObject({ status: "solved", assigneeId: "agent_a" });
    expect(after.scheduledReplies).toEqual([]);
    expect(after.timeline.find((e) => e.type === "message" && e.message.kind === "outbound" && !e.message.auto)).toMatchObject({ message: { authorId: "agent_a" } });

    await t.support.runScheduled();
    expect(t.email.sent).toHaveLength(sentBefore + 1);
  });

  it("refuses what couldn't go out: a past time, more than 30 days ahead, a second one by the same agent, after the reply window", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    const at = (ms: number) => new Date(t.now().getTime() + ms);
    const refused = (input: Partial<Parameters<typeof t.support.scheduleReply>[0]>) =>
      t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Later.", sendAt: at(HOUR), ...input }).then(
        () => null,
        (error: SupportError) => [error.code, error.message]
      );

    expect(await refused({ sendAt: at(-1) })).toEqual(["invalid", "Choose a time in the future."]);
    expect(await refused({ sendAt: at(31 * DAY) })).toEqual(["invalid", "Choose a time within the next 30 days."]);
    expect(await refused({ text: "   " })).toEqual(["invalid", "Write a message first."]);
    expect(await refused({ cc: [{ address: "not an address" }] })).toEqual(["invalid", "not an address isn't a valid email address."]);
    expect(await refused({ attachmentIds: ["00000000-0000-4000-8000-000000000000"] })).toEqual(["invalid", "Attachment not found."]);
    expect(await refused({ sendAt: at(30 * DAY) })).toBeNull();
    expect(await refused({})).toEqual(["invalid", "You already have a reply scheduled on this ticket. Edit it instead."]);
    // Priya can schedule her own.
    expect(await refused({ agentId: "agent_k" })).toBeNull();

    // On a channel with a 24-hour window, it must go out before the window closes.
    const sms: Channel = { ...fakeChannel().channel, id: "sms", kind: "sms", identityKind: "phone", address: "+14155550100", replyAddress: undefined, capabilities: { ...emailCapabilities, subject: false, replyWindowHours: 24 } };
    const w = await setup({}, [sms]);
    const smsTicket = (await w.support.ingest("sms", { type: "message", message: inbound({ from: "+14155550123", to: [{ address: "+14155550100" }], receivedAt: w.now() }) })) as { ticketId: string };
    await expect(w.support.scheduleReply({ ticketId: smsTicket.ticketId, agentId: "agent_a", text: "Tomorrow.", sendAt: new Date(w.now().getTime() + 25 * HOUR) })).rejects.toMatchObject({
      code: "reply_window_closed",
    });
    await w.support.scheduleReply({ ticketId: smsTicket.ticketId, agentId: "agent_a", text: "Tonight.", sendAt: new Date(w.now().getTime() + 12 * HOUR) });

    expect(() => createSupport({ ...optionsOf(t), timeZone: "Europe/Pariss" })).toThrow(/isn't a time zone/);
  });

  it("lets any agent edit, send now or cancel it, and it stays its author's", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    t.advance(HOUR);
    const first = await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Draft one.", sendAt: new Date(t.now().getTime() + DAY) });

    t.advance(HOUR);
    const edited = await t.support.editScheduledReply({ id: first.id, agentId: "agent_k", text: "Hi Emma, it left on Monday.", sendAt: new Date(t.now().getTime() + 2 * HOUR) });
    expect(edited).toMatchObject({ authorId: "agent_a", text: "Hi Emma, it left on Monday.", updatedAt: t.now() });
    await expect(t.support.editScheduledReply({ id: first.id, agentId: "agent_k", sendAt: new Date(t.now().getTime() - HOUR) })).rejects.toThrow("Choose a time in the future.");

    const sentBefore = t.email.sent.length;
    const { message } = await t.support.sendScheduledReply({ id: first.id, agentId: "agent_k" });
    expect(message).toMatchObject({ authorId: "agent_a", deliveryStatus: "sent" });
    expect(t.email.sent.slice(sentBefore).map((m) => m.text)).toEqual(["Hi Emma, it left on Monday.\n\nDaniel"]);
    await expect(t.support.sendScheduledReply({ id: first.id, agentId: "agent_k" })).rejects.toMatchObject({ code: "not_found" });

    const second = await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "One more thing.", sendAt: new Date(t.now().getTime() + DAY) });
    await t.support.cancelScheduledReply({ id: second.id, agentId: "agent_k" });
    expect((await t.support.getTicket(ticketId, "agent_a")).scheduledReplies).toEqual([]);
    await expect(t.support.cancelScheduledReply({ id: second.id, agentId: "agent_a" })).rejects.toMatchObject({ code: "not_found" });
    t.advance(2 * DAY);
    await t.support.runScheduled();
    expect(t.email.sent).toHaveLength(sentBefore + 1);

    // While a run is sending it, it can't be changed.
    const third = await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Third.", sendAt: new Date(t.now().getTime() + DAY) });
    await t.store.claimScheduledReply(third.id, t.now());
    for (const change of [
      t.support.editScheduledReply({ id: third.id, agentId: "agent_a", text: "Changed." }),
      t.support.cancelScheduledReply({ id: third.id, agentId: "agent_a" }),
      t.support.sendScheduledReply({ id: third.id, agentId: "agent_a" }),
    ]) {
      await expect(change).rejects.toThrow("This reply is being sent, so it can't be changed.");
    }
  });
});

describe("nothing crosses", () => {
  it("keeps it as the author's note when the customer wrote after it was scheduled, unless someone edited it since", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    t.advance(HOUR);
    const file = await t.support.uploadAttachment({ ...pdf("receipt.pdf"), ticketId });
    await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "It arrives on Thursday.", attachmentIds: [file.id], sendAt: new Date(t.now().getTime() + DAY) });
    t.advance(HOUR);
    await customerWritesAgain(t, ticketId, "Actually, it just arrived. Thanks!");
    const sentBefore = t.email.sent.length;

    t.advance(DAY);
    expect(await t.support.runScheduled()).toMatchObject({ scheduled: { sent: 0, held: 1, failed: 0 } });
    expect(t.email.sent).toHaveLength(sentBefore);
    const note = (await t.store.listMessages(ticketId, { includeNotes: true })).find((m) => m.kind === "note");
    expect(note).toMatchObject({ authorId: "agent_a", text: "It arrives on Thursday.", attachments: [expect.objectContaining({ filename: "receipt.pdf" })] });
    expect(notSent(t.notifications)).toEqual([
      expect.objectContaining({ agentId: "agent_a", reason: "customer_wrote", via: "scheduled", noted: true, error: null, from: null }),
    ]);
    expect((await t.support.getTicket(ticketId, "agent_a")).scheduledReplies).toEqual([]);

    // Edited after the customer wrote: whoever edited it saw what she said.
    const again = await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Glad it arrived.", sendAt: new Date(t.now().getTime() + DAY) });
    t.advance(HOUR);
    await customerWritesAgain(t, ticketId, "One more question: can I change my bank?");
    t.advance(HOUR);
    await t.support.editScheduledReply({ id: again.id, agentId: "agent_a", text: "Glad it arrived. Yes, under Settings > Payouts." });
    t.advance(DAY);
    expect(await t.support.runScheduled()).toMatchObject({ scheduled: { sent: 1 } });
    expect(t.email.sent.at(-1)!.text).toBe("Glad it arrived. Yes, under Settings > Payouts.\n\nDaniel");
  });

  it("keeps it when someone else replied after it was scheduled, but not for the author's own reply", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    t.advance(HOUR);
    await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Following up tomorrow.", sendAt: new Date(t.now().getTime() + DAY) });
    t.advance(HOUR);
    await t.support.reply({ ticketId, agentId: "agent_a", text: "Checking with the bank now." });
    t.advance(DAY);
    expect(await t.support.runScheduled()).toMatchObject({ scheduled: { sent: 1, held: 0 } });

    await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Any news on your side?", sendAt: new Date(t.now().getTime() + DAY) });
    t.advance(HOUR);
    await t.support.reply({ ticketId, agentId: "agent_k", text: "Hi Emma, it's sorted." });
    const sentBefore = t.email.sent.length;
    t.advance(DAY);
    expect(await t.support.runScheduled()).toMatchObject({ scheduled: { held: 1 } });
    expect(t.email.sent).toHaveLength(sentBefore);
    expect(notSent(t.notifications)).toEqual([expect.objectContaining({ agentId: "agent_a", reason: "already_replied", via: "scheduled", noted: true })]);
  });

  it("keeps it when the inbox refuses it at its time, and tells the author when the channel didn't take it", async () => {
    let down = false;
    const { channel, sent } = fakeChannel();
    const flaky: Channel = { ...channel, send: (message) => (down ? Promise.reject(new Error("mailbox unavailable")) : channel.send(message)) };
    const t = await setup({}, [flaky]);
    const ticketId = await receive(t);
    t.advance(HOUR);
    await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Tomorrow morning.", sendAt: new Date(t.now().getTime() + DAY) });

    // The channel went down by then: the reply is on the ticket, marked failed, to retry.
    down = true;
    const sentBefore = sent.length;
    t.advance(DAY);
    expect(await t.support.runScheduled()).toMatchObject({ scheduled: { failed: 1 } });
    expect(sent).toHaveLength(sentBefore);
    const failed = (await t.store.listMessages(ticketId, { includeNotes: true })).filter((m) => m.kind === "outbound" && m.deliveryStatus === "failed");
    expect(failed.map((m) => m.text)).toEqual(["Tomorrow morning."]);
    expect(notSent(t.notifications)).toEqual([expect.objectContaining({ reason: "failed", via: "scheduled", noted: false, error: "mailbox unavailable" })]);

    // The ticket's channel was taken out of the configuration: nothing can send it, so it's kept as a note.
    down = false;
    await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Second try.", sendAt: new Date(t.now().getTime() + DAY) });
    t.advance(DAY);
    const reconfigured = createSupport({ ...optionsOf(t), channels: [] });
    expect(await reconfigured.runScheduled()).toMatchObject({ scheduled: { held: 1 } });
    expect(notSent(t.notifications).at(-1)).toMatchObject({ reason: "not_sent", noted: true, error: "This ticket's channel is no longer configured." });
  });

  it("checks a claim whose run stopped: sent once if its author's reply is there, sent now if it isn't", async () => {
    const t = await setup();
    const ticketId = await receive(t);
    t.advance(HOUR);
    const row = await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "Your payout left today.", sendAt: new Date(t.now().getTime() + HOUR) });
    t.advance(HOUR);
    // A run claimed it, then stopped before sending.
    await t.store.claimScheduledReply(row.id, t.now());
    const sentBefore = t.email.sent.length;
    await t.support.runScheduled();
    expect(t.email.sent).toHaveLength(sentBefore);
    t.advance(11 * 60_000);
    await t.support.runScheduled();
    expect(t.email.sent.slice(sentBefore).map((m) => m.text)).toEqual(["Your payout left today.\n\nDaniel"]);

    // A run claimed it and sent it, then stopped before taking it off: it isn't sent again.
    const next = await t.support.scheduleReply({ ticketId, agentId: "agent_a", text: "And the next one on Friday.", sendAt: new Date(t.now().getTime() + HOUR) });
    t.advance(HOUR);
    await t.store.claimScheduledReply(next.id, t.now());
    await t.support.reply({ ticketId, agentId: "agent_a", text: next.text });
    t.advance(11 * 60_000);
    await t.support.runScheduled();
    expect(t.email.sent.slice(sentBefore)).toHaveLength(2);
    expect(await t.store.getScheduledReply(next.id)).toBeNull();
  });
});

describe("scheduling from the alert email", () => {
  /** What the agent's mail app sends: their words above the quoted alert. */
  const quoting = (words: string) => `${words}\n\nOn Tue, Nov 3, 2026 at 9:00 AM Acme Alerts <alerts@acme.test> wrote:\n> #1 · Payout not received\n> Hi, we haven't received last week's payout.`;
  const fromAgent = (to: string, text: string, from = "daniel@acme.test") => ({
    type: "message" as const,
    message: inbound({ from, to: [{ address: to }], subject: "Re: #1 · Payout not received", text, receivedAt: new Date("2026-11-03T10:00:00Z") }),
  });
  const replyAddress = async (notifications: SupportNotification[], agentId = "agent_a") => {
    const alert = notifications.filter((n) => n.type === "ticket.created" || n.type === "ticket.customer_replied").at(-1) as Extract<SupportNotification, { type: "ticket.created" }>;
    return (await alert.replyAddresses(agentId))!;
  };
  // Daniel works from Paris; Priya has no time zone, so the team's applies.
  const directory = {
    ...testDirectory,
    async listAgents() {
      return [
        { id: "agent_a", name: "Daniel Kim", email: "daniel@acme.test", timeZone: "Europe/Paris" },
        { id: "agent_k", name: "Priya", email: "priya@acme.test", timeZone: "Not/AZone" },
      ];
    },
  };

  it("schedules the words below a \"send …\" line in the agent's time zone, tells them when, and replaces their earlier one", async () => {
    const t = await setup({ directory, timeZone: "America/New_York" });
    const ticketId = await receive(t);
    t.advance(HOUR);
    const daniel = await replyAddress(t.notifications);
    const sentBefore = t.email.sent.length;

    expect(await t.support.ingest("email", fromAgent(daniel.reply, quoting("Send tomorrow at 14:00\n\nHi Emma, it left on Monday.")))).toMatchObject({
      result: "scheduled",
      ticketId,
      sendAt: new Date("2026-11-04T13:00:00Z"),
    });
    expect(t.email.sent).toHaveLength(sentBefore);
    const scheduled = t.notifications.filter((n) => n.type === "reply.scheduled");
    expect(scheduled).toEqual([
      expect.objectContaining({ agentId: "agent_a", timeZone: "Europe/Paris", scheduledReply: expect.objectContaining({ text: "Hi Emma, it left on Monday.", authorId: "agent_a" }) }),
    ]);

    // French, a second email: it replaces the first.
    await t.support.ingest("email", fromAgent(daniel.reply, quoting("Envoyer demain à 9h\nBonjour Emma, il part lundi.")));
    const replies = (await t.support.getTicket(ticketId, "agent_a")).scheduledReplies;
    expect(replies.map((r) => [r.authorId, r.text, r.sendAt.toISOString()])).toEqual([["agent_a", "Bonjour Emma, il part lundi.", "2026-11-04T08:00:00.000Z"]]);

    // Priya's time zone isn't one: the team's, New York, applies. In Arabic.
    const priya = await replyAddress(t.notifications, "agent_k");
    await t.support.ingest("email", fromAgent(priya.reply, quoting("أرسل غداً الساعة 9\nمرحبًا إيما، تم إرسال الدفعة."), "priya@acme.test"));
    expect((await t.support.getTicket(ticketId, "agent_a")).scheduledReplies.find((r) => r.authorId === "agent_k")!.sendAt.toISOString()).toBe("2026-11-04T14:00:00.000Z");

    t.advance(DAY);
    await t.support.runScheduled();
    expect(t.email.sent.slice(sentBefore).map((m) => m.text)).toEqual(["Bonjour Emma, il part lundi.\n\nDaniel"]);
    // Daniel's reply went out first, so Priya's is kept as her note.
    t.advance(6 * HOUR);
    await t.support.runScheduled();
    expect(t.email.sent.slice(sentBefore)).toHaveLength(1);
    expect(notSent(t.notifications)).toEqual([expect.objectContaining({ agentId: "agent_k", reason: "already_replied", via: "scheduled" })]);
  });

  it("holds what it can't read, a \"send at\" with no draft, and a reply that would cross another", async () => {
    const t = await setup({ directory });
    const ticketId = await receive(t);
    t.advance(HOUR);
    const daniel = await replyAddress(t.notifications);

    expect(await t.support.ingest("email", fromAgent(daniel.reply, quoting("Send tomorrow at 9 please\nHi Emma, it left.")))).toMatchObject({ result: "not_sent", reason: "unclear" });
    expect(await t.support.ingest("email", fromAgent(daniel.reply, quoting("send at 9")))).toMatchObject({ result: "not_sent", reason: "no_draft" });
    await customerWritesAgain(t, ticketId, "Any update?");
    expect(await t.support.ingest("email", fromAgent(daniel.reply, quoting("send tomorrow\nIt left on Monday.")))).toMatchObject({ result: "not_sent", reason: "customer_wrote" });

    expect(notSent(t.notifications)).toEqual([
      expect.objectContaining({ reason: "unclear", via: "reply", noted: true, command: "Send tomorrow at 9 please" }),
      expect.objectContaining({ reason: "no_draft", noted: false }),
      expect.objectContaining({ reason: "customer_wrote", noted: true }),
    ]);
    expect((await t.support.getTicket(ticketId, "agent_a")).scheduledReplies).toEqual([]);
    expect(t.notifications.some((n) => n.type === "reply.scheduled")).toBe(false);
  });

  it("schedules the suggested reply as it is on \"send at 9\" alone, and records it used once it goes", async () => {
    const notifications: SupportNotification[] = [];
    const work: Promise<unknown>[] = [];
    const t = await setupAi({ ai: { defer: (p) => void work.push(p) }, support: { notify: async (n) => void notifications.push(n) } });
    await t.receive();
    while (work.length) await work.shift();
    const alert = notifications.find((n) => n.type === "ticket.created") as Extract<SupportNotification, { type: "ticket.created" }>;
    const { reply } = (await alert.replyAddresses("agent_a"))!;
    t.advance(HOUR);

    expect(await t.support.ingest("email", fromAgent(reply, quoting("send at 9")))).toMatchObject({ result: "scheduled", sendAt: new Date("2026-11-04T09:00:00Z") });
    t.advance(DAY);
    await t.support.runScheduled();
    expect(t.email.sent.at(-1)!.text).toBe(`${DRAFT.text}\n\nDaniel`);
    expect(await t.aiStore.getSuggestion(alert.suggestion!.id)).toMatchObject({ status: "used" });
  });
});

/** The options a setup's service was made with, to make another on the same database. */
function optionsOf(t: Setup): Parameters<typeof createSupport>[0] {
  return {
    store: t.store,
    storage: t.storage,
    channels: [t.email.channel],
    directory: testDirectory,
    notify: async (n) => void t.notifications.push(n),
    portalChannelId: "email",
    now: t.now,
    log: () => {},
  };
}
