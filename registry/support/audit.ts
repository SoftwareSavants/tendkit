/**
 * The audit log: who did what, when, from where. Model-free and database-free: the shapes, the
 * settings and their check, what an entry may hold, the CSV export and the list's cursor.
 *
 * Entries live in `support_audit` (`0014_audit.sql`), which takes inserts only: an update is refused
 * by the database, and rows are deleted only once they're older than `retentionDays`. An entry
 * holds what changed in a few words, never a message's text, a setting's full text or a secret.
 */

/**
 * Who acted. "agent": from the inbox, or your API layer. "email": an agent, by email to an alert's
 * address. "system": the scheduler on an agent's behalf (a scheduled reply at its time), or the
 * inbox itself (an SLA escalation). "autopilot": a reply or message sent with nobody reading it first. "follow-ups":
 * a follow-up sent, or a ticket the follow-ups solved.
 */
export type AuditActor = "agent" | "email" | "system" | "autopilot" | "follow-ups";

export const AUDIT_ACTORS: readonly AuditActor[] = ["agent", "email", "system", "autopilot", "follow-ups"];

/** What was done. `data` says how; each action's fields are listed on the docs' Audit log page. */
export const AUDIT_ACTIONS = [
  "ticket.viewed",
  "ticket.replied",
  "ticket.noted",
  "ticket.assigned",
  "ticket.status_changed",
  "ticket.customer_linked",
  "ticket.contact_changed",
  "ticket.started",
  "ticket.follow_ups_changed",
  "ticket.tagged",
  "ticket.field_set",
  "customer.field_set",
  "macro.applied",
  "message.retried",
  "file.uploaded",
  "reply.scheduled",
  "reply.schedule_edited",
  "reply.schedule_cancelled",
  "reply.sent_now",
  "reply.held",
  "follow_up.sent",
  "sla.escalated",
  "suggestion.discarded",
  "questions.answered",
  "insight.changed",
  "gap.dismissed",
  "answer.created",
  "answer.updated",
  "answer.deleted",
  "action.run",
  "action.declined",
  "autopilot.sent",
  "autopilot.reply_held",
  "autopilot.reply_flagged",
  "outreach.sent",
  "outreach.dismissed",
  "outreach.held",
  "outreach.flagged",
  "spike.acknowledged",
  "broadcast.sent",
  "settings.ai",
  "settings.knowledge_synced",
  "settings.action",
  "settings.guidance",
  "settings.autopilot",
  "settings.autopilot_topic",
  "settings.outreach_kind",
  "settings.follow_ups",
  "settings.audit",
  "settings.business_hours",
  "settings.sla",
  "settings.tags",
  "saved_reply.created",
  "saved_reply.updated",
  "saved_reply.deleted",
  "macro.created",
  "macro.updated",
  "macro.deleted",
  "field.created",
  "field.updated",
  "field.deleted",
  "access.refused",
  "access.denied",
  "audit.exported",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** What an entry is about. */
export type AuditTargetType =
  | "ticket"
  | "message"
  | "file"
  | "scheduled_reply"
  | "suggestion"
  | "answer"
  | "gap"
  | "action"
  | "outreach"
  | "spike"
  | "setting"
  | "topic"
  | "kind"
  | "agent"
  | "customer"
  | "saved_reply"
  | "macro"
  | "field";

/** Where a request came from, as your route saw it. The handler fills it in; pass it from your own API layer. */
export type RequestContext = { ip?: string | null; userAgent?: string | null };

export type AuditEntry = {
  id: string;
  at: Date;
  actor: AuditActor;
  /** The agent who acted, or on whose behalf. Null for Autopilot, follow-ups and the inbox itself. */
  agentId: string | null;
  action: AuditAction;
  targetType: AuditTargetType | null;
  targetId: string | null;
  /** The ticket it happened on, when there is one. */
  ticketId: string | null;
  /** What changed: ids, from and to, before and after. Strings are cut at 200 characters. */
  data: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
};

export type NewAuditEntry = Omit<AuditEntry, "id">;

/** What the service records: the rest is filled in. */
export type AuditInput = {
  actor?: AuditActor;
  agentId?: string | null;
  action: AuditAction;
  targetType?: AuditTargetType | null;
  targetId?: string | null;
  ticketId?: string | null;
  data?: Record<string, unknown>;
  context?: RequestContext | null;
};

/** `support.getAuditSettings()`. */
export type AuditSettings = {
  /** Entries older than this many days are deleted by `runScheduled`. 30 to 3650. */
  retentionDays: number;
  /** Record who opened which ticket: at most one entry per agent and ticket every 30 minutes. */
  views: boolean;
};

export const AUDIT_DEFAULTS: AuditSettings = { retentionDays: 365, views: true };
export const AUDIT_MIN_DAYS = 30;
export const AUDIT_MAX_DAYS = 3650;
/** One "ticket.viewed" per agent and ticket within this window. */
/** Ticket views and refused sign-ins: at most one entry per agent and target in this time. */
export const VIEW_EVERY_MS = 30 * 60_000;
/** The most rows one export holds. */
export const AUDIT_EXPORT_MAX = 10_000;

export function checkAuditSettings(input: AuditSettings): { settings: AuditSettings } | { error: string } {
  const days = input.retentionDays;
  if (!Number.isInteger(days) || days < AUDIT_MIN_DAYS || days > AUDIT_MAX_DAYS) {
    return { error: `Keep entries for ${AUDIT_MIN_DAYS} to ${AUDIT_MAX_DAYS} days.` };
  }
  return { settings: { retentionDays: days, views: Boolean(input.views) } };
}

const MAX_STRING = 200;
const MAX_KEYS = 30;

/**
 * What an entry may keep of a value: strings cut at 200 characters, lists at 20 items, objects at
 * 30 keys and three levels. Keeps a record small, and keeps a long text out of it.
 */
export function compact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING - 1)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= 3) return null;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => compact(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, MAX_KEYS)) {
      if (item !== undefined) out[key] = compact(item, depth + 1);
    }
    return out;
  }
  return null;
}

/**
 * The settings that changed, as `{ key: { from, to } }`. Long texts (guidance, a follow-up's text)
 * are recorded by their length, not their words.
 */
export function changes(before: Record<string, unknown>, after: Record<string, unknown>, texts: string[] = []): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const from = before[key];
    const to = after[key];
    if (JSON.stringify(from) === JSON.stringify(to)) continue;
    out[key] = texts.includes(key)
      ? { from: typeof from === "string" ? { characters: from.length } : compact(from), to: typeof to === "string" ? { characters: to.length } : compact(to) }
      : { from: compact(from), to: compact(to) };
  }
  return out;
}

/** The list's cursor: the last entry's time and id. Opaque to callers. */
export function auditCursor(entry: Pick<AuditEntry, "at" | "id">) {
  return `${entry.at.getTime()}.${entry.id}`;
}

export function readAuditCursor(cursor: string): { at: Date; id: string } | null {
  const match = /^(\d{1,15})\.([\w-]{1,64})$/.exec(cursor);
  if (!match) return null;
  return { at: new Date(Number(match[1])), id: match[2]! };
}

const CSV_COLUMNS = ["at", "actor", "agent_id", "agent", "action", "target_type", "target_id", "ticket_id", "data", "ip", "user_agent"] as const;

/** One CSV cell. A cell a spreadsheet would read as a formula starts with an apostrophe. */
function cell(value: string) {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The entries as CSV (RFC 4180), with a header row. `names`: agent ids to names, for the agent column. */
export function auditCsv(entries: AuditEntry[], names: Map<string, string> = new Map()) {
  const rows = entries.map((e) =>
    [
      e.at.toISOString(),
      e.actor,
      e.agentId ?? "",
      e.agentId ? (names.get(e.agentId) ?? "") : "",
      e.action,
      e.targetType ?? "",
      e.targetId ?? "",
      e.ticketId ?? "",
      Object.keys(e.data).length ? JSON.stringify(e.data) : "",
      e.ip ?? "",
      e.userAgent ?? "",
    ]
      .map(cell)
      .join(",")
  );
  return [CSV_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}
