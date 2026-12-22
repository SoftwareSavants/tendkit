import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";
import type { FollowUpSettings } from "../follow-ups";
import type { AuditSettings } from "../audit";
import type { BusinessHours } from "../hours";
import type { SlaClocksJson, SlaSettings } from "../sla";
import type { MacroAction } from "../library";

/*
 * Support tables for SQLite and Cloudflare D1. Same shape as the Postgres schema: ids that point
 * into your product (customer, user, agent) are text, timestamps are epoch milliseconds.
 */

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
const ms = (name: string) => integer(name, { mode: "timestamp_ms" });
const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const createdAt = () => ms("created_at").notNull().default(now);
const updatedAt = () => ms("updated_at").notNull().default(now);
type AddressJson = { address: string; name?: string | null };

export const supportContacts = sqliteTable(
  "support_contacts",
  {
    id: id(),
    name: text("name"),
    customerId: text("customer_id"),
    userId: text("user_id"),
    locale: text("locale"),
    blockedAt: ms("blocked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("support_contacts_customer_idx").on(t.customerId), index("support_contacts_user_idx").on(t.userId)]
);

export const supportContactIdentities = sqliteTable(
  "support_contact_identities",
  {
    id: id(),
    contactId: text("contact_id")
      .notNull()
      .references(() => supportContacts.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    value: text("value").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("support_contact_identities_kind_value").on(t.kind, t.value),
    index("support_contact_identities_contact_idx").on(t.contactId),
  ]
);

export const supportTickets = sqliteTable(
  "support_tickets",
  {
    id: id(),
    /** Assigned by the store as max + 1; unique, so a concurrent insert retries. */
    number: integer("number").notNull(),
    channelId: text("channel_id").notNull(),
    subject: text("subject"),
    status: text("status").notNull(),
    contactId: text("contact_id")
      .notNull()
      .references(() => supportContacts.id),
    customerId: text("customer_id"),
    assigneeId: text("assignee_id"),
    replyToken: text("reply_token").notNull(),
    providerThreadId: text("provider_thread_id"),
    waitingSince: ms("waiting_since"),
    lastMessageAt: ms("last_message_at").notNull(),
    lastInboundAt: ms("last_inbound_at"),
    lastOutboundAt: ms("last_outbound_at"),
    solvedAt: ms("solved_at"),
    preview: text("preview"),
    previewKind: text("preview_kind"),
    previewAuthorId: text("preview_author_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("support_tickets_number").on(t.number),
    unique("support_tickets_reply_token").on(t.replyToken),
    index("support_tickets_status_waiting_idx").on(t.status, t.waitingSince),
    index("support_tickets_status_recent_idx").on(t.status, t.lastMessageAt),
    index("support_tickets_customer_idx").on(t.customerId, t.lastMessageAt),
    index("support_tickets_contact_idx").on(t.contactId, t.channelId),
    index("support_tickets_thread_idx").on(t.channelId, t.providerThreadId),
    /* Insights (0005_insights.sql): a period's tickets are found by when they were opened and solved. */
    index("support_tickets_created_idx").on(t.createdAt),
    index("support_tickets_solved_idx").on(t.solvedAt),
  ]
);

export const supportMessages = sqliteTable(
  "support_messages",
  {
    id: id(),
    ticketId: text("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    channelId: text("channel_id"),
    authorId: text("author_id"),
    from: text("from", { mode: "json" }).$type<AddressJson | null>(),
    to: text("to", { mode: "json" }).$type<AddressJson[]>().notNull().default(sql`'[]'`),
    cc: text("cc", { mode: "json" }).$type<AddressJson[]>().notNull().default(sql`'[]'`),
    subject: text("subject"),
    text: text("text").notNull(),
    fullText: text("full_text"),
    html: text("html"),
    rfcMessageId: text("rfc_message_id"),
    inReplyTo: text("in_reply_to"),
    references: text("references", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    providerMessageId: text("provider_message_id"),
    deliveryStatus: text("delivery_status"),
    deliveryError: text("delivery_error"),
    auto: integer("auto", { mode: "boolean" }).notNull().default(false),
    source: text("source").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("support_messages_provider_id").on(t.channelId, t.providerMessageId),
    index("support_messages_ticket_idx").on(t.ticketId, t.createdAt),
    index("support_messages_rfc_idx").on(t.rfcMessageId),
  ]
);

export const supportAttachments = sqliteTable(
  "support_attachments",
  {
    id: id(),
    messageId: text("message_id").references(() => supportMessages.id, { onDelete: "cascade" }),
    ticketId: text("ticket_id").references(() => supportTickets.id, { onDelete: "cascade" }),
    uploadedBy: text("uploaded_by"),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    storageKey: text("storage_key").notNull(),
    contentId: text("content_id"),
    inline: integer("inline", { mode: "boolean" }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("support_attachments_message_idx").on(t.messageId)]
);

export const supportEvents = sqliteTable(
  "support_events",
  {
    id: id(),
    ticketId: text("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    actorId: text("actor_id"),
    data: text("data", { mode: "json" }).$type<Record<string, unknown>>().notNull().default(sql`'{}'`),
    createdAt: createdAt(),
  },
  (t) => [
    index("support_events_ticket_idx").on(t.ticketId, t.createdAt),
    /* Insights (0005_insights.sql): reopened tickets in a period. */
    index("support_events_type_idx").on(t.type, t.createdAt),
  ]
);

export const supportReads = sqliteTable(
  "support_reads",
  {
    ticketId: text("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    readerId: text("reader_id").notNull(),
    readAt: ms("read_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.readerId] })]
);

export const supportChannelState = sqliteTable("support_channel_state", {
  channelId: text("channel_id").primaryKey(),
  state: text("state", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  lastError: text("last_error"),
  updatedAt: updatedAt(),
});

/**
 * Reply from the alert email: one address per agent and purpose for each alert, so a reply from
 * the agent's mailbox reaches the right ticket. Works for 30 days; removed after 90 by
 * `runScheduled`, so a late reply still gets an answer.
 */
export const supportAgentTokens = sqliteTable(
  "support_agent_tokens",
  {
    token: text("token").primaryKey(),
    ticketId: text("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    agentId: text("agent_id").notNull(),
    /** reply | draft | answer */
    purpose: text("purpose").notNull(),
    /** The customer's message the alert was about. */
    messageId: text("message_id").notNull(),
    /** The suggestion the alert showed, with Copilot. */
    suggestionId: text("suggestion_id"),
    /** The provider id of the last email handled with this token. */
    lastEmailId: text("last_email_id"),
    /** Answers emailed to an answer address, kept until Copilot has drafted again with them. */
    pendingText: text("pending_text"),
    /** When those answers arrived. */
    pendingSince: ms("pending_since"),
    /** Attempts at drafting with them, and when the last one started. */
    attempts: integer("attempts").notNull().default(0),
    attemptedAt: ms("attempted_at"),
    createdAt: createdAt(),
  },
  (t) => [index("support_agent_tokens_created_idx").on(t.createdAt), index("support_agent_tokens_pending_idx").on(t.pendingSince)]
);

/**
 * Replies agents scheduled to go out later. One per ticket and author at a time; removed once
 * sent, kept as a note or cancelled. `state` is "sending" while one run has it, so two overlapping
 * runs never send it twice.
 */
export const supportScheduledReplies = sqliteTable(
  "support_scheduled_replies",
  {
    id: id(),
    ticketId: text("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    authorId: text("author_id").notNull(),
    text: text("text").notNull(),
    attachmentIds: text("attachment_ids", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    /** open | waiting | solved, or null for waiting. */
    status: text("status"),
    /** Null: the default copy list when it goes. */
    cc: text("cc", { mode: "json" }).$type<AddressJson[] | null>(),
    suggestionId: text("suggestion_id"),
    sendAt: ms("send_at").notNull(),
    /** scheduled | sending */
    state: text("state").notNull().default("scheduled"),
    claimedAt: ms("claimed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("support_scheduled_replies_ticket_author").on(t.ticketId, t.authorId),
    index("support_scheduled_replies_due_idx").on(t.state, t.sendAt),
  ]
);

/** The team's settings kept in the core: one row, "default". Each column is null until someone saves it. */
export const supportSettings = sqliteTable("support_settings", {
  id: text("id").primaryKey().default("default"),
  followUps: text("follow_ups", { mode: "json" }).$type<FollowUpSettings | null>(),
  audit: text("audit", { mode: "json" }).$type<AuditSettings | null>(),
  hours: text("hours", { mode: "json" }).$type<BusinessHours | null>(),
  sla: text("sla", { mode: "json" }).$type<SlaSettings | null>(),
  /** The team's tag list, which the tag picker suggests (`0016_library.sql`). */
  tags: text("tags", { mode: "json" }).$type<string[] | null>(),
  updatedBy: text("updated_by"),
  updatedAt: updatedAt(),
});

/**
 * Each ticket's follow-ups: how many went out since the team's latest message, and what an agent
 * changed. `state` is "sending" while one run has it, so overlapping runs never send one twice.
 */
export const supportFollowUps = sqliteTable(
  "support_follow_ups",
  {
    ticketId: text("ticket_id")
      .primaryKey()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    baseAt: ms("base_at").notNull(),
    step: integer("step").notNull().default(0),
    lastSentAt: ms("last_sent_at"),
    dueAt: ms("due_at"),
    nextAt: ms("next_at"),
    off: integer("off", { mode: "boolean" }).notNull().default(false),
    changedBy: text("changed_by"),
    /** reply_window_closed | no_channel | no_recipient | too_long */
    stopped: text("stopped"),
    /** idle | sending */
    state: text("state").notNull().default("idle"),
    claimedAt: ms("claimed_at"),
    updatedAt: updatedAt(),
  },
  (t) => [index("support_follow_ups_next_idx").on(t.nextAt)]
);

/**
 * The audit log: who did what, when, from where. Inserts only: `0014_audit.sql` adds a trigger that
 * refuses updates, and rows are deleted only past the retention (`support_settings.audit`).
 */
export const supportAudit = sqliteTable(
  "support_audit",
  {
    id: id(),
    at: ms("at").notNull().default(now),
    /** agent | email | system | autopilot | follow-ups */
    actor: text("actor").notNull(),
    agentId: text("agent_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    ticketId: text("ticket_id"),
    data: text("data", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [
    index("support_audit_at_idx").on(t.at, t.id),
    index("support_audit_agent_idx").on(t.agentId, t.at),
    index("support_audit_action_idx").on(t.action, t.at),
    index("support_audit_target_idx").on(t.targetId),
    index("support_audit_ticket_idx").on(t.ticketId, t.at),
  ]
);

/**
 * Each ticket's SLA clocks (`sla.ts`), moved on every change to the ticket. `version` is bumped on
 * each save, so two runs never both send one warning. `check_at`: when `runScheduled` looks again.
 */
export const supportSla = sqliteTable(
  "support_sla",
  {
    ticketId: text("ticket_id")
      .primaryKey()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    rule: text("rule"),
    clocks: text("clocks", { mode: "json" }).$type<SlaClocksJson>().notNull(),
    dueAt: ms("due_at"),
    /** firstReply | nextReply | resolution */
    dueTarget: text("due_target"),
    checkAt: ms("check_at"),
    status: text("status").notNull(),
    messageAt: ms("message_at").notNull(),
    /** met | breached */
    firstReply: text("first_reply"),
    resolution: text("resolution"),
    nextRepliesMet: integer("next_replies_met").notNull().default(0),
    nextRepliesBreached: integer("next_replies_breached").notNull().default(0),
    version: integer("version").notNull().default(1),
    updatedAt: updatedAt(),
  },
  (t) => [index("support_sla_check_idx").on(t.checkAt)]
);

/* Saved replies, macros, tags and custom fields (`library.ts`, `0016_library.sql`). */

/** Text an agent inserts into the reply box. `owner_id` null: the team's; set: one agent's own. */
export const supportSavedReplies = sqliteTable(
  "support_saved_replies",
  {
    id: id(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    shortcut: text("shortcut"),
    ownerId: text("owner_id"),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("support_saved_replies_owner_idx").on(t.ownerId)]
);

/** A named list of actions (`MacroAction`) applied to a ticket in one go. */
export const supportMacros = sqliteTable("support_macros", {
  id: id(),
  name: text("name").notNull(),
  actions: text("actions", { mode: "json" }).$type<MacroAction[]>().notNull(),
  createdBy: text("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A ticket's tags, lowercase and trimmed. */
export const supportTicketTags = sqliteTable(
  "support_ticket_tags",
  {
    ticketId: text("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.tag] }), index("support_ticket_tags_tag_idx").on(t.tag)]
);

/** The team's custom fields. `key` never changes, nor `type`. */
export const supportFields = sqliteTable("support_fields", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  /** text | choice | number | date */
  type: text("type").notNull(),
  /** ticket | customer */
  appliesTo: text("applies_to").notNull(),
  choices: text("choices", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
  position: integer("position").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Custom field values: a ticket's (`subject_type` "ticket", its id) or a customer's ("customer",
 * your customer id). Stored as text: numbers as written, dates as YYYY-MM-DD.
 */
export const supportFieldValues = sqliteTable(
  "support_field_values",
  {
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id").notNull(),
    key: text("key")
      .notNull()
      .references(() => supportFields.key, { onDelete: "cascade" }),
    value: text("value").notNull(),
    updatedBy: text("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.subjectType, t.subjectId, t.key] }), index("support_field_values_value_idx").on(t.key, t.value)]
);
