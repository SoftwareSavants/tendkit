import { and, asc, count, desc, eq, exists, gt, gte, inArray, isNotNull, isNull, like, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type { AuditQuery, SupportStore, TicketCounts } from "../store";
import type { AuditActor, AuditEntry, AuditTargetType } from "../audit";
import type { AgentToken, Attachment, Contact, FollowUpState, Identity, Message, ScheduledReply, Ticket, TicketEvent } from "../types";
import {
  supportAgentTokens,
  supportAttachments,
  supportAudit,
  supportChannelState,
  supportContactIdentities,
  supportContacts,
  supportEvents,
  supportFollowUps,
  supportMessages,
  supportReads,
  supportScheduledReplies,
  supportSettings,
  supportFieldValues,
  supportFields,
  supportMacros,
  supportSavedReplies,
  supportSla,
  supportTicketTags,
  supportTickets,
} from "./schema";
import { periodBreakdown, periodTotals, slaCounts } from "./stats";
import type { FieldDefinition, FieldScope, FieldType, Macro, SavedReply } from "../library";
import { clocksFromJson, clocksToJson, slaSettingsFromJson, type SlaState } from "../sla";

// Any Drizzle SQLite database that runs queries asynchronously: D1, libSQL, a proxy.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = BaseSQLiteDatabase<"async", any, any>;

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The store for SQLite and Cloudflare D1.
 *
 * D1 has no interactive transactions, so `transaction` compensates instead: it records the tickets
 * and messages created inside it and deletes them if the function throws. That covers what the
 * service needs (a duplicate email arriving twice at once never leaves half a ticket behind);
 * updates made before the failure are not reverted. Audit entries written inside it are deleted
 * too, so the log never records a change that was undone.
 */
export function createD1Store(db: Db): SupportStore {
  return buildStore(db, null);
}

type Created = { tickets: string[]; messages: string[]; audit: string[] };

function buildStore(db: Db, created: Created | null): SupportStore {
  const store: SupportStore = {
    async transaction(fn) {
      const log: Created = { tickets: [], messages: [], audit: [] };
      try {
        return await fn(buildStore(db, log));
      } catch (error) {
        if (log.audit.length) await db.delete(supportAudit).where(inArray(supportAudit.id, log.audit));
        if (log.messages.length) await db.delete(supportMessages).where(inArray(supportMessages.id, log.messages));
        if (log.tickets.length) await db.delete(supportTickets).where(inArray(supportTickets.id, log.tickets));
        throw error;
      }
    },

    async findContactByIdentity(identity) {
      const [row] = await db
        .select({ contactId: supportContactIdentities.contactId })
        .from(supportContactIdentities)
        .where(and(eq(supportContactIdentities.kind, identity.kind), eq(supportContactIdentities.value, identity.value)))
        .limit(1);
      return row ? store.getContact(row.contactId) : null;
    },

    async getContact(id) {
      const [contact] = await store.getContacts([id]);
      return contact ?? null;
    },

    async getContacts(ids) {
      if (!ids.length) return [];
      const rows = await db.select().from(supportContacts).where(inArray(supportContacts.id, ids));
      const identities = await db.select().from(supportContactIdentities).where(inArray(supportContactIdentities.contactId, ids));
      return rows.map((row) => toContact(row, identities.filter((i) => i.contactId === row.id)));
    },

    async listContacts(query) {
      const search = query.search?.trim().replace(/[\\%_]/g, "\\$&");
      const rows = await db
        .select({ id: supportContacts.id })
        .from(supportContacts)
        .where(
          and(
            query.customerId ? eq(supportContacts.customerId, query.customerId) : undefined,
            query.userId ? eq(supportContacts.userId, query.userId) : undefined,
            search
              ? or(
                  like(supportContacts.name, `%${search}%`),
                  sql`exists (select 1 from ${supportContactIdentities} i where i.contact_id = ${supportContacts.id} and i.value like ${`%${search.toLowerCase()}%`})`
                )
              : undefined
          )
        )
        .orderBy(desc(supportContacts.updatedAt), desc(supportContacts.id))
        .limit(query.limit);
      const contacts = await store.getContacts(rows.map((row) => row.id));
      const order = new Map(rows.map((row, index) => [row.id, index]));
      return contacts.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    },

    async createContact(input) {
      const [row] = await db
        .insert(supportContacts)
        .values({ name: input.name, customerId: input.customerId, userId: input.userId, locale: input.locale })
        .returning();
      for (const identity of input.identities) await store.addIdentity(row!.id, identity);
      return (await store.getContact(row!.id))!;
    },

    async updateContact(id, patch) {
      await db.update(supportContacts).set({ ...patch, updatedAt: new Date() }).where(eq(supportContacts.id, id));
    },

    async addIdentity(contactId, identity) {
      await db
        .insert(supportContactIdentities)
        .values({ contactId, kind: identity.kind, value: identity.value })
        .onConflictDoNothing();
    },

    async getTicket(id) {
      const [row] = await db.select().from(supportTickets).where(eq(supportTickets.id, id)).limit(1);
      return (row as Ticket | undefined) ?? null;
    },

    async findTicketByToken(token) {
      const [row] = await db.select().from(supportTickets).where(eq(supportTickets.replyToken, token)).limit(1);
      return (row as Ticket | undefined) ?? null;
    },

    async findTicketByRfcMessageIds(ids) {
      if (!ids.length) return null;
      const [row] = await db
        .select({ ticketId: supportMessages.ticketId })
        .from(supportMessages)
        .where(inArray(supportMessages.rfcMessageId, ids))
        .orderBy(desc(supportMessages.createdAt))
        .limit(1);
      return row ? store.getTicket(row.ticketId) : null;
    },

    async findTicketByProviderThread(channelId, providerThreadId) {
      const [row] = await db
        .select()
        .from(supportTickets)
        .where(and(eq(supportTickets.channelId, channelId), eq(supportTickets.providerThreadId, providerThreadId)))
        .orderBy(desc(supportTickets.lastMessageAt))
        .limit(1);
      return (row as Ticket | undefined) ?? null;
    },

    async findLatestTicket(channelId, contactId) {
      const [row] = await db
        .select()
        .from(supportTickets)
        .where(and(eq(supportTickets.channelId, channelId), eq(supportTickets.contactId, contactId)))
        .orderBy(desc(supportTickets.lastMessageAt))
        .limit(1);
      return (row as Ticket | undefined) ?? null;
    },

    async createTicket(input) {
      // SQLite has no sequences: the next number is max + 1, retried if another insert takes it.
      for (let attempt = 0; ; attempt++) {
        try {
          const [row] = await db
            .insert(supportTickets)
            .values({
              ...input,
              number: sql`(select coalesce(max(${supportTickets.number}), 0) + 1 from ${supportTickets})`,
              lastMessageAt: input.createdAt,
              createdAt: input.createdAt,
              updatedAt: input.createdAt,
            })
            .returning();
          created?.tickets.push(row!.id);
          return row as Ticket;
        } catch (error) {
          if (attempt >= 4 || !/UNIQUE constraint failed: support_tickets\.number/i.test(String(error))) throw error;
        }
      }
    },

    async linkContactTickets(contactId, customerId) {
      await db
        .update(supportTickets)
        .set({ customerId, updatedAt: new Date() })
        .where(and(eq(supportTickets.contactId, contactId), isNull(supportTickets.customerId)));
    },

    async updateTicket(id, patch) {
      const [row] = await db
        .update(supportTickets)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(supportTickets.id, id))
        .returning();
      if (!row) throw new Error(`Ticket ${id} not found`);
      return row as Ticket;
    },

    async listTickets(query) {
      const where = and(...ticketFilters(query));
      const order =
        query.sort === "waiting"
          ? [sql`${supportTickets.waitingSince} asc nulls last`, desc(supportTickets.lastMessageAt)]
          : query.sort === "priority"
            ? [
                // Raw SQL, so this file doesn't depend on the AI schema. Tickets without an insight count as normal.
                sql`coalesce((select urgency_rank from support_ticket_insights where support_ticket_insights.ticket_id = ${supportTickets.id}), 2) asc`,
                sql`${supportTickets.waitingSince} asc nulls last`,
                desc(supportTickets.lastMessageAt),
              ]
          : query.sort === "solved"
            ? [sql`${supportTickets.solvedAt} desc nulls last`]
            : [desc(supportTickets.lastMessageAt)];
      const items = await db
        .select()
        .from(supportTickets)
        .where(where)
        .orderBy(...order, desc(supportTickets.number))
        .limit(query.limit)
        .offset(query.offset);
      const [total] = await db.select({ value: count() }).from(supportTickets).where(where);
      return { items: items as Ticket[], total: Number(total?.value ?? 0) };
    },

    async countTickets({ assigneeId }) {
      const rows = await db
        .select({
          status: supportTickets.status,
          total: count(),
          unassigned: sql<number>`sum(case when ${supportTickets.assigneeId} is null then 1 else 0 end)`.mapWith(Number),
          mine: assigneeId
            ? sql<number>`sum(case when ${supportTickets.assigneeId} = ${assigneeId} then 1 else 0 end)`.mapWith(Number)
            : sql<number>`0`.mapWith(Number),
        })
        .from(supportTickets)
        .groupBy(supportTickets.status);
      const counts: TicketCounts = { open: 0, waiting: 0, solved: 0, spam: 0, unassigned: 0, mine: 0 };
      for (const row of rows) {
        counts[row.status as keyof TicketCounts] = Number(row.total);
        if (row.status === "open") {
          counts.unassigned = row.unassigned;
          counts.mine = row.mine;
        }
      }
      return counts;
    },

    async insertMessage(input) {
      const [row] = await db
        .insert(supportMessages)
        .values(input)
        .onConflictDoNothing({ target: [supportMessages.channelId, supportMessages.providerMessageId] })
        .returning();
      if (!row) return null;
      created?.messages.push(row.id);
      return toMessage(row, []);
    },

    async updateMessage(id, patch) {
      await db.update(supportMessages).set(patch).where(eq(supportMessages.id, id));
    },

    async getMessage(id) {
      const [row] = await db.select().from(supportMessages).where(eq(supportMessages.id, id)).limit(1);
      if (!row) return null;
      const attachments = await db.select().from(supportAttachments).where(eq(supportAttachments.messageId, id));
      return toMessage(row, attachments);
    },

    async findMessageByProviderId(channelId, providerMessageId) {
      const [row] = await db
        .select()
        .from(supportMessages)
        .where(and(eq(supportMessages.channelId, channelId), eq(supportMessages.providerMessageId, providerMessageId)))
        .limit(1);
      return row ? toMessage(row, []) : null;
    },

    async listMessages(ticketId, { includeNotes }) {
      const rows = await db
        .select()
        .from(supportMessages)
        .where(and(eq(supportMessages.ticketId, ticketId), includeNotes ? undefined : ne(supportMessages.kind, "note")))
        .orderBy(asc(supportMessages.createdAt));
      const ids = rows.map((r) => r.id);
      const attachments = ids.length
        ? await db.select().from(supportAttachments).where(inArray(supportAttachments.messageId, ids))
        : [];
      return rows.map((row) => toMessage(row, attachments.filter((a) => a.messageId === row.id)));
    },

    async listStaleQueued(before) {
      const rows = await db
        .select()
        .from(supportMessages)
        .where(and(eq(supportMessages.deliveryStatus, "queued"), lt(supportMessages.createdAt, before)))
        .limit(100);
      return rows.map((row) => toMessage(row, []));
    },

    async insertAttachment(input) {
      const [row] = await db.insert(supportAttachments).values(input).returning();
      return toAttachment(row!);
    },

    async getAttachment(id) {
      const [row] = await db.select().from(supportAttachments).where(eq(supportAttachments.id, id)).limit(1);
      return row ? { ...toAttachment(row), ticketId: row.ticketId, uploadedBy: row.uploadedBy } : null;
    },

    async linkAttachments(ids, messageId) {
      if (!ids.length) return;
      await db
        .update(supportAttachments)
        .set({ messageId })
        .where(and(inArray(supportAttachments.id, ids), isNull(supportAttachments.messageId)));
    },

    async insertEvent(input) {
      await db.insert(supportEvents).values({ ...input, createdAt: input.createdAt ?? new Date() });
    },

    async listEvents(ticketId) {
      const rows = await db
        .select()
        .from(supportEvents)
        .where(eq(supportEvents.ticketId, ticketId))
        .orderBy(asc(supportEvents.createdAt));
      return rows as TicketEvent[];
    },

    async markRead(ticketId, readerId, at) {
      await db
        .insert(supportReads)
        .values({ ticketId, readerId, readAt: at })
        .onConflictDoUpdate({
          target: [supportReads.ticketId, supportReads.readerId],
          set: { readAt: sql`max(${supportReads.readAt}, excluded.read_at)` },
        });
    },

    async getReadTimes(ticketIds, readerId) {
      if (!ticketIds.length) return new Map();
      const rows = await db
        .select()
        .from(supportReads)
        .where(and(inArray(supportReads.ticketId, ticketIds), eq(supportReads.readerId, readerId)));
      return new Map(rows.map((r) => [r.ticketId, r.readAt]));
    },

    periodTotals: (range) => periodTotals(db, range),
    periodBreakdown: (range) => periodBreakdown(db, range),
    slaCounts: (range) => slaCounts(db, range),

    async getChannelState(channelId) {
      const [row] = await db
        .select()
        .from(supportChannelState)
        .where(eq(supportChannelState.channelId, channelId))
        .limit(1);
      return row?.state ?? null;
    },

    async setChannelState(channelId, state, error = null) {
      await db
        .insert(supportChannelState)
        .values({ channelId, state, lastError: error })
        .onConflictDoUpdate({
          target: supportChannelState.channelId,
          set: { state, lastError: error, updatedAt: new Date() },
        });
    },

    async insertAgentTokens(rows) {
      if (rows.length) await db.insert(supportAgentTokens).values(rows);
    },

    async getAgentToken(token) {
      const [row] = await db.select().from(supportAgentTokens).where(eq(supportAgentTokens.token, token)).limit(1);
      return row ? { ...row, purpose: row.purpose as AgentToken["purpose"] } : null;
    },

    async claimAgentToken(token, emailId) {
      const rows = await db
        .update(supportAgentTokens)
        .set({ lastEmailId: emailId })
        .where(
          and(
            eq(supportAgentTokens.token, token),
            or(isNull(supportAgentTokens.lastEmailId), ne(supportAgentTokens.lastEmailId, emailId))
          )
        )
        .returning({ token: supportAgentTokens.token });
      return rows.length > 0;
    },

    async releaseAgentToken(token, emailId) {
      await db
        .update(supportAgentTokens)
        .set({ lastEmailId: null })
        .where(and(eq(supportAgentTokens.token, token), eq(supportAgentTokens.lastEmailId, emailId)));
    },

    async deleteAgentTokens(before) {
      await db.delete(supportAgentTokens).where(lt(supportAgentTokens.createdAt, before));
    },

    async keepAgentAnswer(token, text, at) {
      await db
        .update(supportAgentTokens)
        .set({ pendingText: text, pendingSince: at, attempts: 0, attemptedAt: null })
        .where(eq(supportAgentTokens.token, token));
    },

    async claimAgentAnswer(token, at, staleBefore) {
      const [row] = await db
        .update(supportAgentTokens)
        .set({ attempts: sql`${supportAgentTokens.attempts} + 1`, attemptedAt: at })
        .where(
          and(
            eq(supportAgentTokens.token, token),
            isNotNull(supportAgentTokens.pendingText),
            or(isNull(supportAgentTokens.attemptedAt), lt(supportAgentTokens.attemptedAt, staleBefore))
          )
        )
        .returning();
      return row ? { ...row, purpose: row.purpose as AgentToken["purpose"] } : null;
    },

    async clearAgentAnswer(token, since) {
      const rows = await db
        .update(supportAgentTokens)
        .set({ pendingText: null, pendingSince: null, attempts: 0, attemptedAt: null })
        .where(and(eq(supportAgentTokens.token, token), eq(supportAgentTokens.pendingSince, since)))
        .returning({ token: supportAgentTokens.token });
      return rows.length > 0;
    },

    async listAgentAnswers({ staleBefore, limit }) {
      const rows = await db
        .select()
        .from(supportAgentTokens)
        .where(
          and(
            lt(supportAgentTokens.pendingSince, staleBefore),
            isNotNull(supportAgentTokens.pendingText),
            or(isNull(supportAgentTokens.attemptedAt), lt(supportAgentTokens.attemptedAt, staleBefore))
          )
        )
        .orderBy(asc(supportAgentTokens.pendingSince))
        .limit(limit);
      return rows.map((row) => ({ ...row, purpose: row.purpose as AgentToken["purpose"] }));
    },

    async insertScheduledReply(input) {
      const [row] = await db
        .insert(supportScheduledReplies)
        .values({ ...input, updatedAt: input.createdAt })
        .onConflictDoNothing({ target: [supportScheduledReplies.ticketId, supportScheduledReplies.authorId] })
        .returning();
      return row ? toScheduledReply(row) : null;
    },

    async getScheduledReply(id) {
      const [row] = await db.select().from(supportScheduledReplies).where(eq(supportScheduledReplies.id, id)).limit(1);
      return row ? toScheduledReply(row) : null;
    },

    async listScheduledReplies(ticketIds) {
      if (!ticketIds.length) return [];
      const rows = await db
        .select()
        .from(supportScheduledReplies)
        .where(inArray(supportScheduledReplies.ticketId, ticketIds))
        .orderBy(asc(supportScheduledReplies.sendAt));
      return rows.map(toScheduledReply);
    },

    async updateScheduledReply(id, patch, at) {
      const [row] = await db
        .update(supportScheduledReplies)
        .set({ ...patch, updatedAt: at })
        .where(and(eq(supportScheduledReplies.id, id), eq(supportScheduledReplies.state, "scheduled")))
        .returning();
      return row ? toScheduledReply(row) : null;
    },

    async claimScheduledReply(id, at) {
      const [row] = await db
        .update(supportScheduledReplies)
        .set({ state: "sending", claimedAt: at })
        .where(and(eq(supportScheduledReplies.id, id), eq(supportScheduledReplies.state, "scheduled")))
        .returning();
      return row ? toScheduledReply(row) : null;
    },

    async releaseScheduledReply(id) {
      await db
        .update(supportScheduledReplies)
        .set({ state: "scheduled", claimedAt: null })
        .where(and(eq(supportScheduledReplies.id, id), eq(supportScheduledReplies.state, "sending")));
    },

    async deleteScheduledReply(id, state) {
      const rows = await db
        .delete(supportScheduledReplies)
        .where(and(eq(supportScheduledReplies.id, id), state ? eq(supportScheduledReplies.state, state) : undefined))
        .returning({ id: supportScheduledReplies.id });
      return rows.length > 0;
    },

    async listDueScheduledReplies({ due, staleBefore, limit }) {
      const rows = await db
        .select()
        .from(supportScheduledReplies)
        .where(
          or(
            and(eq(supportScheduledReplies.state, "scheduled"), lte(supportScheduledReplies.sendAt, due)),
            and(eq(supportScheduledReplies.state, "sending"), lt(supportScheduledReplies.claimedAt, staleBefore))
          )
        )
        .orderBy(asc(supportScheduledReplies.sendAt))
        .limit(limit);
      return rows.map(toScheduledReply);
    },

    async getFollowUpSettings() {
      const [row] = await db.select({ followUps: supportSettings.followUps }).from(supportSettings).where(eq(supportSettings.id, "default")).limit(1);
      return row?.followUps ?? null;
    },

    async saveFollowUpSettings(settings, by, at) {
      await db
        .insert(supportSettings)
        .values({ id: "default", followUps: settings, updatedBy: by, updatedAt: at })
        .onConflictDoUpdate({ target: supportSettings.id, set: { followUps: settings, updatedBy: by, updatedAt: at } });
    },

    async getFollowUps(ticketIds) {
      if (!ticketIds.length) return [];
      const rows = await db.select().from(supportFollowUps).where(inArray(supportFollowUps.ticketId, ticketIds));
      return rows.map(toFollowUp);
    },

    async startFollowUp(ticketId, baseAt, at) {
      const f = supportFollowUps;
      await db
        .insert(f)
        .values({ ticketId, baseAt, step: 0, updatedAt: at })
        .onConflictDoUpdate({
          target: f.ticketId,
          set: { baseAt, step: 0, lastSentAt: null, dueAt: null, nextAt: null, stopped: null, updatedAt: at },
          // Only a row counting from an older message: a run that read the ticket before a follow-up went out can't undo it.
          setWhere: and(eq(f.state, "idle"), or(and(isNull(f.lastSentAt), lt(f.baseAt, baseAt)), lt(f.lastSentAt, baseAt))),
        });
      const [row] = await db.select().from(f).where(eq(f.ticketId, ticketId)).limit(1);
      return row && row.state === "idle" ? toFollowUp(row) : null;
    },

    async updateFollowUp(ticketId, patch, at, where = {}) {
      const f = supportFollowUps;
      const [row] = await db
        .update(f)
        .set({ ...patch, updatedAt: at })
        .where(
          and(
            eq(f.ticketId, ticketId),
            where.baseAt ? eq(f.baseAt, where.baseAt) : undefined,
            where.step !== undefined ? eq(f.step, where.step) : undefined,
            where.idle ? eq(f.state, "idle") : undefined
          )
        )
        .returning();
      return row ? toFollowUp(row) : null;
    },

    async claimFollowUp(ticketId, expect, at) {
      const f = supportFollowUps;
      const [row] = await db
        .update(f)
        .set({ state: "sending", claimedAt: at })
        .where(and(eq(f.ticketId, ticketId), eq(f.baseAt, expect.baseAt), eq(f.step, expect.step), eq(f.state, "idle")))
        .returning();
      return row ? toFollowUp(row) : null;
    },

    async finishFollowUp(ticketId, patch, at) {
      const f = supportFollowUps;
      await db
        .update(f)
        .set({ ...patch, state: "idle", claimedAt: null, updatedAt: at })
        .where(and(eq(f.ticketId, ticketId), eq(f.state, "sending")));
    },

    async clearFollowUpTimes() {
      await db.update(supportFollowUps).set({ nextAt: null }).where(isNotNull(supportFollowUps.nextAt));
    },

    async listFollowUpCandidates(query) {
      const t = supportTickets;
      const f = supportFollowUps;
      if (!query.replies && !query.started) return [];
      const rows = await db
        .select({ ticket: t, followUp: f })
        .from(t)
        .leftJoin(f, eq(f.ticketId, t.id))
        .where(
          and(
            eq(t.status, "waiting"),
            isNotNull(t.lastOutboundAt),
            or(isNull(t.lastInboundAt), lt(t.lastInboundAt, t.lastOutboundAt)),
            query.replies && query.started ? undefined : query.replies ? isNotNull(t.lastInboundAt) : isNull(t.lastInboundAt),
            or(isNull(f.ticketId), eq(f.off, false)),
            or(
              // A reply from the team that no row counts from yet.
              and(
                or(isNull(f.ticketId), and(isNull(f.lastSentAt), gt(t.lastOutboundAt, f.baseAt)), gt(t.lastOutboundAt, f.lastSentAt)),
                lte(t.lastOutboundAt, query.freshBefore)
              ),
              // The next step of the sequence a row counts.
              and(
                eq(f.state, "idle"),
                isNull(f.stopped),
                lt(f.step, query.maxStep),
                or(and(isNull(f.lastSentAt), lte(t.lastOutboundAt, f.baseAt)), lte(t.lastOutboundAt, f.lastSentAt)),
                or(
                  lte(f.nextAt, query.now),
                  and(isNull(f.nextAt), lte(f.dueAt, query.now)),
                  and(isNull(f.nextAt), isNull(f.dueAt), or(and(isNull(f.lastSentAt), lte(f.baseAt, query.gapBefore)), lte(f.lastSentAt, query.gapBefore)))
                )
              ),
              and(eq(f.state, "sending"), lt(f.claimedAt, query.staleBefore))
            )
          )
        )
        .orderBy(asc(t.lastOutboundAt))
        .limit(query.limit);
      return rows.map((row) => ({ ticket: row.ticket as Ticket, followUp: row.followUp ? toFollowUp(row.followUp) : null }));
    },

    async insertAudit(entry) {
      const id = crypto.randomUUID();
      await db.insert(supportAudit).values({ ...entry, id });
      created?.audit.push(id);
    },

    async insertAuditOnce(entry, since) {
      if (!entry.agentId || !entry.targetId) return false;
      const [seen] = await db
        .select({ id: supportAudit.id })
        .from(supportAudit)
        .where(and(eq(supportAudit.targetId, entry.targetId), eq(supportAudit.agentId, entry.agentId), eq(supportAudit.action, entry.action), gte(supportAudit.at, since)))
        .limit(1);
      if (seen) return false;
      await store.insertAudit(entry);
      return true;
    },

    async listAudit(query) {
      const rows = await db
        .select()
        .from(supportAudit)
        .where(and(...auditFilters(query)))
        .orderBy(desc(supportAudit.at), desc(supportAudit.id))
        .limit(query.limit);
      return rows.map(toAuditEntry);
    },

    async deleteAudit(before) {
      const rows = await db.delete(supportAudit).where(lt(supportAudit.at, before)).returning({ id: supportAudit.id });
      return rows.length;
    },

    async getAuditSettings() {
      const [row] = await db.select({ audit: supportSettings.audit }).from(supportSettings).where(eq(supportSettings.id, "default")).limit(1);
      return row?.audit ?? null;
    },

    async saveAuditSettings(settings, by, at) {
      await db
        .insert(supportSettings)
        .values({ id: "default", audit: settings, updatedBy: by, updatedAt: at })
        .onConflictDoUpdate({ target: supportSettings.id, set: { audit: settings, updatedBy: by, updatedAt: at } });
    },

    async getBusinessHours() {
      const [row] = await db.select({ hours: supportSettings.hours }).from(supportSettings).where(eq(supportSettings.id, "default")).limit(1);
      return row?.hours ?? null;
    },

    async saveBusinessHours(hours, by, at) {
      await db
        .insert(supportSettings)
        .values({ id: "default", hours, updatedBy: by, updatedAt: at })
        .onConflictDoUpdate({ target: supportSettings.id, set: { hours, updatedBy: by, updatedAt: at } });
    },

    async getSlaSettings() {
      const [row] = await db.select({ sla: supportSettings.sla }).from(supportSettings).where(eq(supportSettings.id, "default")).limit(1);
      return slaSettingsFromJson(row?.sla);
    },

    async saveSlaSettings(settings, by, at) {
      await db
        .insert(supportSettings)
        .values({ id: "default", sla: settings, updatedBy: by, updatedAt: at })
        .onConflictDoUpdate({ target: supportSettings.id, set: { sla: settings, updatedBy: by, updatedAt: at } });
    },

    async getSlaStates(ticketIds) {
      if (!ticketIds.length) return [];
      const rows = await db.select().from(supportSla).where(inArray(supportSla.ticketId, ticketIds));
      return rows.map(toSlaState);
    },

    async saveSlaState(state, expectVersion) {
      const values = { ...state, clocks: clocksToJson(state.clocks), updatedAt: new Date() };
      if (expectVersion === 0) {
        const inserted = await db.insert(supportSla).values(values).onConflictDoNothing().returning({ id: supportSla.ticketId });
        return inserted.length > 0;
      }
      const { ticketId, ...set } = values;
      const updated = await db
        .update(supportSla)
        .set(set)
        .where(and(eq(supportSla.ticketId, ticketId), eq(supportSla.version, expectVersion)))
        .returning({ id: supportSla.ticketId });
      return updated.length > 0;
    },

    async listSlaCandidates(query) {
      const t = supportTickets;
      const s = supportSla;
      const active = (column: typeof t.status | typeof s.status) => inArray(column, ["open", "waiting"]);
      const rows = await db
        .select({ ticket: t, sla: s })
        .from(t)
        .leftJoin(s, eq(s.ticketId, t.id))
        .where(
          or(
            and(isNull(s.ticketId), active(t.status)),
            lte(s.checkAt, query.now),
            and(or(active(t.status), active(s.status)), or(ne(s.status, t.status), ne(s.messageAt, t.lastMessageAt)))
          )
        )
        .orderBy(asc(sql`coalesce(${s.checkAt}, ${t.lastMessageAt})`))
        .limit(query.limit);
      return rows.map((row) => ({ ticket: row.ticket as Ticket, sla: row.sla ? toSlaState(row.sla) : null }));
    },

    async recheckSla(now) {
      await db.update(supportSla).set({ checkAt: now }).where(inArray(supportSla.status, ["open", "waiting"]));
    },

    async listSavedReplies(ownerId) {
      const rows = await db
        .select()
        .from(supportSavedReplies)
        .where(or(isNull(supportSavedReplies.ownerId), eq(supportSavedReplies.ownerId, ownerId)))
        .orderBy(asc(supportSavedReplies.title), asc(supportSavedReplies.id));
      return rows as SavedReply[];
    },

    async getSavedReply(id) {
      const [row] = await db.select().from(supportSavedReplies).where(eq(supportSavedReplies.id, id)).limit(1);
      return (row as SavedReply | undefined) ?? null;
    },

    async insertSavedReply(input, at) {
      const [row] = await db.insert(supportSavedReplies).values({ ...input, createdAt: at, updatedAt: at }).returning();
      return row as SavedReply;
    },

    async updateSavedReply(id, patch, at) {
      const [row] = await db.update(supportSavedReplies).set({ ...patch, updatedAt: at }).where(eq(supportSavedReplies.id, id)).returning();
      return (row as SavedReply | undefined) ?? null;
    },

    async deleteSavedReply(id) {
      const rows = await db.delete(supportSavedReplies).where(eq(supportSavedReplies.id, id)).returning({ id: supportSavedReplies.id });
      return rows.length > 0;
    },

    async listMacros() {
      const rows = await db.select().from(supportMacros).orderBy(asc(supportMacros.name), asc(supportMacros.id));
      return rows as Macro[];
    },

    async getMacro(id) {
      const [row] = await db.select().from(supportMacros).where(eq(supportMacros.id, id)).limit(1);
      return (row as Macro | undefined) ?? null;
    },

    async insertMacro(input, at) {
      const [row] = await db.insert(supportMacros).values({ ...input, createdAt: at, updatedAt: at }).returning();
      return row as Macro;
    },

    async updateMacro(id, patch, at) {
      const [row] = await db.update(supportMacros).set({ ...patch, updatedAt: at }).where(eq(supportMacros.id, id)).returning();
      return (row as Macro | undefined) ?? null;
    },

    async deleteMacro(id) {
      const rows = await db.delete(supportMacros).where(eq(supportMacros.id, id)).returning({ id: supportMacros.id });
      return rows.length > 0;
    },

    async getTeamTags() {
      const [row] = await db.select({ tags: supportSettings.tags }).from(supportSettings).where(eq(supportSettings.id, "default")).limit(1);
      return row?.tags ?? null;
    },

    async saveTeamTags(tags, by, at) {
      await db
        .insert(supportSettings)
        .values({ id: "default", tags, updatedBy: by, updatedAt: at })
        .onConflictDoUpdate({ target: supportSettings.id, set: { tags, updatedBy: by, updatedAt: at } });
    },

    async getTicketTags(ticketIds) {
      const byTicket = new Map<string, string[]>();
      if (!ticketIds.length) return byTicket;
      const rows = await db
        .select({ ticketId: supportTicketTags.ticketId, tag: supportTicketTags.tag })
        .from(supportTicketTags)
        .where(inArray(supportTicketTags.ticketId, ticketIds))
        .orderBy(asc(supportTicketTags.createdAt), asc(supportTicketTags.tag));
      for (const row of rows) byTicket.set(row.ticketId, [...(byTicket.get(row.ticketId) ?? []), row.tag]);
      return byTicket;
    },

    async changeTicketTags(ticketId, { add, remove }, at) {
      if (remove.length) await db.delete(supportTicketTags).where(and(eq(supportTicketTags.ticketId, ticketId), inArray(supportTicketTags.tag, remove)));
      if (add.length) await db.insert(supportTicketTags).values(add.map((tag) => ({ ticketId, tag, createdAt: at }))).onConflictDoNothing();
    },

    async countTags(limit) {
      const rows = await db
        .select({ tag: supportTicketTags.tag, tickets: count() })
        .from(supportTicketTags)
        .innerJoin(supportTickets, eq(supportTickets.id, supportTicketTags.ticketId))
        .where(ne(supportTickets.status, "spam"))
        .groupBy(supportTicketTags.tag)
        .orderBy(desc(count()), asc(supportTicketTags.tag))
        .limit(limit);
      return rows.map((row) => ({ tag: row.tag, tickets: Number(row.tickets) }));
    },

    async listFields() {
      const rows = await db.select().from(supportFields).orderBy(asc(supportFields.position), asc(supportFields.key));
      return rows.map(toField);
    },

    async saveField(field, at) {
      const [row] = await db
        .insert(supportFields)
        .values({ ...field, createdAt: at, updatedAt: at })
        .onConflictDoUpdate({ target: supportFields.key, set: { label: field.label, choices: field.choices, position: field.position, updatedAt: at } })
        .returning();
      return toField(row!);
    },

    async deleteField(key) {
      await db.delete(supportFieldValues).where(eq(supportFieldValues.key, key));
      const rows = await db.delete(supportFields).where(eq(supportFields.key, key)).returning({ key: supportFields.key });
      return rows.length > 0;
    },

    async getFieldValues(subjectType, subjectIds) {
      if (!subjectIds.length) return [];
      const rows = await db
        .select()
        .from(supportFieldValues)
        .where(and(eq(supportFieldValues.subjectType, subjectType), inArray(supportFieldValues.subjectId, subjectIds)));
      return rows.map((row) => ({ ...row, subjectType: row.subjectType as FieldScope }));
    },

    async setFieldValue({ subjectType, subjectId, key, value, by, at }) {
      const where = and(eq(supportFieldValues.subjectType, subjectType), eq(supportFieldValues.subjectId, subjectId), eq(supportFieldValues.key, key));
      if (value === null) {
        await db.delete(supportFieldValues).where(where);
        return;
      }
      await db
        .insert(supportFieldValues)
        .values({ subjectType, subjectId, key, value, updatedBy: by, updatedAt: at })
        .onConflictDoUpdate({ target: [supportFieldValues.subjectType, supportFieldValues.subjectId, supportFieldValues.key], set: { value, updatedBy: by, updatedAt: at } });
    },

    async libraryCounts(range, fields) {
      const opened = and(gte(supportTickets.createdAt, range.from), lt(supportTickets.createdAt, range.to), ne(supportTickets.status, "spam"));
      const tags = await db
        .select({ tag: supportTicketTags.tag, tickets: count() })
        .from(supportTicketTags)
        .innerJoin(supportTickets, eq(supportTickets.id, supportTicketTags.ticketId))
        .where(opened)
        .groupBy(supportTicketTags.tag)
        .orderBy(desc(count()), asc(supportTicketTags.tag))
        .limit(20);
      const counted: { key: string; value: string; tickets: number }[] = [];
      for (const scope of ["ticket", "customer"] as const) {
        const keys = fields.filter((f) => f.appliesTo === scope).map((f) => f.key);
        if (!keys.length) continue;
        const v = supportFieldValues;
        const rows = await db
          .select({ key: v.key, value: v.value, tickets: count() })
          .from(supportTickets)
          .innerJoin(v, and(eq(v.subjectType, scope), eq(v.subjectId, scope === "ticket" ? supportTickets.id : supportTickets.customerId), inArray(v.key, keys)))
          .where(opened)
          .groupBy(v.key, v.value);
        counted.push(...rows.map((row) => ({ key: row.key, value: row.value, tickets: Number(row.tickets) })));
      }
      return { tags: tags.map((row) => ({ tag: row.tag, tickets: Number(row.tickets) })), fields: counted };
    },
  };
  return store;
}

function auditFilters(query: AuditQuery): (SQL | undefined)[] {
  const a = supportAudit;
  // LIKE is case-insensitive in SQLite: harmless for action names, which are lowercase.
  const action = query.action?.endsWith(".") ? sql`${a.action} like ${`${escapeLike(query.action)}%`} escape '\\'` : query.action ? eq(a.action, query.action) : undefined;
  return [
    query.agentId ? eq(a.agentId, query.agentId) : undefined,
    query.actor ? eq(a.actor, query.actor) : undefined,
    action,
    query.target ? or(eq(a.targetId, query.target), eq(a.ticketId, query.target)) : undefined,
    query.from ? gte(a.at, query.from) : undefined,
    query.to ? lt(a.at, query.to) : undefined,
    query.before ? or(lt(a.at, query.before.at), and(eq(a.at, query.before.at), lt(a.id, query.before.id))) : undefined,
  ];
}

function toAuditEntry(row: typeof supportAudit.$inferSelect): AuditEntry {
  return {
    ...row,
    actor: row.actor as AuditActor,
    action: row.action as AuditEntry["action"],
    targetType: row.targetType as AuditTargetType | null,
    data: row.data ?? {},
  };
}

function toField(row: typeof supportFields.$inferSelect): FieldDefinition {
  return { ...row, type: row.type as FieldType, appliesTo: row.appliesTo as FieldScope, choices: row.choices ?? [] };
}

function toSlaState(row: typeof supportSla.$inferSelect): SlaState {
  return {
    ...row,
    clocks: clocksFromJson(row.clocks),
    dueTarget: row.dueTarget as SlaState["dueTarget"],
    status: row.status as SlaState["status"],
    firstReply: row.firstReply as SlaState["firstReply"],
    resolution: row.resolution as SlaState["resolution"],
  };
}

function toFollowUp(row: typeof supportFollowUps.$inferSelect): FollowUpState {
  return { ...row, stopped: row.stopped as FollowUpState["stopped"], state: row.state as FollowUpState["state"] };
}

function toScheduledReply(row: typeof supportScheduledReplies.$inferSelect): ScheduledReply {
  return {
    ...row,
    status: row.status as ScheduledReply["status"],
    state: row.state as ScheduledReply["state"],
    cc: row.cc ?? null,
  };
}

function ticketFilters(query: Parameters<SupportStore["listTickets"]>[0]): (SQL | undefined)[] {
  const filters: (SQL | undefined)[] = [];
  if (query.status) filters.push(eq(supportTickets.status, query.status));
  else filters.push(ne(supportTickets.status, "spam"));
  if (query.assigneeId === null) filters.push(isNull(supportTickets.assigneeId));
  else if (query.assigneeId) filters.push(eq(supportTickets.assigneeId, query.assigneeId));
  if (query.customerId) filters.push(eq(supportTickets.customerId, query.customerId));
  if (query.channelId) filters.push(eq(supportTickets.channelId, query.channelId));
  if (query.createdFrom) filters.push(gte(supportTickets.createdAt, query.createdFrom));
  if (query.createdTo) filters.push(lt(supportTickets.createdAt, query.createdTo));
  if (query.topic) {
    // Raw SQL, so this file doesn't depend on the AI schema.
    filters.push(
      exists(
        sql`(select 1 from support_ticket_insights where support_ticket_insights.ticket_id = ${supportTickets.id} and support_ticket_insights.topic = ${query.topic})`
      )
    );
  }
  if (query.tag) {
    filters.push(exists(sql`(select 1 from ${supportTicketTags} where ${supportTicketTags.ticketId} = ${supportTickets.id} and ${supportTicketTags.tag} = ${query.tag})`));
  }
  if (query.field) {
    const subject = query.field.appliesTo === "ticket" ? supportTickets.id : supportTickets.customerId;
    filters.push(
      exists(
        sql`(select 1 from ${supportFieldValues} where ${supportFieldValues.subjectType} = ${query.field.appliesTo} and ${supportFieldValues.subjectId} = ${subject} and ${supportFieldValues.key} = ${query.field.key} and ${supportFieldValues.value} = ${query.field.value})`
      )
    );
  }
  if (query.contactUserId) {
    filters.push(
      exists(
        sql`(select 1 from ${supportContacts} where ${supportContacts.id} = ${supportTickets.contactId} and ${supportContacts.userId} = ${query.contactUserId})`
      )
    );
  }
  const search = query.search?.trim();
  if (search) {
    // SQLite's LIKE is case-insensitive for ASCII; ESCAPE makes % and _ in the search literal.
    const pattern = `%${escapeLike(search)}%`;
    const number = /^#?(\d{1,9})$/.exec(search)?.[1];
    filters.push(
      or(
        sql`${supportTickets.subject} like ${pattern} escape '\\'`,
        number ? eq(supportTickets.number, Number(number)) : undefined,
        query.searchCustomerIds?.length ? inArray(supportTickets.customerId, query.searchCustomerIds) : undefined,
        exists(
          sql`(select 1 from ${supportContactIdentities} where ${supportContactIdentities.contactId} = ${supportTickets.contactId} and ${supportContactIdentities.value} like ${pattern} escape '\\')`
        ),
        exists(
          sql`(select 1 from ${supportContacts} where ${supportContacts.id} = ${supportTickets.contactId} and ${supportContacts.name} like ${pattern} escape '\\')`
        ),
        exists(
          sql`(select 1 from ${supportMessages} where ${supportMessages.ticketId} = ${supportTickets.id} and ${supportMessages.kind} <> 'note' and ${supportMessages.text} like ${pattern} escape '\\')`
        )
      )
    );
  }
  return filters;
}

function toContact(
  row: typeof supportContacts.$inferSelect,
  identities: (typeof supportContactIdentities.$inferSelect)[]
): Contact {
  return {
    id: row.id,
    name: row.name,
    customerId: row.customerId,
    userId: row.userId,
    locale: row.locale,
    blockedAt: row.blockedAt,
    identities: identities.map((i): Identity => ({ kind: i.kind, value: i.value })),
  };
}

function toAttachment(row: typeof supportAttachments.$inferSelect): Attachment {
  return {
    id: row.id,
    messageId: row.messageId,
    filename: row.filename,
    contentType: row.contentType,
    size: row.size,
    storageKey: row.storageKey,
    contentId: row.contentId,
    inline: row.inline,
  };
}

function toMessage(
  row: typeof supportMessages.$inferSelect,
  attachments: (typeof supportAttachments.$inferSelect)[]
): Message {
  return {
    ...row,
    kind: row.kind as Message["kind"],
    deliveryStatus: row.deliveryStatus as Message["deliveryStatus"],
    source: row.source as Message["source"],
    attachments: attachments.map(toAttachment),
  };
}
