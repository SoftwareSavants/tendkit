/**
 * SLA policies, the parts with no database: the team's targets and their check, which targets a
 * ticket gets, and its three clocks. `service.ts` keeps each ticket's clocks in `support_sla`,
 * moves them on every change to the ticket, and warns and escalates from `runScheduled`.
 *
 * The three targets, each in business minutes (see `hours.ts`):
 * - first reply: from the customer's first message to your team's first reply;
 * - next reply: from a customer's message that came after a reply to your team's next reply;
 * - resolution: from the ticket's first message until it's solved. A reopened ticket carries on.
 * Every clock runs only while the ticket is Open: waiting on the customer pauses it, as do Solved
 * and Spam. A clock counts only business minutes. A ticket your team started has no first reply
 * target. Tickets that were already open when SLAs were switched on count from that moment.
 */

import type { BusinessCalendar } from "./hours";
import type { Ticket, Urgency } from "./types";

export const SLA_TARGETS = ["firstReply", "nextReply", "resolution"] as const;
export type SlaTarget = (typeof SLA_TARGETS)[number];

/** Minutes of business time for each target. Null: no target. */
export type SlaTargets = Record<SlaTarget, number | null>;

/**
 * Targets for some tickets. Every condition given must match: `urgency` (Copilot's, or an
 * agent's), `channel` (a channel's id or kind, such as "email" or "whatsapp") and `tier` (the
 * customer's, from your directory's `getCustomers`). A target left out of `targets` is the
 * default one; null means none.
 */
export type SlaRule = {
  name: string;
  when: { urgency?: Urgency; channel?: string; tier?: string };
  targets: Partial<SlaTargets>;
};

/** The team's SLA settings, kept in the core store (`0015_sla.sql`). */
export type SlaSettings = {
  enabled: boolean;
  /** For tickets no rule matches. */
  targets: SlaTargets;
  /** Checked top to bottom: the first that matches a ticket gives its targets. */
  rules: SlaRule[];
  /** Warn your team once this share of a target has gone, 50 to 95 percent. Null: no warnings. */
  warnAt: number | null;
  /**
   * On a breach, besides telling your team: `assignTo` an agent (when the ticket is someone
   * else's or nobody's), and with Copilot, `raiseUrgency` one step (low, normal, high, urgent).
   */
  escalate: { assignTo: string | null; raiseUrgency: boolean };
  /** When SLAs were last switched on. Set by the service; tickets open before it count from it. */
  since: Date | null;
};

export const SLA_MAX_RULES = 20;
/** The longest target: 30 days of business minutes. */
export const SLA_MAX_MINUTES = 30 * 24 * 60;
export const SLA_MAX_NAME = 80;

/** What a team gets before it changes anything: off, with targets ready to switch on. */
export const SLA_DEFAULTS: SlaSettings = {
  enabled: false,
  targets: { firstReply: 4 * 60, nextReply: 8 * 60, resolution: 3 * 24 * 60 },
  rules: [],
  warnAt: 80,
  escalate: { assignTo: null, raiseUrgency: false },
  since: null,
};

const URGENCIES: Urgency[] = ["low", "normal", "high", "urgent"];
const LABELS: Record<SlaTarget, string> = { firstReply: "first reply", nextReply: "next reply", resolution: "resolution" };

/** Settings as they may be saved, or what's wrong with them. Names and conditions are trimmed. */
export function checkSlaSettings(input: SlaSettings): { settings: SlaSettings } | { error: string } {
  const minutes = (value: number | null | undefined) => value === null || value === undefined || (Number.isInteger(value) && value >= 1 && value <= SLA_MAX_MINUTES);
  for (const target of SLA_TARGETS) {
    if (!minutes(input.targets[target])) return { error: `The ${LABELS[target]} target must be 1 minute to 30 days.` };
  }
  if (input.rules.length > SLA_MAX_RULES) return { error: `Add at most ${SLA_MAX_RULES} rules.` };
  const rules: SlaRule[] = [];
  for (const [i, rule] of input.rules.entries()) {
    const name = rule.name.trim() || `Rule ${i + 1}`;
    if (name.length > SLA_MAX_NAME) return { error: `Rule ${i + 1}: keep its name under ${SLA_MAX_NAME} characters.` };
    const when: SlaRule["when"] = {};
    if (rule.when.urgency !== undefined) {
      if (!URGENCIES.includes(rule.when.urgency)) return { error: `${name}: choose an urgency.` };
      when.urgency = rule.when.urgency;
    }
    const channel = rule.when.channel?.trim();
    if (channel) when.channel = channel;
    const tier = rule.when.tier?.trim();
    if (tier) when.tier = tier;
    if (!Object.keys(when).length) return { error: `${name}: choose an urgency, a channel or a tier.` };
    const targets: Partial<SlaTargets> = {};
    for (const target of SLA_TARGETS) {
      if (!(target in rule.targets) || rule.targets[target] === undefined) continue;
      if (!minutes(rule.targets[target])) return { error: `${name}: the ${LABELS[target]} target must be 1 minute to 30 days.` };
      targets[target] = rule.targets[target] ?? null;
    }
    rules.push({ name, when, targets });
  }
  const warnAt = input.warnAt;
  if (warnAt !== null && !(Number.isInteger(warnAt) && warnAt >= 50 && warnAt <= 95)) return { error: "Warn at 50 to 95 percent of a target." };
  return {
    settings: {
      enabled: input.enabled,
      targets: { ...input.targets },
      rules,
      warnAt,
      escalate: { assignTo: input.escalate.assignTo?.trim() || null, raiseUrgency: input.escalate.raiseUrgency },
      since: input.since,
    },
  };
}

/** What a rule is matched against. */
export type SlaFacts = { urgency: Urgency | null; channelId: string; channelKind: string | null; tier: string | null };

/** Whether any rule needs Copilot's urgency, or the customer's tier: only then are they looked up. */
export const needsUrgency = (settings: SlaSettings) => settings.rules.some((r) => r.when.urgency);
export const needsTier = (settings: SlaSettings) => settings.rules.some((r) => r.when.tier);

/** A ticket's targets: the first rule that matches, else the defaults. `rule`: its name, or null. */
export function slaPolicy(settings: SlaSettings, facts: SlaFacts): { rule: string | null; targets: SlaTargets } {
  const lower = (value: string | null | undefined) => value?.trim().toLowerCase() ?? null;
  for (const rule of settings.rules) {
    const { urgency, channel, tier } = rule.when;
    if (urgency && facts.urgency !== urgency) continue;
    if (channel && lower(channel) !== lower(facts.channelId) && lower(channel) !== lower(facts.channelKind)) continue;
    if (tier && lower(tier) !== lower(facts.tier)) continue;
    return { rule: rule.name, targets: { ...settings.targets, ...definedTargets(rule.targets) } };
  }
  return { rule: null, targets: settings.targets };
}

function definedTargets(targets: Partial<SlaTargets>) {
  return Object.fromEntries(Object.entries(targets).filter(([, v]) => v !== undefined)) as Partial<SlaTargets>;
}

/**
 * One target's clock. It counts `used` business minutes before `since`, and runs from `since`
 * while the ticket is open (null: paused). `metAt`: when it was met (a reply, or solved).
 */
export type SlaClock = {
  /** When it started: the ticket's first message, or the customer's message a reply is owed for. */
  from: Date;
  used: number;
  since: Date | null;
  metAt: Date | null;
  /** The target it counts against, in business minutes, as of the last change. Null: none. */
  target: number | null;
  /** Set once: the warning went out, and the target was missed (when it was due). */
  warnedAt: Date | null;
  breachedAt: Date | null;
};

export type SlaClocks = Record<SlaTarget, SlaClock | null>;

/** Each ticket's SLA, as the store keeps it. */
export type SlaState = {
  ticketId: string;
  /** The rule its targets come from, or null for the defaults. */
  rule: string | null;
  clocks: SlaClocks;
  /** The soonest due time among the running clocks, and which. */
  dueAt: Date | null;
  dueTarget: SlaTarget | null;
  /** When `runScheduled` looks at it again: its next warning or breach. Null: not before the ticket changes. */
  checkAt: Date | null;
  /** The ticket's status and latest message when it was last looked at, so a change made elsewhere is noticed. */
  status: Ticket["status"];
  messageAt: Date;
  /** For Insights: how each target ended. Null while it runs, or without a target. */
  firstReply: "met" | "breached" | null;
  resolution: "met" | "breached" | null;
  nextRepliesMet: number;
  nextRepliesBreached: number;
  /** Bumped on every save: two runs never both act on one change. */
  version: number;
};

/** Something a change to the clocks says: a warning or a breach to tell the team about, once. */
export type SlaAlert = { kind: "warning" | "breach"; target: SlaTarget; dueAt: Date };

type Inputs = {
  ticket: Pick<Ticket, "id" | "status" | "createdAt" | "lastInboundAt" | "lastOutboundAt" | "waitingSince" | "solvedAt" | "lastMessageAt">;
  state: SlaState | null;
  settings: Pick<SlaSettings, "warnAt" | "since">;
  policy: { rule: string | null; targets: SlaTargets };
  calendar: BusinessCalendar;
  now: Date;
};

const later = (a: Date, b: Date | null | undefined) => (b && b > a ? b : a);

/** Business minutes a clock has counted by `at`. */
export function elapsed(clock: SlaClock, at: Date, calendar: BusinessCalendar) {
  return clock.used + (clock.since && at > clock.since ? calendar.businessMinutesBetween(clock.since, at) : 0);
}

/** When a running clock reaches its target, or null: paused, met, or no target. */
export function dueAt(clock: SlaClock, calendar: BusinessCalendar) {
  if (!clock.since || clock.metAt || clock.target === null) return null;
  return calendar.addBusinessMinutes(clock.since, Math.max(0, clock.target - clock.used));
}

/** When a running clock passes `percent` of its target. */
function warnAt(clock: SlaClock, percent: number, calendar: BusinessCalendar) {
  if (!clock.since || clock.metAt || clock.target === null) return null;
  return calendar.addBusinessMinutes(clock.since, Math.max(0, Math.ceil((clock.target * percent) / 100) - clock.used));
}

function newClock(from: Date, running: boolean): SlaClock {
  return { from, used: 0, since: running ? from : null, metAt: null, target: null, warnedAt: null, breachedAt: null };
}

/**
 * Moves a ticket's clocks to `now`: starts, pauses, resumes and stops them from what the ticket
 * shows, applies the targets of `policy`, marks what was missed, and says which warnings and
 * breaches to tell the team about. A breach is told only while its clock still runs: one met
 * late is recorded, not announced. Each is told once.
 */
export function advanceSla(input: Inputs): { state: SlaState; alerts: SlaAlert[] } {
  const { ticket, policy, calendar, now } = input;
  const open = ticket.status === "open";
  const since = input.settings.since;
  const prev = input.state;
  const clocks: SlaClocks = prev
    ? { firstReply: copy(prev.clocks.firstReply), nextReply: copy(prev.clocks.nextReply), resolution: copy(prev.clocks.resolution) }
    : { firstReply: null, nextReply: null, resolution: null };
  let nextMet = prev?.nextRepliesMet ?? 0;
  let nextBreached = prev?.nextRepliesBreached ?? 0;

  const pause = (clock: SlaClock, at: Date) => {
    if (!clock.since) return;
    if (at > clock.since) clock.used += calendar.businessMinutesBetween(clock.since, at);
    clock.since = null;
  };
  const resume = (clock: SlaClock, at: Date) => {
    if (!clock.since && !clock.metAt) clock.since = at;
  };
  /** A missed target is recorded at the time it was due. */
  const markBreach = (clock: SlaClock, until: Date) => {
    if (clock.breachedAt || clock.target === null) return;
    const due = dueAt(clock, calendar);
    if (due && due <= until) clock.breachedAt = due;
    else if (!clock.since && clock.used > clock.target) clock.breachedAt = until;
  };
  const meet = (clock: SlaClock, at: Date) => {
    markBreach(clock, at);
    pause(clock, at);
    clock.metAt = at;
  };

  if (!prev) {
    // A ticket with no reply yet owes a first reply; one your team started, or answered before SLAs were on, doesn't.
    const start = later(ticket.createdAt, since);
    if (ticket.lastInboundAt && !ticket.lastOutboundAt) clocks.firstReply = newClock(start, open);
    clocks.resolution = ticket.status === "solved" || ticket.status === "spam" ? null : newClock(start, open);
  }

  for (const target of SLA_TARGETS) {
    const clock = clocks[target];
    if (clock && !clock.metAt) clock.target = policy.targets[target];
  }

  // First reply: met by the team's first reply after it started.
  const first = clocks.firstReply;
  if (first && !first.metAt && ticket.lastOutboundAt && ticket.lastOutboundAt >= first.from) meet(first, ticket.lastOutboundAt);

  // Next reply: met by the team's next reply; a new one starts when the customer writes after a reply.
  // Each next reply counts once for Insights: missed when it's missed, else met when it's met.
  const next = clocks.nextReply;
  const nextWasBreached = Boolean(next?.breachedAt);
  if (next && !next.metAt && ticket.lastOutboundAt && ticket.lastOutboundAt >= next.from) {
    meet(next, ticket.lastOutboundAt);
    if (next.target !== null && !next.breachedAt) nextMet++;
    else if (next.target !== null && !nextWasBreached) nextBreached++;
  }
  const owed = Boolean(ticket.lastInboundAt && (!ticket.lastOutboundAt || ticket.lastInboundAt > ticket.lastOutboundAt));
  const firstOwed = clocks.firstReply && !clocks.firstReply.metAt;
  if (owed && !firstOwed && (!clocks.nextReply || clocks.nextReply.metAt)) {
    // The customer's oldest message since the reply.
    const from = later(ticket.waitingSince && ticket.lastOutboundAt && ticket.waitingSince > ticket.lastOutboundAt ? ticket.waitingSince : ticket.lastInboundAt!, since);
    const clock = newClock(from, open);
    clock.target = policy.targets.nextReply;
    clocks.nextReply = clock;
  }

  // Resolution: met when solved, and running again when a solved ticket reopens.
  const resolution = clocks.resolution;
  if (resolution) {
    if (ticket.status === "solved" && !resolution.metAt) meet(resolution, ticket.solvedAt ?? now);
    else if (ticket.status !== "solved" && resolution.metAt) {
      resolution.metAt = null;
      resolution.breachedAt = resolution.target !== null && resolution.used > resolution.target ? resolution.breachedAt : null;
    }
  } else if (prev && ticket.status !== "solved" && ticket.status !== "spam") {
    clocks.resolution = newClock(now, open);
    clocks.resolution.target = policy.targets.resolution;
  }

  // The rest run while the ticket is open, and stop while it isn't.
  for (const target of SLA_TARGETS) {
    const clock = clocks[target];
    if (!clock || clock.metAt) continue;
    if (open) {
      resume(clock, now);
    } else {
      markBreach(clock, now);
      pause(clock, now);
    }
  }

  // What is due by now, and what to tell the team.
  const alerts: SlaAlert[] = [];
  for (const target of SLA_TARGETS) {
    const clock = clocks[target];
    if (!clock || clock.metAt || !clock.since || clock.target === null) continue;
    const due = dueAt(clock, calendar)!;
    if (!clock.breachedAt && due <= now) {
      clock.breachedAt = due;
      alerts.push({ kind: "breach", target, dueAt: due });
      continue;
    }
    const warn = input.settings.warnAt ? warnAt(clock, input.settings.warnAt, calendar) : null;
    if (!clock.breachedAt && !clock.warnedAt && warn && warn <= now) {
      clock.warnedAt = now;
      alerts.push({ kind: "warning", target, dueAt: due });
    }
  }

  const last = clocks.nextReply;
  if (last && last.target !== null && last.breachedAt && !last.metAt && (last !== next || !nextWasBreached)) nextBreached++;

  let soonest: { at: Date; target: SlaTarget } | null = null;
  let checkAt: Date | null = null;
  for (const target of SLA_TARGETS) {
    const clock = clocks[target];
    const due = clock ? dueAt(clock, calendar) : null;
    if (!clock || !due) continue;
    if (!soonest || due < soonest.at) soonest = { at: due, target };
    const warn = input.settings.warnAt && !clock.warnedAt ? warnAt(clock, input.settings.warnAt, calendar) : null;
    const next = clock.breachedAt ? null : warn && warn > now ? warn : due;
    if (next && (!checkAt || next < checkAt)) checkAt = next;
  }

  const outcome = (clock: SlaClock | null) => (!clock || clock.target === null ? null : clock.breachedAt ? "breached" : clock.metAt ? "met" : null);
  return {
    state: {
      ticketId: ticket.id,
      rule: policy.rule,
      clocks,
      dueAt: soonest?.at ?? null,
      dueTarget: soonest?.target ?? null,
      checkAt,
      status: ticket.status,
      messageAt: ticket.lastMessageAt,
      firstReply: outcome(clocks.firstReply),
      resolution: outcome(clocks.resolution),
      nextRepliesMet: nextMet,
      nextRepliesBreached: nextBreached,
      version: (prev?.version ?? 0) + 1,
    },
    alerts,
  };
}

function copy(clock: SlaClock | null): SlaClock | null {
  return clock ? { ...clock } : null;
}

/** One target as the ticket's screen shows it. */
export type SlaClockView = {
  target: SlaTarget;
  /** Business minutes. Null: this ticket has no such target. */
  minutes: number | null;
  /** running: counting. paused: the ticket isn't open. met: done in time. breached: missed (and maybe done since). */
  state: "running" | "paused" | "met" | "breached";
  /** When a running clock is due. */
  dueAt: Date | null;
  /** Business minutes left (negative once missed), or null when it isn't running. */
  leftMinutes: number | null;
  metAt: Date | null;
  breachedAt: Date | null;
};

/** A ticket's SLA for its screen and its row in the list. */
export type SlaView = {
  rule: string | null;
  clocks: SlaClockView[];
  /** The clock the list shows: the running one due soonest, else a breached one that still runs, else null. */
  current: SlaClockView | null;
};

/** A stored state as the screens show it, at `now`. */
export function slaView(state: SlaState, calendar: BusinessCalendar, now: Date): SlaView {
  const clocks: SlaClockView[] = [];
  for (const target of SLA_TARGETS) {
    const clock = state.clocks[target];
    if (!clock || clock.target === null) continue;
    const due = dueAt(clock, calendar);
    const breached = Boolean(clock.breachedAt || (due && due <= now));
    clocks.push({
      target,
      minutes: clock.target,
      state: breached ? "breached" : clock.metAt ? "met" : clock.since ? "running" : "paused",
      dueAt: due,
      leftMinutes: clock.since && !clock.metAt ? Math.round(clock.target - elapsed(clock, now, calendar)) : null,
      metAt: clock.metAt,
      breachedAt: clock.breachedAt ?? (breached ? due : null),
    });
  }
  const live = clocks.filter((c) => !c.metAt && c.dueAt);
  const current = live.find((c) => c.state === "breached") ?? live.sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime())[0] ?? null;
  return { rule: state.rule, clocks, current };
}

/** One step up: low, normal, high, urgent. Null when it's urgent already. */
export function raisedUrgency(urgency: Urgency | null): Urgency | null {
  if (urgency === "urgent") return null;
  if (!urgency) return "high";
  return URGENCIES[URGENCIES.indexOf(urgency) + 1] ?? null;
}

/** A clock as JSON keeps it: dates as ISO strings. */
export type SlaClocksJson = Record<SlaTarget, (Omit<SlaClock, "from" | "since" | "metAt" | "warnedAt" | "breachedAt"> & Record<"from" | "since" | "metAt" | "warnedAt" | "breachedAt", string | null>) | null>;

const iso = (date: Date | null) => (date ? date.toISOString() : null);
const date = (value: string | Date | null | undefined) => (value ? new Date(value) : null);

/** For the stores: clocks to the JSON column, and back. */
export function clocksToJson(clocks: SlaClocks): SlaClocksJson {
  const out = {} as SlaClocksJson;
  for (const target of SLA_TARGETS) {
    const c = clocks[target];
    out[target] = c ? { ...c, from: iso(c.from), since: iso(c.since), metAt: iso(c.metAt), warnedAt: iso(c.warnedAt), breachedAt: iso(c.breachedAt) } : null;
  }
  return out;
}

export function clocksFromJson(json: SlaClocksJson | null | undefined): SlaClocks {
  const out = {} as SlaClocks;
  for (const target of SLA_TARGETS) {
    const c = json?.[target];
    out[target] = c ? { ...c, from: date(c.from)!, since: date(c.since), metAt: date(c.metAt), warnedAt: date(c.warnedAt), breachedAt: date(c.breachedAt) } : null;
  }
  return out;
}

/** Settings as read back from JSON: `since` is a date again. */
export function slaSettingsFromJson(json: SlaSettings | null | undefined): SlaSettings | null {
  return json ? { ...SLA_DEFAULTS, ...json, since: date(json.since as Date | string | null) } : null;
}
