/**
 * What the support screens need from your server. Implement it with your API layer
 * (oRPC, tRPC, route handlers, server actions) calling the support service.
 * Dates may arrive as Date or ISO strings; the screens accept both.
 */

export type DateLike = Date | string;
export type TicketStatus = "open" | "waiting" | "solved" | "spam";
export type DeliveryStatus = "queued" | "sent" | "delivered" | "read" | "failed";
export type Identity = { kind: string; value: string };
export type Agent = { id: string; name: string };
export type Customer = { id: string; name: string };
export type FileInfo = { id: string; filename: string; contentType: string; size: number };
export type Address = { address: string; name?: string | null };
/** One line about a customer's account, from your directory's `describeCustomer`. */
export type AccountFact = { label: string; value: string; url?: string | null };
export type Urgency = "urgent" | "high" | "normal" | "low";
export type Mood = "calm" | "confused" | "frustrated" | "angry";

/** What AI understood of the customer's latest message. */
export type TicketInsight = {
  topic: string | null;
  urgency: Urgency | null;
  urgencyReason: string | null;
  mood: Mood | null;
  /** BCP-47: the language the customer writes in. */
  language: string | null;
  summary: string | null;
};

export type SuggestionSource = {
  type: "knowledge" | "answer" | "fact" | "guidance" | "action" | "agent";
  id: string;
  title: string;
  url?: string | null;
  /** For "action": what the lookup found. */
  detail?: string | null;
};

/** One input of an action, as a form field. */
export type ActionField = {
  name: string;
  label: string;
  description: string | null;
  kind: "text" | "number" | "boolean" | "select" | "date" | "json";
  required: boolean;
  options?: string[];
};

/** How a run ended. "timed_out" and "errored" mean your product didn't answer: it may or may not have happened. */
export type ActionRun = {
  id: string;
  status: "running" | "succeeded" | "failed" | "timed_out" | "errored";
  /** What your product said happened. */
  summary: string | null;
  data?: Record<string, unknown> | null;
};

/** A change the suggested reply assumes, waiting for the agent to approve or skip it. */
export type ProposedAction = {
  name: string;
  title: string;
  input: Record<string, unknown>;
  reason: string;
  state: "proposed" | "running" | "done" | "failed" | "declined";
  fields: ActionField[];
  run: ActionRun | null;
};

/** An action an agent can run from the ticket's menu. */
export type TicketAction = { name: string; title: string; description: string; approval: "always" | "never"; fields: ActionField[] };

/** A declared action on the settings screen. Only "never" actions can be switched off. */
export type ActionSetting = { name: string; title: string; description: string; approval: "always" | "never"; enabled: boolean };

/** A suggested reply, or why there isn't one. */
export type Suggestion = {
  id: string;
  kind: "draft" | "cannot_answer";
  text: string | null;
  reason: string | null;
  sources: SuggestionSource[];
  actions?: ProposedAction[];
  /** What Copilot needs from the agent to answer in full. Answered with `ai.answerQuestions`. */
  questions?: string[];
  /** With Autopilot: "held" while the reply waits to be sent on its own, at `sendAt`. */
  autopilot?: "held" | "sending" | "sent" | "cancelled" | "failed" | null;
  sendAt?: DateLike | null;
  /** Why Autopilot left this reply to an agent, on a topic that is switched on. */
  autopilotBlock?: string | null;
};

export type TicketListItem = {
  id: string;
  number: number;
  subject: string | null;
  status: TicketStatus;
  waitingSince: DateLike | null;
  lastMessageAt: DateLike;
  preview: string | null;
  previewKind: "inbound" | "outbound" | null;
  previewAuthorId: string | null;
  contact: { id: string; name: string | null; identities: Identity[] };
  customer: Customer | null;
  assignee: Agent | null;
  unread: boolean;
  /** With AI: how urgent it is, a one-line summary, and whether a suggested reply is waiting. */
  urgency?: Urgency | null;
  summary?: string | null;
  draftReady?: boolean;
  /** When the soonest reply scheduled on it goes out. */
  scheduledAt?: DateLike | null;
  /** When its next follow-up goes out. */
  followUpAt?: DateLike | null;
  /** Its SLA target the list shows: the running one due soonest, or a missed one. */
  sla?: SlaClock | null;
  /** Its tags. */
  tags?: string[];
};

/** A reply waiting to go out at `sendAt` (`support.scheduleReply`). It goes as its author's, whoever edits or sends it. */
export type ScheduledReply = {
  id: string;
  authorId: string;
  author: Agent | null;
  text: string;
  attachments: FileInfo[];
  status: "open" | "waiting" | "solved" | null;
  cc: Address[] | null;
  sendAt: DateLike;
  /** "sending" while it goes out: it can no longer be changed. */
  state: "scheduled" | "sending";
  updatedAt: DateLike;
};

export type TicketCounts = Record<TicketStatus, number> & { unassigned: number; mine: number };

/** One follow-up: days after the team's previous message, and its text with {name}, {agent} and {ticket}. */
export type FollowUpStep = { days: number; text: string; translations: { locale: string; text: string }[] };

/** `support.getFollowUpSettings()`: the team's follow-ups. */
export type FollowUpSettings = {
  /** Tickets waiting on the customer after a reply from your team. */
  enabled: boolean;
  /** Conversations your team started that the receiver never answered. */
  started: boolean;
  steps: FollowUpStep[];
  /** After the last step: null never solves, 0 solves as it goes, 1 to 30 solves that many days later. */
  solveAfterDays: number | null;
};

/** Where a ticket's follow-ups stand. */
export type FollowUp = {
  /** What happens next and when, or null when nothing will. */
  next: { action: "send" | "solve"; step: number; of: number; at: DateLike; solve?: boolean } | null;
  /** An agent turned them off on this ticket. */
  off: boolean;
  /** An agent chose when the next one goes. */
  changed: boolean;
  /** Why they stopped after the team's latest reply. */
  stopped: "reply_window_closed" | "no_channel" | "no_recipient" | "too_long" | null;
  sent: number;
  /** A reply is scheduled on the ticket: follow-ups wait for it. */
  held: boolean;
};

export type TimelineMessage = {
  id: string;
  kind: "inbound" | "outbound" | "note";
  authorId: string | null;
  from: Address | null;
  to: Address[];
  cc: Address[];
  text: string;
  fullText: string | null;
  html: string | null;
  deliveryStatus: DeliveryStatus | null;
  deliveryError: string | null;
  auto: boolean;
  source: "channel" | "portal" | "agent" | "api";
  createdAt: DateLike;
  attachments: FileInfo[];
};

export type TimelineEvent = {
  id: string;
  type:
    | "created"
    | "assigned"
    | "status_changed"
    | "customer_linked"
    | "reopened"
    | "follow_up"
    | "contact_changed"
    | "forwarded"
    | "insight_changed"
    | "action_run"
    | "ticket_started"
    | "autopilot_sent"
    | "autopilot_flagged"
    | "outreach_flagged"
    | "follow_up_sent"
    | "follow_up_skipped"
    | "follow_ups_changed"
    | "sla_breached";
  actorId: string | null;
  data: Record<string, unknown>;
  createdAt: DateLike;
};

export type TicketDetail = {
  ticket: {
    id: string;
    number: number;
    subject: string | null;
    status: TicketStatus;
    customerId: string | null;
    assigneeId: string | null;
    waitingSince: DateLike | null;
    createdAt: DateLike;
  };
  contact: { id: string; name: string | null; identities: Identity[]; customerId: string | null; locale: string | null };
  customer: Customer | null;
  assignee: Agent | null;
  timeline: ({ type: "message"; at: DateLike; message: TimelineMessage } | { type: "event"; at: DateLike; event: TimelineEvent })[];
  channel: {
    id: string;
    kind: "email" | "sms" | "whatsapp" | "telegram" | "api";
    address: string;
    capabilities: { attachments: { maxBytes: number; maxCount: number } | false; maxTextLength: number | null };
  } | null;
  replyBlockedReason: "reply_window_closed" | "no_channel" | "no_recipient" | null;
  /** Who a reply goes to by default; agents can change who's copied. */
  recipients: { to: Address | null; cc: Address[] };
  previousTickets: { id: string; number: number; subject: string | null; status: TicketStatus; lastMessageAt: DateLike }[];
  /** Shown in the sidebar, with or without AI. */
  accountFacts?: AccountFact[];
  insight?: TicketInsight | null;
  /** The suggested reply nobody has used or discarded yet. */
  suggestion?: Suggestion | null;
  /** Replies scheduled to go out later, soonest first. */
  scheduledReplies?: ScheduledReply[];
  /** Its follow-ups, or null when the team's settings send none for it. */
  followUp?: FollowUp | null;
  /** Its SLA targets and where each stands, or null while SLAs are off. */
  sla?: TicketSla | null;
  /** With business hours, when they next open (null while open): "Send at the next opening". */
  nextOpeningAt?: DateLike | null;
  /** Its tags. */
  tags?: string[];
  /** Every custom field, with this ticket's value (its customer's for a customer field). */
  fields?: FieldView[];
  /** What each template variable stands for on this ticket, for the viewer: saved replies are filled in from it. */
  variables?: Record<string, string>;
};

export type ListQuery = {
  /** Left out when a link from Insights asks for every status but spam. */
  status?: TicketStatus;
  /** "me", an agent id, null for unassigned, undefined for anyone. */
  assignee?: string | null;
  search?: string;
  /*
   * What Insights links to. Pass them through to `support.listTickets` as `topic`, `channelId`,
   * `customerId`, `createdFrom` and `createdTo`.
   */
  topic?: string;
  channel?: string;
  customerId?: string;
  createdFrom?: Date;
  createdTo?: Date;
  /** Sent for open tickets when `ai` is set: most urgent first, then longest waiting. */
  sort?: "priority";
  /** Only tickets with this tag, or whose custom field has this value. */
  tag?: string;
  field?: { key: string; value: string };
  page: number;
  pageSize: number;
};

/** Durations in milliseconds. Null when nothing was measured. */
export type Distribution = { count: number; median: number | null; p90: number | null };

export type PeriodTotals = {
  opened: number;
  solved: number;
  reopened: number;
  firstReply: Distribution;
  timeToSolve: Distribution;
  /** Tickets whose first reply took longer than the response target, or that still wait past it. Null without a target. */
  breaches: number | null;
  /** Of the solved tickets: those that got a reply, the replies they took in all, and those solved with one. */
  answered: number;
  replies: number;
  oneReply: number;
};

export type DaySeries = { opened: number; solved: number; backlog: number };
export type TicketRef = { id: string; number: number; subject: string | null };

/** `support.stats()`: a period next to the one before it. */
export type SlaTarget = "firstReply" | "nextReply" | "resolution";

/** One SLA target of a ticket. Minutes are business minutes. */
export type SlaClock = {
  target: SlaTarget;
  minutes: number | null;
  /** running: counting. paused: the ticket isn't open. met: done in time. breached: missed. */
  state: "running" | "paused" | "met" | "breached";
  dueAt: DateLike | null;
  /** Business minutes left, negative once missed; null when it isn't running. */
  leftMinutes: number | null;
  metAt: DateLike | null;
  breachedAt: DateLike | null;
};

/** `TicketDetail.sla`: the rule its targets come from (null for the defaults), and each target. */
export type TicketSla = { rule: string | null; clocks: SlaClock[]; current: SlaClock | null };

/** "HH:MM" to "HH:MM"; a range that ends at or before it starts runs past midnight. */
export type OpeningRange = { from: string; to: string };

/** `support.getBusinessHours()`. */
export type BusinessHours = {
  enabled: boolean;
  /** IANA. Null: the time zone passed to `createSupport`. */
  timeZone: string | null;
  /** Seven days, Sunday first. */
  week: OpeningRange[][];
  /** "YYYY-MM-DD". */
  holidays: string[];
};

export type SlaTargets = Record<SlaTarget, number | null>;

/** `support.getSlaSettings()`. Targets are business minutes; rules are checked top to bottom. */
export type SlaSettings = {
  enabled: boolean;
  targets: SlaTargets;
  rules: { name: string; when: { urgency?: Urgency; channel?: string; tier?: string }; targets: Partial<SlaTargets> }[];
  /** Percent of a target gone before the team is warned; null: no warnings. */
  warnAt: number | null;
  escalate: { assignTo: string | null; raiseUrgency: boolean };
  since?: DateLike | null;
};

export type SlaCounts = Record<SlaTarget, { met: number; breached: number }>;

export type SupportStats = {
  from: DateLike;
  to: DateLike;
  current: PeriodTotals;
  previous: PeriodTotals;
  /** One entry per day, oldest first. */
  days: DaySeries[];
  channels: { id: string; kind: string | null; address: string | null; opened: number; solved: number; days: DaySeries[] }[];
  /** `agent` null: nobody is assigned. Open and waiting are as of now. */
  agents: { agent: Agent | null; open: number; waiting: number; solved: number; solvedBefore: number }[];
  customers: { customer: Customer; tickets: number; before: number }[];
  reopened: (TicketRef & { at: DateLike })[];
  late: (TicketRef & { waitedMs: number; answered: boolean })[];
  /** Met and missed SLA targets of the period's tickets, and the period before. Null or absent while SLAs are off. */
  sla?: { current: SlaCounts; previous: SlaCounts } | null;
  /** The tags most on the period's tickets, with the period before. */
  tags?: { tag: string; tickets: number; before: number }[];
  /** For each choice field: how many of the period's tickets had each value. */
  fields?: { key: string; label: string; appliesTo: FieldScope; values: { value: string; tickets: number }[] }[];
};

/** Text an agent inserts into the reply box, with variables such as {customer.firstName}. `ownerId` null: the team's. */
export type SavedReply = {
  id: string;
  title: string;
  body: string;
  /** Typed after "/" to find it at once. */
  shortcut: string | null;
  ownerId: string | null;
  updatedAt: DateLike;
};

/** One step of a macro. "reply" fills the reply box; "assign": "me", an agent's id, or null to unassign. */
export type MacroAction =
  | { type: "reply"; text: string }
  | { type: "note"; text: string }
  | { type: "addTags"; tags: string[] }
  | { type: "removeTags"; tags: string[] }
  | { type: "setField"; key: string; value: string | null }
  | { type: "assign"; assignee: string | null }
  | { type: "status"; status: "open" | "waiting" | "solved" };

export type Macro = { id: string; name: string; actions: MacroAction[]; updatedAt: DateLike };

/** What `applyMacro` did: reply text for the reply box (with `fillReply`), and the status to send it with. */
export type MacroResult = { reply: string | null; status: "open" | "waiting" | "solved" | null; tags: string[]; applied: MacroAction["type"][] };

export type FieldType = "text" | "choice" | "number" | "date";
export type FieldScope = "ticket" | "customer";
/** A custom field. `key` and `type` never change once created. */
export type FieldDefinition = { key: string; label: string; type: FieldType; appliesTo: FieldScope; choices: string[]; position: number };
/** A field with a ticket's value: numbers as written, dates as YYYY-MM-DD. */
export type FieldView = Pick<FieldDefinition, "key" | "label" | "type" | "appliesTo" | "choices"> & { value: string | null };
/** A tag on the team's list, in use, or both. */
export type TagSummary = { tag: string; team: boolean; tickets: number };

/** Many different customers raising one topic in a short window: a likely incident. */
export type Spike = {
  id: string;
  topic: string;
  startedAt: DateLike;
  detectedAt: DateLike;
  endedAt: DateLike | null;
  tickets: number;
  customers: number;
  /** Tickets the topic usually gets in a window this long, at this time of day. */
  usual: number;
  acknowledgedAt: DateLike | null;
  acknowledgedBy: Agent | null;
  /** Its latest tickets. */
  latest: TicketRef[];
  /** Customers written to about it with a broadcast. */
  messaged?: number;
};

/** Self-serve over a period: `deflected` is what Insights shows as questions answered before a ticket. */
export type SelfServeStats = { conversations: number; answered: number; deflected: number; escalated: number; helpful: number; notHelpful: number };

/** One of your channels, for choosing where a new conversation goes out. */
export type StartChannel = {
  id: string;
  kind: string;
  address: string;
  /** Why your team can't write first on it, or null when it can. */
  startBlockedReason: "needs_template" | "not_supported" | null;
  /** The one a new conversation uses unless the agent picks another. */
  default: boolean;
  capabilities: { subject: boolean; attachments: { maxBytes: number; maxCount: number } | false; maxTextLength: number | null };
};

/** Someone the inbox knows, as a recipient of a new conversation. */
export type Recipient = { id: string; name: string | null; identities: Identity[]; customer: Customer | null };

/** `support.startTicket`'s input, without the agent: add your signed-in agent's id on the server. */
export type StartTicketInput = {
  channelId?: string;
  to: { contactId: string } | { address: string; name?: string };
  customerId?: string;
  cc?: Address[];
  subject?: string;
  text: string;
  attachmentIds?: string[];
};

/** Where a new conversation starts from: a customer, one of their people, or an address. */
export type NewTicketStart = { customer?: Customer | null; contact?: { id: string; name: string | null; address: string } | null; address?: string };

/** A message proposed from a signal, in the Outreach queue. */
export type Outreach = {
  id: string;
  kind: string;
  /** What your product reported. */
  title: string;
  facts: AccountFact[];
  customer: Customer;
  contact: { id: string; name: string | null; address: string | null } | null;
  subject: string | null;
  /** Null while it is being written, and when AI couldn't write it. */
  text: string | null;
  sources: SuggestionSource[];
  language: string | null;
  /** held: sends at `sendAt` unless someone stops it. failed: the channel didn't take it. */
  status: "drafting" | "pending" | "held" | "sending" | "sent" | "dismissed" | "failed";
  sendAt: DateLike | null;
  /** Why a message of a kind that sends on its own waits for a person. */
  autoBlock: "stopped" | "not_confident" | "unsourced" | "hourly_cap" | "held_back" | null;
  lastError: string | null;
  ticketId: string | null;
  /** Sent with nobody reading it first. */
  auto: boolean;
  /** An agent marked it as wrong after it went out on its own. */
  flaggedAt?: DateLike | null;
  decidedBy: Agent | null;
  drafted: boolean;
  createdAt: DateLike;
  decidedAt: DateLike | null;
};

/** One kind of outreach with its track record: the readiness view for sending on its own. */
export type OutreachKind = {
  kind: string;
  /** The title of its latest signal. */
  example: string | null;
  stage: "collecting" | "eligible" | "on" | "paused";
  enabledBy: Agent | null;
  enabledAt: DateLike | null;
  pausedAt: DateLike | null;
  /** quality: its record slipped. flagged: an agent marked a message it sent as wrong. */
  pauseReason?: "quality" | "flagged" | null;
  /** The record meets the thresholds: a paused kind can be resumed. */
  ready: boolean;
  record: AutopilotRecord;
};

/** `support.ai.getOutreachKinds()`. */
export type OutreachOverview = {
  /** False when your code removed the switch: every message waits for an agent. */
  autoSend: boolean;
  /** Autopilot's kill switch is on: nothing sends on its own. */
  stopped: boolean;
  minDrafts: number;
  minRate: number;
  windowDays: number;
  holdMinutes: number;
  kinds: OutreachKind[];
};

/** `support.ai.previewBroadcast()`: who an incident message goes to. */
export type BroadcastPreview = {
  spikeId: string;
  topic: string;
  channel: { id: string; kind: string } | null;
  recipients: { customer: Customer; contact: { id: string; name: string | null; address: string }; ticket: TicketRef }[];
  skipped: { unlinked: number; alreadyMessaged: number; unreachable: number };
};

export type DraftShare = { usedAsIs: number; lightlyEdited: number; rewritten: number; discarded: number; autopilotSent: number; autopilotFlagged: number };
export type MoodCounts = Record<Mood, number>;

/** `support.ai.insights()`: what Insights adds with AI. */
export type AiInsights = {
  /** `days` has one count per day. `drafts` were decided in the period; `accepted` went out as drafted or lightly edited. */
  topics: { topic: string; tickets: number; before: number; days: number[]; drafts: number; accepted: number }[];
  urgency: { current: Record<Urgency, number>; previous: Record<Urgency, number> };
  mood: { current: MoodCounts; previous: MoodCounts; days: MoodCounts[] };
  drafts: { current: DraftShare; previous: DraftShare };
  firstReply: { withDraft: Distribution; withoutDraft: Distribution };
  gaps: { id: string; theme: string; count: number; lastSeenAt: DateLike | null }[];
  spikes: Spike[];
  /** The portal's Ask box. Leave it out when you don't offer it. */
  selfServe?: { current: SelfServeStats; previous: SelfServeStats };
};

export type RefineInstruction = "shorter" | "friendlier" | "formal" | "translate" | { custom: string };

export type AiSettings = {
  guidance: string;
  topics: string[];
  draftOnArrival: boolean;
  /** Your knowledge sources, from `ai.listKnowledgeSources()`. */
  sources: { id: string; articles: number; syncedAt: DateLike | null }[];
  /** Your declared actions, from `ai.listActions()`. Leave it out when you have none. */
  actions?: ActionSetting[];
  /** The portal's Ask box answers customers. Leave it out when you don't mount the portal: the switch is hidden. */
  selfServe?: boolean;
};

/** An answer the team approved for reuse. Its text may hold {name}, {company} and {agent}, filled in when it's inserted. */
export type ApprovedAnswer = {
  id: string;
  title: string;
  text: string;
  /** BCP-47 when it's only for customers writing in that language; null for everyone. */
  language: string | null;
};

/** A rule the team's edits suggest adding to the guidance. */
export type GuidanceSuggestion = { id: string; rule: string; reason: string; tickets: { id: string; number: number }[] };

/** A question the knowledge didn't answer, with the latest tickets that asked it. */
export type Gap = {
  id: string;
  theme: string;
  count: number;
  lastSeenAt: DateLike | null;
  tickets: { id: string; number: number; subject: string | null }[];
};

export type AutopilotMode = "hold" | "immediate";

/** A topic's recorded outcomes over the window. The six counts after `drafts` add up to it. */
export type AutopilotRecord = {
  drafts: number;
  usedAsIs: number;
  lightlyEdited: number;
  heavilyEdited: number;
  discarded: number;
  cameBackUnhappy: number;
  flagged: number;
  cannotAnswer: number;
  sentByAutopilot: number;
  reopened: number;
  /** The latest drafts, as many as a topic needs: what readiness is judged by. */
  recent: { drafts: number; good: number; rate: number };
  languages: { language: string; drafts: number; good: number }[];
};

export type AutopilotTopic = {
  topic: string;
  /** collecting: not enough evidence yet. eligible: ready to be switched on. */
  stage: "collecting" | "eligible" | "on" | "paused";
  mode: AutopilotMode | null;
  enabledBy: Agent | null;
  enabledAt: DateLike | null;
  pausedAt: DateLike | null;
  pauseReason: "quality" | "flagged" | null;
  /** The record meets the thresholds: a paused topic can be resumed. */
  ready: boolean;
  record: AutopilotRecord;
};

/** `support.ai.getAutopilot()`. */
export type AutopilotOverview = {
  stopped: boolean;
  stoppedBy: Agent | null;
  stoppedAt: DateLike | null;
  minDrafts: number;
  minRate: number;
  /** The thresholds set in code: the team can ask for more, never less. */
  floor: { minDrafts: number; minRate: number };
  windowDays: number;
  holdMinutes: number;
  topics: AutopilotTopic[];
};

export type AutopilotExample = {
  suggestionId: string;
  ticket: { id: string; number: number; subject: string | null };
  outcome: "used" | "light" | "heavy" | "discarded" | "flagged" | "unhappy";
  byAutopilot: boolean;
  draft: string;
  /** What the agent sent instead. */
  sent: string | null;
  at: DateLike;
};

/**
 * The AI methods, each calling `support.ai` on your server. Leave `ai` off the client and the
 * screens show no AI at all.
 */
export interface SupportAiClient {
  refine(input: { ticketId: string; text: string; instruction: RefineInstruction; language?: string }): Promise<{ text: string }>;
  writeUp(input: { ticketId: string; notes: string }): Promise<{ text: string }>;
  translate(input: { messageId: string; to: string }): Promise<{ text: string }>;
  /** Asks for a suggested reply now. */
  draft(input: { ticketId: string }): Promise<unknown>;
  discardSuggestion(input: { id: string }): Promise<unknown>;
  /**
   * `support.ai.answerQuestions`, with your signed-in agent's id as `actorId` on the server: the
   * agent's answers to a suggestion's questions. Drafts again, and keeps the answers marked
   * `remember` as approved answers. Leave it off and the questions aren't shown.
   */
  answerQuestions?(input: { ticketId: string; suggestionId: string; answers: { question: string; answer: string; remember: boolean }[] }): Promise<unknown>;
  setInsight(input: { ticketId: string; topic?: string; urgency?: Urgency }): Promise<unknown>;
  getSettings(): Promise<AiSettings>;
  updateSettings(input: Partial<Pick<AiSettings, "guidance" | "topics" | "draftOnArrival" | "selfServe">>): Promise<unknown>;
  syncKnowledge(): Promise<unknown>;
  /**
   * What the agent said, as text: send the recording to `support.ai.transcribe` on your server.
   * Leave it off and the reply box uses the browser's own speech recognition where there is one.
   */
  transcribe?(input: { audio: Blob; language?: string }): Promise<{ text: string }>;

  /*
   * Memory. Each method is optional and the screens show only what you provide: approved answers
   * need the first three, "Save as approved answer" works better with `generaliseAnswer`.
   */
  listApprovedAnswers?(): Promise<ApprovedAnswer[]>;
  /** Pass your agent's id as `actorId` on the server. `gapId` resolves the gap the answer was written for. */
  saveApprovedAnswer?(input: { id?: string; title: string; text: string; language: string | null; ticketId?: string; gapId?: string }): Promise<unknown>;
  deleteApprovedAnswer?(input: { id: string }): Promise<unknown>;
  /** A sent reply or a draft with the customer's details taken out, for the agent to review before saving. */
  generaliseAnswer?(input: { ticketId: string; text: string }): Promise<{ title: string; text: string; language: string | null }>;
  listGuidanceSuggestions?(): Promise<GuidanceSuggestion[]>;
  /** `rule` is the agent's wording when they changed it before accepting. */
  decideGuidanceSuggestion?(input: { id: string; accept: boolean; rule?: string }): Promise<unknown>;
  listGaps?(): Promise<Gap[]>;
  dismissGap?(input: { id: string }): Promise<unknown>;
  /** A Markdown help article written from how agents answered a gap's tickets, or the tickets given. */
  draftArticle?(input: { gapId: string } | { ticketIds: string[] }): Promise<{ title: string; markdown: string }>;

  /*
   * Actions. Optional like memory: with `runAction`, proposed actions show under the suggested
   * reply; add `listActions` for the ticket's menu and `setActionEnabled` for the settings switch.
   */
  /** `support.ai.ticketActions`: what an agent can run on this ticket. */
  listActions?(input: { ticketId: string }): Promise<TicketAction[]>;
  /**
   * `support.ai.runAction`, with your signed-in agent's id as `actorId` on the server: that is the
   * approval. `suggestionId` when it was proposed; `text` is the reply box, returned rewritten when
   * the agent changed the inputs.
   */
  runAction?(input: { ticketId: string; action: string; input: Record<string, unknown>; suggestionId?: string; text?: string }): Promise<{ run: ActionRun; text?: string | null }>;
  /** `support.ai.declineAction`: skips a proposed action. Returns the reply rewritten without it. */
  declineAction?(input: { ticketId: string; suggestionId: string; action: string; text?: string }): Promise<{ text?: string | null }>;
  /** `support.ai.setActionEnabled`: stops, or lets, AI run a lookup on its own. */
  setActionEnabled?(input: { name: string; enabled: boolean }): Promise<unknown>;

  /*
   * Autopilot. Optional like the rest: with `getAutopilot` and `setAutopilotTopic`, AI settings
   * show each topic's readiness; `flagAutopilotReply` and `holdAutopilotReply` put the flag and the
   * stop on the ticket. Pass your signed-in agent's id as `actorId` on the server for each write,
   * and decide there who may call `setAutopilotTopic` and `setAutopilot`.
   */
  getAutopilot?(): Promise<AutopilotOverview>;
  /** `support.ai.setAutopilotTopic`: switches a topic on (refused until it's ready) or off, or changes how it sends. */
  setAutopilotTopic?(input: { topic: string; on: boolean; mode?: AutopilotMode }): Promise<unknown>;
  /** `support.ai.setAutopilot`: the kill switch, and thresholds stricter than the ones in code (`minRate` is 0 to 1). */
  setAutopilot?(input: { stopped?: boolean; minDrafts?: number | null; minRate?: number | null }): Promise<unknown>;
  /** `support.ai.autopilotExamples`: a topic's recent drafts with how each ended. */
  autopilotExamples?(input: { topic: string; only?: "changed" }): Promise<AutopilotExample[]>;
  /** `support.ai.holdAutopilotReply`: stops a held reply. It stays on the ticket as a suggested reply. */
  holdAutopilotReply?(input: { suggestionId: string }): Promise<unknown>;
  /** `support.ai.flagAutopilotReply`: marks a reply Autopilot sent as wrong, which pauses its topic. */
  flagAutopilotReply?(input: { suggestionId: string; note?: string }): Promise<unknown>;

  /*
   * Insights. `insights` adds topics, what became of drafts, gaps and past spikes to the
   * dashboard. With `listSpikes`, a spike nobody has acknowledged shows at the top of the inbox
   * and the dashboard; `acknowledgeSpike` (your signed-in agent's id as `actorId`) clears it.
   */
  /** `support.ai.insights`. */
  insights?(input: { from: Date; to: Date }): Promise<AiInsights>;
  /** `support.ai.listSpikes`: the ones nobody has acknowledged. */
  listSpikes?(): Promise<Spike[]>;
  acknowledgeSpike?(input: { id: string }): Promise<unknown>;

  /*
   * Proactive. `draftOpening` adds "Draft from a line" to the New ticket dialog. With
   * `listOutreach` and `sendOutreach`, the inbox gets its Outreach queue; `getOutreachKinds` and
   * `setOutreachKind` put each kind's readiness in AI settings; `previewBroadcast` and
   * `sendBroadcast` add "Message customers" to a spike. Pass your signed-in agent's id as
   * `actorId` on the server for each write.
   */
  /** `support.ai.draftOpening`: the first message of a new conversation, from one line of intent. */
  draftOpening?(input: { intent: string; customerId?: string; contactId?: string; channelId?: string }): Promise<{ subject: string; text: string; sources: SuggestionSource[] }>;
  /** `support.ai.listOutreach`: what waits for an agent, or with `sent`, what was sent or dismissed lately. */
  listOutreach?(input?: { sent?: boolean }): Promise<Outreach[]>;
  /** `support.ai.sendOutreach`: sends it as drafted, or with the agent's `subject` and `text`. */
  sendOutreach?(input: { id: string; subject?: string; text?: string }): Promise<{ ticketId: string }>;
  dismissOutreach?(input: { id: string }): Promise<unknown>;
  /** `support.ai.holdOutreach`: stops a message that was about to send on its own. */
  holdOutreach?(input: { id: string }): Promise<unknown>;
  /** `support.ai.flagOutreach`: marks a message that went out on its own as wrong, which pauses its kind. */
  flagOutreach?(input: { id: string; note?: string }): Promise<unknown>;
  getOutreachKinds?(): Promise<OutreachOverview>;
  /** `support.ai.setOutreachKind`: lets a kind send on its own (refused until it's ready), or takes that back. */
  setOutreachKind?(input: { kind: string; on: boolean }): Promise<unknown>;
  previewBroadcast?(input: { spikeId: string }): Promise<BroadcastPreview>;
  /** `support.ai.draftBroadcast`: the incident message from one line of intent, with {name} and {company} in it. */
  draftBroadcast?(input: { spikeId: string; intent: string }): Promise<{ subject: string; text: string }>;
  /** `support.ai.sendBroadcast`: one ticket per affected customer, on this one approval. */
  sendBroadcast?(input: { spikeId: string; subject: string; text: string }): Promise<{ recipients: number; sent: number; queued: number; failed: number }>;
}

/** An agent's role, from your directory. `support/roles.ts` says what each one allows. */
export type SupportRole = "admin" | "agent" | "viewer";
/** What a role allows: `support.access(agent).permissions`, or `agent/session`'s `permissions`. */
export type SupportPermission =
  | "reply"
  | "note"
  | "upload"
  | "assign"
  | "status"
  | "spam"
  | "link"
  | "follow_up"
  | "start"
  | "copilot"
  | "answers"
  | "actions"
  | "outreach"
  | "brakes"
  | "settings"
  | "autopilot"
  | "broadcast"
  | "delete"
  | "audit"
  | "tag"
  | "library";

/** The signed-in agent, as `agent/session` returns it. */
export type SupportSession = { id: string; ai: boolean; role: SupportRole; permissions: SupportPermission[] };

/** Who an audit entry says acted: an agent in the inbox or by email, or the inbox on its own. */
export type AuditActor = "agent" | "email" | "system" | "autopilot" | "follow-ups";

/** One entry of the audit log. `data` is what changed, never a message's text or a secret. */
export type AuditEntry = {
  id: string;
  at: DateLike;
  actor: AuditActor;
  agentId: string | null;
  /** The agent's name, while they are on the team. */
  agent: { id: string; name: string | null } | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  ticketId: string | null;
  data: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
};

/** Which entries: `actor` is an agent's id or "system", "autopilot" or "follow-ups"; `action` may end in "." for a group. */
export type AuditFilters = { actor?: string; action?: string; target?: string; from?: Date; to?: Date };

/** How long the audit log keeps entries, and whether opening a ticket is recorded. */
export type AuditSettings = { retentionDays: number; views: boolean };

export interface SupportClient {
  listTickets(query: ListQuery): Promise<{ items: TicketListItem[]; total: number }>;
  counts(): Promise<TicketCounts>;
  getTicket(id: string): Promise<TicketDetail>;
  /** `cc` is only passed when the agent changed who's copied. */
  reply(input: {
    ticketId: string;
    text: string;
    attachmentIds: string[];
    status: "waiting" | "solved" | "open";
    cc?: Address[];
    /** The suggested reply the text started from, so its outcome is recorded. */
    suggestionId?: string;
  }): Promise<unknown>;
  addNote(input: { ticketId: string; text: string; attachmentIds: string[] }): Promise<unknown>;
  assign(input: { ticketId: string; assigneeId: string | null }): Promise<unknown>;
  setStatus(input: { ticketId: string; status: TicketStatus }): Promise<unknown>;
  linkCustomer(input: { ticketId: string; customerId: string | null }): Promise<unknown>;
  changeContact(input: { ticketId: string; address: string }): Promise<unknown>;
  retry(input: { messageId: string }): Promise<unknown>;
  upload(input: { ticketId: string; file: File }): Promise<FileInfo>;
  attachmentUrl(input: { id: string }): Promise<string>;
  listAgents(): Promise<Agent[]>;
  searchCustomers(query: string): Promise<Customer[]>;
  /*
   * Writing first. With `startTicket`, the inbox shows New ticket and a ticket's customer card
   * shows Message; leave it off and both are hidden. `listChannels` lets the agent choose the
   * channel and explains the ones that can't write first, `listContacts` finds people the inbox
   * already knows, and `uploadForNewTicket` adds attachments.
   */
  /** `support.startTicket`, with your signed-in agent's id as `agentId` on the server. */
  startTicket?(input: StartTicketInput): Promise<{ ticketId: string }>;
  /** `support.listChannels()`. */
  listChannels?(): Promise<StartChannel[]>;
  /** `support.listContacts`: a customer's people, or the people matching a search. */
  listContacts?(input: { customerId?: string; search?: string }): Promise<Recipient[]>;
  /** `support.uploadAttachment` with `ticketId: null` and your agent's id as `uploadedBy`. */
  uploadForNewTicket?(input: { file: File }): Promise<FileInfo>;
  /*
   * Send later. With `scheduleReply`, the reply box's Send offers Send later, and a ticket shows
   * its scheduled replies with Edit, Send now and Cancel (needing the other three). Each calls the
   * `support` method of the same name with your signed-in agent's id as `agentId` on the server.
   */
  /** `support.scheduleReply`: `reply`'s input and when to send it. */
  scheduleReply?(input: {
    ticketId: string;
    text: string;
    attachmentIds: string[];
    status: "waiting" | "solved" | "open";
    cc?: Address[];
    suggestionId?: string;
    sendAt: Date;
  }): Promise<{ id: string; sendAt: DateLike }>;
  /** `support.editScheduledReply`: any agent may change any scheduled reply. */
  editScheduledReply?(input: { id: string; text?: string; sendAt?: Date }): Promise<{ id: string; sendAt: DateLike }>;
  /** `support.sendScheduledReply`: sends it now. */
  sendScheduledReply?(input: { id: string }): Promise<unknown>;
  /** `support.cancelScheduledReply`. */
  cancelScheduledReply?(input: { id: string }): Promise<unknown>;
  /*
   * Follow-ups. With `getFollowUpSettings` and `updateFollowUpSettings`, `SupportFollowUpSettings`
   * edits the team's settings; with `setFollowUp`, a ticket's next follow-up can be moved or
   * turned off. Pass your signed-in agent's id as `agentId` on the server.
   */
  getFollowUpSettings?(): Promise<FollowUpSettings>;
  updateFollowUpSettings?(input: Partial<FollowUpSettings>): Promise<FollowUpSettings>;
  /** `support.setFollowUp`: `off` turns them off or on for the ticket, `at` moves the next one (null: the team's schedule). */
  setFollowUp?(input: { ticketId: string; off?: boolean; at?: Date | null }): Promise<FollowUp | null>;
  /*
   * Business hours and SLAs, for `SupportSlaSettings`. Saving needs the "settings" permission.
   * Pass your signed-in agent's id as `agentId` on the server.
   */
  getBusinessHours?(): Promise<BusinessHours>;
  updateBusinessHours?(input: Partial<BusinessHours>): Promise<BusinessHours>;
  getSlaSettings?(): Promise<SlaSettings>;
  updateSlaSettings?(input: Partial<Omit<SlaSettings, "since">>): Promise<SlaSettings>;
  /*
   * Saved replies, macros, tags and custom fields. Each calls the `support` method of the same
   * name with your signed-in agent's id as `agentId` on the server. With `listSavedReplies`, "/" in
   * the reply box offers them; with `listMacros` and `applyMacro`, the reply box, the command menu
   * and the bulk bar offer macros; with `setTags` and `setField`, the ticket shows its tags and
   * fields. The team's library needs "library" to change; anyone keeps personal saved replies.
   */
  listSavedReplies?(): Promise<SavedReply[]>;
  /** `personal`: only the signed-in agent sees it. */
  saveSavedReply?(input: { id?: string | null; title: string; body: string; shortcut?: string | null; personal?: boolean }): Promise<SavedReply>;
  deleteSavedReply?(input: { id: string }): Promise<unknown>;
  listMacros?(): Promise<Macro[]>;
  saveMacro?(input: { id?: string | null; name: string; actions: MacroAction[] }): Promise<Macro>;
  deleteMacro?(input: { id: string }): Promise<unknown>;
  /** `fillReply`: the reply box will take the macro's reply text, and the status to send it with. */
  applyMacro?(input: { ticketId: string; macroId: string; fillReply?: boolean }): Promise<MacroResult>;
  listTags?(): Promise<TagSummary[]>;
  /** Replaces the team's tag list, which the tag picker suggests. */
  updateTags?(input: { tags: string[] }): Promise<{ tags: string[] }>;
  setTags?(input: { ticketId: string; add?: string[]; remove?: string[] }): Promise<{ tags: string[] }>;
  listFields?(): Promise<FieldDefinition[]>;
  /** Creates a field, or with `key` changes its label, options and order. */
  saveField?(input: { key?: string | null; label: string; type: FieldType; appliesTo: FieldScope; choices?: string[]; position?: number }): Promise<FieldDefinition>;
  deleteField?(input: { key: string }): Promise<unknown>;
  /** `value` null clears it. A customer field is set on the ticket's customer. */
  setField?(input: { ticketId: string; key: string; value: string | null }): Promise<FieldView>;
  /** `support.stats`: the numbers behind `SupportInsights`. Leave it off if you don't mount that screen. */
  stats?(input: { from: Date; to: Date; responseTargetMinutes: number }): Promise<SupportStats>;
  /*
   * Audit log, for `SupportAuditLog`. Admins only on the server (the "audit" permission). Pass
   * your signed-in agent's id as `agentId`, and the request's ip and user agent as `context`.
   */
  /** `support.listAudit`: newest first; pass `next` back as `cursor` for the page after. */
  listAudit?(input: AuditFilters & { cursor?: string | null; limit?: number }): Promise<{ items: AuditEntry[]; next: string | null }>;
  /** `support.exportAudit`: the same entries as CSV, up to 10,000. The export is itself recorded. */
  exportAudit?(input: AuditFilters): Promise<{ filename: string; csv: string; rows: number; truncated: boolean }>;
  getAuditSettings?(): Promise<AuditSettings>;
  updateAuditSettings?(input: Partial<AuditSettings>): Promise<AuditSettings>;
  ai?: SupportAiClient;
}

export type PortalTicket = {
  id: string;
  subject: string | null;
  status: TicketStatus;
  createdAt: DateLike;
  lastMessageAt: DateLike;
  preview: string | null;
  previewKind: "inbound" | "outbound" | null;
  previewAuthor: string | null;
  unread: boolean;
};

export type PortalMessage = {
  id: string;
  kind: "inbound" | "outbound";
  author: string | null;
  text: string;
  createdAt: DateLike;
  attachments: FileInfo[];
};

/** What the Ask box answers with: an answer with its sources, or a hand-off to a person. */
export type AskResult =
  | { sessionId: string; kind: "answer"; text: string; sources: SuggestionSource[] }
  | { sessionId: string | null; kind: "handoff"; reason: "cannot_answer" | "asked_for_human" | "blocked" | "limit" };

export interface SupportPortalClient {
  /** `ask`: `support.portal.list` says whether your team switched instant answers on. */
  list(): Promise<{ items: PortalTicket[]; total: number; ask?: boolean }>;
  get(id: string): Promise<{ ticket: { id: string; subject: string | null; status: TicketStatus; createdAt: DateLike }; messages: PortalMessage[] }>;
  create(input: { subject: string; text: string; attachmentIds?: string[] }): Promise<{ id: string }>;
  reply(input: { ticketId: string; text: string; attachmentIds?: string[] }): Promise<unknown>;
  attachmentUrl(input: { id: string }): Promise<string>;
  /** `support.portal.upload`: a file for a message that isn't sent yet. Leave it off and customers can't attach files. */
  upload?(input: { file: File }): Promise<FileInfo>;
  /*
   * The Ask box. Each calls `support.portal` on your server with the signed-in customer's
   * `customerId` and `userId` from your session, never from the request. Leave them off and the
   * portal has no Ask box.
   */
  /** `support.portal.ask`. Pass `sessionId` back to continue a conversation. */
  ask?(input: { question: string; sessionId?: string | null }): Promise<AskResult>;
  /** `support.portal.rateAnswer`: the customer's thumbs-up or thumbs-down. */
  rateAnswer?(input: { sessionId: string; helpful: boolean }): Promise<unknown>;
  /** `support.portal.escalate`: hands the conversation to your team as a request. `text` when the customer reworded it. */
  escalate?(input: { sessionId: string; text?: string }): Promise<{ id: string }>;
}
