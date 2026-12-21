/**
 * Follow-ups, the parts with no database: the team's settings and their limits, which template a
 * customer gets, its placeholders, and when the next follow-up of a ticket is due. `service.ts`
 * sends them from `runScheduled`.
 */

import { wallClock, zonedTime } from "./schedule";
import type { FollowUpState, FollowUpStop, Ticket } from "./types";

/** At most this many follow-ups after one reply. */
export const FOLLOW_UP_MAX_STEPS = 3;
/** Days before a step, and before solving: 1 to 30. */
export const FOLLOW_UP_MAX_DAYS = 30;
export const FOLLOW_UP_MAX_TEXT = 5000;
/** Languages a step can have a text in, besides its default. */
export const FOLLOW_UP_MAX_TRANSLATIONS = 20;
/** Follow-ups due at night go at this hour, in the team's time zone. */
export const FOLLOW_UP_DAY_STARTS = 9;
/** From this hour on, it's night: the follow-up waits for the next morning. */
export const FOLLOW_UP_DAY_ENDS = 20;

/**
 * One follow-up: how many days after the previous message from your team it goes (the reply, or
 * the follow-up before it), and what it says. `text` may hold {name} (the customer's first name),
 * {agent} (the first name it's signed with) and {ticket} (the ticket's subject).
 */
export type FollowUpStep = {
  days: number;
  text: string;
  /** The same text in other languages. The customer's `locale` picks one; anyone else gets `text`. */
  translations: { locale: string; text: string }[];
};

/** The team's follow-up settings, kept in the core store (`0013_follow_ups.sql`). */
export type FollowUpSettings = {
  /** Tickets waiting on the customer after a reply from your team. */
  enabled: boolean;
  /** Conversations your team started (New ticket, outreach) that the receiver never answered. */
  started: boolean;
  /** One to three, in order. */
  steps: FollowUpStep[];
  /**
   * What happens after the last step if the customer stays quiet. Null: nothing, the ticket keeps
   * waiting. 0: the ticket is solved as the last follow-up goes. 1 to 30: solved that many days later.
   */
  solveAfterDays: number | null;
};

/** What a team gets before it changes anything: off, with two steps ready to switch on. */
export const FOLLOW_UP_DEFAULTS: FollowUpSettings = {
  enabled: false,
  started: false,
  steps: [
    { days: 3, text: "Hi {name}, I wanted to check in on this. Is there anything else we can help with? Just reply to this message.", translations: [] },
    {
      days: 4,
      text: "Hi {name}, we haven't heard back, so we'll close this request for now. If you still need help, just reply to this message.",
      translations: [],
    },
  ],
  solveAfterDays: 0,
};

/**
 * Settings as they may be saved, or what's wrong with them. Texts are trimmed, translations
 * without text dropped, and locales lower-cased ("pt-br").
 */
export function checkFollowUpSettings(input: FollowUpSettings): { settings: FollowUpSettings } | { error: string } {
  const days = (value: number) => Number.isInteger(value) && value >= 1 && value <= FOLLOW_UP_MAX_DAYS;
  if (!input.steps.length) return { error: "Add at least one follow-up." };
  if (input.steps.length > FOLLOW_UP_MAX_STEPS) return { error: `Add at most ${FOLLOW_UP_MAX_STEPS} follow-ups.` };
  const steps: FollowUpStep[] = [];
  for (const [i, step] of input.steps.entries()) {
    if (!days(step.days)) return { error: `Follow-up ${i + 1}: choose 1 to ${FOLLOW_UP_MAX_DAYS} days.` };
    const text = step.text.trim();
    if (!text) return { error: `Follow-up ${i + 1}: write its message.` };
    if (text.length > FOLLOW_UP_MAX_TEXT) return { error: `Follow-up ${i + 1}: keep it under ${FOLLOW_UP_MAX_TEXT} characters.` };
    const translations: FollowUpStep["translations"] = [];
    for (const translation of step.translations) {
      const locale = translation.locale.trim().toLowerCase().replace(/_/g, "-");
      const translated = translation.text.trim();
      if (!translated) continue;
      if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(locale)) return { error: `Follow-up ${i + 1}: "${translation.locale}" isn't a language code, such as "fr" or "pt-BR".` };
      if (translated.length > FOLLOW_UP_MAX_TEXT) return { error: `Follow-up ${i + 1}: keep it under ${FOLLOW_UP_MAX_TEXT} characters.` };
      if (translations.some((t) => t.locale === locale)) return { error: `Follow-up ${i + 1}: "${locale}" is there twice.` };
      translations.push({ locale, text: translated });
    }
    if (translations.length > FOLLOW_UP_MAX_TRANSLATIONS) return { error: `Follow-up ${i + 1}: add at most ${FOLLOW_UP_MAX_TRANSLATIONS} languages.` };
    steps.push({ days: step.days, text, translations });
  }
  const solve = input.solveAfterDays;
  if (solve !== null && !(solve === 0 || days(solve))) return { error: `Solve the ticket 0 to ${FOLLOW_UP_MAX_DAYS} days after the last follow-up.` };
  return { settings: { enabled: input.enabled, started: input.started, steps, solveAfterDays: solve } };
}

/**
 * The text a customer gets: the translation for their locale ("pt-BR" first, then "pt"), else the
 * step's default.
 */
export function followUpTemplate(step: Pick<FollowUpStep, "text" | "translations">, locale: string | null | undefined) {
  const wanted = locale?.trim().toLowerCase().replace(/_/g, "-");
  if (!wanted) return step.text;
  const language = wanted.split("-")[0];
  return (
    step.translations.find((t) => t.locale === wanted)?.text ??
    step.translations.find((t) => t.locale === language)?.text ??
    step.translations.find((t) => t.locale.split("-")[0] === language)?.text ??
    step.text
  );
}

/**
 * Fills {name}, {agent} and {ticket}. A placeholder with nothing to fill it is taken out with the
 * space before it, so "Hi {name}," becomes "Hi,".
 */
export function fillFollowUp(text: string, values: { name?: string | null; agent?: string | null; ticket?: string | null }) {
  const first = (value: string | null | undefined) => value?.trim().split(/\s+/)[0] ?? "";
  const filled = { name: first(values.name), agent: first(values.agent), ticket: values.ticket?.trim() ?? "" };
  return text.replace(/([ \t]*)\{(name|agent|ticket)\}/g, (_, space: string, key: keyof typeof filled) => (filled[key] ? `${space}${filled[key]}` : "")).trim();
}

/** A time at night (from 20:00 to 9:00 in `timeZone`) moves to 9:00 the next morning. */
export function inDaytime(at: Date, timeZone: string) {
  const local = wallClock(at, timeZone);
  if (local.hour >= FOLLOW_UP_DAY_STARTS && local.hour < FOLLOW_UP_DAY_ENDS) return at;
  const day = new Date(Date.UTC(local.year, local.month - 1, local.day + (local.hour >= FOLLOW_UP_DAY_ENDS ? 1 : 0)));
  return zonedTime({ year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() }, { hour: FOLLOW_UP_DAY_STARTS, minute: 0 }, timeZone);
}

/** "reply": the customer wrote and your team answered. "started": your team wrote first and nobody has answered. */
export type FollowUpKind = "reply" | "started";

/**
 * Where a ticket's follow-ups stand: counted from the team's latest message (`base`), with `step`
 * sent since. A reply from the team after the last follow-up starts again from 0. `fresh`: no row
 * holds this count yet.
 */
export function followUpSequence(ticket: Pick<Ticket, "lastOutboundAt">, row: FollowUpState | null) {
  if (!ticket.lastOutboundAt) return null;
  const last = row ? (row.lastSentAt ?? row.baseAt) : null;
  if (row && last && ticket.lastOutboundAt.getTime() <= last.getTime()) {
    return { base: row.baseAt, step: row.step, lastAt: last, dueAt: row.dueAt, stopped: row.stopped, fresh: false };
  }
  return { base: ticket.lastOutboundAt, step: 0, lastAt: ticket.lastOutboundAt, dueAt: null, stopped: null as FollowUpStop | null, fresh: true };
}

/**
 * What a ticket does next, and when: send follow-up `step` of `of` (`solve`: and solve the ticket
 * as it goes), or solve it. Null when nothing will: it isn't waiting on the customer, follow-ups
 * are off for it, they stopped, or every step has gone. `at` is the agent's time when they chose
 * one, else the team's schedule, moved to the next opening of your business hours when they're
 * set, else out of the night.
 */
export type FollowUpPlan = { action: "send"; step: number; of: number; at: Date; solve: boolean } | { action: "solve"; step: number; of: number; at: Date };

export function planFollowUp(input: {
  ticket: Pick<Ticket, "status" | "lastInboundAt" | "lastOutboundAt">;
  row: FollowUpState | null;
  settings: FollowUpSettings;
  timeZone: string;
  /** With business hours: the next opening (`BusinessCalendar.nextOpening`), which replaces the night rule. */
  opening?: ((at: Date) => Date) | null;
}): FollowUpPlan | null {
  const { ticket, row, settings } = input;
  if (ticket.status !== "waiting" || !ticket.lastOutboundAt || row?.off) return null;
  if (ticket.lastInboundAt && ticket.lastInboundAt.getTime() >= ticket.lastOutboundAt.getTime()) return null;
  if (!(followUpKind(ticket) === "reply" ? settings.enabled : settings.started)) return null;
  const sequence = followUpSequence(ticket, row);
  if (!sequence || sequence.stopped) return null;
  const of = settings.steps.length;
  const after = (days: number) => new Date(sequence.lastAt.getTime() + days * 86_400_000);
  if (sequence.step < of) {
    const due = after(settings.steps[sequence.step]!.days);
    const at = sequence.dueAt ?? (input.opening ? input.opening(due) : inDaytime(due, input.timeZone));
    return { action: "send", step: sequence.step + 1, of, at, solve: sequence.step + 1 === of && settings.solveAfterDays === 0 };
  }
  if (sequence.step === of && of > 0 && settings.solveAfterDays) {
    return { action: "solve", step: of + 1, of, at: sequence.dueAt ?? after(settings.solveAfterDays) };
  }
  return null;
}

export const followUpKind = (ticket: Pick<Ticket, "lastInboundAt">): FollowUpKind => (ticket.lastInboundAt ? "reply" : "started");
