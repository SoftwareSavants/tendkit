import type {
  AgentToken,
  Attachment,
  Contact,
  DeliveryStatus,
  FollowUpState,
  Identity,
  Message,
  NewAgentToken,
  NewScheduledReply,
  ScheduledReply,
  Ticket,
  TicketEvent,
  TicketStatus,
} from "./types";
import type { ChannelState } from "./channel";
import type { PeriodBreakdown, PeriodTotals, SlaCounts, StatsRange } from "./insights";
import type { FollowUpSettings } from "./follow-ups";
import type { BusinessHours } from "./hours";
import type { SlaSettings, SlaState } from "./sla";
import type { AuditActor, AuditEntry, AuditSettings, NewAuditEntry } from "./audit";
import type { FieldDefinition, FieldScope, FieldValue, Macro, NewMacro, NewSavedReply, SavedReply } from "./library";

/**
 * Everything the service needs from a database. `postgres/store.ts` implements it with Drizzle;
 * port that file (and `postgres/schema.ts`) to use another database.
 */
export interface SupportStore {
  /** Runs `fn` atomically where the database supports it. */
  transaction<T>(fn: (store: SupportStore) => Promise<T>): Promise<T>;

  findContactByIdentity(identity: Identity): Promise<Contact | null>;
  getContact(id: string): Promise<Contact | null>;
  getContacts(ids: string[]): Promise<Contact[]>;
  /**
   * The people of a customer, or the people whose name or address holds `search`, most recently
   * updated first. For choosing who a new conversation goes to.
   */
  listContacts(query: { customerId?: string; userId?: string; search?: string; limit: number }): Promise<Contact[]>;
  createContact(input: NewContact): Promise<Contact>;
  updateContact(id: string, patch: Partial<Pick<Contact, "name" | "customerId" | "userId" | "locale" | "blockedAt">>): Promise<void>;
  /** Ignored when the identity already belongs to someone. */
  addIdentity(contactId: string, identity: Identity): Promise<void>;

  getTicket(id: string): Promise<Ticket | null>;
  findTicketByToken(token: string): Promise<Ticket | null>;
  /** The ticket holding a message with any of these RFC Message-IDs, newest first. */
  findTicketByRfcMessageIds(ids: string[]): Promise<Ticket | null>;
  findTicketByProviderThread(channelId: string, providerThreadId: string): Promise<Ticket | null>;
  /** The contact's most recently active ticket on a channel, any status. */
  findLatestTicket(channelId: string, contactId: string): Promise<Ticket | null>;
  createTicket(input: NewTicket): Promise<Ticket>;
  /** Gives the contact's tickets that have no customer yet this customer. */
  linkContactTickets(contactId: string, customerId: string): Promise<void>;
  updateTicket(id: string, patch: TicketPatch): Promise<Ticket>;
  listTickets(query: TicketQuery): Promise<{ items: Ticket[]; total: number }>;
  countTickets(query: { assigneeId?: string | null }): Promise<TicketCounts>;

  /** Inserts a message; returns null if one with the same channel and provider id exists. */
  insertMessage(input: NewMessage): Promise<Message | null>;
  updateMessage(id: string, patch: MessagePatch): Promise<void>;
  getMessage(id: string): Promise<Message | null>;
  findMessageByProviderId(channelId: string, providerMessageId: string): Promise<Message | null>;
  listMessages(ticketId: string, options: { includeNotes: boolean }): Promise<Message[]>;
  /** Outbound messages stuck in "queued" since before `before` (the sender crashed). */
  listStaleQueued(before: Date): Promise<Message[]>;

  insertAttachment(input: Omit<Attachment, "id"> & { ticketId: string | null; uploadedBy?: string | null }): Promise<Attachment>;
  getAttachment(id: string): Promise<(Attachment & { ticketId: string | null; uploadedBy: string | null }) | null>;
  /** Attaches uploaded files to the message they were sent with. */
  linkAttachments(ids: string[], messageId: string): Promise<void>;

  insertEvent(input: Omit<TicketEvent, "id" | "createdAt"> & { createdAt?: Date }): Promise<void>;
  listEvents(ticketId: string): Promise<TicketEvent[]>;

  markRead(ticketId: string, readerId: string, at: Date): Promise<void>;
  /** When `readerId` last read each ticket. */
  getReadTimes(ticketIds: string[], readerId: string): Promise<Map<string, Date>>;

  /* Insights: see `insights.ts` for how each number is defined. Indexes are in `0005_insights.sql`. */

  /** One period's totals. Called once for the period and once for the one before it. */
  periodTotals(range: StatsRange): Promise<PeriodTotals>;
  /** What the period breaks down into: per day and channel, per agent, the top customers, and the tickets behind the numbers. */
  periodBreakdown(range: StatsRange & { previousFrom: Date }): Promise<PeriodBreakdown>;
  /** SLA outcomes of the tickets opened in a range (`0015_sla.sql`). */
  slaCounts(range: { from: Date; to: Date }): Promise<SlaCounts>;

  getChannelState(channelId: string): Promise<ChannelState | null>;
  setChannelState(channelId: string, state: ChannelState, error?: string | null): Promise<void>;

  /* Reply from the alert email: the addresses alerts give agents (`0010_reply_by_email.sql`). */

  insertAgentTokens(rows: NewAgentToken[]): Promise<void>;
  getAgentToken(token: string): Promise<AgentToken | null>;
  /** Records that this email is being handled with the token. False when it already was: a redelivery. */
  claimAgentToken(token: string, emailId: string): Promise<boolean>;
  /** Undoes `claimAgentToken` after an error, so the provider's redelivery is handled. */
  releaseAgentToken(token: string, emailId: string): Promise<void>;
  /** Removes the tokens made before `before`. */
  deleteAgentTokens(before: Date): Promise<void>;
  /** Keeps answers emailed to an answer address until they're used, replacing any kept before: no attempt yet. */
  keepAgentAnswer(token: string, text: string, at: Date): Promise<void>;
  /**
   * Starts an attempt at the kept answers: counts it, stamps it `at` and returns the row. Null
   * when none are kept, or when an attempt started after `staleBefore` may still be running.
   */
  claimAgentAnswer(token: string, at: Date, staleBefore: Date): Promise<AgentToken | null>;
  /** Forgets the answers kept `since` then. False when they're gone already, or newer ones replaced them. */
  clearAgentAnswer(token: string, since: Date): Promise<boolean>;
  /** Kept answers that arrived before `staleBefore`, with no attempt started since then. Oldest first. */
  listAgentAnswers(input: { staleBefore: Date; limit: number }): Promise<AgentToken[]>;

  /* Scheduled replies (`0012_scheduled_replies.sql`): one per ticket and author at a time. */

  /** Null when the author already has one on the ticket. */
  insertScheduledReply(input: NewScheduledReply): Promise<ScheduledReply | null>;
  getScheduledReply(id: string): Promise<ScheduledReply | null>;
  /** The scheduled replies of these tickets, soonest first. */
  listScheduledReplies(ticketIds: string[]): Promise<ScheduledReply[]>;
  /** Changes a reply still in "scheduled" and stamps `updatedAt`. Null when it's gone or being sent. */
  updateScheduledReply(id: string, patch: ScheduledReplyPatch, at: Date): Promise<ScheduledReply | null>;
  /** Moves a reply from "scheduled" to "sending", once: null for every caller but the first. */
  claimScheduledReply(id: string, at: Date): Promise<ScheduledReply | null>;
  /** Gives a claimed reply back, as "scheduled". */
  releaseScheduledReply(id: string): Promise<void>;
  /** Removes it. `state`: only in that state. False when nothing was removed. */
  deleteScheduledReply(id: string, state?: ScheduledReply["state"]): Promise<boolean>;
  /** Replies in "scheduled" whose `sendAt` is at or before `due`, and replies in "sending" claimed before `staleBefore`. Oldest first. */
  listDueScheduledReplies(input: { due: Date; staleBefore: Date; limit: number }): Promise<ScheduledReply[]>;

  /* Follow-ups (`0013_follow_ups.sql`): the team's settings, and one row per ticket. */

  /** The saved settings, or null when nobody has saved any. */
  getFollowUpSettings(): Promise<FollowUpSettings | null>;
  saveFollowUpSettings(settings: FollowUpSettings, by: string, at: Date): Promise<void>;
  getFollowUps(ticketIds: string[]): Promise<FollowUpState[]>;
  /**
   * Makes the ticket's row count from `baseAt`, with nothing sent: creates it, or resets one whose
   * latest message from the team is older (keeping `off`). Returns the row as it now is, or null
   * while a run is sending its follow-up.
   */
  startFollowUp(ticketId: string, baseAt: Date, at: Date): Promise<FollowUpState | null>;
  /**
   * Changes a row and stamps `updatedAt`. `where`: only while it counts from `baseAt` with `step`
   * sent, and with `idle`, only while no run has it. Null when nothing matched.
   */
  updateFollowUp(ticketId: string, patch: FollowUpPatch, at: Date, where?: { baseAt?: Date; step?: number; idle?: boolean }): Promise<FollowUpState | null>;
  /** Moves a row counting from `baseAt` with `step` sent from "idle" to "sending", once: null for every caller but the first. */
  claimFollowUp(ticketId: string, expect: { baseAt: Date; step: number }, at: Date): Promise<FollowUpState | null>;
  /** Gives a claimed row back as "idle", with `patch` applied. */
  finishFollowUp(ticketId: string, patch: FollowUpPatch, at: Date): Promise<void>;
  /** Forgets every row's `nextAt`, so each ticket is looked at again with new settings. */
  clearFollowUpTimes(): Promise<void>;
  /**
   * Tickets waiting on the customer whose follow-ups may be due, oldest reply first, each with its
   * row (null when it has none):
   * - with no row yet, or a reply from the team after the row's latest message, sent before `freshBefore`;
   * - idle, not stopped and with fewer than `maxStep` sent: `nextAt` passed, or with no `nextAt`,
   *   `dueAt` passed, or with neither, the latest message sent before `gapBefore`;
   * - claimed before `staleBefore`, by a run that never finished.
   * Never rows an agent turned off. `replies` and `started` pick the kinds (`FollowUpKind`).
   */
  listFollowUpCandidates(query: {
    now: Date;
    freshBefore: Date;
    gapBefore: Date;
    staleBefore: Date;
    maxStep: number;
    replies: boolean;
    started: boolean;
    limit: number;
  }): Promise<{ ticket: Ticket; followUp: FollowUpState | null }[]>;

  /*
   * The audit log (`0014_audit.sql`): inserts only, and deletes past the retention. Inside
   * `transaction`, an entry is written with the change it records; a failed insert must not undo
   * that change (Postgres: a savepoint).
   */

  insertAudit(entry: NewAuditEntry): Promise<void>;
  /**
   * Inserts the entry unless one with the same action, agent and target is at or after `since`:
   * ticket views and refused sign-ins, at most one per 30 minutes. False when it didn't.
   */
  insertAuditOnce(entry: NewAuditEntry, since: Date): Promise<boolean>;
  /** Newest first, then by id. `before`: only entries older than that cursor position. */
  listAudit(query: AuditQuery): Promise<AuditEntry[]>;
  /** Deletes the entries recorded before `before`. Returns how many. */
  deleteAudit(before: Date): Promise<number>;
  /** The saved audit settings, or null when nobody has saved any. */
  getAuditSettings(): Promise<AuditSettings | null>;
  saveAuditSettings(settings: AuditSettings, by: string, at: Date): Promise<void>;

  /* Business hours and SLAs (`0015_sla.sql`): the team's settings, and one row per ticket. */

  /** The saved business hours, or null when nobody has saved any. */
  getBusinessHours(): Promise<BusinessHours | null>;
  saveBusinessHours(hours: BusinessHours, by: string, at: Date): Promise<void>;
  /** The saved SLA settings, or null when nobody has saved any. */
  getSlaSettings(): Promise<SlaSettings | null>;
  saveSlaSettings(settings: SlaSettings, by: string, at: Date): Promise<void>;
  getSlaStates(ticketIds: string[]): Promise<SlaState[]>;
  /**
   * Saves a ticket's SLA: inserts it when `expectVersion` is 0, else updates the row still at
   * `expectVersion`. False when another caller saved first: its change stands, and this one is dropped.
   */
  saveSlaState(state: SlaState, expectVersion: number): Promise<boolean>;
  /**
   * Tickets whose SLA needs looking at, `checkAt` soonest first: open or waiting with no row yet,
   * a row whose `checkAt` has passed, or one whose status or latest message changed since.
   */
  listSlaCandidates(query: { now: Date; limit: number }): Promise<{ ticket: Ticket; sla: SlaState | null }[]>;
  /** Makes every open or waiting ticket's row due now, so new settings reach them. */
  recheckSla(now: Date): Promise<void>;

  /* Saved replies, macros, tags and custom fields (`0016_library.sql`). */

  /** The team's saved replies and `ownerId`'s own, by title. */
  listSavedReplies(ownerId: string): Promise<SavedReply[]>;
  getSavedReply(id: string): Promise<SavedReply | null>;
  insertSavedReply(input: NewSavedReply, at: Date): Promise<SavedReply>;
  /** Null when it's gone. */
  updateSavedReply(id: string, patch: Partial<Pick<SavedReply, "title" | "body" | "shortcut" | "ownerId">>, at: Date): Promise<SavedReply | null>;
  deleteSavedReply(id: string): Promise<boolean>;
  /** By name. */
  listMacros(): Promise<Macro[]>;
  getMacro(id: string): Promise<Macro | null>;
  insertMacro(input: NewMacro, at: Date): Promise<Macro>;
  updateMacro(id: string, patch: Partial<Pick<Macro, "name" | "actions">>, at: Date): Promise<Macro | null>;
  deleteMacro(id: string): Promise<boolean>;

  /** The team's tag list, or null when nobody has saved one. */
  getTeamTags(): Promise<string[] | null>;
  saveTeamTags(tags: string[], by: string, at: Date): Promise<void>;
  /** The tags of these tickets, each ticket's in the order they were added. */
  getTicketTags(ticketIds: string[]): Promise<Map<string, string[]>>;
  /** Adds the tags a ticket doesn't have and removes the others given. Tags already normalized. */
  changeTicketTags(ticketId: string, change: { add: string[]; remove: string[] }, at: Date): Promise<void>;
  /** The tags on tickets that aren't spam, most used first. */
  countTags(limit: number): Promise<{ tag: string; tickets: number }[]>;

  /** By `position`, then key. */
  listFields(): Promise<FieldDefinition[]>;
  /** Creates the field, or changes its label, choices and position when its key exists. */
  saveField(field: Omit<FieldDefinition, "createdAt" | "updatedAt">, at: Date): Promise<FieldDefinition>;
  /** Deletes the field and every value saved for it. */
  deleteField(key: string): Promise<boolean>;
  getFieldValues(subjectType: FieldScope, subjectIds: string[]): Promise<FieldValue[]>;
  /** Saves a value, or with null removes it. */
  setFieldValue(input: { subjectType: FieldScope; subjectId: string; key: string; value: string | null; by: string | null; at: Date }): Promise<void>;
  /** How many tickets opened in a range carry each tag (not spam), and how many for each value of these fields. */
  libraryCounts(range: { from: Date; to: Date }, fields: { key: string; appliesTo: FieldScope }[]): Promise<{
    tags: { tag: string; tickets: number }[];
    fields: { key: string; value: string; tickets: number }[];
  }>;
}

export type AuditQuery = {
  agentId?: string;
  actor?: AuditActor;
  /** An action, or with a trailing ".", every action that starts with it ("settings."). */
  action?: string;
  /** Entries whose target or ticket is this id. */
  target?: string;
  from?: Date;
  to?: Date;
  before?: { at: Date; id: string };
  limit: number;
};

export type FollowUpPatch = Partial<Pick<FollowUpState, "baseAt" | "step" | "lastSentAt" | "dueAt" | "nextAt" | "off" | "changedBy" | "stopped">>;

export type ScheduledReplyPatch = Partial<Pick<ScheduledReply, "text" | "attachmentIds" | "status" | "cc" | "sendAt">>;

export type NewContact = {
  name: string | null;
  customerId: string | null;
  userId: string | null;
  locale: string | null;
  identities: Identity[];
};

export type NewTicket = Pick<
  Ticket,
  "channelId" | "subject" | "status" | "contactId" | "customerId" | "assigneeId" | "replyToken" | "providerThreadId"
> & { createdAt: Date };

export type TicketPatch = Partial<
  Pick<
    Ticket,
    | "subject"
    | "status"
    | "contactId"
    | "customerId"
    | "assigneeId"
    | "providerThreadId"
    | "waitingSince"
    | "lastMessageAt"
    | "lastInboundAt"
    | "lastOutboundAt"
    | "solvedAt"
    | "preview"
    | "previewKind"
    | "previewAuthorId"
  >
>;

export type NewMessage = Omit<Message, "id" | "attachments">;

export type MessagePatch = Partial<
  Pick<Message, "deliveryStatus" | "deliveryError" | "providerMessageId" | "rfcMessageId">
>;

export type TicketQuery = {
  status?: TicketStatus;
  /** A user id, or null for unassigned tickets. Omit for everyone's. */
  assigneeId?: string | null;
  customerId?: string;
  channelId?: string;
  /** Opened from (included) to (not included). */
  createdFrom?: Date;
  createdTo?: Date;
  /** The topic Copilot or an agent filed it under. Needs the AI tables. */
  topic?: string;
  /** The customer portal: only tickets this person started. */
  contactUserId?: string;
  search?: string;
  /** Customers whose name matched the search, resolved by the directory. */
  searchCustomerIds?: string[];
  /** Only tickets with this tag (normalized). */
  tag?: string;
  /** Only tickets whose field has this value: the ticket's own, or its customer's for a customer field. */
  field?: { key: string; value: string; appliesTo: FieldScope };
  /** "priority": most urgent first (from Copilot's insights; needs the AI tables), then longest waiting. */
  sort: "waiting" | "recent" | "solved" | "priority";
  limit: number;
  offset: number;
};

export type TicketCounts = Record<TicketStatus, number> & { unassigned: number; mine: number };

export type { DeliveryStatus };
