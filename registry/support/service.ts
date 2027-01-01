import {
  ChannelError,
  WebhookError,
  startBlockedReason,
  type Channel,
  type ChannelEvent,
  type InboundAttachment,
  type InboundMessage,
  type OutboundAttachment,
} from "./channel";
import {
  addressWithAgentToken,
  addressWithToken,
  agentToken,
  agentTokenFromAddress,
  baseSubject,
  normalizeIdentity,
  replySubject,
  tokenFromAddress,
} from "./address";
import {
  aboveSignatureLine,
  automatedReason,
  isSendCommand,
  senderFailedAuthentication,
  htmlToText,
  quotedMessage,
  signatureFromHtml,
  snippet,
  textToHtml,
  visibleReply,
  withoutSignature,
} from "./text";
import type { SupportStore, TicketQuery } from "./store";
import { DAY_MS, dayCount, daySeries, previousPeriod, type Spike, type SupportStats } from "./insights";
import type { AskResult, SignalInput, SignalResult } from "./proactive";
import { SCHEDULE_HORIZON_DAYS, isTimeZone, parseSendLater } from "./schedule";
import {
  FOLLOW_UP_DEFAULTS,
  checkFollowUpSettings,
  fillFollowUp,
  followUpKind,
  followUpSequence,
  followUpTemplate,
  planFollowUp,
  type FollowUpPlan,
  type FollowUpSettings,
} from "./follow-ups";
import type { FollowUpPatch } from "./store";
import { HOURS_DEFAULTS, businessCalendar, checkBusinessHours, type BusinessHours } from "./hours";
import {
  SLA_DEFAULTS,
  advanceSla,
  checkSlaSettings,
  needsTier,
  needsUrgency,
  slaPolicy,
  slaView,
  type SlaAlert,
  type SlaClockView,
  type SlaFacts,
  type SlaSettings,
  type SlaState,
  type SlaTarget,
  type SlaView,
} from "./sla";

import {
  LIBRARY_LIMITS,
  checkFieldDefinition,
  checkFieldValue,
  checkMacro,
  checkSavedReply,
  fieldKeyFrom,
  normalizeTag,
  normalizeTags,
  renderTemplate,
  templateValues,
  type FieldDefinition,
  type FieldScope,
  type FieldType,
  type FieldView,
  type Macro,
  type MacroAction,
  type MacroActionType,
  type SavedReply,
  type TagSummary,
} from "./library";

/** How follow-ups move a time outside business hours: to the next opening, or null for the night rule. */
type Opening = ((at: Date) => Date) | null;
import {
  AUDIT_ACTORS,
  AUDIT_DEFAULTS,
  AUDIT_EXPORT_MAX,
  VIEW_EVERY_MS,
  auditCsv,
  auditCursor,
  changes,
  checkAuditSettings,
  compact,
  readAuditCursor,
  type AuditActor,
  type AuditEntry,
  type AuditInput,
  type AuditSettings,
  type RequestContext,
} from "./audit";
import {
  can,
  forbiddenMessage,
  isRole,
  permissionMatrix,
  permissionsOf,
  roleOf,
  type PermissionOverrides,
  type SupportPermission,
  type SupportRole,
} from "./roles";
import type {
  AccountFact,
  Address,
  Agent,
  AgentToken,
  AgentTokenPurpose,
  ArrivalAlert,
  Attachment,
  Contact,
  CustomerSummary,
  DeliveryStatus,
  FollowUpState,
  FollowUpStop,
  Identity,
  Message,
  ScheduledReply,
  Suggestion,
  SuggestionView,
  Ticket,
  TicketEvent,
  TicketInsight,
  TicketStatus,
  Urgency,
} from "./types";

/** Where attachment bytes live: S3, R2, Supabase Storage, a disk. */
export interface AttachmentStorage {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /** A short-lived URL that downloads the file (Content-Disposition: attachment). */
  url(key: string, options: { filename: string; expiresInSeconds: number }): Promise<string>;
}

/** What only your product knows: who people are, which customer they belong to, who your agents are. */
export interface SupportDirectory {
  /** Called for new contacts and for contacts not yet linked to a customer. */
  identify(identity: Identity): Promise<{
    customerId: string | null;
    userId?: string | null;
    name?: string | null;
    locale?: string | null;
  } | null>;
  searchCustomers(query: string): Promise<CustomerSummary[]>;
  getCustomers(ids: string[]): Promise<CustomerSummary[]>;
  listAgents(): Promise<Agent[]>;
  /**
   * Optional: a few lines about a customer's account (plan, balance, open orders) for the
   * ticket's Customer card and, with Copilot, for drafting that customer's replies.
   */
  describeCustomer?(customerId: string): Promise<AccountFact[]>;
  /**
   * Optional: who at a customer should hear about a signal of this kind, such as the billing
   * contact for a failing payout or the developer for a failing webhook. Without it, or when it
   * answers null, the message goes to the person at the customer who wrote to you last.
   */
  outreachContact?(input: { customerId: string; kind: string }): Promise<{ address: string; name?: string | null; locale?: string | null } | null>;
}

/**
 * What `ai.ts` plugs into the service. The core never imports an AI SDK: apps that don't
 * configure `ai` don't install one.
 */
export interface SupportAiPlugin<Api = unknown> {
  attach(context: SupportAiContext): SupportAiEngine<Api>;
}

export type SupportAiContext = {
  store: SupportStore;
  /** The channel's reply limits, or null when it's no longer configured. */
  channel(id: string): { kind: Channel["kind"]; maxTextLength: number | null } | null;
  /** The customer's account facts, [] when the directory has none. Never throws. */
  accountFacts(customerId: string): Promise<AccountFact[]>;
  /** The customer's name from the directory, or null. Never throws. */
  customerName(customerId: string): Promise<string | null>;
  /** An agent from the directory, or null. Never throws. */
  agent(agentId: string): Promise<Agent | null>;
  /**
   * The agent behind a write, when their role allows `permission`. Throws a SupportError
   * "forbidden" otherwise (no id, not on the team, or not allowed), and records the refusal.
   */
  authorize(actorId: string | null | undefined, permission: SupportPermission, context?: RequestContext | null): Promise<Agent>;
  /** Whether an agent's role allows `permission`. False for anyone not on the team. Never throws. */
  can(agentId: string, permission: SupportPermission): Promise<boolean>;
  /** Adds an entry to the audit log. Never throws: a failure is logged. */
  audit(entry: AuditInput): Promise<void>;
  /** `fromName`: the name replies go out under. */
  teamName: string | null;
  /**
   * Sends a reply nobody read first (Autopilot): from the team, with no author, to the people a
   * reply goes to by default. `signature` is appended when the channel has room for it. The ticket
   * then waits on the customer. Returns null when no reply can be sent on this ticket right now,
   * and the message, marked failed, when the channel didn't take it. Never throws.
   */
  sendUnattended(input: { ticketId: string; text: string; signature: string | null }): Promise<Message | null>;
  /** Copilot changed a ticket's urgency, or reopened it: its SLA is worked out again. Never throws. */
  refreshSla(ticketId: string): Promise<void>;
  /** Your `notify`, for what Copilot finds on its own (a spike). Never throws. */
  notify(notification: SupportNotification): Promise<void>;
  /**
   * Sends the alert for a customer's message that `messageReceived` kept until its draft was
   * ready, with that draft (null when there's none). Never throws.
   */
  alert(input: { type: ArrivalAlert; ticketId: string; messageId: string; suggestion: Suggestion | null }): Promise<void>;
  /**
   * Opens a ticket by writing to a customer first (`startTicket`). `agentId` null sends it from
   * the team with `signature` and no author: only outreach the team let send on its own does that.
   * Throws a SupportError when the message can't be sent to this person.
   */
  startConversation(input: StartTicketInput & { agentId: string | null; signature?: string | null; data?: Record<string, unknown> }): Promise<{ ticket: Ticket; message: Message }>;
  /** The channel a conversation starts on when none is named, or null when no channel can. */
  startChannel(): { id: string; kind: Channel["kind"]; identityKind: Identity["kind"]; subject: boolean; maxTextLength: number | null } | null;
  /** `directory.outreachContact`, or null. Never throws. */
  outreachContact(input: { customerId: string; kind: string }): Promise<{ address: string; name?: string | null; locale?: string | null } | null>;
  now: () => Date;
  log: NonNullable<SupportOptions["log"]>;
};

export interface SupportAiEngine<Api = unknown> {
  /** The `ai` methods on the support object. */
  api: Api;
  /**
   * A customer wrote (not automated mail, not your team). `alert`: the alert this message owes
   * your team. Returns true when the engine keeps it until the draft is ready (it then calls the
   * context's `alert`), false when the service should send it now. Must not throw.
   */
  messageReceived(input: { ticket: Ticket; message: Message; alert?: ArrivalAlert | null }): Promise<boolean>;
  /**
   * An agent is about to send a reply. Throws a SupportError when Autopilot is sending, or has
   * just sent, its own reply to the same message: the customer must not get two. Otherwise it
   * takes any reply Autopilot was holding on the ticket, so that one can no longer go out.
   */
  replyStarting(input: { ticketId: string; suggestionId: string | null }): Promise<void>;
  /** An agent's reply went out. Must not throw. */
  replySent(input: { ticketId: string; suggestionId: string | null; message: Message; text: string }): Promise<void>;
  ticketDetail(ticketId: string): Promise<{ insight: TicketInsight | null; suggestion: SuggestionView | null }>;
  suggestion(id: string): Promise<Suggestion | null>;
  /**
   * An agent emailed answers to a suggestion's questions (from an alert's "Answer"): reads which
   * answer goes with which question, keeps them as approved answers and drafts again. `answered`
   * is false when the email answered none of the questions. `since`: when the email arrived.
   * `retry`: an earlier attempt may have got part of the way, so nothing is kept or drafted twice;
   * `suggestion` is then the draft that attempt made, or null when it's no longer pending.
   */
  answerByEmail(input: {
    ticketId: string;
    suggestionId: string;
    agentId: string;
    text: string;
    since: Date;
    retry: boolean;
  }): Promise<{ answered: boolean; suggestion: Suggestion | null }>;
  /** Runs `work` after the response when the engine has `defer`, otherwise now. Never throws. */
  background(work: () => Promise<void>): Promise<void>;
  listDetails(ticketIds: string[]): Promise<Map<string, { urgency: Urgency | null; summary: string | null; draftReady: boolean }>>;
  /**
   * An SLA escalation: raises the ticket's urgency one step (low, normal, high, urgent), kept like
   * an agent's correction. Null when it's urgent already. Optional: without it, urgency isn't raised.
   */
  raiseUrgency?(ticketId: string): Promise<{ from: Urgency | null; to: Urgency } | null>;
  runScheduled(): Promise<Record<string, unknown>>;
  /** `support.signal`. */
  signal(input: SignalInput): Promise<SignalResult>;
  /** The portal's Ask box. The service checks who is asking; the engine answers for that customer only. */
  selfServe: {
    enabled(): Promise<boolean>;
    ask(input: { customerId: string; userId: string; question: string; sessionId?: string | null; /** The language the customer uses the product in, for the labels the answer names. */ language?: string | null }): Promise<AskResult>;
    rate(input: { customerId: string; userId: string; sessionId: string; helpful: boolean }): Promise<void>;
    /** What a hand-off carries to the ticket: the question as its subject and message, and the note for the agent. */
    handOff(input: { customerId: string; userId: string; sessionId: string }): Promise<{ subject: string; text: string; note: string }>;
    handedOff(input: { sessionId: string; ticketId: string }): Promise<void>;
  };
}

/** Who a new conversation goes to: someone the inbox already knows, or an address. */
export type StartTicketInput = {
  /** Defaults to `portalChannelId` when it can write first, else your first email channel, else the first channel that can. */
  channelId?: string;
  to: { contactId: string } | { address: string; name?: string | null };
  /** The customer to file it under, when the person isn't linked to one yet. */
  customerId?: string | null;
  /** Email only. */
  cc?: Address[];
  /** Required on channels with a subject. */
  subject?: string;
  text: string;
  /** From `uploadAttachment` with no ticket. */
  attachmentIds?: string[];
};

/**
 * The addresses one agent answers an alert from (see `replyAddresses` on the alert). Mail to them
 * counts only when it comes from that agent's own address, passes authentication, isn't automated
 * and arrives within 30 days. Otherwise nothing is sent, and that agent is told why (`reply.not_sent`),
 * at their own address: never the sender's. Automated mail, and mail to an address that doesn't
 * exist (or is over 90 days old), is dropped without a word.
 */
export type ReplyAddresses = {
  /** The alert's Reply-To. A reply goes to the customer; "send" alone sends the suggested reply as it is. */
  reply: string;
  /** For "Edit and send" (`draftMailto`): the suggested reply, as the agent edits it, goes to the customer. Null without a draft. */
  draft: string | null;
  /** For "Answer" (`answerMailto`): answers to the suggestion's questions. Copilot drafts again. Null without questions. */
  answer: string | null;
};

/**
 * Why an agent's email to an alert's address didn't reach the customer.
 * customer_wrote: the customer wrote again after the message the alert was about.
 * already_replied: someone else replied after it (another agent, or Autopilot).
 * empty: nothing was written above the quoted alert.
 * no_draft: "send", with no suggested reply to send (or it has changed since the alert).
 * draft_sent: "Edit and send" for a suggested reply that went out already, as it was or edited:
 *   a second copy of it. Like "send" twice, it isn't sent again.
 * unclear: "send" followed by more text: it isn't clear which to send.
 * not_sent: the ticket refused the reply (the reply window closed, too long, a file too large).
 * failed: the channel didn't take it (it's on the ticket, marked failed, to retry), or for answers,
 *   Copilot couldn't draft again with them.
 * no_answers: none of the suggestion's questions could be matched to an answer.
 * wrong_sender: it came from another address than the agent's (`from`), such as an alias.
 * unverified: it came from the agent's address but failed sender authentication.
 * expired: the alert is over 30 days old.
 * not_allowed: the agent's role doesn't allow it (a viewer can't reply, or use Copilot).
 */
export type NotSentReason =
  | "customer_wrote"
  | "already_replied"
  | "empty"
  | "no_draft"
  | "draft_sent"
  | "unclear"
  | "not_sent"
  | "failed"
  | "no_answers"
  | "wrong_sender"
  | "unverified"
  | "expired"
  | "not_allowed";

/** How a reply that didn't go out was sent: to one of an alert's addresses, or scheduled (`scheduleReply`). */
export type NotSentVia = AgentTokenPurpose | "scheduled";

/** Mints an alert's reply addresses for one agent. Null when no email channel has a `replyAddress`, or the agent has no email. */
export type ReplyAddressesFor = (agentId: string) => Promise<ReplyAddresses | null>;

export type SupportNotification =
  /**
   * `suggestion`: with Copilot drafting on arrival (and `defer`), the alert waits until the draft
   * for this message is ready and carries it. Null when there's none, or it took too long.
   */
  | { type: "ticket.created"; ticket: Ticket; message: Message; contact: Contact; suggestion: Suggestion | null; replyAddresses: ReplyAddressesFor }
  | { type: "ticket.customer_replied"; ticket: Ticket; message: Message; contact: Contact; suggestion: Suggestion | null; replyAddresses: ReplyAddressesFor }
  | { type: "ticket.assigned"; ticket: Ticket; assigneeId: string; actorId: string }
  | { type: "message.failed"; ticket: Ticket; message: Message }
  /** With AI: many different customers raised one topic in a short window. Sent once per spike. */
  | { type: "insights.spike"; spike: Spike }
  /**
   * For `agentId` only: Copilot drafted again with the answers they emailed. `message` is the
   * customer's message the new draft answers.
   */
  | { type: "ticket.redrafted"; ticket: Ticket; message: Message; contact: Contact; suggestion: Suggestion; agentId: string; replyAddresses: ReplyAddressesFor }
  /**
   * For `agentId` only, at their address from your directory (never `from`): what was emailed to
   * one of their alert's addresses, or the reply they scheduled, didn't reach the customer.
   * `noted`: the text was saved on the ticket as their internal note. `via`: which address, or
   * "scheduled" for a scheduled reply (it held back because of `reason`, at its time). `from`: the
   * address it came from, when the email is at hand (null for answers handled later and for
   * scheduled replies). `command`: with "unclear", the "send at …" line that couldn't be read.
   */
  | {
      type: "reply.not_sent";
      ticket: Ticket;
      agentId: string;
      reason: NotSentReason;
      noted: boolean;
      via: NotSentVia;
      error: string | null;
      from: string | null;
      command?: string | null;
    }
  /**
   * For `agentId` only: their email to an alert's address scheduled a reply ("send tomorrow at 9").
   * `timeZone`: the agent's, which the time was read in.
   */
  | { type: "reply.scheduled"; ticket: Ticket; agentId: string; scheduledReply: ScheduledReply; timeZone: string }
  /**
   * The customer stayed quiet through the ticket's follow-ups, and the sequence solved it (see
   * `FollowUpSettings.solveAfterDays`). `followUps`: how many went out. The built-in alerts don't
   * email it.
   */
  | { type: "ticket.solved_by_follow_ups"; ticket: Ticket; followUps: number }
  /** An SLA target is close: `warnAt` percent of it has gone and `dueAt` is when it's missed. Sent once per target. */
  | { type: "sla.warning"; ticket: Ticket; target: SlaTarget; dueAt: Date }
  /**
   * An SLA target was missed at `dueAt` while its clock ran. `escalated`: who the ticket was
   * assigned to, and the urgency it was raised to, as your SLA settings say (null when not).
   * `ticket` is as it is after that. Sent once per target (once per next reply).
   */
  | { type: "sla.breached"; ticket: Ticket; target: SlaTarget; dueAt: Date; escalated: { assignedTo: string | null; urgency: Urgency | null } };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAiPlugin = SupportAiPlugin<any>;

export type SupportOptions<Ai extends AnyAiPlugin | undefined = AnyAiPlugin | undefined> = {
  store: SupportStore;
  storage: AttachmentStorage;
  channels: Channel[];
  directory: SupportDirectory;
  /** Emails and alerts to your team. Errors are logged, never thrown into ingestion. */
  notify?: (notification: SupportNotification) => Promise<void>;
  /**
   * The automatic first reply to new email tickets, or null for none. Only sent to senders who
   * matched a customer, so spam and spoofed mail never get one.
   */
  acknowledgement?: (context: { contact: Contact; ticket: Ticket }) => { text: string } | null;
  /** Appended to agent replies. Defaults to the agent's first name. */
  signature?: (agent: Agent) => string;
  /** The display name replies are sent as, such as "Acme Support". */
  fromName?: string;
  /**
   * Senders whose mail never becomes a ticket, such as the no-reply address your app sends team
   * alerts from. Without this, an alert sent to a mailbox that copies into the inbox opens a ticket.
   */
  ignoreFrom?: string[];
  /**
   * Who counts as your team. Your agents' emails (from `directory.listAgents`) always do; add
   * shared mailboxes or whole domains here. Mail from these addresses only counts as your team's
   * when it passes authentication.
   */
  team?: { addresses?: string[]; domains?: string[] };
  /**
   * What happens to email your team sends to the support address.
   * "loop-in" (the default): a teammate who adds the support address to an email they write to a
   * customer, or forwards a customer's email to it, hands the conversation to the inbox. The
   * customer becomes the ticket's contact, the customer's email (read from the quote) and the
   * teammate's message both appear on the ticket, and nothing is sent to the customer. On an
   * existing ticket, a teammate's email to the customer is recorded as their reply, and one to
   * the support address alone as an internal note.
   * "customer": your team's email is handled like anyone else's.
   */
  teamEmail?: "loop-in" | "customer";
  /**
   * Replies copy everyone else on the conversation's latest email, minus your own addresses
   * and your team (true, the default), or go to the customer alone (false). Agents can change
   * the copy list on each reply.
   */
  replyAll?: boolean;
  /** The channel that tickets opened from your own app (a portal, a contact form) reply on. */
  portalChannelId?: string;
  /** Days after solving during which a customer reply reopens the ticket. Later replies start a new one. */
  reopenWindowDays?: number;
  maxAttachmentBytes?: number;
  /**
   * Your team's time zone, IANA, such as "America/New_York". Default "UTC". "send at 9" and "send
   * tomorrow" are read in it, for agents without a `timeZone` in your directory, and follow-ups due
   * at night (20:00 to 9:00 there) wait until 9:00, unless you set business hours. Business hours
   * are in it too, unless they name their own.
   */
  timeZone?: string;
  /**
   * The role of an agent your directory returns without one. Default "admin": an inbox that
   * upgrades without setting roles works as before. See `roles.ts`.
   */
  defaultRole?: SupportRole;
  /**
   * Changes who may do what: the roles allowed for each permission you name, such as
   * `{ delete: ["admin", "agent"] }`. Admins keep every permission. See `DEFAULT_PERMISSIONS`.
   */
  permissions?: PermissionOverrides;
  /** Copilot: `supportAi({ model, store, … })` from `ai.ts`. Leave it out and nothing changes. */
  ai?: Ai;
  now?: () => Date;
  log?: (level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>) => void;
};

export type ReplyStatus = Extract<TicketStatus, "open" | "waiting" | "solved">;

export type TicketListItem = Ticket & {
  contact: Pick<Contact, "id" | "name" | "identities" | "customerId">;
  customer: CustomerSummary | null;
  assignee: Agent | null;
  unread: boolean;
  /** Copilot's view, when configured: null otherwise. */
  urgency: Urgency | null;
  summary: string | null;
  /** Copilot drafted a reply that nobody has used or discarded yet. */
  draftReady: boolean;
  /** When the soonest reply scheduled on it goes out, or null: someone has answered already. */
  scheduledAt: Date | null;
  /** When its next follow-up goes out, or null when none will. */
  followUpAt: Date | null;
  /** The SLA target the list shows: the running one due soonest, or a missed one. Null without one. */
  sla: SlaClockView | null;
  /** Its tags, in the order they were added. */
  tags: string[];
};

/** Where a ticket's follow-ups stand, for the ticket's screen. */
export type FollowUpView = {
  /** What happens next and when, or null when nothing will: it isn't waiting on the customer, they're off, they stopped or they all went. */
  next: FollowUpPlan | null;
  /** An agent turned follow-ups off on this ticket. */
  off: boolean;
  /** An agent chose when the next one goes. */
  changed: boolean;
  /** Why they stopped after the team's latest reply. */
  stopped: FollowUpStop | null;
  /** Follow-ups sent since the team's latest reply. */
  sent: number;
  /** A reply is scheduled on the ticket: follow-ups wait for it, then count from it. */
  held: boolean;
};

/** A scheduled reply, with who wrote it and its files, as the ticket shows it. */
export type ScheduledReplyView = ScheduledReply & {
  author: Agent | null;
  attachments: Pick<Attachment, "id" | "filename" | "contentType" | "size">[];
};

export type TimelineEntry =
  | { type: "message"; at: Date; message: Message }
  | { type: "event"; at: Date; event: TicketEvent };

export type TicketDetail = {
  ticket: Ticket;
  contact: Contact;
  customer: CustomerSummary | null;
  assignee: Agent | null;
  timeline: TimelineEntry[];
  channel: { id: string; kind: Channel["kind"]; address: string; capabilities: Channel["capabilities"] } | null;
  /** Why a reply can't be sent right now, or null when it can. */
  replyBlockedReason: "reply_window_closed" | "no_channel" | "no_recipient" | null;
  /** Who a reply goes to by default. Agents can change `cc` when they reply. */
  recipients: { to: Address | null; cc: Address[] };
  previousTickets: Pick<Ticket, "id" | "number" | "subject" | "status" | "lastMessageAt">[];
  /** From `directory.describeCustomer`, for tickets linked to a customer. */
  accountFacts: AccountFact[];
  /** Copilot, when configured: what it understood, and its latest pending suggestion. */
  insight: TicketInsight | null;
  suggestion: SuggestionView | null;
  /** Replies scheduled to go out later, soonest first. They come after everything on the timeline. */
  scheduledReplies: ScheduledReplyView[];
  /** Its follow-ups, or null when the team's settings don't send any for a ticket like this one. */
  followUp: FollowUpView | null;
  /** Its SLA targets and where each stands, or null while SLAs are off. */
  sla: SlaView | null;
  /** With business hours, when they next open, for "Send at the next opening". Null while they're open, or without them. */
  nextOpeningAt: Date | null;
  /** Its tags, in the order they were added. */
  tags: string[];
  /** Every custom field, with this ticket's value (its customer's for a customer field), or null. */
  fields: FieldView[];
  /** What each template variable stands for here, for the viewer: saved replies are filled in from it (`renderTemplate`). */
  variables: Record<string, string>;
};

export type PortalTicket = Pick<
  Ticket,
  "id" | "subject" | "status" | "createdAt" | "lastMessageAt" | "preview" | "previewKind"
> & { previewAuthor: string | null; unread: boolean };

export type PortalMessage = {
  id: string;
  kind: "inbound" | "outbound";
  author: string | null;
  text: string;
  createdAt: Date;
  attachments: Pick<Attachment, "id" | "filename" | "contentType" | "size">[];
};

const DAY = 86_400_000;
/** What a customer can attach to one message in the portal. `files.tsx` tells them before they pick. */
const PORTAL_FILES = { maxCount: 5, maxBytes: 10 * 1024 * 1024 };
/** How long an alert's reply addresses work. */
const AGENT_TOKEN_DAYS = 30;
/** How long they're kept: until then, an agent who writes to an expired one is told. */
const AGENT_TOKEN_KEEP_DAYS = 90;
/** Answers emailed to an alert: tries at drafting again with them, and how long one may take before the next. */
const ANSWER_ATTEMPTS = 3;
const ANSWER_RETRY_MS = 2 * 60_000;
/** A scheduled reply claimed this long ago whose send never finished: checked, then sent or let go. */
const SCHEDULED_STALE_MS = 10 * 60_000;
/** The same for a follow-up. */
const FOLLOW_UP_STALE_MS = 10 * 60_000;
/** Subjects out-of-office replies give themselves. */
const AUTOMATIC_SUBJECT = /^(?:automatic reply|auto[- ]?reply|out of (?:the )?office|réponse automatique|absent\b|abwesenheitsnotiz|respuesta automática|رد تلقائي)/i;
const DELIVERY_ORDER: Record<DeliveryStatus, number> = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

export class SupportError extends Error {
  constructor(
    readonly code: "not_found" | "forbidden" | "invalid" | "reply_window_closed" | "too_large",
    message: string
  ) {
    super(message);
    this.name = "SupportError";
  }
}

class Duplicate extends Error {}

export function createSupport<Ai extends AnyAiPlugin | undefined = undefined>(options: SupportOptions<Ai>) {
  const { store, storage, directory } = options;
  const now = options.now ?? (() => new Date());
  const reopenWindowMs = (options.reopenWindowDays ?? 14) * DAY;
  const maxAttachmentBytes = options.maxAttachmentBytes ?? 25 * 1024 * 1024;
  const log = options.log ?? ((level, message, data) => console[level](`[support] ${message}`, data ?? ""));
  const channels = new Map(options.channels.map((c) => [c.id, c]));
  const timeZone = options.timeZone ?? "UTC";
  if (!isTimeZone(timeZone)) throw new Error(`createSupport: "${timeZone}" isn't a time zone. Use one such as "America/New_York".`);
  const defaultRole = options.defaultRole ?? "admin";
  if (!isRole(defaultRole)) throw new Error(`createSupport: defaultRole must be "admin", "agent" or "viewer".`);
  const matrix = permissionMatrix(options.permissions);

  // ------------------------------------------------------------ roles and audit

  const roleFor = (agent: Agent) => roleOf(agent, defaultRole);

  /**
   * Adds an entry to the audit log, in `tx` when the change it records is in a transaction.
   * Never throws: an action is never undone because its record couldn't be written.
   */
  async function record(entry: AuditInput, tx: SupportStore = store) {
    try {
      await tx.insertAudit({
        at: now(),
        actor: entry.actor ?? "agent",
        agentId: entry.agentId ?? null,
        action: entry.action,
        targetType: entry.targetType ?? null,
        targetId: entry.targetId ?? null,
        ticketId: entry.ticketId ?? null,
        data: (compact(entry.data ?? {}) as Record<string, unknown>) ?? {},
        ip: entry.context?.ip?.slice(0, 100) || null,
        userAgent: entry.context?.userAgent?.slice(0, 300) || null,
      });
    } catch (error) {
      log("error", "audit: an entry couldn't be recorded (is 0014_audit applied?)", { action: entry.action, error: String(error) });
    }
  }

  /**
   * The agent behind a write, when their role allows `permission`. Anything else is refused with
   * "forbidden" and recorded: no id, someone not on the team, or a role without the permission.
   */
  async function authorize(agentId: string | null | undefined, permission: SupportPermission | null, context?: RequestContext | null, actor: AuditActor = "agent"): Promise<Agent> {
    if (!agentId) throw new SupportError("forbidden", "This needs to know which agent is asking.");
    const agent = (await directory.listAgents()).find((a) => a.id === agentId);
    if (!agent) {
      await record({ actor, agentId, action: "access.denied", targetType: "agent", targetId: agentId, data: { permission, reason: "not_on_team" }, context });
      throw new SupportError("forbidden", "Only your support team can do this.");
    }
    const role = roleFor(agent);
    // null: anyone on the team, whatever their role.
    if (permission && !can(role, permission, matrix)) {
      await record({ actor, agentId, action: "access.denied", targetType: "agent", targetId: agentId, data: { permission, role }, context });
      throw new SupportError("forbidden", forbiddenMessage(role, permission));
    }
    return agent;
  }

  /** Who the audit log says acted, from where, and anything it adds to the entry. */
  type Via = { actor: AuditActor; context?: RequestContext | null; data?: Record<string, unknown> };
  /** An agent, by email to one of an alert's addresses. */
  const BY_EMAIL: Via = { actor: "email" };

  /** Whether an agent may do something, without refusing or recording. */
  async function allowed(agentId: string, permission: SupportPermission) {
    try {
      const agent = (await directory.listAgents()).find((a) => a.id === agentId);
      return Boolean(agent && can(roleFor(agent), permission, matrix));
    } catch (error) {
      log("warn", "directory.listAgents failed", { error: String(error) });
      return false;
    }
  }

  /** The audit settings: as saved, else the defaults. A store without 0014 applied has the defaults. */
  async function auditSettings(): Promise<AuditSettings> {
    try {
      return (await store.getAuditSettings()) ?? AUDIT_DEFAULTS;
    } catch {
      return AUDIT_DEFAULTS;
    }
  }

  const channel = (id: string) => channels.get(id) ?? null;
  const ownAddresses = new Set(
    options.channels.flatMap((c) => [c.address, c.replyAddress].filter(Boolean).map((a) => a!.toLowerCase()))
  );
  const ignored = new Set((options.ignoreFrom ?? []).map((a) => a.toLowerCase()));
  const isOwnAddress = (address: string) => {
    const lower = address.toLowerCase();
    if (ownAddresses.has(lower) || ignored.has(lower)) return true;
    // support+t-token@in.acme.com is ours too.
    return [...ownAddresses].some((own) => {
      const [local, domain] = own.split("@");
      return domain && lower.endsWith(`@${domain}`) && lower.startsWith(`${local}+`);
    });
  };

  const safeNotify = async (n: SupportNotification) => {
    try {
      await options.notify?.(n);
    } catch (error) {
      log("error", "notification failed", { type: n.type, error: String(error) });
    }
  };

  const accountFacts = async (customerId: string): Promise<AccountFact[]> => {
    if (!directory.describeCustomer) return [];
    try {
      return (await directory.describeCustomer(customerId)) ?? [];
    } catch (error) {
      log("warn", "directory.describeCustomer failed", { error: String(error) });
      return [];
    }
  };

  const ai = options.ai?.attach({
    store,
    channel: (id) => {
      const ch = channel(id);
      return ch ? { kind: ch.kind, maxTextLength: ch.capabilities.maxTextLength } : null;
    },
    accountFacts,
    customerName: async (customerId) => {
      try {
        return (await directory.getCustomers([customerId]))[0]?.name ?? null;
      } catch (error) {
        log("warn", "directory.getCustomers failed", { error: String(error) });
        return null;
      }
    },
    agent: async (agentId) => {
      try {
        return (await directory.listAgents()).find((a) => a.id === agentId) ?? null;
      } catch (error) {
        log("warn", "directory.listAgents failed", { error: String(error) });
        return null;
      }
    },
    authorize: (actorId, permission, context) => authorize(actorId, permission, context),
    can: allowed,
    audit: (entry) => record(entry),
    teamName: options.fromName ?? null,
    sendUnattended: (input) =>
      sendUnattended(input).catch((error) => {
        log("error", "ai: an unattended reply couldn't be sent", { ticketId: input.ticketId, error: String(error) });
        return null;
      }),
    notify: safeNotify,
    refreshSla: (ticketId) => trackSla(ticketId),
    alert: (input) => sendKeptAlert(input),
    startConversation: (input) => openConversation(input),
    startChannel: () => {
      const ch = defaultStartChannel();
      return ch ? { id: ch.id, kind: ch.kind, identityKind: ch.identityKind, subject: ch.capabilities.subject, maxTextLength: ch.capabilities.maxTextLength } : null;
    },
    outreachContact: async (input) => {
      if (!directory.outreachContact) return null;
      try {
        return (await directory.outreachContact(input)) ?? null;
      } catch (error) {
        log("warn", "directory.outreachContact failed", { error: String(error) });
        return null;
      }
    },
    now,
    log,
  });
  /**
   * Hands a customer's message to Copilot, with the alert it owes the team. True when Copilot
   * keeps the alert until the draft is ready. Ingestion never fails because of it.
   */
  const aiMessageReceived = async (ticket: Ticket, message: Message, alert: ArrivalAlert | null) => {
    if (!ai) return false;
    try {
      return (await ai.messageReceived({ ticket, message, alert })) === true;
    } catch (error) {
      log("error", "ai: message hand-off failed", { ticketId: ticket.id, error: String(error) });
      return false;
    }
  };

  /** Tells the team a customer wrote: now, or once Copilot's draft is ready (see `messageReceived`). */
  async function customerWrote(type: ArrivalAlert, ticket: Ticket, message: Message, contact: Contact, withAi = true) {
    if (withAi && (await aiMessageReceived(ticket, message, type))) return;
    await notifyArrival(type, ticket, message, contact, null);
  }

  async function notifyArrival(type: ArrivalAlert, ticket: Ticket, message: Message, contact: Contact, suggestion: Suggestion | null) {
    await safeNotify({ type, ticket, message, contact, suggestion, replyAddresses: replyAddressesFor(ticket, message.id, suggestion) });
  }

  /** An alert Copilot kept for its draft: the ticket as it is now, unless it went to spam. */
  async function sendKeptAlert(input: { type: ArrivalAlert; ticketId: string; messageId: string; suggestion: Suggestion | null }) {
    try {
      const ticket = await store.getTicket(input.ticketId);
      const message = ticket ? await store.getMessage(input.messageId) : null;
      const contact = ticket ? await store.getContact(ticket.contactId) : null;
      if (!ticket || !message || !contact || message.ticketId !== ticket.id || ticket.status === "spam") return;
      await notifyArrival(input.type, ticket, message, contact, input.suggestion);
    } catch (error) {
      log("error", "a kept alert couldn't be sent", { ticketId: input.ticketId, error: String(error) });
    }
  }

  const agentsById = async () => new Map((await directory.listAgents()).map((a) => [a.id, a]));

  const teamAddresses = new Set((options.team?.addresses ?? []).map((a) => a.trim().toLowerCase()));
  const teamDomains = (options.team?.domains ?? []).map((d) => d.trim().toLowerCase().replace(/^@/, ""));
  /** Tells your team's addresses apart from customers', and which agent an address belongs to. */
  async function teamDirectory() {
    const agents = await directory.listAgents().catch((error) => {
      log("warn", "directory.listAgents failed", { error: String(error) });
      return [] as Agent[];
    });
    const byEmail = new Map(agents.filter((a) => a.email).map((a) => [a.email!.trim().toLowerCase(), a]));
    return {
      agentFor: (address: string) => byEmail.get(address.trim().toLowerCase()) ?? null,
      isTeam(address: string) {
        const lower = address.trim().toLowerCase();
        return byEmail.has(lower) || teamAddresses.has(lower) || teamDomains.some((d) => lower.endsWith(`@${d}`));
      },
    };
  }
  type Team = Awaited<ReturnType<typeof teamDirectory>>;

  // ---------------------------------------------------------------- inbound

  /**
   * Finds or creates the person behind an identity. Only `trusted` messages (the sender is
   * authenticated) may link them to an account: a contact form or a spoofed From must never file
   * a ticket under a real customer.
   */
  async function resolveContact(identity: Identity, name: string | null | undefined, trusted: boolean): Promise<Contact> {
    const existing = await store.findContactByIdentity(identity);
    if (!trusted) {
      return existing ?? store.createContact({ name: name?.trim() || null, customerId: null, userId: null, locale: null, identities: [identity] });
    }
    // People without an account keep the customer an agent linked them to. Account holders are
    // looked up again, so someone who moved to another customer is filed under the new one.
    if (existing?.customerId && !existing.userId) return existing;
    const known = await directory.identify(identity).catch((error) => {
      log("warn", "directory.identify failed", { error: String(error) });
      return null;
    });
    if (existing) {
      if (known && (known.customerId !== existing.customerId || known.userId !== existing.userId)) {
        await store.updateContact(existing.id, {
          customerId: known.customerId ?? existing.customerId,
          userId: known.userId ?? existing.userId,
          name: existing.name ?? known.name ?? name ?? null,
          locale: existing.locale ?? known.locale ?? null,
        });
        if (known.customerId) await store.linkContactTickets(existing.id, known.customerId);
        return (await store.getContact(existing.id))!;
      }
      return existing;
    }
    return store.createContact({
      name: known?.name ?? name?.trim() ?? null,
      customerId: known?.customerId ?? null,
      userId: known?.userId ?? null,
      locale: known?.locale ?? null,
      identities: [identity],
    });
  }

  /**
   * A ticket may only receive a message from its own contact, a colleague at the same customer,
   * someone already on the conversation (copied on one of its emails), or your team (`contact`
   * null).
   */
  async function belongsTo(ticket: Ticket | null, contact: Contact | null, address: string): Promise<Ticket | null> {
    if (!ticket) return null;
    if (!contact) return ticket;
    if (ticket.contactId === contact.id || (ticket.customerId !== null && ticket.customerId === contact.customerId)) return ticket;
    const lower = address.toLowerCase();
    const messages = await store.listMessages(ticket.id, { includeNotes: false });
    const onThread = messages.some((m) => [m.from, ...m.to, ...m.cc].some((a) => a?.address.toLowerCase() === lower));
    return onThread ? ticket : null;
  }

  async function findThread(ch: Channel, msg: InboundMessage, contact: Contact | null, trusted: boolean): Promise<Ticket | null> {
    const sender = msg.from.address;
    for (const address of [...msg.to, ...(msg.cc ?? [])]) {
      const token = tokenFromAddress(address.address);
      if (token) {
        const ticket = await belongsTo(await store.findTicketByToken(token), contact, sender);
        if (ticket) return ticket;
      }
    }
    // Message-IDs aren't secret: an unauthenticated sender only threads with the token.
    if (!trusted) return null;
    const ids = [...(msg.references ?? []), msg.inReplyTo].filter((id): id is string => Boolean(id));
    if (ids.length) {
      const ticket = await belongsTo(await store.findTicketByRfcMessageIds(ids), contact, sender);
      if (ticket) return ticket;
    }
    if (msg.providerThreadId) {
      const ticket = await belongsTo(await store.findTicketByProviderThread(ch.id, msg.providerThreadId), contact, sender);
      if (ticket) return ticket;
    }
    if (contact && ch.capabilities.conversation === "contact") return store.findLatestTicket(ch.id, contact.id);
    return null;
  }

  async function ingest(channelId: string, event: ChannelEvent) {
    const ch = channel(channelId);
    if (!ch) throw new Error(`Unknown channel ${channelId}`);
    if (event.type === "status") return applyStatus(ch, event);
    const msg = event.message;
    return msg.direction === "outbound" ? ingestOwnMessage(ch, msg) : ingestMessage(ch, msg);
  }

  async function applyStatus(ch: Channel, event: Extract<ChannelEvent, { type: "status" }>) {
    const message = await store.findMessageByProviderId(ch.id, event.providerMessageId);
    if (!message) return { result: "ignored" as const };
    // Learning our Message-ID late still lets customers' replies thread on In-Reply-To.
    if (event.rfcMessageId && !message.rfcMessageId) {
      await store.updateMessage(message.id, { rfcMessageId: event.rfcMessageId });
    }
    const current = message.deliveryStatus ?? "queued";
    if (event.status !== "failed" && DELIVERY_ORDER[event.status] <= DELIVERY_ORDER[current]) {
      return { result: "ignored" as const };
    }
    await store.updateMessage(message.id, { deliveryStatus: event.status, deliveryError: event.error ?? null });
    if (event.status === "failed" && current !== "failed") {
      const ticket = await store.getTicket(message.ticketId);
      if (ticket) await safeNotify({ type: "message.failed", ticket, message: { ...message, deliveryStatus: "failed", deliveryError: event.error ?? null } });
    }
    return { result: "updated" as const };
  }

  /** Mail your team sent from the mailbox itself (Outlook, Gmail): recorded as a reply. */
  async function ingestOwnMessage(ch: Channel, msg: InboundMessage) {
    if (await store.findMessageByProviderId(ch.id, msg.providerMessageId)) return { result: "duplicate" as const };
    const ids = [...(msg.references ?? []), msg.inReplyTo].filter((id): id is string => Boolean(id));
    const ticket =
      (ids.length ? await store.findTicketByRfcMessageIds(ids) : null) ??
      (msg.providerThreadId ? await store.findTicketByProviderThread(ch.id, msg.providerThreadId) : null);
    if (!ticket) return { result: "ignored" as const };
    const author = (await teamDirectory()).agentFor(msg.from.address);
    return recordSentElsewhere(ch, ticket, msg, author?.id ?? null);
  }

  /** An email your team sent the customer outside the inbox (their mailbox, Outlook): recorded, never resent. */
  async function recordSentElsewhere(ch: Channel, ticket: Ticket, msg: InboundMessage, authorId: string | null) {
    // A reply sent from here can show up in the mailbox's Sent folder before its send finished
    // recording; the shared Message-ID tells us it's the same message.
    if (msg.rfcMessageId) {
      const existing = await store.listMessages(ticket.id, { includeNotes: false });
      if (existing.some((m) => m.kind === "outbound" && m.rfcMessageId === msg.rfcMessageId)) {
        return { result: "duplicate" as const };
      }
    }
    const text = msg.text?.trim() ? msg.text : msg.html ? htmlToText(msg.html) : "";
    const at = msg.receivedAt;
    const inserted = await store.insertMessage({
      ...emailFields(ch, msg),
      ticketId: ticket.id,
      kind: "outbound",
      authorId,
      text: withoutSignature(visibleReply(text), signatureFromHtml(msg.html)),
      fullText: text,
      deliveryStatus: "sent",
      source: "agent",
    });
    if (!inserted) return { result: "duplicate" as const };
    await saveInboundAttachments(ticket.id, inserted.id, msg);
    await store.updateTicket(ticket.id, {
      waitingSince: null,
      lastOutboundAt: at,
      lastMessageAt: at > ticket.lastMessageAt ? at : ticket.lastMessageAt,
      preview: snippet(inserted.text),
      previewKind: "outbound",
      previewAuthorId: authorId,
      ...(ticket.status === "open" ? { status: "waiting" as const } : {}),
    });
    await trackSla(ticket.id);
    return { result: "recorded" as const, ticketId: ticket.id };
  }

  /** The columns every message copied from an email shares. */
  function emailFields(ch: Channel, msg: InboundMessage) {
    return {
      channelId: ch.id,
      from: msg.from,
      to: msg.to,
      cc: msg.cc ?? [],
      subject: msg.subject ?? null,
      html: msg.html ?? null,
      rfcMessageId: msg.rfcMessageId ?? null,
      inReplyTo: msg.inReplyTo ?? null,
      references: msg.references ?? [],
      providerMessageId: msg.providerMessageId,
      deliveryStatus: null,
      deliveryError: null,
      auto: false,
      source: "channel" as Message["source"],
      createdAt: msg.receivedAt,
    };
  }

  /**
   * Email from your team (see `teamEmail`). Returns null when it isn't a hand-off, so it's
   * handled like anyone else's: a teammate asking support something themselves.
   */
  async function ingestTeamMessage(ch: Channel, msg: InboundMessage, team: Team) {
    const author = team.agentFor(msg.from.address);
    const authorId = author?.id ?? null;
    const isCustomer = (address: string) => !isOwnAddress(address) && !team.isTeam(address);
    const customers = dedupeAddresses([...msg.to, ...(msg.cc ?? [])].filter((a) => isCustomer(a.address)));

    const existing = await findThread(ch, msg, null, true);
    if (existing) {
      if (customers.length) return recordSentElsewhere(ch, existing, msg, authorId);
      // Written to the support address alone: for the team, not the customer.
      const fullText = (msg.text?.trim() ? msg.text : msg.html ? htmlToText(msg.html) : "").trim();
      const note = await store.insertMessage({
        ...emailFields(ch, msg),
        ticketId: existing.id,
        kind: "note",
        authorId,
        text: withoutSignature(visibleReply(fullText), signatureFromHtml(msg.html)),
        fullText,
        source: "agent",
      });
      if (!note) return { result: "duplicate" as const };
      await saveInboundAttachments(existing.id, note.id, msg);
      return { result: "appended" as const, ticketId: existing.id };
    }

    const quote = quotedMessage(msg.text, msg.html);
    const quoted = quote && isCustomer(quote.from.address) ? quote : null;
    // Written to the customer: they're the contact (the one quoted, if they're on it). Written
    // to the support address alone: a forward, and the forwarded email's sender is the contact.
    const requester = customers.length
      ? customers.find((c) => c.address.toLowerCase() === quoted?.from.address) ?? customers[0]!
      : quoted?.from ?? null;
    if (!requester) return null;
    const forwarded = !customers.length;

    // Your teammate vouches for the address, so it may link to the customer's account.
    const contact = await resolveContact(
      normalizeIdentity(ch.identityKind, requester.address),
      requester.name ?? (quoted?.from.address === requester.address.toLowerCase() ? quoted.from.name : null),
      true
    );
    const at = msg.receivedAt;
    const own = withoutSignature(quote ? quote.before : visibleReply(msg.text ?? htmlToText(msg.html ?? "")), signatureFromHtml(msg.html));
    const fullText = (msg.text?.trim() ? msg.text : msg.html ? htmlToText(msg.html) : "").trim();
    // The quoted email's own date when it's believable; otherwise just before the teammate's.
    const quotedAt =
      quoted?.sentAt && quoted.sentAt < at && at.getTime() - quoted.sentAt.getTime() < 365 * DAY ? quoted.sentAt : new Date(at.getTime() - 1);

    let outcome: { ticket: Ticket; customerMessage: Message | null; teamMessage: Message | null };
    try {
      outcome = await store.transaction(async (tx) => {
        let ticket = await tx.createTicket({
          channelId: ch.id,
          subject: baseSubject(msg.subject) || null,
          status: quoted ? "open" : "waiting",
          contactId: contact.id,
          customerId: contact.customerId,
          assigneeId: null,
          replyToken: randomToken(),
          providerThreadId: msg.providerThreadId ?? null,
          createdAt: quoted ? quotedAt : at,
        });
        await tx.insertEvent({ ticketId: ticket.id, type: "created", actorId: null, data: {}, createdAt: quoted ? quotedAt : at });
        // The teammate's message carries the email's provider id, so a redelivery is a duplicate.
        // A forward with nothing written above it has none; the customer's message carries it then.
        let teamMessage: Message | null = null;
        if (!forwarded) {
          teamMessage = await tx.insertMessage({
            ...emailFields(ch, msg),
            ticketId: ticket.id,
            kind: "outbound",
            authorId,
            text: own || visibleReply(fullText),
            fullText,
            deliveryStatus: "sent",
            source: "agent",
          });
          if (!teamMessage) throw new Duplicate();
        } else if (own) {
          teamMessage = await tx.insertMessage({
            ...emailFields(ch, msg),
            ticketId: ticket.id,
            kind: "note",
            authorId,
            text: own,
            fullText,
            source: "agent",
          });
          if (!teamMessage) throw new Duplicate();
        }
        let customerMessage: Message | null = null;
        if (quoted) {
          customerMessage = await tx.insertMessage({
            ...emailFields(ch, msg),
            ticketId: ticket.id,
            kind: "inbound",
            authorId: null,
            from: { address: quoted.from.address, name: quoted.from.name ?? contact.name },
            to: [],
            cc: [],
            text: quoted.text,
            fullText: quoted.text,
            html: null,
            rfcMessageId: null,
            inReplyTo: null,
            references: [],
            providerMessageId: teamMessage ? `${msg.providerMessageId}#quoted` : msg.providerMessageId,
            createdAt: quotedAt,
          });
          if (!customerMessage) throw new Duplicate();
        }
        if (forwarded) {
          await tx.insertEvent({
            ticketId: ticket.id,
            type: "forwarded",
            actorId: authorId,
            data: { from: { address: msg.from.address, name: msg.from.name ?? null } },
            createdAt: at,
          });
        }
        const latestPublic = !forwarded ? teamMessage : customerMessage;
        ticket = await tx.updateTicket(ticket.id, {
          waitingSince: quoted ? quotedAt : null,
          lastInboundAt: quoted ? quotedAt : null,
          lastOutboundAt: forwarded ? null : at,
          lastMessageAt: at,
          preview: latestPublic ? snippet(latestPublic.text) : null,
          previewKind: latestPublic?.kind === "outbound" ? "outbound" : "inbound",
          previewAuthorId: latestPublic?.kind === "outbound" ? authorId : null,
        });
        return { ticket, customerMessage, teamMessage };
      });
    } catch (error) {
      if (error instanceof Duplicate) return { result: "duplicate" as const };
      throw error;
    }

    // Forwarded files came from the customer; files on a reply are the teammate's.
    const holder = forwarded ? outcome.customerMessage ?? outcome.teamMessage : outcome.teamMessage;
    if (holder) await saveInboundAttachments(outcome.ticket.id, holder.id, msg);
    await trackSla(outcome.ticket.id);
    // A hand-off is new work for the team. An email the teammate started is waiting on the customer.
    if (outcome.customerMessage) {
      // A forwarded email still waits for its answer; one the teammate wrote to the customer doesn't.
      await customerWrote("ticket.created", outcome.ticket, { ...outcome.customerMessage, attachments: [] }, contact, forwarded);
    }
    return { result: "created" as const, ticketId: outcome.ticket.id };
  }

  async function ingestMessage(ch: Channel, msg: InboundMessage) {
    if (ch.kind === "email" && isOwnAddress(msg.from.address)) return { result: "ignored" as const, reason: "own_address" };
    if (await store.findMessageByProviderId(ch.id, msg.providerMessageId)) return { result: "duplicate" as const };

    const automated = ch.kind === "email" ? automatedReason(msg.headers, msg.from.address) : null;
    const trusted = msg.source !== "api" && !(ch.kind === "email" && senderFailedAuthentication(msg.headers));
    // An agent answering an alert from their mailbox: never a ticket of its own.
    const token = ch.kind === "email" ? agentTokenIn(msg) : null;
    if (token) return ingestAgentEmail(msg, token, { automated, trusted });
    if (ch.kind === "email" && trusted && !automated && (options.teamEmail ?? "loop-in") === "loop-in") {
      const team = await teamDirectory();
      if (team.isTeam(msg.from.address)) {
        const handled = await ingestTeamMessage(ch, msg, team);
        if (handled) return handled;
      }
    }
    const identity = normalizeIdentity(ch.identityKind, msg.from.address);
    const contact = await resolveContact(identity, msg.from.name, trusted);
    // A block never applies to a verified account holder: it may have come from a spoofed message.
    if (contact.blockedAt && !(trusted && contact.userId)) return { result: "ignored" as const, reason: "blocked" };

    const fullText = (msg.text?.trim() ? msg.text : msg.html ? htmlToText(msg.html) : "").trim();
    const text = ch.kind === "email" ? withoutSignature(visibleReply(fullText), signatureFromHtml(msg.html)) : fullText;
    const at = msg.receivedAt;
    const found = await findThread(ch, msg, contact, trusted);

    let outcome: { ticket: Ticket; message: Message; created: boolean; reopened: boolean };
    try {
      outcome = await store.transaction(async (tx) => {
        let ticket = found;
        let created = false;
        let reopened = false;
        let followUpOf: Ticket | null = null;

        if (ticket?.status === "solved" && !automated) {
          if (ticket.solvedAt && at.getTime() - ticket.solvedAt.getTime() <= reopenWindowMs) reopened = true;
          else {
            followUpOf = ticket;
            ticket = null;
          }
        }

        if (!ticket) {
          ticket = await tx.createTicket({
            channelId: ch.id,
            subject: ch.capabilities.subject ? baseSubject(msg.subject) || null : null,
            status: "open",
            contactId: contact.id,
            customerId: trusted ? contact.customerId : null,
            assigneeId: followUpOf?.assigneeId ?? null,
            replyToken: randomToken(),
            providerThreadId: msg.providerThreadId ?? null,
            createdAt: at,
          });
          created = true;
          await tx.insertEvent({ ticketId: ticket.id, type: "created", actorId: null, data: {}, createdAt: at });
          if (followUpOf) {
            await tx.insertEvent({
              ticketId: ticket.id,
              type: "follow_up",
              actorId: null,
              data: { ticketId: followUpOf.id, number: followUpOf.number },
              createdAt: at,
            });
          }
        }

        const message = await tx.insertMessage({
          ticketId: ticket.id,
          kind: "inbound",
          channelId: ch.id,
          authorId: null,
          from: msg.from,
          to: msg.to,
          cc: msg.cc ?? [],
          subject: msg.subject ?? null,
          text,
          fullText,
          html: msg.html ?? null,
          rfcMessageId: msg.rfcMessageId ?? null,
          inReplyTo: msg.inReplyTo ?? null,
          references: msg.references ?? [],
          providerMessageId: msg.providerMessageId,
          deliveryStatus: null,
          deliveryError: null,
          auto: Boolean(automated),
          source: msg.source ?? "channel",
          createdAt: at,
        });
        if (!message) throw new Duplicate();

        if (!automated) {
          ticket = await tx.updateTicket(ticket.id, {
            status: ticket.status === "spam" ? "spam" : "open",
            waitingSince: ticket.waitingSince ?? at,
            lastInboundAt: at,
            lastMessageAt: at > ticket.lastMessageAt ? at : ticket.lastMessageAt,
            solvedAt: null,
            preview: snippet(text),
            previewKind: "inbound",
            previewAuthorId: null,
            providerThreadId: ticket.providerThreadId ?? msg.providerThreadId ?? null,
            // The sender may have been matched to a customer since the ticket was opened.
            customerId: ticket.customerId ?? (trusted ? contact.customerId : null),
          });
          if (reopened) {
            await tx.insertEvent({ ticketId: ticket.id, type: "reopened", actorId: null, data: {}, createdAt: at });
          }
        }
        return { ticket, message, created, reopened };
      });
    } catch (error) {
      if (error instanceof Duplicate) return { result: "duplicate" as const };
      throw error;
    }

    const attachments = await saveInboundAttachments(outcome.ticket.id, outcome.message.id, msg);
    const message = { ...outcome.message, attachments };
    if (!automated) await trackSla(outcome.ticket.id);

    if (!automated && outcome.ticket.status !== "spam") {
      await customerWrote(outcome.created ? "ticket.created" : "ticket.customer_replied", outcome.ticket, message, contact);
      if (outcome.created && ch.kind === "email" && trusted) await sendAcknowledgement(ch, outcome.ticket, contact, message);
    }
    return { result: outcome.created ? ("created" as const) : ("appended" as const), ticketId: outcome.ticket.id };
  }

  async function saveInboundAttachments(ticketId: string, messageId: string, msg: InboundMessage) {
    const saved: Attachment[] = [];
    for (const file of msg.attachments ?? []) {
      if (file.size !== null && file.size > maxAttachmentBytes) {
        log("warn", "attachment skipped: too large", { messageId, size: file.size });
        continue;
      }
      try {
        const bytes = await file.read();
        if (bytes.byteLength > maxAttachmentBytes) continue;
        const key = `${ticketId}/${crypto.randomUUID()}/${safeFilename(file.filename)}`;
        await storage.put(key, bytes, file.contentType);
        saved.push(
          await store.insertAttachment({
            ticketId,
            messageId,
            filename: file.filename,
            contentType: file.contentType,
            size: bytes.byteLength,
            storageKey: key,
            contentId: file.contentId ?? null,
            inline: file.inline ?? false,
          })
        );
      } catch (error) {
        // The message is already saved; a lost attachment shouldn't make the provider redeliver it.
        log("error", "attachment download failed", { messageId, filename: file.filename, error: String(error) });
      }
    }
    return saved;
  }

  async function sendAcknowledgement(ch: Channel, ticket: Ticket, contact: Contact, message: Message) {
    if (!contact.customerId || !options.acknowledgement || !message.from) return;
    const ack = options.acknowledgement({ contact, ticket });
    if (!ack) return;
    try {
      await sendOutbound(ch, ticket, {
        text: ack.text,
        to: [message.from],
        auto: true,
        authorId: null,
        attachments: [],
        replyTo: message,
        headers: { "Auto-Submitted": "auto-replied", "X-Auto-Response-Suppress": "All" },
      });
    } catch (error) {
      log("warn", "acknowledgement failed", { ticketId: ticket.id, error: String(error) });
    }
  }

  // --------------------------------------------------- reply from the alert

  /** Where agents' replies to alerts arrive: the ticket's own email channel, else the first with a `replyAddress`. */
  function replyChannel(ticket: Ticket) {
    const own = channel(ticket.channelId);
    if (own?.kind === "email" && own.replyAddress) return own;
    return options.channels.find((c) => c.kind === "email" && c.replyAddress) ?? null;
  }

  /** An alert's `replyAddresses`: made for each agent the first time they're asked for. */
  function replyAddressesFor(ticket: Ticket, messageId: string, suggestion: Suggestion | null): ReplyAddressesFor {
    const made = new Map<string, Promise<ReplyAddresses | null>>();
    let agents: Promise<Agent[]> | null = null;
    return (agentId) => {
      let addresses = made.get(agentId);
      if (!addresses) {
        agents ??= directory.listAgents();
        addresses = mintReplyAddresses(ticket, messageId, suggestion, agentId, agents).catch((error) => {
          log("error", "reply addresses couldn't be made", { ticketId: ticket.id, error: String(error) });
          return null;
        });
        made.set(agentId, addresses);
      }
      return addresses;
    };
  }

  async function mintReplyAddresses(
    ticket: Ticket,
    messageId: string,
    suggestion: Suggestion | null,
    agentId: string,
    agents: Promise<Agent[]>
  ): Promise<ReplyAddresses | null> {
    const ch = replyChannel(ticket);
    const agent = (await agents).find((a) => a.id === agentId && a.email);
    // A role that can't reply (a viewer) gets the alert to read, with nothing to answer from.
    if (!ch?.replyAddress || !agent || !can(roleFor(agent), "reply", matrix)) return null;
    const current = suggestion?.ticketId === ticket.id && suggestion.status === "pending" ? suggestion : null;
    // A reply Autopilot is sending, or has sent, can't go out a second time.
    const draft = current?.kind === "draft" && current.text?.trim() && current.autopilot !== "sending" && current.autopilot !== "sent" ? current : null;
    const purposes: AgentTokenPurpose[] = ["reply"];
    if (draft) purposes.push("draft");
    if (current?.questions.length && can(roleFor(agent), "copilot", matrix)) purposes.push("answer");
    const at = now();
    const rows = purposes.map((purpose) => ({
      token: agentToken(),
      ticketId: ticket.id,
      agentId,
      purpose,
      messageId,
      // "send" on a plain reply sends the draft the alert showed.
      suggestionId: purpose === "reply" ? (draft?.id ?? null) : current!.id,
      createdAt: at,
    }));
    const addresses = rows.map((row) => addressWithAgentToken(ch.replyAddress!, row.token));
    if (addresses.some((address) => !address)) {
      log("warn", "the replyAddress is too long to carry a reply token", { channelId: ch.id });
      return null;
    }
    await store.insertAgentTokens(rows);
    const of = (purpose: AgentTokenPurpose) => addresses[purposes.indexOf(purpose)] ?? null;
    return { reply: of("reply")!, draft: of("draft"), answer: of("answer") };
  }

  /** The token of the alert address an email was sent to, if any. */
  function agentTokenIn(msg: InboundMessage) {
    for (const to of [...msg.to, ...(msg.cc ?? [])]) {
      const token = isOwnAddress(to.address) ? agentTokenFromAddress(to.address) : null;
      if (token) return token;
    }
    return null;
  }

  /**
   * An agent's email to an alert's address. It goes on only when every check passes: it comes from
   * the address's own agent (their email in the directory, and they're still an agent), passes
   * authentication, isn't automated (an out-of-office must never reach a customer), and the alert
   * is under 30 days old. When the sender, authentication or age is wrong, nothing is kept and that
   * agent is told why, at their own address: never the sender, who may have forged it. Automated
   * mail, and mail to an address that doesn't exist, is dropped without a word.
   */
  async function ingestAgentEmail(msg: InboundMessage, token: string, checks: { automated: string | null; trusted: boolean }) {
    const dropped = (reason: string, ticketId?: string) => {
      log("warn", "an email to an alert's address was dropped", { reason, ...(ticketId ? { ticketId } : {}) });
      return { result: "ignored" as const, reason: "agent_email" };
    };
    if (checks.automated) return dropped(`automated (${checks.automated})`);
    // An out-of-office that forgot its headers still names itself in the subject.
    if (AUTOMATIC_SUBJECT.test(msg.subject?.trim() ?? "")) return dropped("automatic reply");
    const row = await store.getAgentToken(token);
    if (!row) return dropped("unknown address");
    const agent = (await directory.listAgents()).find((a) => a.id === row.agentId);
    // Nobody to tell: they're no longer an agent.
    if (!agent?.email) return dropped("no longer an agent", row.ticketId);
    const problem: NotSentReason | null =
      agent.email.trim().toLowerCase() !== msg.from.address.trim().toLowerCase()
        ? "wrong_sender"
        : !checks.trusted
          ? "unverified"
          : now().getTime() - row.createdAt.getTime() > AGENT_TOKEN_DAYS * DAY
            ? "expired"
            : null;
    if (!(await store.claimAgentToken(token, msg.providerMessageId))) return { result: "duplicate" as const };
    try {
      if (!problem) return await handleAgentEmail(msg, row, agent);
      log("warn", "an email to an alert's address was dropped", { reason: problem, ticketId: row.ticketId });
      const ticket = await store.getTicket(row.ticketId);
      if (!ticket) return { result: "ignored" as const, reason: "agent_email" };
      return await notSent(ticket, row, problem, null, { from: msg.from.address });
    } catch (error) {
      // Handled again when the provider redelivers it.
      await store.releaseAgentToken(token, msg.providerMessageId).catch(() => {});
      throw error;
    }
  }

  async function handleAgentEmail(msg: InboundMessage, row: AgentToken, agent: Agent) {
    const ticket = await store.getTicket(row.ticketId);
    if (!ticket) return { result: "ignored" as const, reason: "agent_email" };
    const from = msg.from.address;
    const held = (reason: NotSentReason, note: { text: string; attachmentIds?: string[] } | null, error: string | null = null, command: string | null = null) =>
      notSent(ticket, row, reason, note, { error, from, command });
    const full = (msg.text?.trim() ? msg.text : msg.html ? htmlToText(msg.html) : "").trim();
    // A reply quotes the alert: only what's above the quote is the agent's, and never the quote
    // itself. The links' emails end with a "-- " line: only what's above it is.
    const above = row.purpose === "reply" ? null : aboveSignatureLine(full);
    const written = withoutSignature(above ?? visibleReply(full, { strict: true }), signatureFromHtml(msg.html)).trim();
    // Their role is checked now, not when the alert went: it may have changed since.
    const role = roleFor(agent);
    if (row.purpose === "answer") {
      if (!can(role, "copilot", matrix)) return held("not_allowed", written ? { text: written } : null);
      return answerFromEmail(ticket, row, written, from);
    }
    // A role that can't reply (a viewer): nothing goes to the customer, now or later. What they wrote is kept as their note.
    if (!can(role, "reply", matrix)) {
      if (!written || isSendCommand(written)) return held("not_allowed", null);
      return held("not_allowed", { text: written, attachmentIds: await keepAgentFiles(ticket.id, row.agentId, msg).catch(() => []) });
    }

    const lines = written.split("\n").map((line) => line.trim()).filter(Boolean);
    // "send tomorrow at 9" on the first line: the rest goes out then, or the suggested reply when there's no rest.
    const zone = agentTimeZone(agent);
    const schedule = lines.length ? parseSendLater(lines[0]!, { now: now(), timeZone: zone }) : null;
    if (schedule && "unclear" in schedule) return held("unclear", { text: written }, null, lines[0]!);
    if (schedule) return scheduleFromEmail(msg, ticket, row, { sendAt: schedule.sendAt, timeZone: zone, rest: written.slice(written.indexOf(lines[0]!) + lines[0]!.length).trim() });
    const command = lines.length === 1 && isSendCommand(lines[0]!);
    // "Send" and then more: their signature, or a reply that starts with the word. Neither is sent.
    if (row.purpose === "reply" && !command && lines.length > 1 && isSendCommand(lines[0]!)) return held("unclear", { text: written });
    let text = written;
    let suggestionId = row.purpose === "draft" ? row.suggestionId : null;
    if (command) {
      const shown = row.suggestionId && ai ? await ai.suggestion(row.suggestionId) : null;
      if (!shown || shown.ticketId !== ticket.id || shown.status !== "pending" || shown.kind !== "draft" || !shown.text?.trim()) {
        return held("no_draft", null);
      }
      text = shown.text;
      suggestionId = shown.id;
    }
    if (!text) return held("empty", null);

    // The draft is on the ticket already: only words the agent wrote are kept as a note.
    const own = command ? null : text;
    const messages = await store.listMessages(ticket.id, { includeNotes: false });
    // The provider delivered this email again, after a newer one from the agent: it went out already.
    if (own !== null && sentAlready(messages, row, own, agentFiles(msg))) {
      log("info", "an email reply was sent already", { ticketId: ticket.id });
      return { result: "duplicate" as const };
    }
    const keptAsNote = async (reason: NotSentReason) =>
      held(reason, own === null ? null : { text: own, attachmentIds: await keepAgentFiles(ticket.id, row.agentId, msg).catch(() => []) });
    const later = laterActivity(messages, row);
    if (later) return keptAsNote(later);
    // "Edit and send" after that suggested reply went out (by "send", or an earlier edit): a second copy of it.
    if (row.purpose === "draft" && row.suggestionId && ai) {
      const shown = await ai.suggestion(row.suggestionId);
      if (shown?.status === "used" || shown?.status === "edited") return keptAsNote("draft_sent");
    }
    let attachmentIds: string[] = [];
    try {
      if (own !== null) attachmentIds = await keepAgentFiles(ticket.id, row.agentId, msg);
      const sent = await sendReply({ ticketId: ticket.id, agentId: row.agentId, text, attachmentIds, suggestionId }, BY_EMAIL);
      if (sent.message.deliveryStatus === "failed") return held("failed", null, sent.message.deliveryError);
      return { result: "replied" as const, ticketId: ticket.id };
    } catch (error) {
      if (!(error instanceof SupportError)) throw error;
      return held("not_sent", own === null ? null : { text: own, attachmentIds }, error.message);
    }
  }

  /**
   * An email to an alert's address that starts with "send at …": the rest of it (or with nothing
   * else, the suggested reply the alert showed) is scheduled, after the same checks as sending it
   * now, and the agent is told when it goes. It replaces a reply they had scheduled on the ticket.
   */
  async function scheduleFromEmail(msg: InboundMessage, ticket: Ticket, row: AgentToken, when: { sendAt: Date; timeZone: string; rest: string }) {
    const from = msg.from.address;
    const own = when.rest || null;
    let text = own ?? "";
    let suggestionId = row.purpose === "draft" ? row.suggestionId : null;
    if (!own) {
      if (row.purpose === "draft") return notSent(ticket, row, "empty", null, { from });
      const shown = row.suggestionId && ai ? await ai.suggestion(row.suggestionId) : null;
      if (!shown || shown.ticketId !== ticket.id || shown.status !== "pending" || shown.kind !== "draft" || !shown.text?.trim()) {
        return notSent(ticket, row, "no_draft", null, { from });
      }
      text = shown.text;
      suggestionId = shown.id;
    }
    const keptAsNote = async (reason: NotSentReason, error: string | null = null, attachmentIds?: string[]) =>
      notSent(ticket, row, reason, own === null ? null : { text: own, attachmentIds: attachmentIds ?? (await keepAgentFiles(ticket.id, row.agentId, msg).catch(() => [])) }, { error, from });
    const later = laterActivity(await store.listMessages(ticket.id, { includeNotes: false }), row);
    if (later) return keptAsNote(later);
    if (row.purpose === "draft" && row.suggestionId && ai) {
      const shown = await ai.suggestion(row.suggestionId);
      if (shown?.status === "used" || shown?.status === "edited") return keptAsNote("draft_sent");
    }
    let attachmentIds: string[] = [];
    try {
      if (own !== null) attachmentIds = await keepAgentFiles(ticket.id, row.agentId, msg);
      const scheduled = await schedule({ ticketId: ticket.id, agentId: row.agentId, text, attachmentIds, suggestionId, sendAt: when.sendAt, replace: true }, BY_EMAIL);
      await safeNotify({ type: "reply.scheduled", ticket, agentId: row.agentId, scheduledReply: scheduled, timeZone: when.timeZone });
      return { result: "scheduled" as const, ticketId: ticket.id, sendAt: scheduled.sendAt };
    } catch (error) {
      if (!(error instanceof SupportError)) throw error;
      return keptAsNote("not_sent", error.message, attachmentIds);
    }
  }

  /** The replies the agent's email would follow: what was written on the ticket after the alert's message. */
  function afterAlert(messages: Message[], row: AgentToken) {
    const about = messages.find((m) => m.id === row.messageId);
    if (!about) return null;
    // Automatic mail doesn't count: an acknowledgement, an out-of-office. A message from the same
    // moment counts as later: when in doubt, nothing is sent.
    return messages.filter((m) => m.id !== about.id && m.kind !== "note" && !m.auto && m.createdAt.getTime() >= about.createdAt.getTime());
  }

  /**
   * Whether the customer wrote again, or someone else replied (another agent, Autopilot), after
   * the message an alert was about. The agent's own replies don't count: a second one adds to the first.
   */
  function laterActivity(messages: Message[], row: AgentToken): NotSentReason | null {
    const later = afterAlert(messages, row);
    if (!later) return "not_sent";
    if (later.some((m) => m.kind === "inbound")) return "customer_wrote";
    return later.some((m) => m.authorId !== row.agentId) ? "already_replied" : null;
  }

  /**
   * Whether the agent already sent this very reply, the same words and files, after the alert's
   * message. One that failed doesn't count: sending it again is how they retry.
   */
  function sentAlready(messages: Message[], row: AgentToken, text: string, files: InboundAttachment[]) {
    const words = (value: string) => value.replace(/\s+/g, " ").trim();
    const names = (list: string[]) => [...list].sort().join("\n");
    return (afterAlert(messages, row) ?? []).some(
      (m) =>
        m.kind === "outbound" &&
        m.authorId === row.agentId &&
        m.deliveryStatus !== "failed" &&
        words(m.text) === words(text) &&
        names(m.attachments.filter((a) => !a.inline).map((a) => a.filename)) === names(files.map((f) => f.filename))
    );
  }

  /** The files an agent's email carries for the customer. Pictures in the body (a signature's logo) stay out. */
  function agentFiles(msg: InboundMessage) {
    return (msg.attachments ?? []).filter((file) => {
      const cid = file.contentId?.replace(/^<|>$/g, "");
      return !file.inline && !(cid && msg.html?.includes(`cid:${cid}`));
    });
  }

  /** The files on an agent's email, as uploads for their reply. */
  async function keepAgentFiles(ticketId: string, agentId: string, msg: InboundMessage) {
    const ids: string[] = [];
    for (const file of agentFiles(msg)) {
      let bytes: Uint8Array;
      try {
        bytes = await file.read();
      } catch (error) {
        log("warn", "a file on an agent's email couldn't be read", { ticketId, error: String(error) });
        throw new SupportError("invalid", `${file.filename} couldn't be read.`);
      }
      ids.push((await upload({ ticketId, filename: file.filename, contentType: file.contentType, bytes, uploadedBy: agentId }, BY_EMAIL)).id);
    }
    return ids;
  }

  /**
   * Tells the address's agent that what was emailed to it didn't reach the customer, and keeps
   * `note` (their own words) as their internal note.
   */
  async function notSent(
    ticket: Ticket,
    row: AgentToken,
    reason: NotSentReason,
    note: { text: string; attachmentIds?: string[] } | null,
    { error = null, from = null, command = null }: { error?: string | null; from?: string | null; command?: string | null } = {}
  ) {
    let noted = false;
    if (note?.text.trim()) {
      try {
        await writeNote({ ticketId: ticket.id, agentId: row.agentId, text: note.text, attachmentIds: note.attachmentIds }, BY_EMAIL);
        noted = true;
      } catch (failure) {
        log("error", "an email reply that wasn't sent couldn't be kept as a note", { ticketId: ticket.id, error: String(failure) });
      }
    }
    log("info", "an email reply wasn't sent", { ticketId: ticket.id, reason });
    await record({ actor: "email", agentId: row.agentId, action: "reply.held", targetType: "ticket", targetId: ticket.id, ticketId: ticket.id, data: { reason, via: row.purpose, noted, ...(from ? { from } : {}) } });
    await safeNotify({ type: "reply.not_sent", ticket, agentId: row.agentId, reason, noted, via: row.purpose, error, from, ...(command ? { command } : {}) });
    return { result: "not_sent" as const, reason, ticketId: ticket.id };
  }

  /**
   * Answers emailed to a suggestion's questions: kept on the address first, so the work outlives
   * the request it arrived in, then Copilot drafts again and the agent gets the new draft.
   * Nothing reaches the customer.
   */
  async function answerFromEmail(ticket: Ticket, row: AgentToken, text: string, from: string) {
    if (!text) return notSent(ticket, row, "empty", null, { from });
    const engine = ai;
    if (!engine || !row.suggestionId) return notSent(ticket, row, "no_answers", { text }, { from });
    await store.keepAgentAnswer(row.token, text, now());
    // The model takes a while: after the response where the app can. `runScheduled` finishes what doesn't.
    await engine.background(() => answerAttempt(row.token));
    return { result: "answered" as const, ticketId: ticket.id };
  }

  /**
   * One attempt at the answers kept on an address. Only one runs at a time. An error leaves them
   * kept, for `runScheduled` to try again; after the last try, the agent is told.
   */
  async function answerAttempt(token: string) {
    const engine = ai;
    if (!engine) return;
    const at = now();
    const row = await store.claimAgentAnswer(token, at, new Date(at.getTime() - ANSWER_RETRY_MS));
    if (!row?.pendingText || !row.pendingSince) return;
    const { pendingText: text, pendingSince: since } = row;
    const ticket = await store.getTicket(row.ticketId);
    if (!ticket || !row.suggestionId) {
      await store.clearAgentAnswer(token, since);
      return;
    }
    let result: { answered: boolean; suggestion: Suggestion | null };
    try {
      result = await engine.answerByEmail({
        ticketId: ticket.id,
        suggestionId: row.suggestionId,
        agentId: row.agentId,
        text,
        since,
        retry: row.attempts > 1,
      });
    } catch (error) {
      // A refusal won't change on another try; anything else gets three.
      const last = error instanceof SupportError || row.attempts >= ANSWER_ATTEMPTS;
      log(last ? "error" : "warn", "answers sent by email couldn't be used", { ticketId: ticket.id, attempt: row.attempts, error: String(error) });
      if (last && (await store.clearAgentAnswer(token, since))) {
        await notSent(ticket, row, "failed", { text }, { error: error instanceof SupportError ? error.message : null });
      }
      return;
    }
    // Cleared before anyone hears of it: a later attempt never tells them twice.
    if (!(await store.clearAgentAnswer(token, since))) return;
    if (!result.answered) {
      await notSent(ticket, row, "no_answers", { text });
      return;
    }
    if (result.suggestion) await notifyRedrafted(ticket, row.agentId, result.suggestion);
  }

  /** Emailed answers whose last attempt didn't finish within two minutes: tried again, or given up on after the third. */
  async function retryAgentAnswers() {
    let retried = 0;
    for (const row of await store.listAgentAnswers({ staleBefore: new Date(now().getTime() - ANSWER_RETRY_MS), limit: 20 })) {
      try {
        if (row.attempts < ANSWER_ATTEMPTS) {
          await answerAttempt(row.token);
          retried++;
          continue;
        }
        // The last try never finished.
        if (!row.pendingText || !row.pendingSince || !(await store.clearAgentAnswer(row.token, row.pendingSince))) continue;
        log("error", "answers sent by email couldn't be used", { ticketId: row.ticketId, attempt: row.attempts, error: "the last attempt didn't finish" });
        const ticket = await store.getTicket(row.ticketId);
        if (ticket) await notSent(ticket, row, "failed", { text: row.pendingText });
      } catch (error) {
        log("error", "retrying answers sent by email failed", { ticketId: row.ticketId, error: String(error) });
      }
    }
    return retried;
  }

  /** The new draft, for the agent whose emailed answers it used. */
  async function notifyRedrafted(ticket: Ticket, agentId: string, suggestion: Suggestion) {
    const fresh = (await store.getTicket(ticket.id)) ?? ticket;
    const message = await store.getMessage(suggestion.basedOnMessageId);
    const contact = await store.getContact(fresh.contactId);
    if (!message || !contact) return;
    await safeNotify({
      type: "ticket.redrafted",
      ticket: fresh,
      message,
      contact,
      suggestion,
      agentId,
      replyAddresses: replyAddressesFor(fresh, message.id, suggestion),
    });
  }

  // --------------------------------------------------------------- outbound

  async function sendOutbound(
    ch: Channel,
    ticket: Ticket,
    input: {
      /** What is sent, signature included. */
      text: string;
      /** What screens show; defaults to `text`. */
      displayText?: string;
      to: Address[];
      cc?: Address[];
      auto: boolean;
      authorId: string | null;
      attachments: Attachment[];
      replyTo: Message | null;
      headers?: Record<string, string>;
      existing?: Message;
      /** For the first message of a conversation your team starts. Defaults to "Re: " and the ticket's subject. */
      subject?: string | null;
      /** A new idempotency key, so the provider doesn't replay the earlier attempt's answer. */
      attemptKey?: string;
    }
  ): Promise<Message> {
    const at = now();
    const isEmail = ch.kind === "email";
    const references = input.replyTo
      ? [...input.replyTo.references, input.replyTo.rfcMessageId].filter((id): id is string => Boolean(id)).slice(-20)
      : [];
    const message =
      input.existing ??
      (await store.insertMessage({
        ticketId: ticket.id,
        kind: "outbound",
        channelId: ch.id,
        authorId: input.authorId,
        from: { address: ch.address, name: options.fromName ?? null },
        to: input.to,
        cc: input.cc ?? [],
        subject: isEmail ? (input.subject !== undefined ? input.subject : replySubject(ticket.subject)) : null,
        text: input.displayText ?? input.text,
        fullText: input.text,
        html: null,
        rfcMessageId: null,
        inReplyTo: input.replyTo?.rfcMessageId ?? null,
        references,
        providerMessageId: null,
        deliveryStatus: "queued",
        deliveryError: null,
        auto: input.auto,
        source: "agent",
        createdAt: at,
      }))!;
    if (!input.existing) await store.linkAttachments(input.attachments.map((a) => a.id), message.id);

    let files: OutboundAttachment[] = [];
    try {
      files = await Promise.all(
        input.attachments.map(async (a) => ({
          filename: a.filename,
          contentType: a.contentType,
          content: await storage.get(a.storageKey),
        }))
      );
      const result = await ch.send({
        id: input.attemptKey ?? message.id,
        to: input.to,
        ...(isEmail && input.cc?.length ? { cc: input.cc } : {}),
        fromName: options.fromName ?? null,
        replyTo: isEmail && ch.replyAddress ? { address: addressWithToken(ch.replyAddress, ticket.replyToken) } : null,
        subject: message.subject,
        text: input.text,
        html: isEmail ? textToHtml(input.text) : null,
        attachments: files,
        inReplyTo: message.inReplyTo,
        references: message.references,
        providerThreadId: ticket.providerThreadId,
        replyToProviderMessageId: input.replyTo?.providerMessageId ?? null,
        headers: input.headers,
      });
      const delivered = {
        deliveryStatus: result.status ?? ("sent" as const),
        deliveryError: null,
        providerMessageId: result.providerMessageId,
        rfcMessageId: result.rfcMessageId ?? null,
      };
      await store.updateMessage(message.id, delivered);
      if (result.providerThreadId && !ticket.providerThreadId) {
        await store.updateTicket(ticket.id, { providerThreadId: result.providerThreadId });
      }
      return { ...message, ...delivered, attachments: input.attachments };
    } catch (error) {
      const reason =
        error instanceof ChannelError || error instanceof Error ? error.message : "The message could not be sent.";
      await store.updateMessage(message.id, { deliveryStatus: "failed", deliveryError: reason });
      log("error", "send failed", { messageId: message.id, channelId: ch.id, error: reason });
      return { ...message, deliveryStatus: "failed", deliveryError: reason, attachments: input.attachments };
    }
  }

  async function getTicketOrThrow(id: string) {
    const ticket = await store.getTicket(id);
    if (!ticket) throw new SupportError("not_found", "Ticket not found");
    return ticket;
  }

  /**
   * Who the next reply goes to: whoever wrote last on this channel (unless that's your team),
   * else the contact. On email, everyone else on the latest email is copied (see `replyAll`).
   */
  function recipientsFor(messages: Message[], ch: Channel, contact: Contact, team: Team) {
    const thread = messages.filter(
      (m) => m.kind !== "note" && m.channelId === ch.id && !m.auto && !(m.kind === "outbound" && m.deliveryStatus === "failed")
    );
    const lastInbound = [...thread].reverse().find((m) => m.kind === "inbound") ?? null;
    const isCustomer = (address: string) => !isOwnAddress(address) && !team.isTeam(address);
    const identity = contact.identities.find((i) => i.kind === ch.identityKind);
    const to =
      lastInbound?.from && isCustomer(lastInbound.from.address)
        ? lastInbound.from
        : identity
          ? { address: identity.value, name: contact.name }
          : null;
    const latest = thread.at(-1);
    const cc =
      ch.kind === "email" && to && latest && options.replyAll !== false
        ? dedupeAddresses([latest.from, ...latest.to, ...latest.cc].filter((a): a is Address => Boolean(a) && isCustomer(a!.address)), [to.address])
        : [];
    // Thread on the newest email we know the Message-ID of.
    const replyTo = lastInbound?.rfcMessageId ? lastInbound : [...thread].reverse().find((m) => m.rfcMessageId) ?? lastInbound;
    return { to, cc, replyTo };
  }

  function replyBlockedReason(ticket: Ticket, ch: Channel | null): TicketDetail["replyBlockedReason"] {
    if (!ch) return "no_channel";
    const hours = ch.capabilities.replyWindowHours;
    if (hours !== null) {
      if (!ticket.lastInboundAt || now().getTime() - ticket.lastInboundAt.getTime() > hours * 3_600_000) {
        return "reply_window_closed";
      }
    }
    return null;
  }

  type ReplyInput = {
    ticketId: string;
    agentId: string;
    text: string;
    attachmentIds?: string[];
    status?: ReplyStatus;
    /** Who to copy, replacing the default from `recipients.cc`. Email only. */
    cc?: Address[];
    /** The Copilot suggestion this reply started from, to record whether it was used as is. */
    suggestionId?: string | null;
    /** Where the request came from, for the audit log. */
    context?: RequestContext | null;
  };

  /** An agent replies. Their role must allow "reply". */
  function reply(input: ReplyInput) {
    return sendReply(input, { actor: "agent", context: input.context });
  }

  /** `via`: who the audit log says acted: the agent in the inbox, by email, or the scheduler for them. */
  async function sendReply(input: ReplyInput, via: Via) {
    await authorize(input.agentId, "reply", via.context, via.actor);
    const text = input.text.trim();
    if (!text) throw new SupportError("invalid", "Write a message first.");
    const ticket = await getTicketOrThrow(input.ticketId);
    const ch = channel(ticket.channelId);
    if (!ch) throw new SupportError("invalid", "This ticket's channel is no longer configured.");
    const blocked = replyBlockedReason(ticket, ch);
    if (blocked === "reply_window_closed") {
      throw new SupportError("reply_window_closed", "The customer hasn't written in the last 24 hours.");
    }
    if (ch.capabilities.maxTextLength && text.length > ch.capabilities.maxTextLength) {
      throw new SupportError("too_large", `Messages on this channel are limited to ${ch.capabilities.maxTextLength} characters.`);
    }
    const contact = (await store.getContact(ticket.contactId))!;
    const team = await teamDirectory();
    const recipients = recipientsFor(await store.listMessages(ticket.id, { includeNotes: false }), ch, contact, team);
    const to = recipients.to;
    if (!to) throw new SupportError("invalid", "This customer has no address on this channel.");
    const cc = input.cc && ch.kind === "email" ? dedupeAddresses(copyList(input.cc), [to.address]) : recipients.cc;

    const attachments = await loadUploads(ticket.id, input.attachmentIds ?? [], ch);
    const agents = await agentsById();
    const agent = agents.get(input.agentId) ?? { id: input.agentId, name: "" };
    const signature = options.signature ? options.signature(agent) : agent.name.split(" ")[0] ?? "";
    const body = signature && ch.kind === "email" ? `${text}\n\n${signature}` : text;

    if (ai) {
      try {
        await ai.replyStarting({ ticketId: ticket.id, suggestionId: input.suggestionId ?? null });
      } catch (error) {
        if (error instanceof SupportError) throw error;
        log("error", "ai: checking for a held reply failed", { ticketId: ticket.id, error: String(error) });
      }
    }

    const message = await sendOutbound(ch, ticket, {
      text: body,
      displayText: text,
      to: [to],
      cc,
      auto: false,
      authorId: input.agentId,
      attachments,
      replyTo: recipients.replyTo,
    });

    const replied = {
      actor: via.actor,
      agentId: input.agentId,
      action: "ticket.replied" as const,
      targetType: "message" as const,
      targetId: message.id,
      ticketId: ticket.id,
      context: via.context,
    };
    const facts = { channelId: ch.id, attachments: attachments.length, cc: cc.length, suggestionId: input.suggestionId ?? null, ...via.data };
    // Nothing reached the customer: leave the ticket as it was, with the failed message to retry.
    if (message.deliveryStatus === "failed") {
      await record({ ...replied, data: { ...facts, deliveryStatus: "failed" } });
      return { message, ticket };
    }

    const at = message.createdAt;
    const status: ReplyStatus = input.status ?? "waiting";
    const assigneeId = ticket.assigneeId ?? input.agentId;
    const updated = await store.transaction(async (tx) => {
      const changed = await tx.updateTicket(ticket.id, {
        status: ticket.status === "spam" ? "spam" : status,
        waitingSince: status === "open" ? ticket.waitingSince : null,
        lastOutboundAt: at,
        lastMessageAt: at,
        solvedAt: status === "solved" ? at : null,
        preview: snippet(text),
        previewKind: "outbound",
        previewAuthorId: input.agentId,
        assigneeId,
      });
      if (!ticket.assigneeId) {
        await tx.insertEvent({ ticketId: ticket.id, type: "assigned", actorId: input.agentId, data: { from: null, to: assigneeId } });
      }
      if (changed.status !== ticket.status) {
        await tx.insertEvent({
          ticketId: ticket.id,
          type: "status_changed",
          actorId: input.agentId,
          data: { from: ticket.status, to: changed.status },
        });
      }
      await tx.markRead(ticket.id, input.agentId, at);
      await record({ ...replied, data: { ...facts, deliveryStatus: message.deliveryStatus, status: { from: ticket.status, to: changed.status } } }, tx);
      return changed;
    });
    if (ai) {
      try {
        await ai.replySent({ ticketId: ticket.id, suggestionId: input.suggestionId ?? null, message, text });
      } catch (error) {
        log("error", "ai: recording the reply failed", { ticketId: ticket.id, error: String(error) });
      }
    }
    await trackSla(ticket.id);
    return { message, ticket: updated };
  }

  /** Who to copy on a reply, as an agent wrote it: checked, trimmed, without your own addresses. */
  function copyList(cc: Address[]): Address[] {
    const invalid = cc.find((a) => !EMAIL.test(a.address.trim()));
    if (invalid) throw new SupportError("invalid", `${invalid.address} isn't a valid email address.`);
    if (cc.length > 20) throw new SupportError("invalid", "Copy at most 20 people.");
    return dedupeAddresses(cc.map((a) => ({ address: a.address.trim(), name: a.name ?? null })).filter((a) => !isOwnAddress(a.address)));
  }

  // ------------------------------------------------------- scheduled replies

  /** The time zone an agent's "send at 9" is read in: theirs from the directory, else `timeZone`. */
  function agentTimeZone(agent: Agent | null | undefined) {
    return isTimeZone(agent?.timeZone) ? agent.timeZone : timeZone;
  }

  /**
   * What `scheduleReply` and `editScheduledReply` check before keeping a reply: everything `reply`
   * would refuse now, and that it can still go out at `sendAt` (in the future, within 30 days,
   * before the channel's reply window closes).
   */
  async function checkScheduled(ticket: Ticket, input: { text: string; attachmentIds: string[]; cc: Address[] | null; sendAt: Date }) {
    const text = input.text.trim();
    if (!text) throw new SupportError("invalid", "Write a message first.");
    const ch = channel(ticket.channelId);
    if (!ch) throw new SupportError("invalid", "This ticket's channel is no longer configured.");
    if (ticket.status === "spam") throw new SupportError("invalid", "This ticket is marked as spam.");
    const at = now();
    if (!Number.isFinite(input.sendAt.getTime()) || input.sendAt <= at) throw new SupportError("invalid", "Choose a time in the future.");
    if (input.sendAt.getTime() - at.getTime() > SCHEDULE_HORIZON_DAYS * DAY) {
      throw new SupportError("invalid", `Choose a time within the next ${SCHEDULE_HORIZON_DAYS} days.`);
    }
    const hours = ch.capabilities.replyWindowHours;
    if (hours !== null && (!ticket.lastInboundAt || input.sendAt.getTime() - ticket.lastInboundAt.getTime() > hours * 3_600_000)) {
      throw new SupportError("reply_window_closed", `On this channel, replies must go out within ${hours} hours of the customer's last message. Choose an earlier time, or send it now.`);
    }
    if (ch.capabilities.maxTextLength && text.length > ch.capabilities.maxTextLength) {
      throw new SupportError("too_large", `Messages on this channel are limited to ${ch.capabilities.maxTextLength} characters.`);
    }
    const contact = await store.getContact(ticket.contactId);
    if (!contact || !recipientsFor(await store.listMessages(ticket.id, { includeNotes: false }), ch, contact, await teamDirectory()).to) {
      throw new SupportError("invalid", "This customer has no address on this channel.");
    }
    await loadUploads(ticket.id, input.attachmentIds, ch);
    return { text, cc: input.cc && ch.kind === "email" ? copyList(input.cc) : null };
  }

  /**
   * Keeps a reply to send at `sendAt` instead of now. Same inputs as `reply`. It goes out through
   * `reply` when `runScheduled` runs after that time, as the author's, unless the customer wrote
   * or someone else replied since it was scheduled or last edited: then it becomes the author's
   * note, and they're told (`reply.not_sent`, via "scheduled"). Each agent has at most one per
   * ticket: `replace` swaps theirs for this one, else scheduling a second is refused.
   */
  type ScheduleInput = {
    ticketId: string;
    agentId: string;
    text: string;
    attachmentIds?: string[];
    status?: ReplyStatus;
    cc?: Address[];
    suggestionId?: string | null;
    sendAt: Date;
    replace?: boolean;
    context?: RequestContext | null;
  };

  function scheduleReply(input: ScheduleInput): Promise<ScheduledReply> {
    return schedule(input, { actor: "agent", context: input.context });
  }

  async function schedule(input: ScheduleInput, via: Via): Promise<ScheduledReply> {
    if (!input.agentId) throw new SupportError("forbidden", "Scheduling a reply needs to know who is writing.");
    await authorize(input.agentId, "reply", via.context, via.actor);
    const ticket = await getTicketOrThrow(input.ticketId);
    const attachmentIds = [...new Set(input.attachmentIds ?? [])];
    const checked = await checkScheduled(ticket, { text: input.text, attachmentIds, cc: input.cc ?? null, sendAt: input.sendAt });
    // The agent stepped in: a reply Autopilot is holding on the ticket no longer goes.
    if (ai) {
      try {
        await ai.replyStarting({ ticketId: ticket.id, suggestionId: input.suggestionId ?? null });
      } catch (error) {
        if (error instanceof SupportError) throw error;
        log("error", "ai: checking for a held reply failed", { ticketId: ticket.id, error: String(error) });
      }
    }
    const row = {
      ticketId: ticket.id,
      authorId: input.agentId,
      text: checked.text,
      attachmentIds,
      status: input.status ?? null,
      cc: checked.cc,
      suggestionId: input.suggestionId ?? null,
      sendAt: input.sendAt,
      createdAt: now(),
    };
    const kept = async (saved: ScheduledReply, replaced: string | null) => {
      await record({
        actor: via.actor,
        agentId: input.agentId,
        action: "reply.scheduled",
        targetType: "scheduled_reply",
        targetId: saved.id,
        ticketId: ticket.id,
        data: { sendAt: saved.sendAt, attachments: attachmentIds.length, ...(replaced ? { replaced } : {}) },
        context: via.context,
      });
      return saved;
    };
    const inserted = await store.insertScheduledReply(row);
    if (inserted) return kept(inserted, null);
    const mine = (await store.listScheduledReplies([ticket.id])).find((r) => r.authorId === input.agentId);
    if (!input.replace || !mine) throw new SupportError("invalid", "You already have a reply scheduled on this ticket. Edit it instead.");
    if (!(await store.deleteScheduledReply(mine.id, "scheduled"))) throw new SupportError("invalid", "Your reply scheduled on this ticket is being sent.");
    const again = await store.insertScheduledReply(row);
    if (!again) throw new SupportError("invalid", "You already have a reply scheduled on this ticket. Edit it instead.");
    return kept(again, mine.id);
  }

  async function getScheduledOrThrow(id: string) {
    const row = await store.getScheduledReply(id);
    if (!row) throw new SupportError("not_found", "This scheduled reply was sent or cancelled.");
    return row;
  }

  const beingSent = () => new SupportError("invalid", "This reply is being sent, so it can't be changed.");

  /**
   * Changes a scheduled reply: any agent may, and it still goes out as its author's. What was
   * written on the ticket before the edit no longer holds it back: whoever edited it has seen it.
   */
  async function editScheduledReply(input: {
    id: string;
    agentId: string;
    text?: string;
    attachmentIds?: string[];
    status?: ReplyStatus | null;
    cc?: Address[] | null;
    sendAt?: Date;
    context?: RequestContext | null;
  }): Promise<ScheduledReply> {
    await authorize(input.agentId, "reply", input.context);
    const row = await getScheduledOrThrow(input.id);
    if (row.state !== "scheduled") throw beingSent();
    const ticket = await getTicketOrThrow(row.ticketId);
    const next = {
      text: input.text ?? row.text,
      attachmentIds: input.attachmentIds ? [...new Set(input.attachmentIds)] : row.attachmentIds,
      cc: input.cc !== undefined ? input.cc : row.cc,
      sendAt: input.sendAt ?? row.sendAt,
    };
    const checked = await checkScheduled(ticket, next);
    const updated = await store.updateScheduledReply(
      row.id,
      { ...next, text: checked.text, cc: checked.cc, ...(input.status !== undefined ? { status: input.status } : {}) },
      now()
    );
    if (!updated) throw beingSent();
    await record({
      agentId: input.agentId,
      action: "reply.schedule_edited",
      targetType: "scheduled_reply",
      targetId: row.id,
      ticketId: row.ticketId,
      data: {
        authorId: row.authorId,
        ...changes(
          { text: row.text, sendAt: row.sendAt.toISOString(), status: row.status, cc: row.cc, attachments: row.attachmentIds.length },
          { text: updated.text, sendAt: updated.sendAt.toISOString(), status: updated.status, cc: updated.cc, attachments: updated.attachmentIds.length },
          ["text"]
        ),
      },
      context: input.context,
    });
    return updated;
  }

  /** Sends a scheduled reply now, as its author's, whoever asks. Nothing holds it back: the agent is looking at the ticket. */
  async function sendScheduledReply(input: { id: string; agentId: string; context?: RequestContext | null }) {
    await authorize(input.agentId, "reply", input.context);
    const row = await getScheduledOrThrow(input.id);
    // It goes out as its author's: only while their role still lets them reply.
    if (row.authorId !== input.agentId && !(await allowed(row.authorId, "reply"))) {
      throw new SupportError("forbidden", "Its author can no longer reply to customers. Copy it into a reply of your own.");
    }
    const claimed = await store.claimScheduledReply(row.id, now());
    if (!claimed) throw beingSent();
    let sent: Awaited<ReturnType<typeof reply>>;
    try {
      sent = await replyScheduled(claimed, { actor: "agent", context: input.context, data: { scheduledReplyId: row.id, sentBy: input.agentId } });
    } catch (error) {
      // Refused before anything went out: it stays scheduled. Anything else is checked by `runScheduled`.
      if (error instanceof SupportError) await store.releaseScheduledReply(claimed.id);
      throw error;
    }
    await store.deleteScheduledReply(claimed.id);
    await record({
      agentId: input.agentId,
      action: "reply.sent_now",
      targetType: "scheduled_reply",
      targetId: row.id,
      ticketId: row.ticketId,
      data: { authorId: row.authorId, messageId: sent.message.id, sendAt: row.sendAt },
      context: input.context,
    });
    return sent;
  }

  /** Cancels a scheduled reply. Its text is gone: copy it first if it's needed. */
  async function cancelScheduledReply(input: { id: string; agentId: string; context?: RequestContext | null }) {
    await authorize(input.agentId, "reply", input.context);
    const row = await getScheduledOrThrow(input.id);
    if (!(await store.deleteScheduledReply(row.id, "scheduled"))) throw beingSent();
    await record({
      agentId: input.agentId,
      action: "reply.schedule_cancelled",
      targetType: "scheduled_reply",
      targetId: row.id,
      ticketId: row.ticketId,
      data: { authorId: row.authorId, sendAt: row.sendAt },
      context: input.context,
    });
  }

  /** Sends a scheduled reply through `reply`, as its author's. `via`: who the audit log says sent it. */
  const replyScheduled = (row: ScheduledReply, via: Via) =>
    sendReply(
      {
        ticketId: row.ticketId,
        agentId: row.authorId,
        text: row.text,
        attachmentIds: row.attachmentIds,
        status: row.status ?? undefined,
        cc: row.cc ?? undefined,
        suggestionId: row.suggestionId,
      },
      { ...via, data: { via: "scheduled", ...via.data } }
    );

  /**
   * Sends the scheduled replies that are due, each once: a run claims a reply before sending it,
   * so overlapping runs never both send it. A claim whose run stopped is checked after ten
   * minutes: if its author wrote on the ticket since, it went out; otherwise it's tried again.
   */
  async function sendDueReplies() {
    const counts = { sent: 0, held: 0, failed: 0 };
    const at = now();
    const due = await store.listDueScheduledReplies({ due: at, staleBefore: new Date(at.getTime() - SCHEDULED_STALE_MS), limit: 50 });
    for (const row of due) {
      try {
        if (row.state === "sending") {
          const since = (row.claimedAt ?? row.updatedAt).getTime();
          const messages = await store.listMessages(row.ticketId, { includeNotes: true });
          if (messages.some((m) => m.authorId === row.authorId && m.kind !== "inbound" && m.createdAt.getTime() >= since)) {
            await store.deleteScheduledReply(row.id, "sending");
            continue;
          }
          await store.releaseScheduledReply(row.id);
          if (row.sendAt > at) continue;
        }
        const claimed = await store.claimScheduledReply(row.id, at);
        if (claimed) counts[await deliverScheduled(claimed)]++;
      } catch (error) {
        log("error", "a scheduled reply couldn't be sent", { ticketId: row.ticketId, error: String(error) });
      }
    }
    return counts;
  }

  /** One claimed scheduled reply, at its time: sent, or held as its author's note when the ticket moved on. */
  async function deliverScheduled(row: ScheduledReply): Promise<"sent" | "held" | "failed"> {
    const ticket = await store.getTicket(row.ticketId);
    if (!ticket) {
      await store.deleteScheduledReply(row.id);
      return "held";
    }
    // Anything since it was scheduled or edited. A message from the same moment counts: when in doubt, nothing is sent.
    const since = row.updatedAt.getTime();
    const later = (await store.listMessages(ticket.id, { includeNotes: false })).filter((m) => !m.auto && m.createdAt.getTime() >= since);
    const reason: NotSentReason | null =
      ticket.status === "spam"
        ? "not_sent"
        : later.some((m) => m.kind === "inbound")
          ? "customer_wrote"
          : later.some((m) => m.kind === "outbound" && m.authorId !== row.authorId)
            ? "already_replied"
            : null;
    if (reason) return holdScheduled(ticket, row, reason, ticket.status === "spam" ? "This ticket is marked as spam." : null);
    let sent: Awaited<ReturnType<typeof reply>>;
    try {
      sent = await replyScheduled(row, { actor: "system", data: { scheduledReplyId: row.id } });
    } catch (error) {
      // Not a refusal: it may have gone out. It stays claimed, for the check above.
      if (!(error instanceof SupportError)) throw error;
      // Its author's role no longer lets them reply (or they left the team): it never goes out as theirs.
      if (error.code === "forbidden") return holdScheduled(ticket, row, "not_allowed", null);
      return holdScheduled(ticket, row, "not_sent", error.message);
    }
    await store.deleteScheduledReply(row.id);
    if (sent.message.deliveryStatus !== "failed") return "sent";
    // It's on the ticket, marked failed, to retry.
    await safeNotify({ type: "reply.not_sent", ticket, agentId: row.authorId, reason: "failed", noted: false, via: "scheduled", error: sent.message.deliveryError, from: null });
    return "failed";
  }

  /** Keeps a scheduled reply that can't go as its author's note, and tells them why. */
  async function holdScheduled(ticket: Ticket, row: ScheduledReply, reason: NotSentReason, error: string | null) {
    let noted = false;
    for (const attachmentIds of [row.attachmentIds, []]) {
      try {
        await writeNote({ ticketId: ticket.id, agentId: row.authorId, text: row.text, attachmentIds }, { actor: "system" });
        noted = true;
        break;
      } catch (failure) {
        log("warn", "a scheduled reply couldn't be kept as a note", { ticketId: ticket.id, error: String(failure) });
      }
    }
    await store.deleteScheduledReply(row.id);
    log("info", "a scheduled reply wasn't sent", { ticketId: ticket.id, reason });
    await record({ actor: "system", agentId: row.authorId, action: "reply.held", targetType: "scheduled_reply", targetId: row.id, ticketId: ticket.id, data: { reason, via: "scheduled", noted } });
    await safeNotify({ type: "reply.not_sent", ticket, agentId: row.authorId, reason, noted, via: "scheduled", error, from: null });
    return "held" as const;
  }

  // ------------------------------------------------------ business hours and SLAs

  /** The team's business hours: as saved, else the defaults, which are off. A store without 0015 applied has the defaults. */
  async function businessHours(): Promise<BusinessHours> {
    try {
      return (await store.getBusinessHours()) ?? HOURS_DEFAULTS;
    } catch {
      return HOURS_DEFAULTS;
    }
  }

  /** Time counted in the team's business hours, or every minute without them. */
  async function calendar() {
    return businessCalendar(await businessHours(), timeZone);
  }

  /** How follow-ups move a time that falls outside business hours: to the next opening, or null for the night rule. */
  async function openingRule(): Promise<Opening> {
    const cal = await calendar();
    return cal.limited ? (at: Date) => cal.nextOpening(at) : null;
  }

  /** The team's SLA settings: as saved, else the defaults, which are off. */
  async function slaSettings(): Promise<SlaSettings> {
    try {
      return (await store.getSlaSettings()) ?? SLA_DEFAULTS;
    } catch {
      return SLA_DEFAULTS;
    }
  }

  function getBusinessHours(): Promise<BusinessHours> {
    return businessHours();
  }

  /**
   * Changes the team's business hours: what's given replaces what's saved. Running SLA clocks and
   * the next follow-ups are worked out again on the next `runScheduled`.
   */
  async function updateBusinessHours(input: Partial<BusinessHours> & { agentId: string; context?: RequestContext | null }): Promise<BusinessHours> {
    await authorize(input.agentId, "settings", input.context);
    const current = await businessHours();
    const checked = checkBusinessHours({
      enabled: input.enabled ?? current.enabled,
      timeZone: input.timeZone !== undefined ? input.timeZone : current.timeZone,
      week: input.week ?? current.week,
      holidays: input.holidays ?? current.holidays,
    });
    if ("error" in checked) throw new SupportError("invalid", checked.error);
    const at = now();
    await store.transaction(async (tx) => {
      await tx.saveBusinessHours(checked.hours, input.agentId, at);
      await tx.recheckSla(at);
      await tx.clearFollowUpTimes();
      await record(
        { agentId: input.agentId, action: "settings.business_hours", targetType: "setting", targetId: "business_hours", data: changes(current, checked.hours), context: input.context },
        tx
      );
    });
    return checked.hours;
  }

  function getSlaSettings(): Promise<SlaSettings> {
    return slaSettings();
  }

  /**
   * Changes the team's SLA settings: what's given replaces what's saved. Refused when a target is
   * out of range, a rule has no condition, or `escalate.assignTo` isn't on the team. Switching
   * SLAs on starts the clocks of open tickets from now; every open ticket's targets are worked out
   * again on the next `runScheduled`.
   */
  async function updateSlaSettings(input: Partial<Omit<SlaSettings, "since">> & { agentId: string; context?: RequestContext | null }): Promise<SlaSettings> {
    await authorize(input.agentId, "settings", input.context);
    const current = await slaSettings();
    const enabled = input.enabled ?? current.enabled;
    const checked = checkSlaSettings({
      enabled,
      targets: input.targets ?? current.targets,
      rules: input.rules ?? current.rules,
      warnAt: input.warnAt !== undefined ? input.warnAt : current.warnAt,
      escalate: input.escalate ?? current.escalate,
      since: enabled && !current.enabled ? now() : current.since,
    });
    if ("error" in checked) throw new SupportError("invalid", checked.error);
    const assignTo = checked.settings.escalate.assignTo;
    if (assignTo && !(await agentsById()).has(assignTo)) throw new SupportError("invalid", "Choose someone on your team to assign missed tickets to.");
    const at = now();
    await store.transaction(async (tx) => {
      await tx.saveSlaSettings(checked.settings, input.agentId, at);
      await tx.recheckSla(at);
      const { since: _before, ...before } = current;
      const { since: _after, ...after } = checked.settings;
      await record({ agentId: input.agentId, action: "settings.sla", targetType: "setting", targetId: "sla", data: changes(before, after), context: input.context }, tx);
    });
    return checked.settings;
  }

  /** What each ticket's SLA rules are matched against. Copilot's urgency and the directory's tiers are only read when a rule needs them. */
  async function slaFacts(tickets: Ticket[], settings: SlaSettings) {
    const urgencies = ai && needsUrgency(settings) ? await ai.listDetails(tickets.map((t) => t.id)).catch(() => new Map()) : new Map();
    const customerIds = [...new Set(tickets.map((t) => t.customerId).filter((id): id is string => Boolean(id)))];
    const tiers = new Map<string, string | null>();
    if (needsTier(settings) && customerIds.length) {
      try {
        for (const customer of await directory.getCustomers(customerIds)) tiers.set(customer.id, customer.tier ?? null);
      } catch (error) {
        log("warn", "directory.getCustomers failed", { error: String(error) });
      }
    }
    return new Map(
      tickets.map((t): [string, SlaFacts] => [
        t.id,
        { urgency: urgencies.get(t.id)?.urgency ?? null, channelId: t.channelId, channelKind: channel(t.channelId)?.kind ?? null, tier: t.customerId ? (tiers.get(t.customerId) ?? null) : null },
      ])
    );
  }

  /**
   * Moves each ticket's SLA clocks to now, saves them, and tells the team about warnings and
   * breaches: only the save that wins acts, so each goes once. Returns what it told.
   */
  async function advanceTickets(entries: { ticket: Ticket; sla: SlaState | null }[], settings: SlaSettings) {
    const counts = { warned: 0, breached: 0 };
    if (!entries.length) return counts;
    const cal = await calendar();
    const facts = await slaFacts(entries.map((e) => e.ticket), settings);
    for (const { ticket, sla } of entries) {
      try {
        // A ticket that wasn't open or waiting when SLAs came on, and has no clocks, gets none.
        if (!sla && (ticket.status === "solved" || ticket.status === "spam")) continue;
        const policy = slaPolicy(settings, facts.get(ticket.id)!);
        const { state, alerts } = advanceSla({ ticket, state: sla, settings, policy, calendar: cal, now: now() });
        if (!(await store.saveSlaState(state, sla?.version ?? 0))) continue;
        for (const alert of alerts) {
          await slaAlert(ticket, alert, settings);
          counts[alert.kind === "warning" ? "warned" : "breached"]++;
        }
      } catch (error) {
        log("error", "a ticket's SLA couldn't be updated", { ticketId: ticket.id, error: String(error) });
      }
    }
    return counts;
  }

  /** After a change to a ticket: moves its SLA clocks. Never throws. */
  async function trackSla(ticketId: string) {
    try {
      const settings = await store.getSlaSettings();
      if (!settings?.enabled) return;
      const ticket = await store.getTicket(ticketId);
      if (!ticket) return;
      const [sla = null] = await store.getSlaStates([ticket.id]);
      await advanceTickets([{ ticket, sla }], settings);
    } catch (error) {
      log("warn", "a ticket's SLA couldn't be updated (is 0015_sla applied?)", { ticketId, error: String(error) });
    }
  }

  /**
   * A warning goes to the team as it is. A breach is recorded on the ticket, escalated as the
   * settings say (assigned, urgency raised, both recorded in the audit log as the system), then told.
   */
  async function slaAlert(ticket: Ticket, alert: SlaAlert, settings: SlaSettings) {
    if (alert.kind === "warning") {
      await safeNotify({ type: "sla.warning", ticket, target: alert.target, dueAt: alert.dueAt });
      return;
    }
    let current = ticket;
    const escalated: { assignedTo?: string; urgency?: { from: Urgency | null; to: Urgency } } = {};
    const assignTo = settings.escalate.assignTo;
    if (assignTo && ticket.assigneeId !== assignTo && (await agentsById().catch(() => new Map<string, Agent>())).has(assignTo)) {
      current = await store.updateTicket(ticket.id, { assigneeId: assignTo });
      await store.insertEvent({ ticketId: ticket.id, type: "assigned", actorId: null, data: { from: ticket.assigneeId, to: assignTo, by: "sla" }, createdAt: now() });
      escalated.assignedTo = assignTo;
    }
    if (settings.escalate.raiseUrgency && ai?.raiseUrgency) {
      try {
        const raised = await ai.raiseUrgency(ticket.id);
        if (raised) escalated.urgency = raised;
      } catch (error) {
        log("error", "ai: raising a ticket's urgency failed", { ticketId: ticket.id, error: String(error) });
      }
    }
    await store.insertEvent({ ticketId: ticket.id, type: "sla_breached", actorId: null, data: { target: alert.target, dueAt: alert.dueAt.toISOString(), ...escalated }, createdAt: now() });
    if (escalated.assignedTo || escalated.urgency) {
      await record({ actor: "system", agentId: null, action: "sla.escalated", targetType: "ticket", targetId: ticket.id, ticketId: ticket.id, data: { target: alert.target, ...escalated } });
    }
    await safeNotify({
      type: "sla.breached",
      ticket: current,
      target: alert.target,
      dueAt: alert.dueAt,
      escalated: { assignedTo: escalated.assignedTo ?? null, urgency: escalated.urgency?.to ?? null },
    });
  }

  /** Warns and escalates what is due, and moves the clocks of tickets changed outside the service. */
  async function checkSla() {
    const settings = await store.getSlaSettings();
    if (!settings?.enabled) return { warned: 0, breached: 0 };
    return advanceTickets(await store.listSlaCandidates({ now: now(), limit: 200 }), settings);
  }

  /** Each ticket's SLA, as the screens show it. Empty while SLAs are off, or without 0015. */
  async function slaViews(tickets: Ticket[]) {
    const views = new Map<string, SlaView>();
    if (!tickets.length) return views;
    try {
      const settings = await store.getSlaSettings();
      if (!settings?.enabled) return views;
      const cal = await calendar();
      const at = now();
      for (const state of await store.getSlaStates(tickets.map((t) => t.id))) {
        if (state.status === "spam") continue;
        views.set(state.ticketId, slaView(state, cal, at));
      }
    } catch (error) {
      log("warn", "SLAs couldn't be read (is 0015_sla applied?)", { error: String(error) });
    }
    return views;
  }

  // ---------------------------------------------------------------- follow-ups

  /** The team's follow-up settings: as saved, else the defaults, which are off. */
  async function getFollowUpSettings(): Promise<FollowUpSettings> {
    return (await store.getFollowUpSettings()) ?? FOLLOW_UP_DEFAULTS;
  }

  /**
   * Changes the team's follow-up settings: what's given replaces what's saved. Refused when a step
   * has no text, when there are more than three, or when days are outside 1 to 30. Every ticket's
   * next follow-up is worked out again from the new settings.
   */
  async function updateFollowUpSettings(input: Partial<FollowUpSettings> & { agentId: string; context?: RequestContext | null }): Promise<FollowUpSettings> {
    if (!input.agentId) throw new SupportError("forbidden", "Changing follow-ups needs to know who is asking.");
    await authorize(input.agentId, "settings", input.context);
    const current = await getFollowUpSettings();
    const checked = checkFollowUpSettings({
      enabled: input.enabled ?? current.enabled,
      started: input.started ?? current.started,
      steps: input.steps ?? current.steps,
      solveAfterDays: input.solveAfterDays !== undefined ? input.solveAfterDays : current.solveAfterDays,
    });
    if ("error" in checked) throw new SupportError("invalid", checked.error);
    await store.transaction(async (tx) => {
      await tx.saveFollowUpSettings(checked.settings, input.agentId, now());
      await tx.clearFollowUpTimes();
      await record(
        { agentId: input.agentId, action: "settings.follow_ups", targetType: "setting", targetId: "follow_ups", data: changes(current, checked.settings), context: input.context },
        tx
      );
    });
    return checked.settings;
  }

  const applies = (settings: FollowUpSettings, ticket: Ticket) => (followUpKind(ticket) === "reply" ? settings.enabled : settings.started);

  function followUpView(ticket: Ticket, row: FollowUpState | null, settings: FollowUpSettings, scheduled: ScheduledReply[], opening: Opening): FollowUpView | null {
    if (!applies(settings, ticket)) return null;
    const sequence = followUpSequence(ticket, row);
    const current = sequence && !sequence.fresh ? sequence : null;
    const held = ticket.status === "waiting" && scheduled.length > 0;
    return {
      next: held ? null : planFollowUp({ ticket, row, settings, timeZone, opening }),
      off: row?.off ?? false,
      changed: Boolean(current?.dueAt),
      stopped: current?.stopped ?? null,
      sent: Math.min(current?.step ?? 0, settings.steps.length),
      held,
    };
  }

  /** Each ticket's follow-ups, when the settings send any for it. A store without 0013 applied has none. */
  async function followUpsFor(tickets: Ticket[], scheduled: Map<string, ScheduledReply[]>) {
    const views = new Map<string, FollowUpView>();
    if (!tickets.length) return views;
    try {
      const settings = await store.getFollowUpSettings();
      if (!settings || (!settings.enabled && !settings.started)) return views;
      const rows = new Map((await store.getFollowUps(tickets.map((t) => t.id))).map((row) => [row.ticketId, row]));
      const opening = await openingRule();
      for (const ticket of tickets) {
        const view = followUpView(ticket, rows.get(ticket.id) ?? null, settings, scheduled.get(ticket.id) ?? [], opening);
        if (view) views.set(ticket.id, view);
      }
    } catch (error) {
      log("warn", "follow-ups couldn't be read (is 0013_follow_ups applied?)", { error: String(error) });
    }
    return views;
  }

  /**
   * An agent changes a ticket's follow-ups: `off` turns them off (they stay off, whatever is
   * written next, until someone turns them on), `at` chooses when the next one goes (within 30
   * days; null goes back to the team's schedule). A new reply from the team forgets `at`.
   */
  async function setFollowUp(input: { ticketId: string; agentId: string; off?: boolean; at?: Date | null; context?: RequestContext | null }): Promise<FollowUpView | null> {
    if (!input.agentId) throw new SupportError("forbidden", "Changing follow-ups needs to know who is asking.");
    await authorize(input.agentId, "follow_up", input.context);
    const ticket = await getTicketOrThrow(input.ticketId);
    const settings = await getFollowUpSettings();
    const at = now();
    const sending = () => new SupportError("invalid", "A follow-up is being sent on this ticket. Try again in a moment.");
    let [row = null] = await store.getFollowUps([ticket.id]);
    if (row?.state === "sending") throw sending();
    // The row counts from the team's latest reply, so a chosen time is for its next follow-up.
    if (!row || followUpSequence(ticket, row)?.fresh) {
      row = await store.startFollowUp(ticket.id, ticket.lastOutboundAt ?? ticket.createdAt, at);
      if (!row) throw sending();
    }
    if (input.at) {
      const plan = planFollowUp({ ticket, row: { ...row, off: input.off ?? row.off, dueAt: null }, settings, timeZone, opening: await openingRule() });
      if (!plan) throw new SupportError("invalid", "No follow-up is coming on this ticket: it isn't waiting on the customer, or follow-ups are off for it.");
      if (!Number.isFinite(input.at.getTime()) || input.at <= at) throw new SupportError("invalid", "Choose a time in the future.");
      if (input.at.getTime() - at.getTime() > SCHEDULE_HORIZON_DAYS * DAY) throw new SupportError("invalid", `Choose a time within the next ${SCHEDULE_HORIZON_DAYS} days.`);
    }
    const patch: FollowUpPatch = { changedBy: input.agentId };
    if (input.off !== undefined) patch.off = input.off;
    // No `nextAt`: the next run works it out again.
    if (input.at !== undefined) Object.assign(patch, { dueAt: input.at, nextAt: input.at });
    const updated = await store.updateFollowUp(ticket.id, patch, at, { idle: true });
    if (!updated) throw sending();
    if (input.off !== undefined && input.off !== row.off) {
      await store.insertEvent({ ticketId: ticket.id, type: "follow_ups_changed", actorId: input.agentId, data: { off: input.off }, createdAt: at });
    }
    if (input.at !== undefined && (input.at?.getTime() ?? null) !== (row.dueAt?.getTime() ?? null)) {
      await store.insertEvent({ ticketId: ticket.id, type: "follow_ups_changed", actorId: input.agentId, data: { at: input.at?.toISOString() ?? null }, createdAt: at });
    }
    await record({
      agentId: input.agentId,
      action: "ticket.follow_ups_changed",
      targetType: "ticket",
      targetId: ticket.id,
      ticketId: ticket.id,
      data: changes({ off: row.off, at: row.dueAt?.toISOString() ?? null }, { off: updated.off, at: updated.dueAt?.toISOString() ?? null }),
      context: input.context,
    });
    const scheduled = (await scheduledByTicket([ticket.id])).get(ticket.id) ?? [];
    return followUpView(ticket, updated, settings, scheduled, await openingRule());
  }

  /**
   * Sends the follow-ups that are due and solves the tickets whose sequence ends quiet, each once: a
   * run claims a ticket's next step before acting, so overlapping runs never both do it. Only
   * tickets waiting on the customer, counted from the team's latest message, after any reply
   * scheduled on them has gone.
   */
  async function sendDueFollowUps() {
    const counts = { sent: 0, solved: 0, skipped: 0 };
    const settings = await store.getFollowUpSettings();
    if (!settings || (!settings.enabled && !settings.started) || !settings.steps.length) return counts;
    const at = now();
    const daysAgo = (days: number) => new Date(at.getTime() - days * DAY);
    const gaps = [...settings.steps.map((s) => s.days), ...(settings.solveAfterDays ? [settings.solveAfterDays] : [])];
    const candidates = await store.listFollowUpCandidates({
      now: at,
      freshBefore: daysAgo(settings.steps[0]!.days),
      gapBefore: daysAgo(Math.min(...gaps)),
      staleBefore: new Date(at.getTime() - FOLLOW_UP_STALE_MS),
      maxStep: settings.steps.length + (settings.solveAfterDays ? 1 : 0),
      replies: settings.enabled,
      started: settings.started,
      limit: 50,
    });
    const scheduled = await scheduledByTicket(candidates.map((c) => c.ticket.id));
    for (const { ticket, followUp } of candidates) {
      try {
        const outcome = await followUpTicket(ticket, followUp, settings, scheduled.get(ticket.id) ?? []);
        if (outcome === "sent" || outcome === "sent_solved") counts.sent++;
        if (outcome === "solved" || outcome === "sent_solved") counts.solved++;
        if (outcome === "skipped") counts.skipped++;
      } catch (error) {
        log("error", "a follow-up couldn't be sent", { ticketId: ticket.id, error: String(error) });
      }
    }
    return counts;
  }

  /** One ticket's follow-ups at this run: its next step when it's due, claimed first. */
  async function followUpTicket(ticket: Ticket, found: FollowUpState | null, settings: FollowUpSettings, scheduled: ScheduledReply[]) {
    const at = now();
    if (found?.state === "sending") {
      // A run that stopped halfway. When the team sent something since its claim, the step counts as gone: it's never sent twice.
      const went = Boolean(ticket.lastOutboundAt && found.claimedAt && ticket.lastOutboundAt.getTime() >= found.claimedAt.getTime());
      await store.finishFollowUp(ticket.id, went ? { step: found.step + 1, lastSentAt: ticket.lastOutboundAt, dueAt: null, nextAt: null } : {}, at);
      return null;
    }
    const sequence = followUpSequence(ticket, found);
    if (!sequence) return null;
    const row = sequence.fresh ? await store.startFollowUp(ticket.id, sequence.base, at) : found;
    if (!row) return null;
    const opening = await openingRule();
    const plan = planFollowUp({ ticket, row, settings, timeZone, opening });
    if (!plan) return null;
    const expect = { baseAt: row.baseAt, step: row.step };
    // A reply scheduled on the ticket goes first. Once it has, the follow-ups count from it.
    const wait = scheduled[0]?.sendAt ?? (plan.at > at ? plan.at : null);
    if (wait) {
      await store.updateFollowUp(ticket.id, { nextAt: wait }, at, { ...expect, idle: true });
      return null;
    }
    const claimed = await store.claimFollowUp(ticket.id, expect, at);
    if (!claimed) return null;
    // The ticket as it is now: anything written since it was listed stops this step.
    const current = await store.getTicket(ticket.id);
    const still = current ? planFollowUp({ ticket: current, row: claimed, settings, timeZone, opening }) : null;
    if (!current || !still || followUpSequence(current, claimed)?.fresh || still.action !== plan.action || still.step !== plan.step) {
      await store.finishFollowUp(ticket.id, {}, at);
      return null;
    }
    if (plan.action === "solve") {
      await solvedByFollowUps(current, settings.steps.length);
      await store.finishFollowUp(ticket.id, { step: claimed.step + 1, dueAt: null, nextAt: null }, at);
      return "solved" as const;
    }

    const ch = channel(current.channelId);
    const contact = await store.getContact(current.contactId);
    const agentId = current.assigneeId ?? (current.previewKind === "outbound" ? current.previewAuthorId : null);
    const agent = agentId ? ((await agentsById().catch(() => new Map<string, Agent>())).get(agentId) ?? null) : null;
    const text = contact ? fillFollowUp(followUpTemplate(settings.steps[plan.step - 1]!, contact.locale), { name: contact.name, agent: agent?.name, ticket: current.subject }) : "";
    const recipient = ch && contact ? recipientsFor(await store.listMessages(current.id, { includeNotes: false }), ch, contact, await teamDirectory()).to : null;
    const stop: FollowUpStop | null = !ch
      ? "no_channel"
      : replyBlockedReason(current, ch)
        ? "reply_window_closed"
        : !recipient
          ? "no_recipient"
          : ch.capabilities.maxTextLength && text.length > ch.capabilities.maxTextLength
            ? "too_long"
            : null;
    // Signed like a reply: on email, by the agent it's from, else the team.
    const signature = ch?.kind === "email" ? (agent ? (options.signature ? options.signature(agent) : (agent.name.split(" ")[0] ?? "")) : (options.fromName ?? null)) : null;
    const message = stop ? null : await sendUnattended({ ticketId: current.id, text, signature });
    if (!message) {
      const reason = stop ?? "no_recipient";
      await store.finishFollowUp(ticket.id, { stopped: reason, nextAt: null }, at);
      await store.insertEvent({ ticketId: current.id, type: "follow_up_skipped", actorId: null, data: { step: plan.step, of: plan.of, reason }, createdAt: at });
      log("info", "a follow-up wasn't sent", { ticketId: current.id, step: plan.step, reason });
      return "skipped" as const;
    }
    await store.finishFollowUp(ticket.id, { step: claimed.step + 1, lastSentAt: message.createdAt, dueAt: null, nextAt: null }, at);
    await store.insertEvent({ ticketId: current.id, type: "follow_up_sent", actorId: null, data: { messageId: message.id, step: plan.step, of: plan.of }, createdAt: message.createdAt });
    await record({
      actor: "follow-ups",
      action: "follow_up.sent",
      targetType: "message",
      targetId: message.id,
      ticketId: current.id,
      data: { step: plan.step, of: plan.of, deliveryStatus: message.deliveryStatus },
    });
    // A follow-up the channel didn't take stays on the ticket, marked failed, to retry. The ticket isn't solved then.
    if (!plan.solve || message.deliveryStatus === "failed") return "sent" as const;
    await solvedByFollowUps((await store.getTicket(current.id)) ?? current, plan.of);
    return "sent_solved" as const;
  }

  async function solvedByFollowUps(ticket: Ticket, followUps: number) {
    const at = now();
    const updated = await store.transaction(async (tx) => {
      const solved = await tx.updateTicket(ticket.id, { status: "solved", solvedAt: at, waitingSince: null });
      await tx.insertEvent({ ticketId: ticket.id, type: "status_changed", actorId: null, data: { from: ticket.status, to: "solved", by: "follow_ups" }, createdAt: at });
      await record({ actor: "follow-ups", action: "ticket.status_changed", targetType: "ticket", targetId: ticket.id, ticketId: ticket.id, data: { status: { from: ticket.status, to: "solved" }, followUps } }, tx);
      return solved;
    });
    await trackSla(ticket.id);
    await safeNotify({ type: "ticket.solved_by_follow_ups", ticket: updated, followUps });
  }

  /** A reply that goes out with no agent behind it. Autopilot and follow-ups call this, after their own checks. */
  async function sendUnattended(input: { ticketId: string; text: string; signature: string | null }): Promise<Message | null> {
    const text = input.text.trim();
    const ticket = await store.getTicket(input.ticketId);
    const ch = ticket ? channel(ticket.channelId) : null;
    if (!ticket || ticket.status === "spam" || !ch || !text || replyBlockedReason(ticket, ch)) return null;
    const limit = ch.capabilities.maxTextLength;
    if (limit && text.length > limit) return null;
    const contact = await store.getContact(ticket.contactId);
    if (!contact) return null;
    const recipients = recipientsFor(await store.listMessages(ticket.id, { includeNotes: false }), ch, contact, await teamDirectory());
    if (!recipients.to) return null;
    const signed = input.signature?.trim() ? `${text}\n\n${input.signature.trim()}` : text;
    const message = await sendOutbound(ch, ticket, {
      // A channel too short for the signature gets the reply alone.
      text: limit && signed.length > limit ? text : signed,
      displayText: text,
      to: [recipients.to],
      cc: recipients.cc,
      auto: false,
      authorId: null,
      attachments: [],
      replyTo: recipients.replyTo,
    });
    if (message.deliveryStatus === "failed") return message;
    const at = message.createdAt;
    await store.updateTicket(ticket.id, {
      status: "waiting",
      waitingSince: null,
      lastOutboundAt: at,
      lastMessageAt: at,
      solvedAt: null,
      preview: snippet(text),
      previewKind: "outbound",
      previewAuthorId: null,
    });
    await trackSla(ticket.id);
    return message;
  }

  // ------------------------------------------------------ writing first

  /** The channel a conversation starts on when none is named: email first. */
  function defaultStartChannel(): Channel | null {
    const able = options.channels.filter((c) => !startBlockedReason(c));
    return able.find((c) => c.id === options.portalChannelId) ?? able.find((c) => c.kind === "email") ?? able[0] ?? null;
  }

  /**
   * Opens a ticket with a message from your team. The person is found or created the way inbound
   * mail does it, the message goes out through `sendOutbound` (signature, Reply-To token, delivery
   * tracking), and the ticket waits on the customer. When the channel doesn't take the message,
   * the ticket stays, with the failed message to retry.
   */
  async function openConversation(input: StartTicketInput & { agentId: string | null; signature?: string | null; data?: Record<string, unknown> }) {
    const text = input.text.trim();
    if (!text) throw new SupportError("invalid", "Write a message first.");
    const ch = input.channelId ? channel(input.channelId) : defaultStartChannel();
    if (!ch) throw new SupportError("invalid", input.channelId ? "That channel isn't configured." : "None of your channels can start a conversation.");
    const blocked = startBlockedReason(ch);
    if (blocked === "needs_template") throw new SupportError("invalid", "This channel only accepts a first message from an approved template. Use email or SMS.");
    if (blocked) throw new SupportError("invalid", "This channel can't start a conversation: the customer has to write first.");
    const subject = ch.capabilities.subject ? (input.subject ?? "").replace(/\s+/g, " ").trim().slice(0, 200) : "";
    if (ch.capabilities.subject && !subject) throw new SupportError("invalid", "Add a subject.");
    const limit = ch.capabilities.maxTextLength;
    if (limit && text.length > limit) throw new SupportError("too_large", `Messages on this channel are limited to ${limit} characters.`);

    let contact: Contact;
    let identity: Identity | undefined;
    if ("contactId" in input.to) {
      const known = await store.getContact(input.to.contactId);
      if (!known) throw new SupportError("not_found", "That person isn't in the inbox.");
      contact = known;
      identity = contact.identities.find((i) => i.kind === ch.identityKind);
      if (!identity) throw new SupportError("invalid", "This person has no address on this channel.");
    } else {
      const value = input.to.address.trim();
      if (!value) throw new SupportError("invalid", "Choose who to write to.");
      if (ch.kind === "email" && !EMAIL.test(value)) throw new SupportError("invalid", "Enter a valid email address.");
      if (ch.kind === "email" && isOwnAddress(value)) throw new SupportError("invalid", "That's one of your own support addresses.");
      identity = normalizeIdentity(ch.identityKind, value);
      // Your teammate vouches for the address, so it may link to the customer's account.
      contact = await resolveContact(identity, input.to.name, true);
      if (input.to.name?.trim() && !contact.name) {
        await store.updateContact(contact.id, { name: input.to.name.trim() });
        contact = { ...contact, name: input.to.name.trim() };
      }
    }
    let customerId = contact.customerId;
    if (input.customerId && input.customerId !== contact.customerId) {
      // A ticket shows in its customer's portal: it never mixes one customer's person with another's account.
      if (contact.customerId) throw new SupportError("invalid", "This person belongs to another customer.");
      await store.updateContact(contact.id, { customerId: input.customerId });
      await store.linkContactTickets(contact.id, input.customerId);
      customerId = input.customerId;
    }

    let cc: Address[] = [];
    if (input.cc?.length && ch.kind === "email") {
      const invalid = input.cc.find((a) => !EMAIL.test(a.address.trim()));
      if (invalid) throw new SupportError("invalid", `${invalid.address} isn't a valid email address.`);
      if (input.cc.length > 20) throw new SupportError("invalid", "Copy at most 20 people.");
      cc = dedupeAddresses(
        input.cc.map((a) => ({ address: a.address.trim(), name: a.name ?? null })).filter((a) => !isOwnAddress(a.address)),
        [identity.value]
      );
    }
    const attachments = input.agentId ? await loadUploads(null, input.attachmentIds ?? [], ch, input.agentId) : [];
    let signature = input.signature?.trim() ?? "";
    if (input.agentId) {
      const agent = (await agentsById()).get(input.agentId) ?? { id: input.agentId, name: "" };
      signature = options.signature ? options.signature(agent) : agent.name.split(" ")[0] ?? "";
    }
    const signed = signature && (ch.kind === "email" || !input.agentId) ? `${text}\n\n${signature}` : text;
    // A channel too short for the signature gets the message alone.
    const body = limit && signed.length > limit ? text : signed;

    const at = now();
    const ticket = await store.transaction(async (tx) => {
      const created = await tx.createTicket({
        channelId: ch.id,
        subject: subject || null,
        status: "waiting",
        contactId: contact.id,
        customerId,
        assigneeId: input.agentId,
        replyToken: randomToken(),
        providerThreadId: null,
        createdAt: at,
      });
      await tx.insertEvent({ ticketId: created.id, type: "created", actorId: input.agentId, data: {}, createdAt: at });
      await tx.insertEvent({
        ticketId: created.id,
        type: "ticket_started",
        actorId: input.agentId,
        data: { to: identity.value, ...(input.data ?? {}) },
        createdAt: at,
      });
      return created;
    });
    const message = await sendOutbound(ch, ticket, {
      text: body,
      displayText: text,
      to: [{ address: identity.value, name: contact.name }],
      cc,
      auto: false,
      authorId: input.agentId,
      attachments,
      replyTo: null,
      subject: subject || null,
    });
    const failed = message.deliveryStatus === "failed";
    const updated = await store.updateTicket(ticket.id, {
      lastMessageAt: message.createdAt,
      lastOutboundAt: failed ? null : message.createdAt,
      preview: snippet(text),
      previewKind: "outbound",
      previewAuthorId: input.agentId,
    });
    if (input.agentId) await store.markRead(ticket.id, input.agentId, message.createdAt);
    await trackSla(ticket.id);
    return { ticket: updated, message };
  }

  /** An agent writes to a customer first. The ticket opens as Waiting, assigned to them. */
  async function startTicket(input: StartTicketInput & { agentId: string; context?: RequestContext | null }) {
    if (!input.agentId) throw new SupportError("forbidden", "Starting a conversation needs to know who is writing.");
    await authorize(input.agentId, "start", input.context);
    const { context, ...start } = input;
    const started = await openConversation(start);
    await record({
      agentId: input.agentId,
      action: "ticket.started",
      targetType: "ticket",
      targetId: started.ticket.id,
      ticketId: started.ticket.id,
      data: { messageId: started.message.id, channelId: started.ticket.channelId, deliveryStatus: started.message.deliveryStatus, attachments: started.message.attachments.length },
      context,
    });
    return started;
  }

  /** Your channels, with whether your team can write first on each and why not when it can't. */
  function listChannels() {
    const first = defaultStartChannel();
    return options.channels.map((ch) => ({
      id: ch.id,
      kind: ch.kind,
      address: ch.address,
      identityKind: ch.identityKind,
      capabilities: ch.capabilities,
      startBlockedReason: startBlockedReason(ch),
      default: ch.id === first?.id,
    }));
  }

  /** The people of a customer, or the people matching a search: who a new conversation can go to. */
  async function listContacts(query: { customerId?: string; search?: string; limit?: number }) {
    if (!query.customerId && !query.search?.trim()) return [];
    const contacts = (await store.listContacts({ customerId: query.customerId, search: query.search, limit: Math.min(query.limit ?? 20, 50) })).filter((c) => !c.blockedAt);
    const ids = [...new Set(contacts.map((c) => c.customerId).filter((id): id is string => Boolean(id)))];
    const customersById = new Map((await directory.getCustomers(ids).catch(() => [] as CustomerSummary[])).map((c) => [c.id, c]));
    return contacts.map((c) => ({ id: c.id, name: c.name, identities: c.identities, customer: c.customerId ? customersById.get(c.customerId) ?? null : null }));
  }

  /** `ticketId` null: files for a conversation that doesn't exist yet, which only their uploader may send. */
  async function loadUploads(ticketId: string | null, ids: string[], ch: Channel | null, uploadedBy?: string) {
    const files: Attachment[] = [];
    for (const id of ids) {
      const file = await store.getAttachment(id);
      if (!file || file.ticketId !== ticketId || file.messageId || (ticketId === null && file.uploadedBy !== uploadedBy)) {
        throw new SupportError("invalid", "Attachment not found.");
      }
      files.push(file);
    }
    if (files.length && ch && !ch.capabilities.attachments) {
      throw new SupportError("invalid", "This channel doesn't support attachments.");
    }
    if (ch && ch.capabilities.attachments) {
      const { maxBytes, maxCount } = ch.capabilities.attachments;
      if (files.length > maxCount || files.reduce((sum, f) => sum + f.size, 0) > maxBytes) {
        throw new SupportError("too_large", "These attachments are too large for this channel.");
      }
    }
    return files;
  }

  async function retry(input: { messageId: string; agentId: string; context?: RequestContext | null }) {
    await authorize(input.agentId, "reply", input.context);
    const message = await store.getMessage(input.messageId);
    if (!message || message.kind !== "outbound" || message.deliveryStatus !== "failed" || !message.channelId) {
      throw new SupportError("invalid", "Only failed messages can be retried.");
    }
    const ticket = await getTicketOrThrow(message.ticketId);
    const ch = channel(message.channelId);
    if (!ch) throw new SupportError("invalid", "This ticket's channel is no longer configured.");
    await store.updateMessage(message.id, { deliveryStatus: "queued", deliveryError: null });
    const messages = await store.listMessages(ticket.id, { includeNotes: false });
    const replyTo = messages.find((m) => m.rfcMessageId && m.rfcMessageId === message.inReplyTo) ?? null;
    await record({ agentId: input.agentId, action: "message.retried", targetType: "message", targetId: message.id, ticketId: ticket.id, context: input.context });
    return sendOutbound(ch, ticket, {
      text: message.fullText ?? message.text,
      to: message.to,
      cc: message.cc,
      auto: message.auto,
      authorId: message.authorId,
      attachments: message.attachments,
      replyTo,
      existing: message,
      attemptKey: `${message.id}:${now().getTime()}`,
    });
  }

  type NoteInput = { ticketId: string; agentId: string; text: string; attachmentIds?: string[]; context?: RequestContext | null };

  /** An agent writes an internal note. Their role must allow "note": every role does by default. */
  function addNote(input: NoteInput) {
    return writeNote(input, { actor: "agent", context: input.context });
  }

  async function writeNote(input: NoteInput, via: Via) {
    await authorize(input.agentId, "note", via.context, via.actor);
    const text = input.text.trim();
    if (!text) throw new SupportError("invalid", "Write a note first.");
    const ticket = await getTicketOrThrow(input.ticketId);
    const attachments = await loadUploads(ticket.id, input.attachmentIds ?? [], null);
    return store.transaction((tx) => insertNote(tx, ticket, input, text, attachments, via));
  }

  async function insertNote(tx: SupportStore, ticket: Ticket, input: NoteInput, text: string, attachments: Attachment[], via: Via) {
    const message = (await tx.insertMessage({
      ticketId: ticket.id,
      kind: "note",
      channelId: null,
      authorId: input.agentId,
      from: null,
      to: [],
      cc: [],
      subject: null,
      text,
      fullText: null,
      html: null,
      rfcMessageId: null,
      inReplyTo: null,
      references: [],
      providerMessageId: null,
      deliveryStatus: null,
      deliveryError: null,
      auto: false,
      source: "agent",
      createdAt: now(),
    }))!;
    await tx.linkAttachments(attachments.map((a) => a.id), message.id);
    await tx.markRead(ticket.id, input.agentId, message.createdAt);
    await record(
      {
        actor: via.actor,
        agentId: input.agentId,
        action: "ticket.noted",
        targetType: "message",
        targetId: message.id,
        ticketId: ticket.id,
        data: { attachments: attachments.length, ...via.data },
        context: via.context,
      },
      tx
    );
    return { ...message, attachments };
  }

  async function assign(input: { ticketId: string; assigneeId: string | null; actorId: string; context?: RequestContext | null }) {
    await authorize(input.actorId, "assign", input.context);
    const ticket = await getTicketOrThrow(input.ticketId);
    if (ticket.assigneeId === input.assigneeId) return ticket;
    const updated = await store.transaction(async (tx) => {
      const changed = await tx.updateTicket(ticket.id, { assigneeId: input.assigneeId });
      await tx.insertEvent({
        ticketId: ticket.id,
        type: "assigned",
        actorId: input.actorId,
        data: { from: ticket.assigneeId, to: input.assigneeId },
      });
      await record(
        { agentId: input.actorId, action: "ticket.assigned", targetType: "ticket", targetId: ticket.id, ticketId: ticket.id, data: { assigneeId: { from: ticket.assigneeId, to: input.assigneeId } }, context: input.context },
        tx
      );
      return changed;
    });
    if (input.assigneeId && input.assigneeId !== input.actorId) {
      await safeNotify({ type: "ticket.assigned", ticket: updated, assigneeId: input.assigneeId, actorId: input.actorId });
    }
    return updated;
  }

  async function setStatus(input: { ticketId: string; status: TicketStatus; actorId: string; context?: RequestContext | null }) {
    if (!input.actorId) throw new SupportError("forbidden", "This needs to know which agent is asking.");
    const ticket = await getTicketOrThrow(input.ticketId);
    // Spam blocks the sender: marking it, and undoing it, is its own permission.
    await authorize(input.actorId, input.status === "spam" || ticket.status === "spam" ? "spam" : "status", input.context);
    if (ticket.status === input.status) return ticket;
    const at = now();
    const updated = await store.transaction(async (tx) => {
      const changed = await tx.updateTicket(ticket.id, {
        status: input.status,
        solvedAt: input.status === "solved" ? at : null,
        waitingSince: input.status === "open" ? ticket.waitingSince : null,
      });
      await tx.insertEvent({
        ticketId: ticket.id,
        type: "status_changed",
        actorId: input.actorId,
        data: { from: ticket.status, to: input.status },
      });
      await record(
        { agentId: input.actorId, action: "ticket.status_changed", targetType: "ticket", targetId: ticket.id, ticketId: ticket.id, data: { status: { from: ticket.status, to: input.status } }, context: input.context },
        tx
      );
      return changed;
    });
    // Spam blocks the sender, so their next messages don't come back; undoing it unblocks them.
    // Account holders are never blocked: their address may have been spoofed.
    if (input.status === "spam" || ticket.status === "spam") {
      const contact = await store.getContact(ticket.contactId);
      if (contact && !contact.userId) {
        await store.updateContact(contact.id, { blockedAt: input.status === "spam" ? at : null });
      }
    }
    await trackSla(ticket.id);
    return updated;
  }

  async function linkCustomer(input: { ticketId: string; customerId: string | null; actorId: string; context?: RequestContext | null }) {
    await authorize(input.actorId, "link", input.context);
    const ticket = await getTicketOrThrow(input.ticketId);
    const linked = await store.transaction(async (tx) => {
      const updated = await tx.updateTicket(ticket.id, { customerId: input.customerId });
      // Link the person too, so their next emails land on this customer by themselves.
      await tx.updateContact(ticket.contactId, { customerId: input.customerId });
      if (input.customerId) await tx.linkContactTickets(ticket.contactId, input.customerId);
      await tx.insertEvent({
        ticketId: ticket.id,
        type: "customer_linked",
        actorId: input.actorId,
        data: { from: ticket.customerId, to: input.customerId },
      });
      await record(
        { agentId: input.actorId, action: "ticket.customer_linked", targetType: "ticket", targetId: ticket.id, ticketId: ticket.id, data: { customerId: { from: ticket.customerId, to: input.customerId } }, context: input.context },
        tx
      );
      return updated;
    });
    // The customer's tier may give the ticket other targets.
    await trackSla(ticket.id);
    return linked;
  }

  /**
   * Makes someone else the ticket's contact, such as the customer when a teammate's email opened
   * it. Replies go to them from now on. They're matched to an account as usual.
   */
  async function changeContact(input: { ticketId: string; address: string; name?: string | null; actorId: string; context?: RequestContext | null }) {
    await authorize(input.actorId, "link", input.context);
    const ticket = await getTicketOrThrow(input.ticketId);
    const kind = channel(ticket.channelId)?.identityKind ?? "email";
    const value = input.address.trim();
    if (kind === "email" && !EMAIL.test(value)) throw new SupportError("invalid", "Enter a valid email address.");
    if (kind === "email" && isOwnAddress(value)) throw new SupportError("invalid", "That's one of your own support addresses.");
    const contact = await resolveContact(normalizeIdentity(kind, value), input.name, true);
    if (contact.id === ticket.contactId) return ticket;
    if (input.name?.trim() && !contact.name) await store.updateContact(contact.id, { name: input.name.trim() });
    const customerId = contact.customerId ?? ticket.customerId;
    const updated = await store.updateTicket(ticket.id, { contactId: contact.id, customerId });
    await store.insertEvent({
      ticketId: ticket.id,
      type: "contact_changed",
      actorId: input.actorId,
      data: { from: ticket.contactId, to: contact.id, address: value },
    });
    if (customerId !== ticket.customerId) {
      await store.insertEvent({
        ticketId: ticket.id,
        type: "customer_linked",
        actorId: input.actorId,
        data: { from: ticket.customerId, to: customerId },
      });
    }
    await record({
      agentId: input.actorId,
      action: "ticket.contact_changed",
      targetType: "ticket",
      targetId: ticket.id,
      ticketId: ticket.id,
      data: { contactId: { from: ticket.contactId, to: contact.id }, ...(customerId !== ticket.customerId ? { customerId: { from: ticket.customerId, to: customerId } } : {}) },
      context: input.context,
    });
    if (customerId !== ticket.customerId) await trackSla(ticket.id);
    return updated;
  }

  type UploadInput = {
    ticketId: string | null;
    filename: string;
    contentType: string;
    bytes: Uint8Array;
    uploadedBy: string;
    context?: RequestContext | null;
  };

  /** `ticketId` null: a file for a conversation that `startTicket` is about to open, which needs "start". */
  function uploadAttachment(input: UploadInput) {
    return upload(input, { actor: "agent", context: input.context });
  }

  async function upload(input: UploadInput, via: Via) {
    await authorize(input.uploadedBy, input.ticketId ? "upload" : "start", via.context, via.actor);
    if (input.ticketId) await getTicketOrThrow(input.ticketId);
    const row = await storeUpload(input, maxAttachmentBytes);
    await record({
      actor: via.actor,
      agentId: input.uploadedBy,
      action: "file.uploaded",
      targetType: "file",
      targetId: row.id,
      ticketId: input.ticketId,
      data: { filename: row.filename, contentType: row.contentType, size: row.size },
      context: via.context,
    });
    return row;
  }

  /** Keeps a file for a message that isn't written yet. */
  async function storeUpload(input: UploadInput, maxBytes: number) {
    if (input.bytes.byteLength > maxBytes) throw new SupportError("too_large", "This file is too large.");
    const key = `${input.ticketId ?? "new"}/${crypto.randomUUID()}/${safeFilename(input.filename)}`;
    await storage.put(key, input.bytes, input.contentType || "application/octet-stream");
    return store.insertAttachment({
      ticketId: input.ticketId,
      uploadedBy: input.uploadedBy,
      messageId: null,
      filename: input.filename,
      contentType: input.contentType || "application/octet-stream",
      size: input.bytes.byteLength,
      storageKey: key,
      contentId: null,
      inline: false,
    });
  }

  // ----------------------------------------------------------------- reading

  async function listTickets(query: Omit<TicketQuery, "searchCustomerIds" | "tag" | "field"> & { tag?: string; field?: { key: string; value: string } }, viewerId: string) {
    const searchCustomerIds = query.search?.trim()
      ? (await directory.searchCustomers(query.search.trim()).catch(() => [])).map((c) => c.id)
      : undefined;
    // A tag that can't exist, or a field that doesn't, matches no ticket.
    const tag = query.tag !== undefined ? (normalizeTag(query.tag) ?? "\u0000") : undefined;
    const fieldDef = query.field ? (await listFields()).find((f) => f.key === query.field!.key) : undefined;
    const field = query.field ? { key: query.field.key, value: query.field.value.trim(), appliesTo: fieldDef?.appliesTo ?? ("ticket" as const) } : undefined;
    // Priority needs Copilot's insights; without them it's the longest wait first.
    const sort = query.sort === "priority" && !ai ? "waiting" : query.sort;
    // Topics live in Copilot's tables.
    const topic = ai ? query.topic : undefined;
    const { items, total } = await store.listTickets({ ...query, topic, sort, searchCustomerIds, tag, field });
    const contacts = await store.getContacts([...new Set(items.map((t) => t.contactId))]);
    const customers = await directory.getCustomers([...new Set(items.map((t) => t.customerId).filter((id): id is string => Boolean(id)))]);
    const agents = await agentsById();
    const reads = await store.getReadTimes(items.map((t) => t.id), viewerId);
    const insights = ai ? await ai.listDetails(items.map((t) => t.id)) : new Map();
    const scheduled = await scheduledByTicket(items.map((t) => t.id));
    const followUps = await followUpsFor(items.filter((t) => t.status === "waiting"), scheduled);
    const slas = await slaViews(items);
    const tags = await libraryRead(new Map<string, string[]>(), () => store.getTicketTags(items.map((t) => t.id)));
    const contactsById = new Map(contacts.map((c) => [c.id, c]));
    const customersById = new Map(customers.map((c) => [c.id, c]));
    const list: TicketListItem[] = items.map((ticket) => {
      const contact = contactsById.get(ticket.contactId)!;
      const readAt = reads.get(ticket.id);
      return {
        ...ticket,
        contact: { id: contact.id, name: contact.name, identities: contact.identities, customerId: contact.customerId },
        customer: ticket.customerId ? customersById.get(ticket.customerId) ?? null : null,
        assignee: ticket.assigneeId ? agents.get(ticket.assigneeId) ?? null : null,
        unread: Boolean(ticket.lastInboundAt && (!readAt || readAt < ticket.lastInboundAt)),
        urgency: insights.get(ticket.id)?.urgency ?? null,
        summary: insights.get(ticket.id)?.summary ?? null,
        draftReady: insights.get(ticket.id)?.draftReady ?? false,
        scheduledAt: scheduled.get(ticket.id)?.[0]?.sendAt ?? null,
        followUpAt: (() => {
          const next = followUps.get(ticket.id)?.next;
          return next?.action === "send" ? next.at : null;
        })(),
        sla: slas.get(ticket.id)?.current ?? null,
        tags: tags.get(ticket.id) ?? [],
      };
    });
    return { items: list, total };
  }

  /** Each ticket's scheduled replies, soonest first. A store without the table (0012 not applied) has none. */
  async function scheduledByTicket(ticketIds: string[]) {
    const byTicket = new Map<string, ScheduledReply[]>();
    if (!ticketIds.length) return byTicket;
    try {
      for (const row of await store.listScheduledReplies(ticketIds)) byTicket.set(row.ticketId, [...(byTicket.get(row.ticketId) ?? []), row]);
    } catch (error) {
      log("warn", "scheduled replies couldn't be read (is 0012_scheduled_replies applied?)", { error: String(error) });
    }
    return byTicket;
  }

  /**
   * A ticket as the inbox shows it, read by `viewerId`. With views on in the audit settings, who
   * opened it is recorded, at most once per agent and ticket every 30 minutes.
   */
  async function getTicket(id: string, viewerId: string, context?: RequestContext | null): Promise<TicketDetail> {
    const ticket = await getTicketOrThrow(id);
    if (viewerId) await recordView(ticket.id, viewerId, context ?? null);
    // In sequence: serverless Postgres clients often allow only a few concurrent queries.
    const contact = await store.getContact(ticket.contactId);
    const messages = await store.listMessages(ticket.id, { includeNotes: true });
    const events = await store.listEvents(ticket.id);
    const agents = await agentsById();
    const customers = ticket.customerId ? await directory.getCustomers([ticket.customerId]) : [];
    const previous = ticket.customerId
      ? await store.listTickets({ customerId: ticket.customerId, sort: "recent", limit: 6, offset: 0 })
      : { items: [] as Ticket[], total: 0 };
    const facts = ticket.customerId ? await accountFacts(ticket.customerId) : [];
    const copilot = ai ? await ai.ticketDetail(ticket.id) : { insight: null, suggestion: null };
    const scheduledReplies: ScheduledReplyView[] = [];
    const scheduled = await scheduledByTicket([ticket.id]);
    const followUp = (await followUpsFor([ticket], scheduled)).get(ticket.id) ?? null;
    const sla = (await slaViews([ticket])).get(ticket.id) ?? null;
    const cal = await calendar();
    const nextOpeningAt = cal.limited && !cal.isOpen(now()) ? cal.nextOpening(now()) : null;
    const tags = await libraryRead<string[]>([], async () => (await store.getTicketTags([ticket.id])).get(ticket.id) ?? []);
    const fields = await fieldViews(ticket);
    const variables = await variablesFor(ticket, viewerId, { contact, customer: customers[0] ?? null, fields });
    for (const row of scheduled.get(ticket.id) ?? []) {
      const files = [];
      for (const fileId of row.attachmentIds) {
        const file = await store.getAttachment(fileId);
        if (file) files.push({ id: file.id, filename: file.filename, contentType: file.contentType, size: file.size });
      }
      scheduledReplies.push({ ...row, author: agents.get(row.authorId) ?? null, attachments: files });
    }
    await store.markRead(ticket.id, viewerId, now());
    const ch = channel(ticket.channelId);
    const recipients =
      ch && contact ? recipientsFor(messages, ch, contact, await teamDirectory()) : { to: null, cc: [] as Address[] };
    const timeline: TimelineEntry[] = [
      ...messages.map((message) => ({ type: "message" as const, at: message.createdAt, message })),
      ...events
        .filter((e) => e.type !== "created")
        .map((event) => ({ type: "event" as const, at: event.createdAt, event })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());
    return {
      ticket,
      contact: contact!,
      customer: customers[0] ?? null,
      assignee: ticket.assigneeId ? agents.get(ticket.assigneeId) ?? null : null,
      timeline,
      channel: ch ? { id: ch.id, kind: ch.kind, address: ch.address, capabilities: ch.capabilities } : null,
      replyBlockedReason: replyBlockedReason(ticket, ch) ?? (recipients.to ? null : "no_recipient"),
      recipients: { to: recipients.to, cc: recipients.cc },
      previousTickets: previous.items
        .filter((t) => t.id !== ticket.id)
        .slice(0, 5)
        .map(({ id, number, subject, status, lastMessageAt }) => ({ id, number, subject, status, lastMessageAt })),
      accountFacts: facts,
      insight: copilot.insight,
      suggestion: copilot.suggestion,
      scheduledReplies,
      followUp,
      sla,
      nextOpeningAt,
      tags,
      fields,
      variables,
    };
  }

  async function recordView(ticketId: string, agentId: string, context: RequestContext | null) {
    try {
      if (!(await auditSettings()).views) return;
      const at = now();
      await store.insertAuditOnce(
        {
          at,
          actor: "agent",
          agentId,
          action: "ticket.viewed",
          targetType: "ticket",
          targetId: ticketId,
          ticketId,
          data: {},
          ip: context?.ip?.slice(0, 100) || null,
          userAgent: context?.userAgent?.slice(0, 300) || null,
        },
        new Date(at.getTime() - VIEW_EVERY_MS)
      );
    } catch (error) {
      log("error", "audit: a view couldn't be recorded (is 0014_audit applied?)", { ticketId, error: String(error) });
    }
  }

  /**
   * Insights: how support went from `from` (included) to `to` (not included), next to the period
   * of the same length before it. `responseTargetMinutes` counts the tickets whose first reply
   * took longer. `insights.ts` says how each number is defined.
   */
  async function stats(input: { from: Date | string; to: Date | string; responseTargetMinutes?: number | null }): Promise<SupportStats> {
    const from = new Date(input.from);
    const to = new Date(input.to);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to) throw new SupportError("invalid", "Choose a period.");
    if (to.getTime() - from.getTime() > 366 * DAY_MS) throw new SupportError("invalid", "Choose a period of a year or less.");
    const target = input.responseTargetMinutes && input.responseTargetMinutes > 0 ? input.responseTargetMinutes : null;
    const range = { from, to, now: now(), targetMs: target === null ? null : target * 60_000 };
    const before = previousPeriod(from, to);
    const current = await store.periodTotals(range);
    const previous = await store.periodTotals({ ...range, ...before });
    const breakdown = await store.periodBreakdown({ ...range, previousFrom: before.from });

    const days = dayCount(from, to);
    const backlog = new Map(breakdown.backlog.map((row) => [row.channelId, row.tickets]));
    const channelIds = [...new Set([...breakdown.days.map((row) => row.channelId), ...backlog.keys()])];
    const agents = await agentsById().catch(() => new Map<string, Agent>());
    const customers = await directory.getCustomers(breakdown.customers.map((row) => row.customerId)).catch(() => [] as CustomerSummary[]);
    const customersById = new Map(customers.map((c) => [c.id, c]));
    return {
      from,
      to,
      previousFrom: before.from,
      responseTargetMinutes: target,
      current,
      previous,
      days: daySeries(breakdown.days, days, breakdown.backlog.reduce((sum, row) => sum + row.tickets, 0)),
      channels: channelIds
        .map((id) => {
          const rows = breakdown.days.filter((row) => row.channelId === id);
          const ch = channel(id);
          return {
            id,
            kind: ch?.kind ?? null,
            address: ch?.address ?? null,
            opened: rows.reduce((sum, row) => sum + row.opened, 0),
            solved: rows.reduce((sum, row) => sum + row.solved, 0),
            days: daySeries(rows, days, backlog.get(id) ?? 0),
          };
        })
        .sort((a, b) => b.opened - a.opened || a.id.localeCompare(b.id)),
      agents: breakdown.agents
        .map(({ agentId, ...load }) => ({ agent: agentId ? (agents.get(agentId) ?? { id: agentId, name: agentId }) : null, ...load }))
        .sort((a, b) => b.open - a.open || b.solved - a.solved || (a.agent?.name ?? "").localeCompare(b.agent?.name ?? "")),
      customers: breakdown.customers.map(({ customerId, ...row }) => ({ customer: customersById.get(customerId) ?? { id: customerId, name: customerId }, ...row })),
      reopened: breakdown.reopened,
      late: breakdown.late,
      sla: await slaTotals(from, to, before.from),
      ...(await libraryTotals(from, to, before.from)),
    };
  }

  /** The SLA tile's numbers, or null while SLAs are off (or without 0015). */
  async function slaTotals(from: Date, to: Date, previousFrom: Date) {
    try {
      if (!(await store.getSlaSettings())?.enabled) return null;
      return { current: await store.slaCounts({ from, to }), previous: await store.slaCounts({ from: previousFrom, to: from }) };
    } catch (error) {
      log("warn", "SLA totals couldn't be read (is 0015_sla applied?)", { error: String(error) });
      return null;
    }
  }

  async function attachmentUrl(id: string, access: { ticketId?: string; customerId?: string; userId?: string | null }) {
    const file = await store.getAttachment(id);
    if (!file) throw new SupportError("not_found", "Attachment not found.");
    const message = file.messageId ? await store.getMessage(file.messageId) : null;
    const ticketId = message?.ticketId ?? file.ticketId;
    if (access.ticketId && ticketId !== access.ticketId) throw new SupportError("not_found", "Attachment not found.");
    if (access.customerId) {
      const ticket = ticketId ? await store.getTicket(ticketId) : null;
      // Customers only see files on their own tickets, and never files from internal notes.
      if (!ticket || ticket.customerId !== access.customerId || !message || message.kind === "note") {
        throw new SupportError("not_found", "Attachment not found.");
      }
      if (access.userId && (await store.getContact(ticket.contactId))?.userId !== access.userId) {
        throw new SupportError("not_found", "Attachment not found.");
      }
    }
    return storage.url(file.storageKey, { filename: file.filename, expiresInSeconds: 300 });
  }

  // ------------------------------------------------------------------ portal

  /** Customer-side access: a ticket of this customer, and of this user when they only see their own. */
  async function portalTicket(input: { ticketId: string; customerId: string; userId?: string | null }) {
    const ticket = await store.getTicket(input.ticketId);
    if (!ticket || ticket.customerId !== input.customerId || ticket.status === "spam") {
      throw new SupportError("not_found", "Request not found.");
    }
    if (input.userId) {
      const contact = await store.getContact(ticket.contactId);
      if (contact?.userId !== input.userId) throw new SupportError("not_found", "Request not found.");
    }
    return ticket;
  }

  const firstName = (agent: Agent | undefined) => agent?.name.split(" ")[0] || null;

  const portal = {
    async list(input: { customerId: string; userId?: string | null; readerId: string; limit?: number; offset?: number }) {
      const { items, total } = await store.listTickets({
        customerId: input.customerId,
        contactUserId: input.userId ?? undefined,
        sort: "recent",
        limit: input.limit ?? 50,
        offset: input.offset ?? 0,
      });
      const [agents, reads] = await Promise.all([agentsById(), store.getReadTimes(items.map((t) => t.id), input.readerId)]);
      return {
        total,
        /** The Ask box is on: AI is configured and your team switched self-serve on. */
        ask: await askEnabled(),
        items: items.map((t): PortalTicket => {
          const readAt = reads.get(t.id);
          return {
            id: t.id,
            subject: t.subject,
            status: t.status,
            createdAt: t.createdAt,
            lastMessageAt: t.lastMessageAt,
            preview: t.preview,
            previewKind: t.previewKind,
            previewAuthor: t.previewKind === "outbound" && t.previewAuthorId ? firstName(agents.get(t.previewAuthorId)) : null,
            unread: Boolean(t.lastOutboundAt && (!readAt || readAt < t.lastOutboundAt)),
          };
        }),
      };
    },

    async get(input: { ticketId: string; customerId: string; userId?: string | null; readerId: string }) {
      const ticket = await portalTicket(input);
      const [messages, agents] = await Promise.all([store.listMessages(ticket.id, { includeNotes: false }), agentsById()]);
      await store.markRead(ticket.id, input.readerId, now());
      return {
        ticket: { id: ticket.id, subject: ticket.subject, status: ticket.status, createdAt: ticket.createdAt },
        messages: messages
          .filter((m) => !m.auto && (m.kind === "inbound" || m.deliveryStatus !== "failed"))
          .map(
            (m): PortalMessage => ({
              id: m.id,
              kind: m.kind as "inbound" | "outbound",
              author: m.kind === "outbound" ? firstName(m.authorId ? agents.get(m.authorId) : undefined) : m.from?.name ?? null,
              text: m.text,
              createdAt: m.createdAt,
              attachments: m.attachments.map(({ id, filename, contentType, size }) => ({ id, filename, contentType, size })),
            })
          ),
      };
    },

    /**
     * A file for a message the customer is still writing: pass its id to `create` or `reply`. Only
     * the person who uploaded it can send it, so `userId` comes from your session.
     */
    async upload(input: { userId: string; filename: string; contentType: string; bytes: Uint8Array }) {
      if (!input.userId) throw new SupportError("forbidden", "Sign in first.");
      const { id, filename, contentType, size } = await storeUpload(
        { ...input, ticketId: null, uploadedBy: input.userId },
        Math.min(PORTAL_FILES.maxBytes, maxAttachmentBytes)
      );
      return { id, filename, contentType, size };
    },

    /** A request written in your app. Replies go out by email on `portalChannelId`. */
    create: (input: PortalRequest) => createPortalTicket(input, null),

    /**
     * The Ask box: an instant answer for a signed-in customer, from your knowledge, your approved
     * answers and their own account. `customerId` and `userId` come from your session, never from
     * the browser: they decide whose account is read. Answers "handoff" when it can't answer, or
     * when the customer asks for a person.
     */
    async ask(input: { customerId: string; userId: string; question: string; sessionId?: string | null; /** The language the customer uses the product in, for the labels the answer names. */ language?: string | null }): Promise<AskResult> {
      if (!input.customerId || !input.userId) throw new SupportError("forbidden", "Sign in to ask a question.");
      if (!ai || !(await askEnabled())) throw new SupportError("invalid", "Instant answers aren't available right now.");
      return ai.selfServe.ask(input);
    },

    /** The customer's thumbs-up or thumbs-down on an answer. */
    async rateAnswer(input: { customerId: string; userId: string; sessionId: string; helpful: boolean }) {
      if (!input.customerId || !input.userId) throw new SupportError("forbidden", "Sign in first.");
      if (!ai) throw new SupportError("invalid", "Instant answers aren't available right now.");
      await ai.selfServe.rate(input);
    },

    /**
     * Hands an Ask conversation to your team as a ticket: the customer's question (or `text`, when
     * they reworded it) as the message, and a note for the agent with what was asked, what AI
     * answered and the sources it used.
     */
    async escalate(input: { customerId: string; userId: string; email: string; name: string | null; locale?: string | null; sessionId: string; text?: string }) {
      if (!input.customerId || !input.userId) throw new SupportError("forbidden", "Sign in first.");
      if (!ai) throw new SupportError("invalid", "Instant answers aren't available right now.");
      const context = await ai.selfServe.handOff(input);
      const created = await createPortalTicket({ ...input, subject: context.subject, text: input.text?.trim() || context.text }, context.note);
      try {
        await ai.selfServe.handedOff({ sessionId: input.sessionId, ticketId: created.id });
      } catch (error) {
        log("warn", "ai: recording a hand-off failed", { ticketId: created.id, error: String(error) });
      }
      return created;
    },

    async reply(input: {
      ticketId: string;
      customerId: string;
      userId: string;
      email: string;
      name: string | null;
      onlyOwn?: boolean;
      text: string;
      /** From `portal.upload`. */
      attachmentIds?: string[];
    }) {
      const ticket = await portalTicket({ ...input, userId: input.onlyOwn ? input.userId : null });
      const text = input.text.trim();
      if (!text) throw new SupportError("invalid", "Write a message first.");
      const attachments = await portalFiles(input);
      const at = now();
      const message = await store.transaction((tx) =>
        insertPortalMessage(tx, portalMessage(ticket.id, ticket.channelId, input.userId, input.email, input.name, ticket.subject, text, at), attachments)
      );
      const reopened = ticket.status === "solved";
      const updated = await store.updateTicket(ticket.id, {
        status: "open",
        waitingSince: ticket.waitingSince ?? at,
        lastInboundAt: at,
        lastMessageAt: at,
        solvedAt: null,
        preview: snippet(text),
        previewKind: "inbound",
        previewAuthorId: null,
      });
      if (reopened) await store.insertEvent({ ticketId: ticket.id, type: "reopened", actorId: input.userId, data: {}, createdAt: at });
      await store.markRead(ticket.id, input.userId, at);
      await trackSla(ticket.id);
      const contact = (await store.getContact(ticket.contactId))!;
      await customerWrote("ticket.customer_replied", updated, message, contact);
      return { id: message.id };
    },
  };

  type PortalRequest = {
    customerId: string;
    userId: string;
    email: string;
    name: string | null;
    locale?: string | null;
    subject: string;
    text: string;
    /** From `portal.upload`. */
    attachmentIds?: string[];
  };

  /** What a customer attached to a message: their own uploads, none of them sent before. */
  async function portalFiles({ userId, attachmentIds }: { userId: string; attachmentIds?: string[] }) {
    const ids = [...new Set(attachmentIds ?? [])];
    if (ids.length > PORTAL_FILES.maxCount) throw new SupportError("invalid", `A message can carry up to ${PORTAL_FILES.maxCount} files.`);
    return loadUploads(null, ids, null, userId);
  }

  async function insertPortalMessage(tx: SupportStore, input: ReturnType<typeof portalMessage>, attachments: Attachment[]): Promise<Message> {
    const message = (await tx.insertMessage(input))!;
    await tx.linkAttachments(attachments.map((a) => a.id), message.id);
    return { ...message, attachments };
  }

  async function askEnabled() {
    if (!ai) return false;
    try {
      return await ai.selfServe.enabled();
    } catch (error) {
      log("warn", "ai: self-serve isn't available (is 0007_proactive applied?)", { error: String(error) });
      return false;
    }
  }

  /** `note`: what a hand-off from the Ask box leaves for the agent, written before anyone is told about the ticket. */
  async function createPortalTicket(input: PortalRequest, note: string | null) {
    {
      const channelId = options.portalChannelId;
      const ch = channelId ? channel(channelId) : null;
      if (!ch) {
        log("error", "portal request refused: set portalChannelId to a configured email channel");
        throw new SupportError("invalid", "Support requests aren't available right now. Email us instead.");
      }
      const subject = input.subject.trim();
      const text = input.text.trim();
      if (!subject || !text) throw new SupportError("invalid", "Add a subject and a message.");
      const attachments = await portalFiles(input);
      const identity = normalizeIdentity("email", input.email);
      const existing = await store.findContactByIdentity(identity);
      const contact =
        existing ??
        (await store.createContact({
          name: input.name,
          customerId: input.customerId,
          userId: input.userId,
          locale: input.locale ?? null,
          identities: [identity],
        }));
      if (existing && (existing.userId !== input.userId || existing.customerId !== input.customerId)) {
        await store.updateContact(existing.id, { userId: input.userId, customerId: input.customerId });
      }
      const at = now();
      const result = await store.transaction(async (tx) => {
        const ticket = await tx.createTicket({
          channelId: ch.id,
          subject,
          status: "open",
          contactId: contact.id,
          customerId: input.customerId,
          assigneeId: null,
          replyToken: randomToken(),
          providerThreadId: null,
          createdAt: at,
        });
        await tx.insertEvent({ ticketId: ticket.id, type: "created", actorId: input.userId, data: {}, createdAt: at });
        const message = await insertPortalMessage(tx, portalMessage(ticket.id, ch.id, input.userId, input.email, input.name, subject, text, at), attachments);
        const updated = await tx.updateTicket(ticket.id, {
          waitingSince: at,
          lastInboundAt: at,
          lastMessageAt: at,
          preview: snippet(text),
          previewKind: "inbound",
        });
        await tx.markRead(ticket.id, input.userId, at);
        if (note) {
          await tx.insertMessage({
            ticketId: ticket.id,
            kind: "note",
            channelId: null,
            authorId: null,
            from: null,
            to: [],
            cc: [],
            subject: null,
            text: note,
            fullText: null,
            html: null,
            rfcMessageId: null,
            inReplyTo: null,
            references: [],
            providerMessageId: null,
            deliveryStatus: null,
            deliveryError: null,
            auto: false,
            source: "portal",
            createdAt: new Date(at.getTime() + 1),
          });
        }
        return { ticket: updated, message };
      });
      await trackSla(result.ticket.id);
      const fresh = (await store.getContact(contact.id))!;
      await customerWrote("ticket.created", result.ticket, result.message, fresh);
      return { id: result.ticket.id };
    }
  }

  function portalMessage(
    ticketId: string,
    channelId: string,
    userId: string,
    email: string,
    name: string | null,
    subject: string | null,
    text: string,
    at: Date
  ) {
    return {
      ticketId,
      kind: "inbound" as const,
      channelId,
      authorId: userId,
      from: { address: email, name },
      to: [],
      cc: [],
      subject,
      text,
      fullText: text,
      html: null,
      rfcMessageId: null,
      inReplyTo: null,
      references: [],
      // Portal messages have no provider id; a random one keeps the (channel, provider id) key unique.
      providerMessageId: `portal:${crypto.randomUUID()}`,
      deliveryStatus: null,
      deliveryError: null,
      auto: false,
      source: "portal" as const,
      createdAt: at,
    };
  }

  // -------------------------------------------------------------- webhooks

  /** Handles `POST /…/webhooks/:channelId` (and GET for providers that verify with a challenge). */
  async function handleWebhook(channelId: string, request: Request): Promise<Response> {
    const ch = channel(channelId);
    if (!ch?.webhook) return new Response("Not found", { status: 404 });
    let result;
    try {
      result = await ch.webhook(request);
    } catch (error) {
      if (error instanceof WebhookError) {
        log("warn", "webhook rejected", { channelId, reason: error.message });
        return new Response(error.message, { status: error.status });
      }
      log("error", "webhook parsing failed", { channelId, error: String(error) });
      return new Response("Could not process the webhook", { status: 500 });
    }
    try {
      for (const event of result.events) await ingest(ch.id, event);
    } catch (error) {
      // A 5xx makes the provider redeliver; ingestion is idempotent.
      log("error", "webhook ingestion failed", { channelId, error: String(error) });
      return new Response("Could not process the webhook", { status: 500 });
    }
    return result.response ?? new Response(null, { status: 200 });
  }

  /**
   * Your product noticed something a customer should hear about before they ask: payouts failing,
   * webhooks erroring, a document expiring. With AI, it becomes a drafted message in the inbox's
   * Outreach queue, for an agent to send, edit or dismiss. A signal that isn't acted on says why.
   */
  async function signal(input: SignalInput): Promise<SignalResult> {
    if (!ai) {
      log("warn", "signal ignored: configure `ai` to turn signals into outreach", { kind: input.kind });
      return { status: "suppressed", reason: "unavailable" };
    }
    return ai.signal(input);
  }

  /**
   * Run every few minutes: polls channels, renews subscriptions, sends scheduled replies and
   * follow-ups that are due, fails sends that never finished, removes old reply addresses, and with Copilot, retries
   * answers emailed to an alert.
   */
  async function runScheduled() {
    const summary: Record<string, string> = {};
    for (const ch of options.channels) {
      if (!ch.sync) continue;
      const state = await store.getChannelState(ch.id);
      try {
        const result = await ch.sync(state);
        for (const event of result.events) await ingest(ch.id, event);
        await store.setChannelState(ch.id, result.state, null);
        summary[ch.id] = `${result.events.length} events`;
      } catch (error) {
        await store.setChannelState(ch.id, state ?? {}, String(error).slice(0, 500));
        log("error", "channel sync failed", { channelId: ch.id, error: String(error) });
        summary[ch.id] = "failed";
      }
    }
    // After the channels: a customer's message that just arrived holds a reply scheduled before it.
    let scheduled: Awaited<ReturnType<typeof sendDueReplies>> | null = null;
    try {
      scheduled = await sendDueReplies();
    } catch (error) {
      log("warn", "sending scheduled replies failed (is 0012_scheduled_replies applied?)", { error: String(error) });
    }
    // After scheduled replies: one that just went out is what the follow-ups count from.
    let followUps: Awaited<ReturnType<typeof sendDueFollowUps>> | null = null;
    try {
      followUps = await sendDueFollowUps();
    } catch (error) {
      log("warn", "sending follow-ups failed (is 0013_follow_ups applied?)", { error: String(error) });
    }
    // After both: a reply that just went out has met its target.
    let sla: Awaited<ReturnType<typeof checkSla>> | null = null;
    try {
      sla = await checkSla();
    } catch (error) {
      log("warn", "checking SLAs failed (is 0015_sla applied?)", { error: String(error) });
    }
    try {
      await store.deleteAgentTokens(new Date(now().getTime() - AGENT_TOKEN_KEEP_DAYS * DAY));
    } catch (error) {
      log("warn", "removing old reply addresses failed (is 0010_reply_by_email applied?)", { error: String(error) });
    }
    let auditDeleted = 0;
    try {
      auditDeleted = await store.deleteAudit(new Date(now().getTime() - (await auditSettings()).retentionDays * DAY));
    } catch (error) {
      log("warn", "removing old audit entries failed (is 0014_audit applied?)", { error: String(error) });
    }
    const stale = await store.listStaleQueued(new Date(now().getTime() - 10 * 60_000));
    for (const message of stale) {
      await store.updateMessage(message.id, { deliveryStatus: "failed", deliveryError: "Sending didn't finish. Try again." });
    }
    let aiSummary: Record<string, unknown> | undefined;
    if (ai) {
      let emailedAnswers = 0;
      try {
        emailedAnswers = await retryAgentAnswers();
      } catch (error) {
        log("warn", "retrying answers sent by email failed (is 0010_reply_by_email applied?)", { error: String(error) });
      }
      try {
        aiSummary = await ai.runScheduled();
      } catch (error) {
        log("error", "ai: scheduled work failed", { error: String(error) });
        aiSummary = { error: String(error) };
      }
      if (emailedAnswers) aiSummary = { ...aiSummary, emailedAnswers };
    }
    const scheduledSummary = scheduled && scheduled.sent + scheduled.held + scheduled.failed > 0 ? { scheduled } : {};
    const followUpSummary = followUps && followUps.sent + followUps.solved + followUps.skipped > 0 ? { followUps } : {};
    return {
      channels: summary,
      staleFailed: stale.length,
      ...scheduledSummary,
      ...followUpSummary,
      ...(sla && sla.warned + sla.breached > 0 ? { sla } : {}),
      ...(auditDeleted ? { auditDeleted } : {}),
      ...(aiSummary ? { ai: aiSummary } : {}),
    };
  }

  // ------------------------------------- saved replies, macros, tags and fields

  /** A read of the library's tables. A store without them (0016 not applied) reads as empty. */
  async function libraryRead<T>(fallback: T, read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      log("warn", "saved replies, macros, tags or fields couldn't be read (is 0016_library applied?)", { error: String(error) });
      return fallback;
    }
  }

  /** The team's saved replies and the agent's own, by title. Every role reads them. */
  function listSavedReplies(input: { agentId: string }) {
    return libraryRead<SavedReply[]>([], () => store.listSavedReplies(input.agentId));
  }

  /**
   * Creates a saved reply, or changes the one `id` names. `personal`: only this agent sees it, and
   * any agent may keep their own; the team's need "library". A personal reply is only ever changed
   * by its owner. Shortcuts are unique among the replies an agent sees.
   */
  async function saveSavedReply(input: {
    id?: string | null;
    title: string;
    body: string;
    shortcut?: string | null;
    personal?: boolean;
    agentId: string;
    context?: RequestContext | null;
  }): Promise<SavedReply> {
    const existing = input.id ? await store.getSavedReply(input.id) : null;
    // Someone else's personal reply doesn't exist for this agent.
    if (input.id && (!existing || (existing.ownerId && existing.ownerId !== input.agentId))) throw new SupportError("not_found", "That saved reply no longer exists.");
    const personal = input.personal ?? Boolean(existing?.ownerId);
    // The team's replies, and turning one into or out of the team's, need "library".
    await authorize(input.agentId, personal && (!existing || existing.ownerId) ? null : "library", input.context);
    const checked = checkSavedReply(input);
    if ("error" in checked) throw new SupportError("invalid", checked.error);
    const visible = await store.listSavedReplies(input.agentId);
    if (!existing && visible.length >= LIBRARY_LIMITS.savedReplies) throw new SupportError("invalid", `You can keep up to ${LIBRARY_LIMITS.savedReplies} saved replies.`);
    const clash = checked.reply.shortcut && visible.find((r) => r.shortcut === checked.reply.shortcut && r.id !== existing?.id);
    if (clash) throw new SupportError("invalid", `"${clash.title}" already uses /${checked.reply.shortcut}.`);
    const ownerId = personal ? input.agentId : null;
    const at = now();
    const saved = existing
      ? await store.updateSavedReply(existing.id, { ...checked.reply, ownerId }, at)
      : await store.insertSavedReply({ ...checked.reply, ownerId, createdBy: input.agentId }, at);
    if (!saved) throw new SupportError("not_found", "That saved reply no longer exists.");
    const summary = (r: Pick<SavedReply, "title" | "shortcut" | "ownerId">) => ({ title: r.title, shortcut: r.shortcut, personal: Boolean(r.ownerId) });
    await record({
      agentId: input.agentId,
      action: existing ? "saved_reply.updated" : "saved_reply.created",
      targetType: "saved_reply",
      targetId: saved.id,
      data: existing ? { ...changes(summary(existing), summary(saved)), ...(existing.body !== saved.body ? { body: { characters: saved.body.length } } : {}) } : summary(saved),
      context: input.context,
    });
    return saved;
  }

  async function deleteSavedReply(input: { id: string; agentId: string; context?: RequestContext | null }) {
    const existing = await store.getSavedReply(input.id);
    if (!existing || (existing.ownerId && existing.ownerId !== input.agentId)) throw new SupportError("not_found", "That saved reply no longer exists.");
    await authorize(input.agentId, existing.ownerId ? null : "library", input.context);
    await store.deleteSavedReply(existing.id);
    await record({ agentId: input.agentId, action: "saved_reply.deleted", targetType: "saved_reply", targetId: existing.id, data: { title: existing.title, personal: Boolean(existing.ownerId) }, context: input.context });
  }

  /** The team's macros, by name. Every role reads them; applying each action needs its own permission. */
  function listMacros() {
    return libraryRead<Macro[]>([], () => store.listMacros());
  }

  /** Creates a macro, or changes the one `id` names. Needs "library". See `checkMacro` for what's refused. */
  async function saveMacro(input: { id?: string | null; name: string; actions: MacroAction[]; agentId: string; context?: RequestContext | null }): Promise<Macro> {
    await authorize(input.agentId, "library", input.context);
    const existing = input.id ? await store.getMacro(input.id) : null;
    if (input.id && !existing) throw new SupportError("not_found", "That macro no longer exists.");
    const checked = checkMacro(input, { fields: await store.listFields(), agentIds: [...(await agentsById()).keys()] });
    if ("error" in checked) throw new SupportError("invalid", checked.error);
    if (!existing && (await store.listMacros()).length >= LIBRARY_LIMITS.macros) throw new SupportError("invalid", `You can keep up to ${LIBRARY_LIMITS.macros} macros.`);
    const at = now();
    const saved = existing ? await store.updateMacro(existing.id, checked.macro, at) : await store.insertMacro({ ...checked.macro, createdBy: input.agentId }, at);
    if (!saved) throw new SupportError("not_found", "That macro no longer exists.");
    const types = (m: Pick<Macro, "actions">) => m.actions.map((a) => a.type).join(", ");
    await record({
      agentId: input.agentId,
      action: existing ? "macro.updated" : "macro.created",
      targetType: "macro",
      targetId: saved.id,
      data: existing ? changes({ name: existing.name, actions: types(existing) }, { name: saved.name, actions: types(saved) }) : { name: saved.name, actions: types(saved) },
      context: input.context,
    });
    return saved;
  }

  async function deleteMacro(input: { id: string; agentId: string; context?: RequestContext | null }) {
    await authorize(input.agentId, "library", input.context);
    const existing = await store.getMacro(input.id);
    if (!existing) throw new SupportError("not_found", "That macro no longer exists.");
    await store.deleteMacro(existing.id);
    await record({ agentId: input.agentId, action: "macro.deleted", targetType: "macro", targetId: existing.id, data: { name: existing.name }, context: input.context });
  }

  /** What each variable of a template stands for on this ticket, for `agentId`: see `templateValues`. */
  async function variablesFor(ticket: Ticket, agentId: string, known?: { contact?: Contact | null; customer?: CustomerSummary | null; fields?: FieldView[] }) {
    const contact = known?.contact !== undefined ? known.contact : await store.getContact(ticket.contactId);
    const customer =
      known?.customer !== undefined ? known.customer : ticket.customerId ? ((await directory.getCustomers([ticket.customerId]).catch(() => []))[0] ?? null) : null;
    const agent = (await agentsById().catch(() => new Map<string, Agent>())).get(agentId) ?? null;
    const fields = known?.fields ?? (await fieldViews(ticket));
    return templateValues({ contact, customer, agent, ticket, fields });
  }

  /**
   * Applies a macro to a ticket. Tags and fields change first, then the assignee and the status,
   * then the note, each through its own method: every one needs its permission (checked before
   * anything changes) and is recorded as usual. Reply text is never sent: with `fillReply` it comes
   * back filled in for the reply box, and a status in the same macro comes back too, for the reply
   * to be sent with, instead of being applied now. Without `fillReply` (bulk actions, your own API)
   * reply text is left out.
   */
  async function applyMacro(input: { ticketId: string; macroId: string; agentId: string; fillReply?: boolean; context?: RequestContext | null }) {
    const macro = await store.getMacro(input.macroId);
    if (!macro) throw new SupportError("not_found", "That macro no longer exists.");
    let ticket = await getTicketOrThrow(input.ticketId);
    const of = <T extends MacroActionType>(type: T) => macro.actions.filter((a): a is Extract<MacroAction, { type: T }> => a.type === type);
    const replyAction = of("reply")[0] ?? null;
    const fillReply = Boolean(input.fillReply && replyAction && (await allowed(input.agentId, "reply")));
    const statusAction = of("status")[0] ?? null;
    const deferStatus = Boolean(fillReply && statusAction);
    // Every permission first, so a macro is applied whole or refused.
    const needs = new Set<SupportPermission>();
    if (of("addTags").length || of("removeTags").length || of("setField").length) needs.add("tag");
    if (of("assign").length) needs.add("assign");
    if (statusAction && !deferStatus && statusAction.status !== ticket.status) needs.add(ticket.status === "spam" ? "spam" : "status");
    if (of("note").length) needs.add("note");
    if (!needs.size && !fillReply) await authorize(input.agentId, null, input.context);
    for (const permission of needs) await authorize(input.agentId, permission, input.context);

    const applied: MacroActionType[] = [];
    const add = of("addTags").flatMap((a) => a.tags);
    const remove = of("removeTags").flatMap((a) => a.tags);
    if (add.length || remove.length) {
      await setTags({ ticketId: ticket.id, add, remove, agentId: input.agentId, context: input.context });
      if (add.length) applied.push("addTags");
      if (remove.length) applied.push("removeTags");
    }
    for (const action of of("setField")) {
      // A customer field on a ticket without a customer has nowhere to go: it's skipped.
      const field = (await store.listFields()).find((f) => f.key === action.key);
      if (!field || (field.appliesTo === "customer" && !ticket.customerId)) continue;
      await setField({ ticketId: ticket.id, key: action.key, value: action.value, agentId: input.agentId, context: input.context });
      if (!applied.includes("setField")) applied.push("setField");
    }
    const assignAction = of("assign")[0];
    if (assignAction) {
      const assigneeId = assignAction.assignee === "me" ? input.agentId : assignAction.assignee;
      ticket = await assign({ ticketId: ticket.id, assigneeId, actorId: input.agentId, context: input.context });
      applied.push("assign");
    }
    if (statusAction && !deferStatus) {
      ticket = await setStatus({ ticketId: ticket.id, status: statusAction.status, actorId: input.agentId, context: input.context });
      applied.push("status");
    }
    const needsValues = of("note").length > 0 || fillReply;
    const values = needsValues ? await variablesFor(ticket, input.agentId) : {};
    const note = of("note")[0];
    if (note) {
      await addNote({ ticketId: ticket.id, agentId: input.agentId, text: renderTemplate(note.text, values), context: input.context });
      applied.push("note");
    }
    await record({
      agentId: input.agentId,
      action: "macro.applied",
      targetType: "macro",
      targetId: macro.id,
      ticketId: ticket.id,
      data: { name: macro.name, applied: applied.join(", "), reply: fillReply },
      context: input.context,
    });
    return {
      ticket,
      /** The macro's reply text filled in for this ticket, for the reply box. Null without `fillReply`. */
      reply: fillReply ? renderTemplate(replyAction!.text, values) : null,
      /** The status to send that reply with, when the macro sets one. */
      status: deferStatus ? statusAction!.status : null,
      tags: await libraryRead<string[]>([], async () => (await store.getTicketTags([ticket.id])).get(ticket.id) ?? []),
      applied,
    };
  }

  /** The tags on the team's list and the tags in use, most used first, then the rest of the list by name. */
  async function listTags(): Promise<TagSummary[]> {
    return libraryRead<TagSummary[]>([], async () => {
      const team = (await store.getTeamTags()) ?? [];
      const used = await store.countTags(LIBRARY_LIMITS.teamTags);
      const counted = new Map(used.map((row) => [row.tag, row.tickets]));
      return [
        ...used.map((row) => ({ tag: row.tag, team: team.includes(row.tag), tickets: row.tickets })),
        ...team.filter((tag) => !counted.has(tag)).sort().map((tag) => ({ tag, team: true, tickets: 0 })),
      ];
    });
  }

  /** Replaces the team's tag list: the tags the picker suggests. Needs "library". Tags on tickets stay. */
  async function updateTags(input: { tags: string[]; agentId: string; context?: RequestContext | null }) {
    await authorize(input.agentId, "library", input.context);
    const checked = normalizeTags(input.tags);
    if ("error" in checked) throw new SupportError("invalid", checked.error);
    if (checked.tags.length > LIBRARY_LIMITS.teamTags) throw new SupportError("invalid", `The tag list holds up to ${LIBRARY_LIMITS.teamTags} tags.`);
    const before = (await store.getTeamTags()) ?? [];
    await store.saveTeamTags(checked.tags, input.agentId, now());
    await record({
      agentId: input.agentId,
      action: "settings.tags",
      targetType: "setting",
      targetId: "tags",
      data: { added: checked.tags.filter((t) => !before.includes(t)), removed: before.filter((t) => !checked.tags.includes(t)) },
      context: input.context,
    });
    return checked.tags;
  }

  /** Adds and removes a ticket's tags (normalized: lowercase, trimmed). Needs "tag". Returns its tags. */
  async function setTags(input: { ticketId: string; add?: string[]; remove?: string[]; agentId: string; context?: RequestContext | null }) {
    await authorize(input.agentId, "tag", input.context);
    const ticket = await getTicketOrThrow(input.ticketId);
    const add = normalizeTags(input.add ?? []);
    if ("error" in add) throw new SupportError("invalid", add.error);
    const remove = normalizeTags(input.remove ?? []);
    if ("error" in remove) throw new SupportError("invalid", remove.error);
    const current = (await store.getTicketTags([ticket.id])).get(ticket.id) ?? [];
    const added = add.tags.filter((tag) => !current.includes(tag) && !remove.tags.includes(tag));
    const removed = remove.tags.filter((tag) => current.includes(tag));
    if (current.length - removed.length + added.length > LIBRARY_LIMITS.ticketTags) throw new SupportError("invalid", `A ticket can have up to ${LIBRARY_LIMITS.ticketTags} tags.`);
    if (!added.length && !removed.length) return current;
    await store.changeTicketTags(ticket.id, { add: added, remove: removed }, now());
    await record({ agentId: input.agentId, action: "ticket.tagged", targetType: "ticket", targetId: ticket.id, ticketId: ticket.id, data: { added, removed }, context: input.context });
    return [...current.filter((tag) => !removed.includes(tag)), ...added];
  }

  /** The team's custom fields, in order. */
  function listFields() {
    return libraryRead<FieldDefinition[]>([], () => store.listFields());
  }

  /**
   * Creates a custom field, or changes the label, options and order of the one `key` names.
   * Needs "library". A new field without `key` gets one from its label. A field's type and what it
   * applies to never change: values already saved are in its format.
   */
  async function saveField(input: {
    key?: string | null;
    label: string;
    type: FieldType;
    appliesTo: FieldScope;
    choices?: string[];
    position?: number;
    agentId: string;
    context?: RequestContext | null;
  }): Promise<FieldDefinition> {
    await authorize(input.agentId, "library", input.context);
    const fields = await store.listFields();
    const existing = input.key ? fields.find((f) => f.key === input.key) : undefined;
    let key = input.key?.trim() || fieldKeyFrom(input.label);
    if (!input.key) for (let n = 2; fields.some((f) => f.key === key); n++) key = `${fieldKeyFrom(input.label).slice(0, LIBRARY_LIMITS.fieldKey - 4)}_${n}`;
    const checked = checkFieldDefinition({ ...input, key });
    if ("error" in checked) throw new SupportError("invalid", checked.error);
    if (existing && (existing.type !== checked.field.type || existing.appliesTo !== checked.field.appliesTo)) {
      throw new SupportError("invalid", "A field's type and what it applies to can't change. Create another field instead.");
    }
    if (!existing && fields.length >= LIBRARY_LIMITS.fields) throw new SupportError("invalid", `You can have up to ${LIBRARY_LIMITS.fields} fields.`);
    const position = input.position ?? existing?.position ?? Math.max(-1, ...fields.map((f) => f.position)) + 1;
    const saved = await store.saveField({ ...checked.field, position }, now());
    const summary = (f: Pick<FieldDefinition, "label" | "type" | "appliesTo" | "choices">) => ({ label: f.label, type: f.type, appliesTo: f.appliesTo, choices: f.choices.join(", ") });
    await record({
      agentId: input.agentId,
      action: existing ? "field.updated" : "field.created",
      targetType: "field",
      targetId: saved.key,
      data: existing ? changes(summary(existing), summary(saved)) : summary(saved),
      context: input.context,
    });
    return saved;
  }

  /** Deletes a custom field and every value saved for it. Needs "library". Macros that set it must be changed first. */
  async function deleteField(input: { key: string; agentId: string; context?: RequestContext | null }) {
    await authorize(input.agentId, "library", input.context);
    const field = (await store.listFields()).find((f) => f.key === input.key);
    if (!field) throw new SupportError("not_found", "That field no longer exists.");
    const using = (await store.listMacros()).filter((m) => m.actions.some((a) => a.type === "setField" && a.key === field.key));
    if (using.length) throw new SupportError("invalid", `${using.map((m) => `"${m.name}"`).join(", ")} ${using.length > 1 ? "set" : "sets"} this field. Change ${using.length > 1 ? "them" : "it"} first.`);
    await store.deleteField(field.key);
    await record({ agentId: input.agentId, action: "field.deleted", targetType: "field", targetId: field.key, data: { label: field.label }, context: input.context });
  }

  /**
   * Sets a custom field on a ticket, or on its customer for a customer field (every ticket of the
   * customer shows it). `value` null or "" clears it. Needs "tag". Returns the field with its value.
   */
  async function setField(input: { ticketId: string; key: string; value: string | number | null; agentId: string; context?: RequestContext | null }): Promise<FieldView> {
    await authorize(input.agentId, "tag", input.context);
    const ticket = await getTicketOrThrow(input.ticketId);
    const field = (await store.listFields()).find((f) => f.key === input.key);
    if (!field) throw new SupportError("not_found", "That field no longer exists.");
    const checked = checkFieldValue(field, input.value);
    if ("error" in checked) throw new SupportError("invalid", checked.error);
    const subjectId = field.appliesTo === "ticket" ? ticket.id : ticket.customerId;
    if (!subjectId) throw new SupportError("invalid", `${field.label} belongs to the customer. Link this ticket to a customer first.`);
    const before = (await store.getFieldValues(field.appliesTo, [subjectId])).find((v) => v.key === field.key)?.value ?? null;
    const view = { key: field.key, label: field.label, type: field.type, appliesTo: field.appliesTo, choices: field.choices, value: checked.value };
    if (before === checked.value) return view;
    await store.setFieldValue({ subjectType: field.appliesTo, subjectId, key: field.key, value: checked.value, by: input.agentId, at: now() });
    await record({
      agentId: input.agentId,
      action: field.appliesTo === "ticket" ? "ticket.field_set" : "customer.field_set",
      targetType: field.appliesTo === "ticket" ? "ticket" : "customer",
      targetId: subjectId,
      ticketId: ticket.id,
      data: { [field.key]: { from: before, to: checked.value } },
      context: input.context,
    });
    return view;
  }

  /** Every field with the ticket's value, or its customer's for a customer field. */
  async function fieldViews(ticket: Ticket): Promise<FieldView[]> {
    return libraryRead<FieldView[]>([], async () => {
      const fields = await store.listFields();
      if (!fields.length) return [];
      const own = await store.getFieldValues("ticket", [ticket.id]);
      const customer = ticket.customerId && fields.some((f) => f.appliesTo === "customer") ? await store.getFieldValues("customer", [ticket.customerId]) : [];
      return fields.map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        appliesTo: f.appliesTo,
        choices: f.choices,
        value: (f.appliesTo === "ticket" ? own : customer).find((v) => v.key === f.key)?.value ?? null,
      }));
    });
  }

  /** Insights' tags and choice fields: tickets opened in the period, and the period before for tags. */
  async function libraryTotals(from: Date, to: Date, previousFrom: Date) {
    return libraryRead({ tags: [] as { tag: string; tickets: number; before: number }[], fields: [] as { key: string; label: string; appliesTo: FieldScope; values: { value: string; tickets: number }[] }[] }, async () => {
      const choiceFields = (await store.listFields()).filter((f) => f.type === "choice");
      const current = await store.libraryCounts({ from, to }, choiceFields);
      const previous = current.tags.length ? await store.libraryCounts({ from: previousFrom, to: from }, []) : { tags: [] };
      const before = new Map(previous.tags.map((row) => [row.tag, row.tickets]));
      return {
        tags: current.tags.map((row) => ({ ...row, before: before.get(row.tag) ?? 0 })),
        fields: choiceFields
          .map((f) => ({
            key: f.key,
            label: f.label,
            appliesTo: f.appliesTo,
            // In the field's own order, with the values no longer among its options after them.
            values: current.fields
              .filter((row) => row.key === f.key)
              .sort((a, b) => (f.choices.indexOf(a.value) + 1 || 999) - (f.choices.indexOf(b.value) + 1 || 999) || b.tickets - a.tickets)
              .map(({ value, tickets }) => ({ value, tickets })),
          }))
          .filter((f) => f.values.length > 0),
      };
    });
  }

  // -------------------------------------------------------------- audit log

  type AuditFilters = {
    /** An agent's id, or "system", "autopilot" or "follow-ups". */
    actor?: string;
    /** An action, or with a trailing ".", every action that starts with it ("settings."). */
    action?: string;
    /** A ticket's id, or the id of what an entry is about. */
    target?: string;
    from?: Date | string;
    to?: Date | string;
  };

  function auditQuery(filters: AuditFilters) {
    const date = (value: Date | string | undefined, name: string) => {
      if (value === undefined || value === null || value === "") return undefined;
      const parsed = new Date(value);
      if (!Number.isFinite(parsed.getTime())) throw new SupportError("invalid", `Choose a valid ${name} date.`);
      return parsed;
    };
    const actor = filters.actor?.trim() || undefined;
    const kind = actor && actor !== "agent" && actor !== "email" && AUDIT_ACTORS.includes(actor as AuditActor) ? (actor as AuditActor) : undefined;
    return {
      ...(kind ? { actor: kind } : actor ? { agentId: actor } : {}),
      action: filters.action?.trim() || undefined,
      target: filters.target?.trim() || undefined,
      from: date(filters.from, "start"),
      to: date(filters.to, "end"),
    };
  }

  const agentRef = (agents: Map<string, Agent>, id: string | null) => (id ? { id, name: agents.get(id)?.name ?? null } : null);

  /**
   * The audit log, newest first, 50 at a time (up to 200): `next` is the cursor for the page after.
   * Admins only (the "audit" permission). Filters: `actor` (an agent's id, or "system", "autopilot"
   * or "follow-ups"), `action` (exact, or a prefix ending in "."), `target` (a ticket's id or the
   * id of what an entry is about), `from` and `to`.
   */
  async function listAudit(input: AuditFilters & { agentId: string; cursor?: string | null; limit?: number; context?: RequestContext | null }) {
    await authorize(input.agentId, "audit", input.context);
    const before = input.cursor ? readAuditCursor(input.cursor) : null;
    if (input.cursor && !before) throw new SupportError("invalid", "That page no longer exists. Start from the first page.");
    const limit = Math.min(Math.max(Math.round(input.limit ?? 50), 1), 200);
    const rows = await store.listAudit({ ...auditQuery(input), before: before ?? undefined, limit: limit + 1 });
    const agents = await agentsById().catch(() => new Map<string, Agent>());
    const items = rows.slice(0, limit).map((entry) => ({ ...entry, agent: agentRef(agents, entry.agentId) }));
    return { items, next: rows.length > limit ? auditCursor(rows[limit - 1]!) : null };
  }

  /**
   * The audit log as CSV, newest first, up to 10,000 entries with the same filters as `listAudit`.
   * Admins only. The export is itself recorded, with its filters.
   */
  async function exportAudit(input: AuditFilters & { agentId: string; context?: RequestContext | null }) {
    await authorize(input.agentId, "audit", input.context);
    const query = auditQuery(input);
    const entries: AuditEntry[] = [];
    let before: { at: Date; id: string } | undefined;
    while (entries.length < AUDIT_EXPORT_MAX) {
      const limit = Math.min(1000, AUDIT_EXPORT_MAX - entries.length);
      const page = await store.listAudit({ ...query, before, limit });
      entries.push(...page);
      if (page.length < limit) break;
      before = { at: page.at(-1)!.at, id: page.at(-1)!.id };
    }
    const agents = await agentsById().catch(() => new Map<string, Agent>());
    const csv = auditCsv(entries, new Map([...agents].map(([id, agent]) => [id, agent.name])));
    await record({
      agentId: input.agentId,
      action: "audit.exported",
      data: { rows: entries.length, filters: { actor: input.actor ?? null, action: query.action ?? null, target: query.target ?? null, from: query.from ?? null, to: query.to ?? null } },
      context: input.context,
    });
    return { filename: `audit-${now().toISOString().slice(0, 10)}.csv`, csv, rows: entries.length, truncated: entries.length >= AUDIT_EXPORT_MAX };
  }

  /** How long entries are kept and whether ticket views are recorded. */
  function getAuditSettings(): Promise<AuditSettings> {
    return auditSettings();
  }

  /** Admins only. `retentionDays` 30 to 3650; old entries go on the next `runScheduled`. */
  async function updateAuditSettings(input: Partial<AuditSettings> & { agentId: string; context?: RequestContext | null }): Promise<AuditSettings> {
    await authorize(input.agentId, "audit", input.context);
    const current = await auditSettings();
    const checked = checkAuditSettings({ retentionDays: input.retentionDays ?? current.retentionDays, views: input.views ?? current.views });
    if ("error" in checked) throw new SupportError("invalid", checked.error);
    await store.transaction(async (tx) => {
      await tx.saveAuditSettings(checked.settings, input.agentId, now());
      await record({ agentId: input.agentId, action: "settings.audit", targetType: "setting", targetId: "audit", data: changes(current, checked.settings), context: input.context }, tx);
    });
    return checked.settings;
  }

  /**
   * Records that someone signed in to your app but isn't on the support team was refused.
   * `createSupportHandler` calls it for each 403; call it from your own API layer the same way.
   * At most one entry per person every 30 minutes.
   */
  async function recordRefusedSignIn(input: { agentId: string; context?: RequestContext | null }) {
    if (!input.agentId) return;
    // One entry per person every 30 minutes, so an inbox left polling can't flood the log.
    try {
      const at = now();
      await store.insertAuditOnce(
        {
          at,
          actor: "agent",
          agentId: input.agentId,
          action: "access.refused",
          targetType: "agent",
          targetId: input.agentId,
          ticketId: null,
          data: { reason: "not_on_team" },
          ip: input.context?.ip?.slice(0, 100) || null,
          userAgent: input.context?.userAgent?.slice(0, 300) || null,
        },
        new Date(at.getTime() - VIEW_EVERY_MS)
      );
    } catch (error) {
      log("error", "audit: an entry couldn't be recorded (is 0014_audit applied?)", { action: "access.refused", error: String(error) });
    }
  }

  /** An agent's role and what it allows, for the screens: `agent/session` returns it. Doesn't call the directory. */
  function access(agent: Agent) {
    const role = roleFor(agent);
    return { role, permissions: permissionsOf(role, matrix) };
  }

  return {
    ingest,
    handleWebhook,
    runScheduled,
    reply,
    scheduleReply,
    editScheduledReply,
    sendScheduledReply,
    cancelScheduledReply,
    getFollowUpSettings,
    updateFollowUpSettings,
    setFollowUp,
    getBusinessHours,
    updateBusinessHours,
    getSlaSettings,
    updateSlaSettings,
    listSavedReplies,
    saveSavedReply,
    deleteSavedReply,
    listMacros,
    saveMacro,
    deleteMacro,
    applyMacro,
    listTags,
    updateTags,
    setTags,
    listFields,
    saveField,
    deleteField,
    setField,
    startTicket,
    listChannels,
    listContacts,
    signal,
    retry,
    addNote,
    assign,
    setStatus,
    linkCustomer,
    changeContact,
    uploadAttachment,
    attachmentUrl,
    listTickets,
    getTicket,
    stats,
    listAudit,
    exportAudit,
    getAuditSettings,
    updateAuditSettings,
    recordRefusedSignIn,
    access,
    counts: (viewerId: string) => store.countTickets({ assigneeId: viewerId }),
    markRead: (ticketId: string, readerId: string) => store.markRead(ticketId, readerId, now()),
    searchCustomers: (query: string) => directory.searchCustomers(query),
    listAgents: () => directory.listAgents(),
    portal,
    /** Copilot's methods, when `ai` is configured. */
    ai: ai?.api as Ai extends SupportAiPlugin<infer Api> ? Api : undefined,
  };
}

export type Support = ReturnType<typeof createSupport>;

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 24);
}

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** Removes repeats (and `exclude`), comparing addresses without case. */
function dedupeAddresses(addresses: Address[], exclude: string[] = []): Address[] {
  const seen = new Set(exclude.map((a) => a.toLowerCase()));
  return addresses.filter((a) => {
    const key = a.address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The last part of a storage key: ASCII letters, digits, "_", "." and "-". */
function safeFilename(name: string) {
  const safe = name.replace(/[^\w.\-]+/g, "_").slice(-120);
  // "." and ".." would be read as path segments by URLs and file systems.
  return safe && safe !== "." && safe !== ".." ? safe : "file";
}
