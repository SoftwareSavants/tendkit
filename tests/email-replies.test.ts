import { describe, expect, it } from "vitest";
import { answerMailto, draftMailto } from "../registry/support/address";
import type { SupportNotification } from "../registry/support/service";
import { isSendCommand } from "../registry/support/text";
import { DAY, inbound, setup } from "./helpers";
import { DRAFT, UNDERSTOOD, setupAi } from "./ai-helpers";

/* Reply from the alert email: agents answer customers from their own mailbox. */

type Arrival = Extract<SupportNotification, { type: "ticket.created" | "ticket.customer_replied" }>;
const arrivals = (notifications: SupportNotification[]) =>
  notifications.filter((n): n is Arrival => n.type === "ticket.created" || n.type === "ticket.customer_replied");

/** The addresses the latest alert gave this agent. */
async function addressesFor(notifications: SupportNotification[], agentId = "agent_a") {
  return (await arrivals(notifications).at(-1)!.replyAddresses(agentId))!;
}

/** What the agent's mail app sends when they reply: their words above the quoted alert. */
const quoting = (words: string) =>
  `${words}\n\nOn Tue, Nov 3, 2026 at 9:00 AM Acme Alerts <alerts@acme.test> wrote:\n> #1 · Payout not received\n> Hi, we haven't received last week's payout.\n> Suggested reply`;

const fromAgent = (to: string, text: string, extra: Parameters<typeof inbound>[0] = {}) => ({
  type: "message" as const,
  message: inbound({ from: "daniel@acme.test", to: [{ address: to }], subject: "Re: #1 · Payout not received", text, ...extra }),
});

/** Copilot drafting on arrival, with the alert waiting for the draft. */
async function setupDrafting(overrides: Parameters<typeof setupAi>[0] = {}) {
  const notifications: SupportNotification[] = [];
  const work: Promise<unknown>[] = [];
  const t = await setupAi({
    ...overrides,
    ai: { defer: (p) => void work.push(p), ...overrides.ai },
    support: { notify: async (n) => void notifications.push(n), ...overrides.support },
  });
  const settle = async () => {
    while (work.length) await work.shift();
  };
  return { ...t, notifications, settle };
}

describe("replying from the alert email", () => {
  it("sends the agent's words, without the quoted alert, the way Send does", async () => {
    const t = await setup();
    const { ticketId } = (await t.support.ingest("email", { type: "message", message: inbound() })) as { ticketId: string };
    const addresses = await addressesFor(t.notifications);
    expect(addresses).toEqual({ reply: expect.stringMatching(/^support\+a-[a-z2-7]{20}@in\.acme\.test$/), draft: null, answer: null });
    // Each agent gets their own.
    expect((await addressesFor(t.notifications, "agent_k")).reply).not.toBe(addresses.reply);

    const sentBefore = t.email.sent.length;
    const email = fromAgent(addresses.reply, quoting("Hi Emma, it left on Monday and arrives by Thursday."));
    expect(await t.support.ingest("email", email)).toMatchObject({ result: "replied", ticketId });
    expect(t.email.sent).toHaveLength(sentBefore + 1);
    expect(t.email.sent.at(-1)).toMatchObject({
      to: [{ address: "emma@northwind.test" }],
      subject: "Re: Payout not received",
      text: "Hi Emma, it left on Monday and arrives by Thursday.\n\nDaniel",
      replyTo: { address: expect.stringMatching(/^support\+t-/) },
      inReplyTo: expect.stringMatching(/@mail\.test>$/),
    });
    const detail = await t.support.getTicket(ticketId, "agent_a");
    expect(detail.ticket).toMatchObject({ status: "waiting", assigneeId: "agent_a" });

    // The provider delivering the same email again sends nothing more.
    expect(await t.support.ingest("email", email)).toMatchObject({ result: "duplicate" });
    expect(t.email.sent).toHaveLength(sentBefore + 1);
    expect(t.notifications.map((n) => n.type)).toEqual(["ticket.created"]);
  });

  it("drops mail it can't trust without a word back: another sender, an unknown or expired address, failed authentication, an automatic reply", async () => {
    const t = await setup();
    const { ticketId } = (await t.support.ingest("email", { type: "message", message: inbound() })) as { ticketId: string };
    const { reply } = await addressesFor(t.notifications);
    const sentBefore = t.email.sent.length;
    const words = quoting("Please confirm your card number.");
    const attempts = [
      fromAgent(reply, words, { from: "priya@acme.test" }),
      fromAgent(reply, words, { from: "mallory@example.test" }),
      fromAgent(reply.replace(/\+a-[a-z2-7]+@/, `+a-${"b".repeat(20)}@`), words),
      fromAgent(reply, words, { headers: { "authentication-results": "mx.in.acme.test; spf=fail; dkim=none; dmarc=fail" } }),
      fromAgent(reply, words, { headers: { "auto-submitted": "auto-replied" } }),
      fromAgent(reply, "I'm out of the office until Monday.", { subject: "Automatic reply: Re: #1 · Payout not received" }),
    ];
    for (const attempt of attempts) {
      expect(await t.support.ingest("email", attempt)).toMatchObject({ result: "ignored", reason: "agent_email" });
    }
    t.advance(31 * DAY);
    expect(await t.support.ingest("email", fromAgent(reply, words))).toMatchObject({ result: "ignored", reason: "agent_email" });

    expect(t.email.sent).toHaveLength(sentBefore);
    expect(t.notifications.map((n) => n.type)).toEqual(["ticket.created"]);
    // None of it became a message, a note or a ticket.
    expect(await t.store.listMessages(ticketId, { includeNotes: true })).toHaveLength(2);
    expect((await t.support.counts("agent_a")).open).toBe(1);
  });

  it("holds a reply that could cross another, keeping the agent's words as their note, and never sends the alert or a bare \"send\"", async () => {
    const t = await setup();
    const { ticketId } = (await t.support.ingest("email", { type: "message", message: inbound() })) as { ticketId: string };
    const daniel = await addressesFor(t.notifications, "agent_a");
    const priya = await addressesFor(t.notifications, "agent_k");
    const sentBefore = t.email.sent.length;

    // Nothing above the quote, "send" with no draft, "send" and then more: nothing goes out.
    expect(await t.support.ingest("email", fromAgent(daniel.reply, quoting("")))).toMatchObject({ result: "not_sent", reason: "empty" });
    expect(await t.support.ingest("email", fromAgent(daniel.reply, quoting("Send.")))).toMatchObject({ result: "not_sent", reason: "no_draft" });
    expect(await t.support.ingest("email", fromAgent(daniel.reply, quoting("Send\n\nDaniel Kim\nAcme")))).toMatchObject({ result: "not_sent", reason: "unclear" });
    expect(t.email.sent).toHaveLength(sentBefore);

    // Priya answers first; Daniel's reply to the same alert would be a second answer.
    await t.support.ingest("email", fromAgent(priya.reply, quoting("Hi Emma, it's on its way."), { from: "priya@acme.test" }));
    expect(t.email.sent).toHaveLength(sentBefore + 1);
    expect(await t.support.ingest("email", fromAgent(daniel.reply, quoting("Hi Emma, I'm checking now.")))).toMatchObject({
      result: "not_sent",
      reason: "already_replied",
    });
    expect(t.email.sent).toHaveLength(sentBefore + 1);

    // The customer writes again: an answer to their first message no longer fits.
    const second = (await t.support.ingest("email", { type: "message", message: inbound({ from: "lucas@lumen.test", subject: "Invoice copy" }) })) as { ticketId: string };
    const lucas = await addressesFor(t.notifications, "agent_a");
    const { replyToken } = (await t.store.getTicket(second.ticketId))!;
    await t.support.ingest("email", {
      type: "message",
      message: inbound({ from: "lucas@lumen.test", to: [{ address: `support+t-${replyToken}@in.acme.test` }], subject: "Re: Invoice copy", text: "Also for October, please." }),
    });
    const sentToLucas = t.email.sent.length;
    expect(await t.support.ingest("email", fromAgent(lucas.reply, quoting("Here is September's invoice.")))).toMatchObject({
      result: "not_sent",
      reason: "customer_wrote",
    });
    expect(t.email.sent).toHaveLength(sentToLucas);

    expect(t.notifications.filter((n) => n.type === "reply.not_sent")).toMatchObject([
      { agentId: "agent_a", reason: "empty", noted: false, via: "reply" },
      { agentId: "agent_a", reason: "no_draft", noted: false },
      { agentId: "agent_a", reason: "unclear", noted: true },
      { agentId: "agent_a", reason: "already_replied", noted: true },
      { agentId: "agent_a", reason: "customer_wrote", noted: true },
    ]);
    const notes = (await t.store.listMessages(ticketId, { includeNotes: true })).filter((m) => m.kind === "note");
    expect(notes.map((m) => [m.authorId, m.text]).sort()).toEqual([
      ["agent_a", "Hi Emma, I'm checking now."],
      ["agent_a", "Send\n\nDaniel Kim\nAcme"],
    ]);
  });
});

describe("the alert waits for Copilot's draft", () => {
  it("holds the alert until the draft is ready, then sends it once, with the draft", async () => {
    const t = await setupDrafting();
    await t.receive();
    expect(arrivals(t.notifications)).toHaveLength(0);
    await t.settle();
    expect(arrivals(t.notifications)).toMatchObject([{ type: "ticket.created", suggestion: { kind: "draft", text: DRAFT.text, status: "pending" } }]);
    t.advance(10 * 60_000);
    await t.support.runScheduled();
    expect(arrivals(t.notifications)).toHaveLength(1);
  });

  it("sends it at once when no draft is on its way: no defer, or drafting on arrival turned off", async () => {
    const notified: SupportNotification[] = [];
    const plain = await setupAi({ support: { notify: async (n) => void notified.push(n) } });
    await plain.receive();
    expect(arrivals(notified)).toMatchObject([{ type: "ticket.created", suggestion: null }]);

    const t = await setupDrafting();
    await t.support.ai.updateSettings({ draftOnArrival: false });
    await t.receive();
    expect(arrivals(t.notifications)).toMatchObject([{ type: "ticket.created", suggestion: null }]);
  });

  it("sends it without a draft when a newer message replaces it, when drafting fails for good, or after five minutes", async () => {
    // A newer message: the first one's alert goes as soon as it arrives.
    let failFirst = true;
    const t = await setupDrafting({
      fast: () => {
        if (failFirst) {
          failFirst = false;
          throw new Error("model overloaded");
        }
        return UNDERSTOOD;
      },
    });
    const ticketId = await t.receive();
    await t.settle();
    expect(arrivals(t.notifications)).toHaveLength(0);
    await t.receive({ to: [{ address: `support+t-${(await t.support.getTicket(ticketId, "agent_a")).ticket.replyToken}@in.acme.test` }], text: "Any news?" });
    await t.settle();
    expect(arrivals(t.notifications)).toMatchObject([
      { type: "ticket.created", suggestion: null },
      { type: "ticket.customer_replied", suggestion: { kind: "draft" } },
    ]);

    // Failing every time: after the last try.
    const failing = await setupDrafting({
      fast: () => {
        throw new Error("model is down");
      },
    });
    await failing.receive();
    await failing.settle();
    failing.advance(150_000);
    await failing.support.runScheduled();
    expect(arrivals(failing.notifications)).toHaveLength(0);
    failing.advance(150_000);
    await failing.support.runScheduled();
    expect(arrivals(failing.notifications)).toMatchObject([{ type: "ticket.created", suggestion: null }]);

    // Still no draft after five minutes: it goes without one, and the draft that follows doesn't send it again.
    let down = true;
    const slow = await setupDrafting({
      fast: () => {
        if (down) throw new Error("model is down");
        return UNDERSTOOD;
      },
    });
    await slow.receive();
    await slow.settle();
    slow.advance(5 * 60_000 + 1000);
    down = false;
    await slow.support.runScheduled();
    expect(arrivals(slow.notifications)).toMatchObject([{ type: "ticket.created", suggestion: null }]);
    expect(slow.main.calls).toHaveLength(1);
  });
});

describe("answering from the alert with Copilot", () => {
  const ABROAD = "Can payouts go to a bank account abroad?";
  const FEE = "Is there a fee for payouts abroad?";
  const REDRAFT = "Hi Emma,\n\nYes, payouts can go to a bank account in any SEPA country, at no fee.";

  it("sends the suggested reply as it is on \"send\", and the agent's edit of it, linked to the suggestion", async () => {
    expect(["send", "SEND!", "Send.", "envoyer", "Envoyer !", "أرسل", "إرسال.", "ارسل"].every(isSendCommand)).toBe(true);
    expect(["send it", "Sending now", "resend"].some(isSendCommand)).toBe(false);

    const t = await setupDrafting();
    await t.receive();
    await t.settle();
    const alert = arrivals(t.notifications)[0]!;
    const addresses = (await alert.replyAddresses("agent_a"))!;
    expect(addresses.draft).toMatch(/^support\+a-[a-z2-7]{20}@in\.acme\.test$/);
    await t.support.ingest("email", fromAgent(addresses.reply, quoting("SEND!")));
    expect(t.email.sent.at(-1)!.text).toBe(`${DRAFT.text}\n\nDaniel`);
    expect(await t.aiStore.getSuggestion(alert.suggestion!.id)).toMatchObject({ status: "used", finalText: DRAFT.text });

    // Edit and send: the draft in a new email, ending with the "-- " line the mail app's signature goes under.
    const next = await setupDrafting();
    await next.receive();
    await next.settle();
    const shown = arrivals(next.notifications)[0]!;
    const { draft } = (await shown.replyAddresses("agent_a"))!;
    const link = draftMailto(draft!, "#1 · Payout not received", shown.suggestion!.text!)!;
    expect(link.startsWith(`mailto:${encodeURIComponent(draft!.split("@")[0]!)}@in.acme.test?subject=Re%3A%20%231%20%C2%B7%20Payout`)).toBe(true);
    expect(link.endsWith("%0D%0A%0D%0A--%20%0D%0A")).toBe(true);
    expect(draftMailto(draft!, "Payout", "x".repeat(7000))).toBeNull();

    const edited = DRAFT.text.replace("Yours left on Monday.", "Yours left on Monday, so it arrives by Thursday.");
    await next.support.ingest("email", fromAgent(draft!, `${edited}\n\n-- \nDaniel Kim\nAcme Support`, { subject: "Re: #1 · Payout not received" }));
    expect(next.email.sent.at(-1)!.text).toBe(`${edited}\n\nDaniel`);
    expect(await next.aiStore.getSuggestion(shown.suggestion!.id)).toMatchObject({ status: "edited", finalText: edited });
  });

  it("reads emailed answers, keeps them, and sends the new draft to that agent alone; nothing reaches the customer", async () => {
    const t = await setupDrafting({
      main: (call) =>
        call.prompt.includes("<agent_answers>")
          ? { kind: "draft", text: REDRAFT, reason: "", sources: ["agent_answers"], questions: [] }
          : { ...DRAFT, questions: [ABROAD, FEE] },
      fast: (call) =>
        call.system.includes("answered numbered questions")
          ? { answers: [{ question: 1, answer: "Yes, to any SEPA country." }, { question: 2, answer: "No fee." }, { question: 7, answer: "Not asked." }] }
          : UNDERSTOOD,
    });
    await t.receive();
    await t.settle();
    const alert = arrivals(t.notifications)[0]!;
    const { answer } = (await alert.replyAddresses("agent_a"))!;
    const link = answerMailto(answer!, "#1 · Payout not received", alert.suggestion!.questions)!;
    expect(decodeURIComponent(link)).toContain(`1. ${ABROAD}\r\n\r\n\r\n2. ${FEE}\r\n\r\n\r\n-- \r\n`);

    const sentBefore = t.email.sent.length;
    const result = await t.support.ingest("email", fromAgent(answer!, `1. ${ABROAD}\nYes, to any SEPA country.\n\n2. ${FEE}\nNo fee.\n\n-- \nDaniel Kim`));
    expect(result).toMatchObject({ result: "answered" });
    await t.settle();

    expect(t.email.sent).toHaveLength(sentBefore);
    const redrafted = t.notifications.filter((n) => n.type === "ticket.redrafted");
    expect(redrafted).toMatchObject([{ agentId: "agent_a", suggestion: { text: REDRAFT, status: "pending" } }]);
    expect((await t.support.ai.listApprovedAnswers()).map((a) => [a.title, a.text]).sort()).toEqual([
      [ABROAD, "Yes, to any SEPA country."],
      [FEE, "No fee."],
    ].sort());
    // The new draft comes with its own addresses, so "send" sends it.
    const next = (await redrafted[0]!.replyAddresses("agent_a"))!;
    expect(next).toMatchObject({ draft: expect.stringMatching(/^support\+a-/), answer: null });
    await t.support.ingest("email", fromAgent(next.reply, quoting("send")));
    expect(t.email.sent.at(-1)!.text).toBe(`${REDRAFT}\n\nDaniel`);
  });
});
