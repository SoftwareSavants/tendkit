/**
 * The support domain: tickets, the messages in them and the people behind them.
 * Nothing here knows about a database, a framework or a provider.
 */

import type { SupportRole } from "./roles";

export type TicketStatus = "open" | "waiting" | "solved" | "spam";

/** inbound: from the customer. outbound: to the customer. note: internal, never sent. */
export type MessageKind = "inbound" | "outbound" | "note";

export type DeliveryStatus = "queued" | "sent" | "delivered" | "read" | "failed";

/** How a person is reached on a channel: an email address, an E.164 phone number, … */
export type IdentityKind = "email" | "phone" | "whatsapp" | "telegram" | (string & {});

export type Identity = { kind: IdentityKind; value: string };

export type Address = { address: string; name?: string | null };

export type Contact = {
  id: string;
  name: string | null;
  /** The product's customer (an organization, an account, …) this person belongs to. */
  customerId: string | null;
  /** The product's user id, when the person has an account. */
  userId: string | null;
  locale: string | null;
  blockedAt: Date | null;
  identities: Identity[];
};

export type Ticket = {
  id: string;
  /** A short number for agents to refer to a ticket. Never shown to customers. */
  number: number;
  channelId: string;
  subject: string | null;
  status: TicketStatus;
  contactId: string;
  customerId: string | null;
  assigneeId: string | null;
  /** Random token carried in reply addresses, so a reply finds its ticket even without headers. */
  replyToken: string;
  providerThreadId: string | null;
  /** When the customer's oldest unanswered message arrived; null when nobody is waiting on us. */
  waitingSince: Date | null;
  lastMessageAt: Date;
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  solvedAt: Date | null;
  /** The latest public message, shortened, for lists. */
  preview: string | null;
  previewKind: "inbound" | "outbound" | null;
  previewAuthorId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type Attachment = {
  id: string;
  messageId: string | null;
  filename: string;
  contentType: string;
  size: number;
  storageKey: string;
  /** For inline images referenced as cid: in HTML. */
  contentId: string | null;
  inline: boolean;
};

export type Message = {
  id: string;
  ticketId: string;
  kind: MessageKind;
  channelId: string | null;
  /** The agent for outbound messages and notes; the customer's user id for messages written in a portal. */
  authorId: string | null;
  from: Address | null;
  to: Address[];
  cc: Address[];
  subject: string | null;
  /** What the person actually wrote this time: quoted history and signatures removed. */
  text: string;
  /** The whole plain-text body, quotes included. */
  fullText: string | null;
  /** The original HTML, sanitized. */
  html: string | null;
  rfcMessageId: string | null;
  inReplyTo: string | null;
  references: string[];
  providerMessageId: string | null;
  deliveryStatus: DeliveryStatus | null;
  deliveryError: string | null;
  /** Sent or received automatically: acknowledgements, out-of-office replies. */
  auto: boolean;
  source: "channel" | "portal" | "agent" | "api";
  createdAt: Date;
  attachments: Attachment[];
};

export type TicketEventType =
  | "created"
  | "assigned"
  | "status_changed"
  | "customer_linked"
  | "reopened"
  | "follow_up"
  | "contact_changed"
  | "forwarded"
  /** An agent corrected the topic or urgency Copilot gave the ticket. */
  | "insight_changed"
  /** An agent ran an action, or approved one Copilot proposed. For agents only: customers never see events. */
  | "action_run"
  /** Autopilot sent a reply with nobody reading it first. For agents only. */
  | "autopilot_sent"
  /** An agent marked a reply Autopilot sent as wrong. */
  | "autopilot_flagged"
  /** Your team wrote first: the ticket opened with a message to the customer. `actorId` is the agent, null when it was sent automatically. */
  | "ticket_started"
  /** An agent marked an outreach message that went out on its own as wrong. */
  | "outreach_flagged"
  /** A follow-up went out on its own: `data` has `messageId`, `step` and `of`. For agents only. */
  | "follow_up_sent"
  /** A follow-up was due and couldn't go: `data` has `step` and `reason` (a `FollowUpStop`). */
  | "follow_up_skipped"
  /** An agent turned the ticket's follow-ups off or on (`data.off`), or chose when the next goes (`data.at`, null for the team's schedule). */
  | "follow_ups_changed"
  /** A target was missed while its clock ran: `data` has `target` (an `SlaTarget`), `dueAt`, and what the escalation did (`assignedTo`, `urgency`). */
  | "sla_breached";

export type TicketEvent = {
  id: string;
  ticketId: string;
  type: TicketEventType;
  actorId: string | null;
  data: Record<string, unknown>;
  createdAt: Date;
};

export type Agent = {
  id: string;
  name: string;
  email?: string | null;
  /** IANA, such as "Europe/Paris": the times an agent writes in a "send at 9" email are in it. Defaults to `createSupport({ timeZone })`. */
  timeZone?: string | null;
  /**
   * What they may do (see `roles.ts`): "admin", "agent" or "viewer". Left out, they have
   * `createSupport`'s `defaultRole`, "admin" unless you set it, so an inbox without roles works as before.
   */
  role?: SupportRole | null;
};

/**
 * A reply an agent wrote to go out later (`support.scheduleReply`). `runScheduled` sends it once
 * `sendAt` has passed, through `reply()`, unless the customer wrote or someone else replied after
 * it was scheduled or last edited: then it's kept as the author's note instead.
 */
export type ScheduledReply = {
  id: string;
  ticketId: string;
  /** The agent who wrote it. It goes out as theirs, whoever sends or edits it. */
  authorId: string;
  text: string;
  /** Uploads to the ticket, sent with it. */
  attachmentIds: string[];
  /** The status the ticket takes when it goes. Null: waiting, as with `reply`. */
  status: "open" | "waiting" | "solved" | null;
  /** Who to copy, replacing the default. Null: the default when it goes. Email only. */
  cc: Address[] | null;
  /** The Copilot suggestion it started from. */
  suggestionId: string | null;
  sendAt: Date;
  /** "sending" while `runScheduled` or Send now has it: it can no longer be edited or cancelled. */
  state: "scheduled" | "sending";
  claimedAt: Date | null;
  createdAt: Date;
  /** When it was scheduled or last edited: what was written on the ticket after this holds it. */
  updatedAt: Date;
};

export type NewScheduledReply = Pick<
  ScheduledReply,
  "ticketId" | "authorId" | "text" | "attachmentIds" | "status" | "cc" | "suggestionId" | "sendAt" | "createdAt"
>;

/**
 * Why a ticket's follow-ups stopped for the team's latest reply. A new reply from your team
 * starts them again. reply_window_closed: the channel only lets you write within a time after
 * the customer's last message (WhatsApp's 24 hours). no_channel: the ticket's channel is no longer
 * configured. no_recipient: the customer has no address on it. too_long: the text is over the
 * channel's limit.
 */
export type FollowUpStop = "reply_window_closed" | "no_channel" | "no_recipient" | "too_long";

/**
 * A ticket's follow-ups (`0013_follow_ups.sql`): how far they got since the team's latest message,
 * and what an agent changed. One row per ticket, made the first time it's needed.
 */
export type FollowUpState = {
  ticketId: string;
  /** When the message from your team the follow-ups count from went out. */
  baseAt: Date;
  /** Follow-ups sent since `baseAt`; one more than the steps once the sequence solved the ticket. */
  step: number;
  /** When the latest of them went out. The next counts from it. */
  lastSentAt: Date | null;
  /** When an agent wants the next one to go, instead of the team's schedule. */
  dueAt: Date | null;
  /** Not looked at again before this time. Cleared when the settings change. */
  nextAt: Date | null;
  /** An agent turned follow-ups off on this ticket. It stays off until someone turns them on. */
  off: boolean;
  /** Who last turned them off or on, or chose `dueAt`. */
  changedBy: string | null;
  /** Why they stopped for this reply. */
  stopped: FollowUpStop | null;
  /** "sending" while one run sends or solves: overlapping runs never do it twice. */
  state: "idle" | "sending";
  claimedAt: Date | null;
  updatedAt: Date;
};

/** The alert a customer's message sends your team: a new ticket, or a reply on one. */
export type ArrivalAlert = "ticket.created" | "ticket.customer_replied";

/**
 * What an email to one of an alert's reply addresses does. "reply": the agent's words go to the
 * customer ("send" alone sends the suggested reply as it is). "draft": the suggested reply, as the
 * agent edited it, goes to the customer. "answer": answers the suggestion's questions, and Copilot
 * drafts again for that agent.
 */
export type AgentTokenPurpose = "reply" | "draft" | "answer";

/** One address an alert gave one agent, to answer from their mailbox. */
export type AgentToken = {
  token: string;
  ticketId: string;
  agentId: string;
  purpose: AgentTokenPurpose;
  /** The customer's message the alert was about. */
  messageId: string;
  /** The suggestion the alert showed, if any. */
  suggestionId: string | null;
  /** The provider id of the last email handled with this token, so a redelivery isn't handled twice. */
  lastEmailId: string | null;
  /**
   * Answers emailed to an answer address, kept until Copilot has drafted again with them, so the
   * work survives the request it arrived in. `pendingSince`: when they arrived. `attempts` and
   * `attemptedAt`: the tries so far, and when the last one started.
   */
  pendingText: string | null;
  pendingSince: Date | null;
  attempts: number;
  attemptedAt: Date | null;
  createdAt: Date;
};

export type NewAgentToken = Pick<AgentToken, "token" | "ticketId" | "agentId" | "purpose" | "messageId" | "suggestionId" | "createdAt">;

export type CustomerSummary = {
  id: string;
  name: string;
  /** Optional: the customer's plan or tier, such as "enterprise". SLA rules can match it. */
  tier?: string | null;
};

/** One line about a customer's account, from `directory.describeCustomer`. */
export type AccountFact = { label: string; value: string; url?: string | null };

export type Urgency = "urgent" | "high" | "normal" | "low";
export type Mood = "calm" | "confused" | "frustrated" | "angry";

/** What Copilot understood of a ticket from the customer's latest message. */
export type TicketInsight = {
  ticketId: string;
  basedOnMessageId: string | null;
  /** One of the topics in the AI settings, or "other". */
  topic: string | null;
  urgency: Urgency | null;
  urgencyReason: string | null;
  mood: Mood | null;
  /** BCP-47, such as "en" or "pt-BR": the language the customer writes in. */
  language: string | null;
  /** One line, in the agents' language. */
  summary: string | null;
  /** Set when an agent changed the topic or urgency; Copilot doesn't overwrite them. */
  topicSetBy: string | null;
  urgencySetBy: string | null;
  updatedAt: Date;
};

export type SuggestionSource = {
  /** "agent": what the agent told Copilot when it asked (`answerQuestions`). */
  type: "knowledge" | "answer" | "fact" | "guidance" | "action" | "agent";
  id: string;
  title: string;
  url?: string | null;
  /** For "action": what the lookup found, in one line. */
  detail?: string | null;
};

export type SuggestionStatus = "pending" | "used" | "edited" | "discarded" | "stale";

/** A reply Copilot drafted, or why it couldn't. */
export type Suggestion = {
  id: string;
  ticketId: string;
  basedOnMessageId: string;
  kind: "draft" | "cannot_answer";
  text: string | null;
  reason: string | null;
  sources: SuggestionSource[];
  /** Changes the draft assumes: each waits for an agent to approve or skip it. */
  actions: ProposedAction[];
  /**
   * What Copilot needs from the agent to answer in full: facts its sources don't hold. Answered
   * through `ai.answerQuestions`, which drafts again. Empty for most suggestions.
   */
  questions: string[];
  status: SuggestionStatus;
  /** The ticket's topic and the customer's language when it was drafted: what its outcome counts towards. */
  topic: string | null;
  language: string | null;
  /** Set when the topic is on Autopilot: where this reply stands. Null for an ordinary suggestion. */
  autopilot: AutopilotState | null;
  /** When a held reply is sent unless someone steps in. */
  sendAt: Date | null;
  /** Why Autopilot left this reply to a person, when the topic is on. */
  autopilotBlock: AutopilotBlock | null;
  createdAt: Date;
};

/** "hold": queued, then sent after a delay unless someone steps in. "immediate": sent as soon as it's drafted. */
export type AutopilotMode = "hold" | "immediate";

/**
 * held: waiting out the delay. sending: being sent. sent: went out. cancelled: someone stepped in,
 * or it no longer applied when its time came. failed: the channel didn't take it.
 */
export type AutopilotState = "held" | "sending" | "sent" | "cancelled" | "failed";

/** Why a reply on an Autopilot topic went to a person instead. */
export type AutopilotBlock =
  | "stopped"
  | "unknown_customer"
  | "channel"
  /** Your app's `autopilot.allow` said no. */
  | "not_allowed"
  | "asked_for_human"
  | "not_helped"
  | "mood"
  | "urgency"
  | "long_thread"
  | "needs_approval"
  | "not_confident"
  | "unsourced"
  | "language"
  | "hourly_cap"
  /** An agent stopped a held reply. */
  | "held_back"
  /** By the time a held reply was due, the ticket had moved on: a note, a status change, a paused topic. */
  | "moved_on"
  | "send_failed";

/** "always": an agent approves every run. "never": a read-only lookup Copilot may run while drafting. */
export type ActionApproval = "always" | "never";

/** One input of an action, as a form field. Built from the action's schema. */
export type ActionField = {
  name: string;
  label: string;
  description: string | null;
  /** "json" is the fallback for shapes a small form can't show: lists and nested objects. */
  kind: "text" | "number" | "boolean" | "select" | "date" | "json";
  required: boolean;
  options?: string[];
};

/** An action an agent can run on a ticket. */
export type TicketAction = { name: string; title: string; description: string; approval: ActionApproval; fields: ActionField[] };

/** A declared action, for the settings screen. `enabled` only varies for "never" actions: the team can stop Copilot running them on its own. */
export type ActionSetting = { name: string; title: string; description: string; approval: ActionApproval; enabled: boolean };

/**
 * succeeded and failed are what your `run` answered (`ok`). timed_out and errored mean it didn't
 * answer: the change may or may not have happened.
 */
export type ActionRunStatus = "running" | "succeeded" | "failed" | "timed_out" | "errored";

/** One run of an action: the log entry. */
export type ActionRun = {
  id: string;
  ticketId: string;
  /** The suggestion that proposed it, or whose draft looked it up. */
  suggestionId: string | null;
  action: string;
  title: string;
  input: Record<string, unknown>;
  /** "draft": a lookup Copilot ran while drafting. "suggestion": a proposal an agent approved. "manual": run from the ticket's menu. */
  trigger: "draft" | "suggestion" | "manual";
  status: ActionRunStatus;
  /** What your `run` said happened. */
  summary: string | null;
  data: Record<string, unknown> | null;
  /** The agent who approved or ran it. Null for lookups Copilot ran. */
  approvedBy: string | null;
  durationMs: number | null;
  createdAt: Date;
  finishedAt: Date | null;
};

/** An action Copilot proposes with a draft, as stored. */
export type ProposedAction = {
  name: string;
  title: string;
  input: Record<string, unknown>;
  /** Why the conversation calls for it, for the agent. */
  reason: string;
  /** An agent skipped it. */
  declined: boolean;
};

/** A proposed action with what an agent needs to decide on it. */
export type ProposedActionView = ProposedAction & {
  state: "proposed" | "running" | "done" | "failed" | "declined";
  fields: ActionField[];
  /** Its latest run, once approved. */
  run: ActionRun | null;
};

export type SuggestionView = Omit<Suggestion, "actions"> & { actions: ProposedActionView[] };

/**
 * An answer the team wrote once and approved for reuse. Drafts treat it as their most trusted
 * source, and agents insert it into the reply box as it is.
 */
export type ApprovedAnswer = {
  id: string;
  /** The question it answers, or a short title. */
  title: string;
  /** May hold the placeholders {name}, {company} and {agent}, filled in when it's used. */
  text: string;
  /** BCP-47. Set: only for customers writing in this language. Null: for everyone. */
  language: string | null;
  /** The ticket it was saved from, when there was one. */
  ticketId: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** A rule the team's own edits suggest adding to the guidance. Nothing changes until someone accepts it. */
export type GuidanceSuggestion = {
  id: string;
  /** The line to add to the guidance. */
  rule: string;
  /** What agents kept doing that suggests it. */
  reason: string;
  /** Tickets where they did it. */
  ticketIds: string[];
  status: "pending" | "accepted" | "dismissed";
  createdAt: Date;
};

/** A question the knowledge didn't answer, or one whose draft agents threw away. */
export type Gap = {
  id: string;
  theme: string;
  status: "open" | "resolved" | "dismissed";
  /** Tickets that asked it. */
  count: number;
  lastSeenAt: Date | null;
  /** The latest few. */
  tickets: { id: string; number: number; subject: string | null }[];
  createdAt: Date;
};
