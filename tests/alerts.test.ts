import { describe, expect, it } from "vitest";
import { answerMailto, draftMailto } from "../registry/support/address";
import { emailAlerts, type AlertEmail, type EmailAlertsOptions } from "../registry/support/alerts";
import { resendSender } from "../registry/support/alerts/resend";
import { escapeHtml } from "../registry/support/alerts/templates";
import type { SupportNotification } from "../registry/support/service";
import type { Suggestion } from "../registry/support/types";
import { DRAFT, UNDERSTOOD, setupAi } from "./ai-helpers";
import { json, mockFetch } from "./channels/fetch";
import { fakeChannel, inbound, setup, testDirectory } from "./helpers";

/* Alert emails: who gets each one, what it holds, and that what customers write stays text. */

const INBOX = "https://app.acme.test/support";
const SUBJECT = "#1 · Payout not received";
const ABROAD = "Can payouts go to a bank account abroad?";
const FEE = "Is there a fee for payouts abroad?";
const REDRAFT = "Hi Emma,\n\nYes, payouts can go to a bank account in any SEPA country, at no fee.";

type Arrival = Extract<SupportNotification, { type: "ticket.created" | "ticket.customer_replied" }>;

/** The notifier, with what it sent and logged. */
function alerts(overrides: Partial<EmailAlertsOptions> = {}) {
  const sent: AlertEmail[] = [];
  const logs: { level: string; message: string; data?: Record<string, unknown> }[] = [];
  const notify = emailAlerts({
    directory: testDirectory,
    inboxUrl: INBOX,
    teamName: "Acme",
    send: async (email) => void sent.push(email),
    log: (level, message, data) => void logs.push({ level, message, data }),
    ...overrides,
  });
  return { notify, sent, logs, to: (address: string) => sent.filter((email) => email.to === address) };
}

/** The alert an email is: its idempotency key starts with the notification's type. */
const kind = (email: AlertEmail) => email.idempotencyKey.split("/")[0];

/** Copilot drafting on arrival with two questions, drafting again with emailed answers, and alerts by email. */
async function setupTeam() {
  const mail = alerts();
  const notifications: SupportNotification[] = [];
  const work: Promise<unknown>[] = [];
  const t = await setupAi({
    main: (call) =>
      call.prompt.includes("<agent_answers>")
        ? { kind: "draft", text: REDRAFT, reason: "", sources: ["agent_answers"], questions: [] }
        : { ...DRAFT, questions: [ABROAD, FEE] },
    fast: (call) =>
      call.system.includes("answered numbered questions")
        ? { answers: [{ question: 1, answer: "Yes, to any SEPA country." }, { question: 2, answer: "No fee." }] }
        : UNDERSTOOD,
    ai: { defer: (p) => void work.push(p) },
    support: {
      notify: async (n) => {
        notifications.push(n);
        await mail.notify(n);
      },
    },
  });
  const settle = async () => {
    while (work.length) await work.shift();
  };
  return { ...t, ...mail, notifications, settle };
}

/** What an agent's mail app sends to one of their alert's addresses. */
const fromAgent = (to: string, text: string, from = "daniel@acme.test") => ({
  type: "message" as const,
  message: inbound({ from, to: [{ address: to }], subject: `Re: ${SUBJECT}`, text }),
});

/** A ticket.created notification from the service, to vary. */
async function arrival() {
  const t = await setup();
  await t.support.ingest("email", { type: "message", message: inbound() });
  return t.notifications[0] as Arrival;
}

const suggestion = (over: Partial<Suggestion> = {}): Suggestion => ({
  id: "sug_1",
  ticketId: "t",
  basedOnMessageId: "m",
  kind: "draft",
  text: DRAFT.text,
  reason: null,
  sources: [],
  actions: [],
  questions: [],
  status: "pending",
  topic: "payouts",
  language: "en",
  autopilot: null,
  sendAt: null,
  autopilotBlock: null,
  createdAt: new Date("2026-11-03T09:00:00Z"),
  ...over,
});

const addresses = (over: { draft?: string | null; answer?: string | null } = {}) => async () => ({
  reply: "support+a-replyreplyreplyreply@in.acme.test",
  draft: "support+a-draftdraftdraftdraft@in.acme.test",
  answer: null,
  ...over,
});

describe("alert emails", () => {
  it("sends each of a ticket's alerts to the agents it's for, one email each, all in one thread", async () => {
    const t = await setupTeam();
    const ticketId = await t.receive();
    await t.settle();
    const created = t.notifications[0] as Arrival;

    // Daniel answers Copilot's questions from his alert, then assigns the ticket to Priya.
    const daniel = (await created.replyAddresses("agent_a"))!;
    await t.support.ingest("email", fromAgent(daniel.answer!, `1. ${ABROAD}\nYes, to any SEPA country.\n\n2. ${FEE}\nNo fee.\n\n-- \nDaniel Kim`));
    await t.settle();
    await t.support.assign({ ticketId, assigneeId: "agent_k", actorId: "agent_a" });
    // Emma writes again; then Daniel replies to his first alert, which no longer follows her latest message.
    t.advance(60_000);
    const { replyToken } = (await t.store.getTicket(ticketId))!;
    await t.receive({ to: [{ address: `support+t-${replyToken}@in.acme.test` }], subject: "Re: Payout not received", text: "Any news?" });
    await t.settle();
    await t.support.ingest("email", fromAgent(daniel.reply, "Hi Emma, it left on Monday."));
    // Priya's reply bounces.
    const { message } = await t.support.reply({ ticketId, agentId: "agent_k", text: "Hi Emma, it arrives on Thursday." });
    await t.support.ingest("email", { type: "status", providerMessageId: message.providerMessageId!, status: "failed", error: "550 5.1.1 Mailbox unavailable", at: t.now() });

    expect(t.sent.map((email) => [kind(email), email.to])).toEqual([
      ["ticket.created", "daniel@acme.test"],
      ["ticket.created", "priya@acme.test"],
      ["ticket.redrafted", "daniel@acme.test"],
      ["ticket.assigned", "priya@acme.test"],
      ["ticket.customer_replied", "priya@acme.test"],
      ["reply.not_sent", "daniel@acme.test"],
      ["message.failed", "priya@acme.test"],
    ]);
    // One conversation in every mail app: the same subject, and the same thread id.
    for (const email of t.sent) {
      expect(email.subject).toBe(SUBJECT);
      expect(email.headers).toMatchObject({
        References: `<ticket-${ticketId}@app.acme.test>`,
        "In-Reply-To": `<ticket-${ticketId}@app.acme.test>`,
        "Auto-Submitted": "auto-generated",
      });
    }

    const [, , redrafted, assigned, replied, notSent, failed] = t.sent;
    expect(redrafted!.text).toContain(`Drafted again with your answers.`);
    expect(redrafted!.text).toContain(REDRAFT);
    expect(assigned!.text).toContain("Daniel Kim assigned this ticket to you.");
    expect(replied!.text).toContain("> Any news?");
    expect(notSent!.text).toContain("Your reply wasn't sent. The customer wrote again after the message you answered.");
    expect(notSent!.text).toContain("What you wrote is saved on the ticket as an internal note.");
    // Why it bounced: the provider's reason, from the status event.
    expect(failed!.text).toContain("The reply to emma@northwind.test couldn't be delivered.");
    expect(failed!.text).toContain("> 550 5.1.1 Mailbox unavailable");
    // Only alerts a reply can answer take one.
    expect(t.sent.map((email) => Boolean(email.replyTo))).toEqual([true, true, true, false, true, false, false]);
  });

  it("gives each agent their own reply addresses: the Reply-To, Edit and send, and Answer", async () => {
    const t = await setupTeam();
    await t.receive();
    await t.settle();
    const created = t.notifications[0] as Arrival;
    const own = { daniel: (await created.replyAddresses("agent_a"))!, priya: (await created.replyAddresses("agent_k"))! };

    for (const [name, mine] of Object.entries(own)) {
      const [email] = t.to(`${name}@acme.test`);
      const edit = draftMailto(mine.draft!, SUBJECT, DRAFT.text)!;
      const answer = answerMailto(mine.answer!, SUBJECT, [ABROAD, FEE])!;
      expect(email!.replyTo).toBe(mine.reply);
      expect(email!.html).toContain(`href="${escapeHtml(edit)}"`);
      expect(email!.html).toContain(`href="${escapeHtml(answer)}"`);
      expect(email!.text).toContain(`Edit and send: ${edit}`);
      expect(email!.text).toContain(`Answer: ${answer}`);
      expect(email!.text).toContain("Replies to this email go to the customer.");
    }
    // Nobody's email carries another agent's tokens.
    const tokens = (addresses: typeof own.daniel) => [addresses.reply, addresses.draft!, addresses.answer!].map((a) => a.split("@")[0]!.split("+")[1]!);
    for (const token of tokens(own.daniel)) expect(JSON.stringify(t.to("priya@acme.test"))).not.toContain(token);
    for (const token of tokens(own.priya)) expect(JSON.stringify(t.to("daniel@acme.test"))).not.toContain(token);
  });

  it("without reply addresses, has no Reply-To, no links that email, and doesn't say replies reach the customer", async () => {
    // An email channel without a replyAddress: no reply addresses at all.
    const real = alerts();
    const t = await setup({ notify: real.notify }, [fakeChannel({ replyAddress: undefined }).channel]);
    await t.support.ingest("email", { type: "message", message: inbound() });
    expect(real.sent).toHaveLength(2);

    // A suggested reply with questions, and nowhere to send them from.
    const base = await arrival();
    const crafted = alerts();
    await crafted.notify({ ...base, suggestion: suggestion({ questions: [ABROAD] }), replyAddresses: async () => null });
    for (const email of [...real.sent, ...crafted.sent]) {
      expect(email.replyTo).toBeUndefined();
      expect(email.html).not.toContain("mailto:");
      expect(email.text).not.toContain("mailto:");
      expect(email.text).not.toContain("Replies to this email go to the customer.");
      expect(email.text).not.toContain("“send”");
      expect(email.text).toContain(`Open in inbox: ${INBOX}/`);
    }
    // What Copilot wrote is still there to read.
    expect(crafted.sent[0]!.text).toContain(DRAFT.text);
    expect(crafted.sent[0]!.text).toContain(`1. ${ABROAD}`);

    // A reply Autopilot already sent: shown as sent, nothing to send again. A reply still finds its
    // way to the inbox, which tells the agent why it wasn't sent.
    const autopilot = alerts();
    await autopilot.notify({ ...base, suggestion: suggestion({ status: "used", autopilot: "sent" }), replyAddresses: addresses({ draft: null }) });
    const [sentByAutopilot] = autopilot.sent;
    expect(sentByAutopilot!.text).toContain(`Sent by Autopilot\n\n${DRAFT.text}`);
    expect(sentByAutopilot!.replyTo).toBe("support+a-replyreplyreplyreply@in.acme.test");
    expect(sentByAutopilot!.html).not.toContain("mailto:");
    expect(sentByAutopilot!.text).not.toContain("Replies to this email go to the customer.");
  });

  it("hides Edit and send when its link would be too long for mail apps, and still offers “send”", async () => {
    const base = await arrival();
    const long = `${DRAFT.text}\n\n${"Here is every step of the payout, one by one. ".repeat(140)}`;
    const mail = alerts();
    await mail.notify({ ...base, suggestion: suggestion({ text: long }), replyAddresses: addresses() });
    for (const email of mail.sent) {
      expect(email.html).not.toContain("Edit and send");
      expect(email.html).not.toContain("mailto:");
      expect(email.text).toContain(long.slice(0, 200));
      expect(email.text).toContain("Reply with your own words, or with “send” to send it as it is.");
      expect(email.replyTo).toBe("support+a-replyreplyreplyreply@in.acme.test");
    }
    // A shorter draft gets the link.
    const short = alerts();
    await short.notify({ ...base, suggestion: suggestion(), replyAddresses: addresses() });
    expect(short.sent[0]!.text).toContain(`Edit and send: ${draftMailto("support+a-draftdraftdraftdraft@in.acme.test", SUBJECT, DRAFT.text)}`);
  });

  it("emails why a reply wasn't sent to the agent's own address, never the address it came from", async () => {
    const mail = alerts();
    const t = await setup({ notify: mail.notify });
    const { ticketId } = (await t.support.ingest("email", { type: "message", message: inbound() })) as { ticketId: string };
    const reply = mail.to("daniel@acme.test")[0]!.replyTo!;
    // Someone else writes to Daniel's alert address.
    await t.support.ingest("email", fromAgent(reply, "Please confirm your card number.", "mallory@example.test"));

    const notSent = mail.sent.filter((email) => kind(email) === "reply.not_sent");
    expect(notSent.map((email) => email.to)).toEqual(["daniel@acme.test"]);
    expect(notSent[0]!.text).toContain("A reply to this alert wasn't sent. It came from mallory@example.test, not the address this alert was sent to.");
    expect(notSent[0]!.replyTo).toBeUndefined();
    expect(mail.sent.some((email) => email.to.includes("mallory"))).toBe(false);

    // Characters that reorder text can't make the address look like another.
    const ticket = (await t.store.getTicket(ticketId))!;
    const spoofed = alerts();
    await spoofed.notify({ type: "reply.not_sent", ticket, agentId: "agent_a", reason: "wrong_sender", noted: false, via: "reply", error: null, from: "\u202etset.emca@leinad\u202c@example.test" });
    expect(spoofed.sent[0]!.text).toContain("It came from tset.emca@leinad@example.test, not the address");
  });

  it("confirms a reply scheduled by email in the agent's time zone and language, and says why a scheduled reply held back", async () => {
    const directory = {
      ...testDirectory,
      async listAgents() {
        return [
          { id: "agent_a", name: "Daniel Kim", email: "daniel@acme.test", timeZone: "America/New_York" },
          { id: "agent_k", name: "Priya", email: "priya@acme.test", timeZone: "Europe/Paris" },
          { id: "agent_b", name: "Yusuf", email: "yusuf@acme.test" },
        ];
      },
    };
    const mail = alerts({ directory, locale: (agent) => (agent.id === "agent_k" ? "fr" : agent.id === "agent_b" ? "ar" : "en") });
    const t = await setup({ notify: mail.notify, directory });
    const { ticketId } = (await t.support.ingest("email", { type: "message", message: inbound({ receivedAt: t.now() }) })) as { ticketId: string };
    const created = mail.to("daniel@acme.test")[0]!;
    // Alerts that take a reply say how to send it later.
    expect(created.text).toContain("To send yours later, start it with a line such as “send tomorrow at 9:00”.");

    t.advance(60_000);
    const replyOf = (address: string) => mail.to(address).find((email) => kind(email) === "ticket.created")!.replyTo!;
    await t.support.ingest("email", fromAgent(replyOf("daniel@acme.test"), "send tomorrow at 9\nHi Emma, it left on Monday."));
    await t.support.ingest("email", fromAgent(replyOf("priya@acme.test"), "envoyer demain à 14h\nBonjour Emma.", "priya@acme.test"));
    await t.support.ingest("email", fromAgent(replyOf("yusuf@acme.test"), "أرسل غدا الساعة 9 صباحا من فضلك\nمرحبًا إيما.", "yusuf@acme.test"));

    const [daniel] = mail.to("daniel@acme.test").filter((email) => kind(email) === "reply.scheduled");
    expect(daniel!.subject).toBe(SUBJECT);
    expect(daniel!.replyTo).toBeUndefined();
    expect(daniel!.text).toContain("Reply scheduled");
    expect(daniel!.text).toContain("Your reply goes out on Wed, Nov 4, 09:00 EST.");
    expect(daniel!.text).toContain("Hi Emma, it left on Monday.");
    expect(daniel!.text).toContain("It isn't sent if the customer writes again or someone else replies first.");
    const [priya] = mail.to("priya@acme.test").filter((email) => kind(email) === "reply.scheduled");
    expect(priya!.text).toContain("Votre réponse partira le mer. 4 nov., 14:00 UTC+1.");
    // Yusuf's line had more than a time on it: held, and he's told which line, in Arabic.
    const [yusuf] = mail.to("yusuf@acme.test").filter((email) => kind(email) === "reply.not_sent");
    expect(yusuf!.text).toContain("تعذّر فهم الموعد في «أرسل غدا الساعة 9 صباحا من فضلك»");

    // Emma writes again before Daniel's reply goes: it's kept as his note, and he's told why.
    t.advance(60_000);
    const { replyToken } = (await t.store.getTicket(ticketId))!;
    await t.support.ingest("email", { type: "message", message: inbound({ to: [{ address: `support+t-${replyToken}@in.acme.test` }], text: "It arrived!", receivedAt: t.now() }) });
    t.advance(2 * 86_400_000);
    await t.support.runScheduled();
    const held = mail.to("daniel@acme.test").filter((email) => kind(email) === "reply.not_sent");
    expect(held.map((email) => email.text)).toEqual([
      expect.stringContaining("Your scheduled reply wasn't sent. The customer wrote after you scheduled it. Read what they added, then reply."),
    ]);
    expect(held[0]!.text).toContain("What you wrote is saved on the ticket as an internal note.");
    const french = mail.to("priya@acme.test").filter((email) => kind(email) === "reply.not_sent");
    expect(french[0]!.text).toContain("Votre réponse programmée n'a pas été envoyée. Le client a écrit après que vous l'avez programmée.");
  });

  it("warns the assignee before an SLA target is missed, and says what the escalation did when it is, in their language", async () => {
    const mail = alerts({ locale: (agent) => (agent.id === "agent_k" ? "fr" : "en"), timeZone: "America/New_York" });
    const t = await setup({ notify: mail.notify });
    await t.support.updateSlaSettings({ agentId: "agent_a", enabled: true, targets: { firstReply: 60, nextReply: null, resolution: null }, warnAt: 80, escalate: { assignTo: "agent_k", raiseUrgency: false } });
    await t.support.ingest("email", { type: "message", message: inbound({ receivedAt: t.now() }) });
    t.advance(50 * 60_000);
    await t.support.runScheduled();
    // Nobody is assigned yet: the whole team is warned.
    const warnings = mail.sent.filter((email) => kind(email) === "sla.warning");
    expect(warnings.map((email) => email.to).sort()).toEqual(["daniel@acme.test", "priya@acme.test"]);
    expect(warnings.find((email) => email.to === "daniel@acme.test")!.text).toContain("The first reply target is due at Tue, Nov 3, 05:00 EST.");
    expect(warnings[0]!.subject).toBe(SUBJECT);

    t.advance(15 * 60_000);
    await t.support.runScheduled();
    await t.support.runScheduled();
    // Missed: assigned to Priya, who alone is told, in French.
    const breaches = mail.sent.filter((email) => kind(email) === "sla.breached");
    expect(breaches.map((email) => email.to)).toEqual(["priya@acme.test"]);
    expect(breaches[0]!.text).toContain("Objectif SLA manqué");
    expect(breaches[0]!.text).toContain("L'objectif de première réponse arrivait à échéance à mar. 3 nov., 05:00 UTC−5.");
    expect(breaches[0]!.text).toContain("Assigné à Priya.");
  });

  it("follows who gets what: the assignee or else everyone, never a self-assignment, one email per address", async () => {
    const base = await arrival();
    const ticket = base.ticket;

    // Assigned to someone who isn't an agent (anymore): everyone.
    let mail = alerts();
    await mail.notify({ ...base, type: "ticket.customer_replied" as const, ticket: { ...ticket, assigneeId: "agent_gone" } });
    expect(mail.sent.map((email) => email.to)).toEqual(["daniel@acme.test", "priya@acme.test"]);

    // Assigning it to yourself sends nothing.
    mail = alerts();
    await mail.notify({ type: "ticket.assigned", ticket, assigneeId: "agent_a", actorId: "agent_a" });
    expect(mail.sent).toEqual([]);

    // A spike goes to every agent with an email, once per address, and links to its tickets.
    const directory = {
      getCustomers: testDirectory.getCustomers,
      listAgents: async () => [
        { id: "agent_a", name: "Daniel Kim", email: "daniel@acme.test" },
        { id: "agent_b", name: "Daniel (second account)", email: " Daniel@Acme.test " },
        { id: "agent_n", name: "No email", email: null },
        { id: "agent_k", name: "Priya Patel", email: "priya@acme.test" },
      ],
    };
    mail = alerts({ directory });
    const spike = {
      id: "spk_1",
      topic: "Payouts delayed",
      startedAt: new Date("2026-11-13T08:10:00Z"),
      detectedAt: new Date("2026-11-13T09:40:00Z"),
      lastSeenAt: new Date("2026-11-13T09:40:00Z"),
      endedAt: null,
      tickets: 7,
      customers: 6,
      usual: 0.4,
      acknowledgedAt: null,
      acknowledgedBy: null,
    };
    await mail.notify({ type: "insights.spike", spike });
    expect(mail.sent.map((email) => email.to)).toEqual(["daniel@acme.test", "priya@acme.test"]);
    const [first] = mail.sent;
    expect(first!.subject).toBe("Likely incident: Payouts delayed");
    expect(first!.text).toContain("6 customers have opened 7 tickets on this topic since 08:10 UTC on Nov 13. Usual for this time of day: 0.4.");
    expect(first!.text).toContain(`View tickets: ${INBOX}?status=all&topic=Payouts+delayed&from=2026-11-13T08%3A10%3A00.000Z`);
    expect(first!.headers.References).toBeUndefined();

    // The same alert delivered again has the same key, so a provider that takes one sends it once.
    const again = alerts({ directory });
    await again.notify({ type: "insights.spike", spike });
    expect(again.sent.map((email) => email.idempotencyKey)).toEqual(mail.sent.map((email) => email.idempotencyKey));
    expect(new Set(mail.sent.map((email) => email.idempotencyKey)).size).toBe(2);

    // An alert for one agent reaches them even when another agent shares their address.
    const forSecond = alerts({ directory });
    await forSecond.notify({ type: "reply.not_sent", ticket, agentId: "agent_b", reason: "expired", noted: false, via: "reply", error: null, from: "daniel@acme.test" });
    expect(forSecond.sent.map((email) => email.to)).toEqual(["Daniel@Acme.test"]);
  });

  it("keeps sending to the others when one email fails, and never throws", async () => {
    const base = await arrival();
    const delivered: string[] = [];
    const mail = alerts({
      locale: (agent) => {
        if (agent.id === "agent_k") throw new Error("profile service down");
        return "en";
      },
      send: async (email) => {
        if (email.to === "daniel@acme.test") throw new Error("mailbox full");
        delivered.push(email.to);
      },
    });
    await expect(mail.notify(base)).resolves.toBeUndefined();
    // Priya still gets hers, in English, though her language couldn't be read.
    expect(delivered).toEqual(["priya@acme.test"]);
    expect(mail.logs).toContainEqual({
      level: "error",
      message: "an alert couldn't be sent",
      data: expect.objectContaining({ type: "ticket.created", agentId: "agent_a", error: "Error: mailbox full" }),
    });

    // A directory that's down: nobody to send to, and nothing thrown into the service.
    const down = alerts({ directory: { ...testDirectory, listAgents: async () => Promise.reject(new Error("directory down")) } });
    await expect(down.notify(base)).resolves.toBeUndefined();
    expect(down.logs.map((log) => log.message)).toEqual(["alerts couldn't be sent"]);

    expect(() => emailAlerts({ directory: testDirectory, send: async () => {}, inboxUrl: "/support" })).toThrow(/absolute URL/);
  });

  it("keeps what customers write as text: names, subjects, messages and filenames can't add markup or headers", async () => {
    const mail = alerts();
    const t = await setup({ notify: mail.notify });
    const message = {
      ...inbound({
        from: "stranger@example.test",
        subject: "<script>alert(1)</script>\r\nBcc: everyone@example.test",
        text: `"><img src=x onerror=alert(1)>\n<a href="javascript:alert(2)">click</a>`,
        attachments: [{ filename: `"><svg onload=alert(3)>.pdf`, contentType: "application/pdf", size: 4, read: async () => new Uint8Array([37, 80, 68, 70]) }],
      }),
      from: { address: "stranger@example.test", name: `<b onmouseover="alert(4)">Emma</b>` },
    };
    await t.support.ingest("email", { type: "message", message });

    expect(mail.sent).toHaveLength(2);
    for (const email of mail.sent) {
      // The subject is one line: no header can be added through it.
      expect(email.subject).toBe("#1 · <script>alert(1)</script> Bcc: everyone@example.test");
      // Every tag is the template's: none from the customer, and no handler or script link in any.
      const tags = email.html.match(/<[^>]*>/g) ?? [];
      expect(tags.filter((tag) => /^<\/?(script|img|svg|b)\b|\son\w+=|javascript:/i.test(tag))).toEqual([]);
      expect(email.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(email.html).toContain("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;");
      expect(email.html).toContain("&lt;b onmouseover=&quot;alert(4)&quot;&gt;Emma&lt;/b&gt;");
      expect(email.html).toContain("&quot;&gt;&lt;svg onload=alert(3)&gt;.pdf");
      // The plain-text part says what they wrote, as they wrote it.
      expect(email.text).toContain(`> "><img src=x onerror=alert(1)>`);
      expect(email.text).toContain(`1 attachment: "><svg onload=alert(3)>.pdf`);
    }
  });

  it("writes Arabic alerts right to left, keeps each message in its own direction, and falls back to English", async () => {
    const mail = alerts({ locale: (agent) => (agent.id === "agent_k" ? "ar-EG" : "de") });
    const t = await setup({ notify: mail.notify });
    await t.support.ingest("email", { type: "message", message: inbound() });
    await t.support.ingest("email", { type: "message", message: inbound({ from: "yusuf@northwind.test", subject: "دفعة متأخرة", text: "مرحبًا، لم تصلنا دفعة الأسبوع الماضي." }) });

    const [arabic, arabicFromYusuf] = mail.to("priya@acme.test");
    expect(arabic!.html).toContain('<html lang="ar" dir="rtl">');
    expect(arabic!.html).toContain("تذكرة جديدة");
    // Emma's English message stays left to right inside the Arabic alert, and Yusuf's Arabic in the English one.
    expect(arabic!.html).toMatch(/dir="ltr" align="left"[^>]*>Hi, we haven&#39;t received/);
    const [english, englishFromYusuf] = mail.to("daniel@acme.test");
    expect(english!.html).toContain('<html lang="en" dir="ltr">');
    expect(english!.text).toContain("New ticket");
    expect(englishFromYusuf!.html).toMatch(/dir="rtl" align="right"[^>]*>مرحبًا/);
    expect(arabicFromYusuf!.subject).toBe("#2 · دفعة متأخرة");
  });
});

describe("resendSender", () => {
  const email: AlertEmail = {
    to: "daniel@acme.test",
    subject: SUBJECT,
    html: "<p>New ticket</p>",
    text: "New ticket\n",
    replyTo: "support+a-replyreplyreplyreply@in.acme.test",
    headers: { References: "<ticket-t1@app.acme.test>", "In-Reply-To": "<ticket-t1@app.acme.test>", "Auto-Submitted": "auto-generated" },
    idempotencyKey: "ticket.created/msg_1/agent_a",
  };
  const sender = (respond: (n: number) => Response) => {
    let n = 0;
    const mock = mockFetch(() => respond(++n));
    return { send: resendSender({ apiKey: "re_test", from: "Acme Support <alerts@acme.test>", fetch: mock.fetch, baseUrl: "https://resend.test" }), calls: mock.calls };
  };
  const busy = (name: string, status = 429) => {
    const res = json({ name, message: "Too many requests." }, status);
    res.headers.set("retry-after", "0");
    return res;
  };

  it("sends one Resend email per alert, with its Reply-To, headers and idempotency key", async () => {
    const { send, calls } = sender(() => json({ id: "em_1" }));
    await send(email);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://resend.test/emails");
    expect(calls[0]!.init.headers).toMatchObject({ Authorization: "Bearer re_test", "Idempotency-Key": email.idempotencyKey, "User-Agent": "tendkit" });
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      from: "Acme Support <alerts@acme.test>",
      to: ["daniel@acme.test"],
      subject: SUBJECT,
      html: email.html,
      text: email.text,
      reply_to: email.replyTo,
      headers: email.headers,
    });
  });

  it("tries once more when Resend is busy, with the same key; not when the quota is used up, or the email is wrong", async () => {
    const busyOnce = sender((n) => (n === 1 ? busy("rate_limit_exceeded") : json({ id: "em_1" })));
    await busyOnce.send(email);
    expect(busyOnce.calls.map((c) => [c.init.body, (c.init.headers as Record<string, string>)["Idempotency-Key"]])).toEqual([
      [busyOnce.calls[0]!.init.body, email.idempotencyKey],
      [busyOnce.calls[0]!.init.body, email.idempotencyKey],
    ]);

    const down = sender(() => busy("application_error", 500));
    await expect(down.send(email)).rejects.toThrow("Resend didn't send the alert: Too many requests (application_error).");
    expect(down.calls).toHaveLength(2);

    const quota = sender(() => busy("daily_quota_exceeded"));
    await expect(quota.send(email)).rejects.toThrow(/daily_quota_exceeded/);
    expect(quota.calls).toHaveLength(1);

    const invalid = sender(() => json({ name: "validation_error", message: "Invalid `to` field." }, 422));
    await expect(invalid.send(email)).rejects.toThrow("Resend didn't send the alert: Invalid `to` field (validation_error).");
    expect(invalid.calls).toHaveLength(1);

    // The key went with this alert before, with reply addresses made for that attempt: it was sent then.
    const repeated = sender(() => json({ name: "invalid_idempotent_request", message: "Same idempotency key used with a different request payload." }, 409));
    await expect(repeated.send(email)).resolves.toBeUndefined();
  });

  it("sends a key longer than Resend accepts as its SHA-256", async () => {
    const { send, calls } = sender(() => json({ id: "em_1" }));
    const key = `reply.not_sent/${"t".repeat(200)}/${"o".repeat(36)}/${"a".repeat(40)}`;
    await send({ ...email, idempotencyKey: key });
    await send({ ...email, idempotencyKey: key });
    const sent = calls.map((c) => (c.init.headers as Record<string, string>)["Idempotency-Key"]);
    expect(sent[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(sent[1]).toBe(sent[0]);
  });
});
