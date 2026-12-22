import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { FollowUpSettings } from "../follow-ups";
import type { AuditSettings } from "../audit";
import type { BusinessHours } from "../hours";
import type { SlaClocksJson, SlaSettings } from "../sla";
import type { MacroAction } from "../library";

/*
 * Support tables. Ids that point into your product (customer, user, agent) are text so this
 * works with any id format. If your ids are uuids, you can change those columns to uuid and
 * add foreign keys to your own tables: the store code doesn't depend on the column type.
 *
 * Timestamps are `timestamp with time zone`.
 */

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const supportContacts = pgTable("support_contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name"),
  customerId: text("customer_id"),
  userId: text("user_id"),
  locale: text("locale"),
  blockedAt: timestamp("blocked_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("support_contacts_customer_idx").on(t.customerId), index("support_contacts_user_idx").on(t.userId)]);

export const supportContactIdentities = pgTable(
  "support_contact_identities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => supportContacts.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** Normalized: lower-cased email, E.164 phone. */
    value: text("value").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("support_contact_identities_kind_value").on(t.kind, t.value), index().on(t.contactId)]
);

export const supportTickets = pgTable(
  "support_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: integer("number").generatedAlwaysAsIdentity().notNull(),
    channelId: text("channel_id").notNull(),
    subject: text("subject"),
    status: text("status").notNull(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => supportContacts.id),
    customerId: text("customer_id"),
    assigneeId: text("assignee_id"),
    replyToken: text("reply_token").notNull(),
    providerThreadId: text("provider_thread_id"),
    waitingSince: timestamp("waiting_since", { withTimezone: true }),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull(),
    lastInboundAt: timestamp("last_inbound_at", { withTimezone: true }),
    lastOutboundAt: timestamp("last_outbound_at", { withTimezone: true }),
    solvedAt: timestamp("solved_at", { withTimezone: true }),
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

export const supportMessages = pgTable(
  "support_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    channelId: text("channel_id"),
    authorId: text("author_id"),
    from: jsonb("from").$type<{ address: string; name?: string | null } | null>(),
    to: jsonb("to").$type<{ address: string; name?: string | null }[]>().notNull().default([]),
    cc: jsonb("cc").$type<{ address: string; name?: string | null }[]>().notNull().default([]),
    subject: text("subject"),
    text: text("text").notNull(),
    fullText: text("full_text"),
    html: text("html"),
    rfcMessageId: text("rfc_message_id"),
    inReplyTo: text("in_reply_to"),
    references: jsonb("references").$type<string[]>().notNull().default([]),
    providerMessageId: text("provider_message_id"),
    deliveryStatus: text("delivery_status"),
    deliveryError: text("delivery_error"),
    auto: boolean("auto").notNull().default(false),
    source: text("source").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("support_messages_provider_id").on(t.channelId, t.providerMessageId),
    index("support_messages_ticket_idx").on(t.ticketId, t.createdAt),
    index("support_messages_rfc_idx").on(t.rfcMessageId),
  ]
);

export const supportAttachments = pgTable(
  "support_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null while an agent's upload waits to be sent. */
    messageId: uuid("message_id").references(() => supportMessages.id, { onDelete: "cascade" }),
    ticketId: uuid("ticket_id").references(() => supportTickets.id, { onDelete: "cascade" }),
    uploadedBy: text("uploaded_by"),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    storageKey: text("storage_key").notNull(),
    contentId: text("content_id"),
    inline: boolean("inline").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("support_attachments_message_idx").on(t.messageId)]
);

export const supportEvents = pgTable(
  "support_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    actorId: text("actor_id"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("support_events_ticket_idx").on(t.ticketId, t.createdAt),
    /* Insights (0005_insights.sql): reopened tickets in a period. */
    index("support_events_type_idx").on(t.type, t.createdAt),
  ]
);

/** When each agent (or customer, in the portal) last read a ticket. */
export const supportReads = pgTable(
  "support_reads",
  {
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    readerId: text("reader_id").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.readerId] })]
);

/** Cursors and subscriptions for channels that are polled or need renewing. */
export const supportChannelState = pgTable("support_channel_state", {
  channelId: text("channel_id").primaryKey(),
  state: jsonb("state").$type<Record<string, unknown>>().notNull(),
  lastError: text("last_error"),
  updatedAt: updatedAt(),
});

/**
 * Reply from the alert email: one address per agent and purpose for each alert, so a reply from
 * the agent's mailbox reaches the right ticket. Works for 30 days; removed after 90 by
 * `runScheduled`, so a late reply still gets an answer.
 */
export const supportAgentTokens = pgTable(
  "support_agent_tokens",
  {
    token: text("token").primaryKey(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    agentId: text("agent_id").notNull(),
    /** reply | draft | answer */
    purpose: text("purpose").notNull(),
    /** The customer's message the alert was about. */
    messageId: uuid("message_id").notNull(),
    /** The suggestion the alert showed, with Copilot. */
    suggestionId: uuid("suggestion_id"),
    /** The provider id of the last email handled with this token. */
    lastEmailId: text("last_email_id"),
    /** Answers emailed to an answer address, kept until Copilot has drafted again with them. */
    pendingText: text("pending_text"),
    /** When those answers arrived. */
    pendingSince: timestamp("pending_since", { withTimezone: true }),
    /** Attempts at drafting with them, and when the last one started. */
    attempts: integer("attempts").notNull().default(0),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("support_agent_tokens_created_idx").on(t.createdAt), index("support_agent_tokens_pending_idx").on(t.pendingSince)]
);

/**
 * Replies agents scheduled to go out later. One per ticket and author at a time; removed once
 * sent, kept as a note or cancelled. `state` is "sending" while one run has it, so two overlapping
 * runs never send it twice.
 */
export const supportScheduledReplies = pgTable(
  "support_scheduled_replies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    authorId: text("author_id").notNull(),
    text: text("text").notNull(),
    attachmentIds: jsonb("attachment_ids").$type<string[]>().notNull().default([]),
    /** open | waiting | solved, or null for waiting. */
    status: text("status"),
    /** Null: the default copy list when it goes. */
    cc: jsonb("cc").$type<{ address: string; name?: string | null }[] | null>(),
    suggestionId: uuid("suggestion_id"),
    sendAt: timestamp("send_at", { withTimezone: true }).notNull(),
    /** scheduled | sending */
    state: text("state").notNull().default("scheduled"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("support_scheduled_replies_ticket_author").on(t.ticketId, t.authorId),
    index("support_scheduled_replies_due_idx").on(t.state, t.sendAt),
  ]
);

/** The team's settings kept in the core: one row, "default". Each column is null until someone saves it. */
export const supportSettings = pgTable("support_settings", {
  id: text("id").primaryKey().default("default"),
  followUps: jsonb("follow_ups").$type<FollowUpSettings | null>(),
  audit: jsonb("audit").$type<AuditSettings | null>(),
  hours: jsonb("hours").$type<BusinessHours | null>(),
  sla: jsonb("sla").$type<SlaSettings | null>(),
  /** The team's tag list, which the tag picker suggests (`0016_library.sql`). */
  tags: jsonb("tags").$type<string[] | null>(),
  updatedBy: text("updated_by"),
  updatedAt: updatedAt(),
});

/**
 * Each ticket's follow-ups: how many went out since the team's latest message, and what an agent
 * changed. `state` is "sending" while one run has it, so overlapping runs never send one twice.
 */
export const supportFollowUps = pgTable(
  "support_follow_ups",
  {
    ticketId: uuid("ticket_id")
      .primaryKey()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    baseAt: timestamp("base_at", { withTimezone: true }).notNull(),
    step: integer("step").notNull().default(0),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    nextAt: timestamp("next_at", { withTimezone: true }),
    off: boolean("off").notNull().default(false),
    changedBy: text("changed_by"),
    /** reply_window_closed | no_channel | no_recipient | too_long */
    stopped: text("stopped"),
    /** idle | sending */
    state: text("state").notNull().default("idle"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [index("support_follow_ups_next_idx").on(t.nextAt)]
);

/**
 * The audit log: who did what, when, from where. Inserts only: `0014_audit.sql` adds a trigger that
 * refuses updates, and rows are deleted only past the retention (`support_settings.audit`).
 */
export const supportAudit = pgTable(
  "support_audit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** agent | email | system | autopilot | follow-ups */
    actor: text("actor").notNull(),
    agentId: text("agent_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    ticketId: uuid("ticket_id"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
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
export const supportSla = pgTable(
  "support_sla",
  {
    ticketId: uuid("ticket_id")
      .primaryKey()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    rule: text("rule"),
    clocks: jsonb("clocks").$type<SlaClocksJson>().notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    /** firstReply | nextReply | resolution */
    dueTarget: text("due_target"),
    checkAt: timestamp("check_at", { withTimezone: true }),
    status: text("status").notNull(),
    messageAt: timestamp("message_at", { withTimezone: true }).notNull(),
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
export const supportSavedReplies = pgTable(
  "support_saved_replies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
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
export const supportMacros = pgTable("support_macros", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  actions: jsonb("actions").$type<MacroAction[]>().notNull(),
  createdBy: text("created_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A ticket's tags, lowercase and trimmed. */
export const supportTicketTags = pgTable(
  "support_ticket_tags",
  {
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.tag] }), index("support_ticket_tags_tag_idx").on(t.tag)]
);

/** The team's custom fields. `key` never changes, nor `type`. */
export const supportFields = pgTable("support_fields", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  /** text | choice | number | date */
  type: text("type").notNull(),
  /** ticket | customer */
  appliesTo: text("applies_to").notNull(),
  choices: jsonb("choices").$type<string[]>().notNull().default([]),
  position: integer("position").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Custom field values: a ticket's (`subject_type` "ticket", its id as text) or a customer's
 * ("customer", your customer id). Stored as text: numbers as written, dates as YYYY-MM-DD.
 */
export const supportFieldValues = pgTable(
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

export const supportSchema = {
  supportContacts,
  supportContactIdentities,
  supportTickets,
  supportMessages,
  supportAttachments,
  supportEvents,
  supportReads,
  supportChannelState,
  supportAgentTokens,
  supportScheduledReplies,
  supportSettings,
  supportFollowUps,
  supportAudit,
  supportSla,
  supportSavedReplies,
  supportMacros,
  supportTicketTags,
  supportFields,
  supportFieldValues,
};
