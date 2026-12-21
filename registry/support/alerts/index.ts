import { answerMailto, draftMailto } from "../address";
import type { Spike } from "../insights";
import type { ReplyAddresses, SupportDirectory, SupportNotification } from "../service";
import { isTimeZone } from "../schedule";
import { snippet } from "../text";
import type { Agent, Contact, Message, Suggestion, Ticket } from "../types";
import { messagesFor, type AlertMessages } from "./messages";
import { fill, plain, renderAlert, textDirection, type Block, type Inline } from "./templates";

export { alertMessages, messagesFor, type AlertLocale, type AlertMessages } from "./messages";

/*
 * Alert emails for your team, ready to pass to `createSupport({ notify })`: a new ticket, a
 * customer's reply, an assignment, a reply that bounced, a likely incident, and what happened to
 * a reply sent from an alert. Each agent gets their own email, in their language, with their own
 * reply addresses: they answer the customer, or send Copilot's suggested reply, from their inbox.
 */

/** One alert to one agent. Hand it to your email provider as it is. */
export type AlertEmail = {
  /** The agent's address. */
  to: string;
  subject: string;
  html: string;
  text: string;
  /** This agent's reply address, on alerts about a customer's message: a reply goes to the customer. Unset without reply addresses. */
  replyTo?: string;
  /** Threading, so a ticket's alerts stay in one conversation, and Auto-Submitted, so out-of-office replies stay away. */
  headers: Record<string, string>;
  /** The same on every attempt at this email. Pass it to your provider, if it takes one, so a retry isn't sent twice. */
  idempotencyKey: string;
};

export type EmailAlertsOptions = {
  /** Your agents and their emails, and your customers' names. Your `SupportDirectory` works as it is. */
  directory: Pick<SupportDirectory, "listAgents" | "getCustomers">;
  /** Sends one email: `resendSender` from "./resend", or your provider. Throw when it isn't sent. */
  send: (email: AlertEmail) => Promise<void>;
  /** Your support inbox's absolute URL, such as "https://app.acme.test/support". */
  inboxUrl: string;
  /** A ticket's absolute URL. Default: the inbox URL followed by /<ticket id>. */
  ticketUrl?: (ticketId: string) => string;
  /** Your team's name, as in "You're receiving this because you're on the Acme team." */
  teamName?: string;
  /** The language an agent reads alerts in: "en", "fr", "ar", or a locale such as "fr-CA". Any other, or null, is English. */
  locale?: (agent: Agent) => string | null | undefined | Promise<string | null | undefined>;
  /** The time zone of times and dates in alerts, such as "America/New_York". Default: "UTC". */
  timeZone?: string;
  /** The domain of the thread id a ticket's alerts share, so mail apps group them. Default: the inbox URL's host. */
  threadDomain?: string;
  log?: (level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>) => void;
};

/** The longest customer message an alert shows, in characters. Longer ones are shortened, with a note. */
const MESSAGE_LIMIT = 2000;
/** Attachments named in an alert; more are counted. */
const FILES_SHOWN = 10;

/**
 * Who gets what:
 * - ticket.created, insights.spike: every agent with an email.
 * - ticket.customer_replied, message.failed, sla.warning, sla.breached: the assignee, or every
 *   agent when nobody (or no agent with an email) is assigned.
 * - ticket.assigned: the assignee, unless they assigned it to themselves.
 * - ticket.redrafted, reply.not_sent, reply.scheduled: that agent only, at their email from your directory.
 *
 * The returned function never throws: an alert that can't be sent is logged, and the other
 * agents still get theirs.
 */
export function emailAlerts(options: EmailAlertsOptions): (notification: SupportNotification) => Promise<void> {
  const inbox = absoluteUrl(options.inboxUrl);
  const timeZone = options.timeZone ?? "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone });
  } catch {
    throw new Error(`emailAlerts: "${timeZone}" isn't a time zone. Use one such as "America/New_York".`);
  }
  const domain = (options.threadDomain ?? inbox.hostname).toLowerCase().replace(/[^a-z0-9.-]/g, "") || "localhost";
  const log = options.log ?? ((level, message, data) => console[level](`[support] ${message}`, data ?? ""));
  const ticketUrl =
    options.ticketUrl ??
    ((ticketId: string) => {
      const url = new URL(inbox);
      url.pathname = `${url.pathname.replace(/\/+$/, "")}/${encodeURIComponent(ticketId)}`;
      return url.toString();
    });

  const languageOf = async (agent: Agent) => {
    try {
      return messagesFor(await options.locale?.(agent));
    } catch (error) {
      log("warn", "an agent's alert language couldn't be read", { agentId: agent.id, error: String(error) });
      return messagesFor(null);
    }
  };

  const customerName = async (customerId: string | null) => {
    if (!customerId) return null;
    try {
      return (await options.directory.getCustomers([customerId]))[0]?.name?.trim() || null;
    } catch (error) {
      log("warn", "directory.getCustomers failed", { error: String(error) });
      return null;
    }
  };

  return async (notification) => {
    const ticketId = "ticket" in notification ? notification.ticket.id : null;
    try {
      const agents = await options.directory.listAgents();
      const to = recipients(notification, agents);
      if (!to.length) return;
      const customer = "contact" in notification ? await customerName(notification.ticket.customerId) : null;
      const actor =
        notification.type === "ticket.assigned"
          ? (agents.find((a) => a.id === notification.actorId)?.name.trim() ?? null)
          : notification.type === "sla.breached" && notification.escalated.assignedTo
            ? (agents.find((a) => a.id === notification.escalated.assignedTo)?.name.trim() ?? null)
            : null;
      // Alerts that can happen again for the same thing get a key of their own each time.
      const occurrence = crypto.randomUUID();

      for (const agent of to) {
        try {
          const { locale, messages: t } = await languageOf(agent);
          const addresses = "replyAddresses" in notification ? await notification.replyAddresses(agent.id) : null;
          const alert = compose(notification, {
            t,
            addresses,
            customer,
            actor,
            ticketUrl,
            spikeUrl: (spike) => spikeUrl(inbox, spike),
            date: (value, parts) => new Intl.DateTimeFormat(t.intl, { ...parts, timeZone }).format(new Date(value)),
          });
          const footer = [...(alert.replyable ? [t.footerReplies, t.footerLater] : []), options.teamName?.trim() ? plain(fill(t.footerTeam, { team: options.teamName.trim() })) : t.footerNoTeam];
          const { html, text } = renderAlert({ messages: t, lang: locale, subject: alert.subject, preview: alert.preview, blocks: alert.blocks, footer });
          const thread = ticketId ? `<ticket-${ticketId.replace(/[^A-Za-z0-9._-]/g, "")}@${domain}>` : null;
          await options.send({
            to: agent.email!.trim(),
            subject: alert.subject,
            html,
            text,
            // Even when a reply can't reach the customer, the agent who tries is told why.
            ...(addresses ? { replyTo: addresses.reply } : {}),
            headers: {
              "Auto-Submitted": "auto-generated",
              "X-Auto-Response-Suppress": "OOF, AutoReply",
              ...(thread ? { References: thread, "In-Reply-To": thread } : {}),
            },
            idempotencyKey: `${notification.type}/${keyOf(notification, occurrence)}/${agent.id}`,
          });
        } catch (error) {
          log("error", "an alert couldn't be sent", { type: notification.type, ticketId, agentId: agent.id, error: String(error) });
        }
      }
    } catch (error) {
      log("error", "alerts couldn't be sent", { type: notification.type, ticketId, error: String(error) });
    }
  };
}

/** The agents an alert goes to: one email each, never to an agent without an email. */
function recipients(n: SupportNotification, agents: Agent[]): Agent[] {
  const reachable = agents.filter((agent) => agent.email?.trim());
  const seen = new Set<string>();
  const team = reachable.filter((agent) => {
    const email = agent.email!.trim().toLowerCase();
    if (seen.has(email)) return false;
    seen.add(email);
    return true;
  });
  const only = (agentId: string | null) => reachable.filter((agent) => agent.id === agentId).slice(0, 1);
  const assigneeOrTeam = (ticket: Ticket) => {
    const assignee = only(ticket.assigneeId);
    return assignee.length ? assignee : team;
  };
  switch (n.type) {
    case "ticket.created":
    case "insights.spike":
      return team;
    case "ticket.customer_replied":
    case "message.failed":
    case "sla.warning":
    case "sla.breached":
      return assigneeOrTeam(n.ticket);
    case "ticket.assigned":
      return n.assigneeId === n.actorId ? [] : only(n.assigneeId);
    case "ticket.redrafted":
    case "reply.not_sent":
    case "reply.scheduled":
      return only(n.agentId);
    default:
      return [];
  }
}

/** What an idempotency key is about: the message, draft or spike, or this one notification. */
function keyOf(n: SupportNotification, occurrence: string) {
  switch (n.type) {
    case "ticket.created":
    case "ticket.customer_replied":
      return n.message.id;
    case "ticket.redrafted":
      return n.suggestion.id;
    case "insights.spike":
      return n.spike.id;
    case "sla.warning":
    case "sla.breached":
      return `${n.ticket.id}/${n.target}/${new Date(n.dueAt).getTime()}`;
    default:
      return `${"ticket" in n ? n.ticket.id : ""}/${occurrence}`;
  }
}

type Compose = {
  t: AlertMessages;
  addresses: ReplyAddresses | null;
  customer: string | null;
  actor: string | null;
  ticketUrl: (ticketId: string) => string;
  spikeUrl: (spike: Spike) => string;
  date: (value: Date, parts: Intl.DateTimeFormatOptions) => string;
};

type Composed = { subject: string; preview: string; blocks: Block[]; replyable: boolean };

function compose(n: SupportNotification, c: Compose): Composed {
  const { t } = c;
  const time = (value: Date) => c.date(value, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" });
  switch (n.type) {
    case "ticket.created":
    case "ticket.customer_replied":
    case "ticket.redrafted": {
      const subject = ticketSubject(n.ticket, t);
      const blocks: Block[] = [{ type: "eyebrow", text: n.type === "ticket.created" ? t.newTicket : n.type === "ticket.customer_replied" ? t.newReply : t.newSuggestion }];
      if (n.type === "ticket.redrafted") blocks.push({ type: "paragraph", content: [t.redrafted] });
      const from = sender(n.message, n.contact);
      blocks.push(...whoWrote(from, n.ticket, c));
      const message = clip(n.message.text, MESSAGE_LIMIT);
      if (message.text) blocks.push({ type: "quote", text: message.text });
      if (message.clipped) blocks.push({ type: "hint", content: [t.shortened] });
      const files = n.message.attachments.filter((file) => !file.inline);
      const names = files.slice(0, FILES_SHOWN).map((file) => snippet(file.filename, 80));
      const attached = files.length ? t.attachments(files.length, files.length > FILES_SHOWN ? [...names, "…"] : names) : null;
      if (attached) blocks.push({ type: "hint", content: [attached] });
      const view = suggestionView(n.suggestion);
      const replyable = Boolean(c.addresses) && view?.autopilot !== "sent";
      if (view) blocks.push(...suggestionBlocks(view, c.addresses, subject, t, time));
      blocks.push(open(blocks, t.openInInbox, c.ticketUrl(n.ticket.id)));
      const who = from.name ?? from.address;
      const said = message.text ? snippet(message.text, 140) : attached;
      const preview =
        n.type === "ticket.redrafted" && view?.text ? `${t.redrafted} ${snippet(view.text, 140)}` : [who, said].filter(Boolean).join(": ");
      return { subject, preview, blocks, replyable };
    }

    case "ticket.assigned": {
      const by = c.actor ? fill(t.assignedBy, { name: { text: snippet(c.actor, 100), strong: true, dir: textDirection(c.actor) } }) : null;
      const blocks: Block[] = [{ type: "eyebrow", text: t.assigned }];
      if (by) blocks.push({ type: "paragraph", content: by });
      const latest = n.ticket.previewKind === "inbound" ? clip(n.ticket.preview ?? "", MESSAGE_LIMIT).text : "";
      if (latest) blocks.push({ type: "quote", text: latest });
      blocks.push(open(blocks, t.openTicket, c.ticketUrl(n.ticket.id)));
      return { subject: ticketSubject(n.ticket, t), preview: by ? plain(by) : t.assigned, blocks, replyable: false };
    }

    case "sla.warning":
    case "sla.breached": {
      const warning = n.type === "sla.warning";
      const due = fill(warning ? t.slaWarningDue : t.slaBreachedDue, { target: t.slaTargets[n.target], time: { text: c.date(new Date(n.dueAt), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" }), strong: true } });
      const blocks: Block[] = [{ type: "eyebrow", text: warning ? t.slaWarning : t.slaBreached }, { type: "paragraph", content: due }];
      if (n.type === "sla.breached") {
        const done: Inline[] = [];
        if (c.actor) done.push(...fill(t.slaAssigned, { name: { text: snippet(c.actor, 100), strong: true, dir: textDirection(c.actor) } }));
        if (n.escalated.urgency) done.push(...(done.length ? [" "] : []), ...fill(t.slaRaised, { urgency: t.urgencies[n.escalated.urgency] }));
        if (done.length) blocks.push({ type: "paragraph", content: done });
      }
      const latest = n.ticket.previewKind === "inbound" ? clip(n.ticket.preview ?? "", MESSAGE_LIMIT).text : "";
      if (latest) blocks.push({ type: "quote", text: latest });
      blocks.push(open(blocks, t.openTicket, c.ticketUrl(n.ticket.id)));
      return { subject: ticketSubject(n.ticket, t), preview: plain(due), blocks, replyable: false };
    }

    case "message.failed": {
      const to = n.message.to.map((a) => cleanAddress(a.address)).filter(Boolean);
      const failedTo = to.length ? fill(t.failedTo, { to: { text: snippet(to.join(", "), 200), strong: true, dir: "ltr" } }) : null;
      const error = n.message.deliveryError?.trim() ? snippet(n.message.deliveryError, 500) : null;
      const blocks: Block[] = [{ type: "eyebrow", text: t.failed }];
      if (failedTo) blocks.push({ type: "paragraph", content: failedTo });
      if (error) blocks.push({ type: "quote", text: error });
      blocks.push({ type: "hint", content: [t.failedRetry] });
      blocks.push(open(blocks, t.openTicket, c.ticketUrl(n.ticket.id)));
      const preview = [failedTo ? plain(failedTo) : t.failed, error].filter(Boolean).join(" ");
      return { subject: ticketSubject(n.ticket, t), preview, blocks, replyable: false };
    }

    case "reply.scheduled": {
      const reply = n.scheduledReply;
      // In the agent's time zone, the one "send at 9" was read in, named so there's no doubt.
      const zone = isTimeZone(n.timeZone) ? n.timeZone : "UTC";
      const when = new Intl.DateTimeFormat(t.intl, {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZone: zone,
        timeZoneName: "short",
      }).format(new Date(reply.sendAt));
      const said = fill(t.scheduledFor, { time: { text: when, strong: true } });
      const text = clip(reply.text, MESSAGE_LIMIT);
      const blocks: Block[] = [{ type: "eyebrow", text: t.scheduled }, { type: "paragraph", content: said }];
      if (text.text) blocks.push({ type: "panel", text: text.text });
      blocks.push({ type: "hint", content: [t.scheduledHint] });
      blocks.push(open(blocks, t.openTicket, c.ticketUrl(n.ticket.id)));
      return { subject: ticketSubject(n.ticket, t), preview: plain(said), blocks, replyable: false };
    }

    case "reply.not_sent": {
      const answers = n.via === "answer";
      const unsure = n.reason === "wrong_sender" || n.reason === "unverified";
      const lead = n.via === "scheduled" ? t.notSent.scheduled : (unsure ? t.notSentUnsure : t.notSent)[answers ? "answer" : "reply"];
      const reason = reasonText(n, t);
      const blocks: Block[] = [{ type: "paragraph", content: [{ text: lead, strong: true }, " ", ...reason] }];
      if (n.error?.trim()) blocks.push({ type: "quote", text: snippet(n.error, 300) });
      if (n.noted) blocks.push({ type: "hint", content: [t.noted] });
      blocks.push(open(blocks, t.openTicket, c.ticketUrl(n.ticket.id)));
      return { subject: ticketSubject(n.ticket, t), preview: `${lead} ${plain(reason)}`, blocks, replyable: false };
    }

    case "insights.spike": {
      const { spike } = n;
      const topic = snippet(spike.topic, 120);
      const started = new Date(spike.startedAt);
      const count = t.incidentCount(spike.customers, spike.tickets, { date: c.date(started, { day: "numeric", month: "short" }), time: time(started) });
      const usual = Math.round(spike.usual * 10) / 10;
      const blocks: Block[] = [
        { type: "eyebrow", text: t.incident },
        { type: "heading", text: topic },
        { type: "paragraph", content: [count, " ", usual > 0 ? t.incidentUsual(usual) : t.incidentQuiet] },
        { type: "paragraph", content: [t.incidentNext] },
        { type: "button", label: t.viewTickets, href: c.spikeUrl(spike) },
      ];
      return { subject: plain(fill(t.incidentSubject, { topic })), preview: count, blocks, replyable: false };
    }

    default:
      return { subject: "", preview: "", blocks: [], replyable: false };
  }
}

/** "#42 · Payout not received": the same on every alert about a ticket, so they stay together. */
function ticketSubject(ticket: Ticket, t: AlertMessages) {
  return `#${ticket.number} · ${snippet(ticket.subject ?? "", 150) || t.noSubject}`;
}

/** Who wrote a message: their name, when known, and their address or number. */
function sender(message: Message, contact: Contact) {
  const address = cleanAddress(message.from?.address ?? contact.identities[0]?.value ?? "") || null;
  let name = contact.name?.trim() || message.from?.name?.trim() || null;
  // Some mail apps send the address as the name.
  if (name && address && name.toLowerCase() === address.toLowerCase()) name = null;
  return { name: name && snippet(name, 100), address: address && snippet(address, 200) };
}

/** "Emma Clarke · Northwind Coffee", her address under it. */
function whoWrote(from: { name: string | null; address: string | null }, ticket: Ticket, c: Compose): Block[] {
  const who: Inline[] = [];
  if (from.name) who.push({ text: from.name, strong: true, dir: textDirection(from.name) });
  else if (from.address) who.push({ text: from.address, strong: true, dir: "ltr" });
  const customer = c.customer ? { text: snippet(c.customer, 100), dir: textDirection(c.customer) } : ticket.customerId ? null : { text: c.t.notLinked, muted: true };
  if (customer) who.push(...(who.length ? [" · "] : []), customer);
  const blocks: Block[] = who.length ? [{ type: "paragraph", content: who }] : [];
  if (from.name && from.address) blocks.push({ type: "paragraph", content: [{ text: from.address, dir: "ltr" }], muted: true, tight: true });
  return blocks;
}

type SuggestionView = { text: string | null; questions: string[]; autopilot: "sent" | "held" | null; sendAt: Date | null };

/** The suggested reply as the alert shows it, or null when it no longer stands. */
function suggestionView(suggestion: Suggestion | null): SuggestionView | null {
  if (!suggestion) return null;
  const sent = suggestion.autopilot === "sending" || suggestion.autopilot === "sent";
  if (suggestion.status !== "pending" && !sent) return null;
  const held = !sent && suggestion.autopilot === "held";
  const view: SuggestionView = {
    text: suggestion.kind === "draft" ? suggestion.text?.trim() || null : null,
    questions: sent ? [] : suggestion.questions.map((q) => q.trim()).filter(Boolean),
    autopilot: sent ? "sent" : held ? "held" : null,
    sendAt: held && suggestion.sendAt ? new Date(suggestion.sendAt) : null,
  };
  return view.text || view.questions.length ? view : null;
}

function suggestionBlocks(view: SuggestionView, addresses: ReplyAddresses | null, subject: string, t: AlertMessages, time: (value: Date) => string): Block[] {
  const blocks: Block[] = [];
  const sent = view.autopilot === "sent";
  // Null when the link would be too long for mail apps: the reply address still takes "send".
  const edit = !sent && view.text && addresses?.draft ? draftMailto(addresses.draft, subject, view.text) : null;
  const answer = view.questions.length && addresses?.answer ? answerMailto(addresses.answer, subject, view.questions) : null;
  if (view.text) {
    blocks.push({ type: "eyebrow", text: sent ? t.sentByAutopilot : t.suggested }, { type: "panel", text: view.text });
    if (view.sendAt) blocks.push({ type: "hint", content: fill(t.held, { time: time(view.sendAt) }) });
    if (edit) blocks.push({ type: "button", label: t.editAndSend, href: edit });
    if (!sent && addresses?.draft) blocks.push({ type: "hint", content: [edit ? t.orReply : t.reply] });
  }
  if (view.questions.length) {
    blocks.push({ type: "eyebrow", text: t.questions }, { type: "list", items: view.questions.map((q) => snippet(q, 500)) });
    if (answer) blocks.push({ type: "button", label: t.answer, href: answer, secondary: Boolean(edit) }, { type: "hint", content: [t.answerHint] });
  }
  return blocks;
}

/** Why a reply wasn't sent, and what to do. */
function reasonText(n: Extract<SupportNotification, { type: "reply.not_sent" }>, t: AlertMessages): Inline[] {
  switch (n.reason) {
    case "empty":
      // Edit and send, and Answer, write above a "-- " line; a reply writes above the quoted alert.
      return n.via === "reply" ? [t.reasons.empty] : fill(t.emptyAboveLine, { line: { text: "--", dir: "ltr" } });
    case "failed":
      return [n.via === "answer" ? t.failedAnswers : n.via === "scheduled" ? t.scheduledReasons.failed : t.reasons.failed];
    case "unclear":
      return n.command?.trim() ? fill(t.unclearTime, { command: { text: snippet(n.command, 100), strong: true, dir: textDirection(n.command) } }) : [t.reasons.unclear];
    case "customer_wrote":
    case "already_replied":
    case "not_sent":
      return [n.via === "scheduled" ? t.scheduledReasons[n.reason] : t.reasons[n.reason]];
    case "wrong_sender": {
      const from = cleanAddress(n.from ?? "");
      return from ? fill(t.reasons.wrong_sender, { from: { text: snippet(from, 200), strong: true, dir: "ltr" } }) : [t.reasons.not_sent];
    }
    default:
      return [t.reasons[n.reason] ?? t.reasons.not_sent];
  }
}

/** The way to the ticket: a plain link under the alert's buttons, or the button when there's none. */
function open(blocks: Block[], label: string, href: string): Block {
  return blocks.some((block) => block.type === "button") ? { type: "link", label, href } : { type: "button", label, href };
}

/** The inbox filtered to a spike's tickets, as the Insights screen links it. */
function spikeUrl(inbox: URL, spike: Spike) {
  const url = new URL(inbox);
  url.searchParams.set("status", "all");
  url.searchParams.set("topic", spike.topic);
  url.searchParams.set("from", new Date(spike.startedAt).toISOString());
  if (spike.endedAt) url.searchParams.set("to", new Date(spike.endedAt).toISOString());
  return url.toString();
}

/** Text cut to `limit` characters, at a whole character, with its blank lines tidied. */
function clip(text: string, limit: number) {
  const tidy = text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const chars = Array.from(tidy);
  return chars.length > limit ? { text: `${chars.slice(0, limit).join("").trimEnd()}…`, clipped: true } : { text: tidy, clipped: false };
}

/** An address as sent, without characters that reorder text: they could make one address look like another. */
function cleanAddress(address: string) {
  return address.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").trim();
}

function absoluteUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") return url;
  } catch {
    // Explained below.
  }
  throw new Error(`emailAlerts: inboxUrl must be an absolute URL, such as "https://app.acme.test/support". Got "${value}".`);
}
