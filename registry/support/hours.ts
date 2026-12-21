/**
 * Business hours, the parts with no database: the team's weekly hours and holidays, and time
 * counted in them. Only `Intl`, so it runs anywhere, and every wall-clock time goes through
 * `zonedTime`, so a day the clocks change is as long as it really is.
 *
 * A day's hours are ranges such as 09:00 to 12:30 and 13:30 to 17:00. A range that ends at or
 * before it starts runs past midnight (22:00 to 06:00), and "24:00" is the end of the day. A
 * holiday closes the ranges that start on it; one that started the evening before still ends as
 * it would. Hours with no range on any day are always open, as are no hours at all.
 */

import { isTimeZone, wallClock, zonedTime } from "./schedule";

/** One opening: "HH:MM" to "HH:MM", in the hours' time zone. */
export type OpeningRange = { from: string; to: string };

/** The team's business hours, kept in the core store (`0015_sla.sql`). */
export type BusinessHours = {
  /** Off: no business hours, the inbox counts every minute and follow-ups keep their night rule. */
  enabled: boolean;
  /** IANA, such as "Europe/Paris". Null: `createSupport`'s `timeZone`. */
  timeZone: string | null;
  /** Seven days, Sunday first (as `Date.getDay()`), each with its ranges. An empty day is closed. */
  week: OpeningRange[][];
  /** Days closed all day, "YYYY-MM-DD" in the time zone. */
  holidays: string[];
};

/** At most this many ranges a day, and holidays. */
export const HOURS_MAX_RANGES = 4;
export const HOURS_MAX_HOLIDAYS = 200;

const nineToFive = () => [{ from: "09:00", to: "17:00" }];

/** What a team gets before it changes anything: off, with Monday to Friday 9:00 to 17:00 ready. */
export const HOURS_DEFAULTS: BusinessHours = {
  enabled: false,
  timeZone: null,
  week: [[], nineToFive(), nineToFive(), nineToFive(), nineToFive(), nineToFive(), []],
  holidays: [],
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$|^24:00$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "09:30" in minutes after midnight. */
function minutesOf(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour! * 60 + minute!;
}

/**
 * Hours as they may be saved, or what's wrong with them. Ranges are sorted, holidays sorted and
 * without repeats. A day's ranges may not overlap; a range that runs past midnight may not run
 * into the next day's first range.
 */
export function checkBusinessHours(input: BusinessHours): { hours: BusinessHours } | { error: string } {
  if (input.timeZone !== null && !isTimeZone(input.timeZone)) return { error: `"${input.timeZone}" isn't a time zone. Use one such as "America/New_York".` };
  if (input.week.length !== 7) return { error: "Give the hours of all seven days, Sunday first." };
  const week: OpeningRange[][] = [];
  for (const [day, ranges] of input.week.entries()) {
    const name = DAY_NAMES[day]!;
    if (ranges.length > HOURS_MAX_RANGES) return { error: `${name}: add at most ${HOURS_MAX_RANGES} ranges.` };
    for (const range of ranges) {
      if (!TIME.test(range.from) || !TIME.test(range.to)) return { error: `${name}: write times as HH:MM, such as 09:00.` };
      if (range.from === "24:00") return { error: `${name}: a range can't start at 24:00.` };
      if (range.from === range.to) return { error: `${name}: a range can't start and end at ${range.from}.` };
    }
    const sorted = [...ranges].sort((a, b) => minutesOf(a.from) - minutesOf(b.from));
    for (let i = 1; i < sorted.length; i++) {
      const before = sorted[i - 1]!;
      if (endsTomorrow(before) || minutesOf(before.to) > minutesOf(sorted[i]!.from)) return { error: `${name}: ranges can't overlap.` };
    }
    week.push(sorted.map((r) => ({ from: r.from, to: r.to })));
  }
  for (const [day, ranges] of week.entries()) {
    const overnight = ranges.find(endsTomorrow);
    const next = week[(day + 1) % 7]![0];
    if (overnight && next && minutesOf(overnight.to) > minutesOf(next.from)) return { error: `${DAY_NAMES[day]}: the range past midnight runs into ${DAY_NAMES[(day + 1) % 7]}'s.` };
  }
  const holidays = [...new Set(input.holidays.map((h) => h.trim()))].sort();
  if (holidays.length > HOURS_MAX_HOLIDAYS) return { error: `Add at most ${HOURS_MAX_HOLIDAYS} holidays.` };
  for (const holiday of holidays) {
    const match = DATE.exec(holiday);
    const valid = match && (() => {
      const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
      return d.getUTCFullYear() === Number(match[1]) && d.getUTCMonth() + 1 === Number(match[2]) && d.getUTCDate() === Number(match[3]);
    })();
    if (!valid) return { error: `"${holiday}" isn't a date. Write holidays as YYYY-MM-DD.` };
  }
  return { hours: { enabled: input.enabled, timeZone: input.timeZone, week, holidays } };
}

/** A range that ends at or before it starts runs into the next day. "24:00" ends at midnight. */
function endsTomorrow(range: OpeningRange) {
  return range.to === "24:00" || minutesOf(range.to) <= minutesOf(range.from);
}

/** Time counted in business hours. Every method takes and gives instants. */
export type BusinessCalendar = {
  /** False when every minute counts: no hours, hours switched off, or no range on any day. */
  limited: boolean;
  /** The time zone the hours are in. */
  timeZone: string;
  isOpen(at: Date): boolean;
  /** `at` itself when open, else when the hours next open. */
  nextOpening(at: Date): Date;
  /** The instant `minutes` business minutes after `at`. 0 or less gives `at`. */
  addBusinessMinutes(at: Date, minutes: number): Date;
  /** Business minutes from `a` to `b`, 0 when `b` isn't after `a`. Not rounded. */
  businessMinutesBetween(a: Date, b: Date): number;
};

const MINUTE = 60_000;
/** How far a calendar looks for an opening, in days: past it, every minute counts. */
const HORIZON_DAYS = 3 * 366;

type Interval = { start: number; end: number };
type CalendarDate = { year: number; month: number; day: number };

function addDays(date: CalendarDate, days: number): CalendarDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

const dateKey = (date: CalendarDate) => `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

/**
 * A calendar for `hours`, in their time zone or `fallbackTimeZone`. Null hours, hours switched off
 * and hours with no range at all count every minute.
 */
export function businessCalendar(hours: BusinessHours | null, fallbackTimeZone: string): BusinessCalendar {
  const timeZone = hours?.timeZone && isTimeZone(hours.timeZone) ? hours.timeZone : fallbackTimeZone;
  const week = hours?.enabled ? hours.week : [];
  if (!week.some((ranges) => ranges.length)) {
    return {
      limited: false,
      timeZone,
      isOpen: () => true,
      nextOpening: (at) => at,
      addBusinessMinutes: (at, minutes) => (minutes > 0 ? new Date(at.getTime() + minutes * MINUTE) : at),
      businessMinutesBetween: (a, b) => Math.max(0, b.getTime() - a.getTime()) / MINUTE,
    };
  }
  const holidays = new Set(hours!.holidays);
  const days = new Map<string, Interval[]>();

  /** The openings that start on one local date, in instants. */
  function openingsOn(date: CalendarDate): Interval[] {
    const key = dateKey(date);
    let found = days.get(key);
    if (found) return found;
    found = [];
    if (!holidays.has(key)) {
      const weekday = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
      for (const range of week[weekday] ?? []) {
        const from = minutesOf(range.from);
        const to = range.to === "24:00" ? 0 : minutesOf(range.to);
        const start = zonedTime(date, { hour: Math.floor(from / 60), minute: from % 60 }, timeZone).getTime();
        const end = zonedTime(endsTomorrow(range) ? addDays(date, 1) : date, { hour: Math.floor(to / 60), minute: to % 60 }, timeZone).getTime();
        // A range inside the hour the clocks skip has no length.
        if (end > start) found.push({ start, end });
      }
    }
    days.set(key, found);
    return found;
  }

  /** Openings that end after `at`, merged where they touch, in order. */
  function* openingsFrom(at: number): Generator<Interval> {
    const local = wallClock(new Date(at), timeZone);
    // The day before too: its range past midnight may still be open.
    let date = addDays({ year: local.year, month: local.month, day: local.day }, -1);
    let pending: Interval | null = null;
    for (let i = 0; i < HORIZON_DAYS; i++, date = addDays(date, 1)) {
      for (const opening of openingsOn(date)) {
        if (opening.end <= at) continue;
        if (pending && opening.start <= pending.end) {
          pending = { start: pending.start, end: Math.max(pending.end, opening.end) };
          continue;
        }
        if (pending) yield pending;
        pending = { ...opening };
      }
    }
    if (pending) yield pending;
  }

  const calendar: BusinessCalendar = {
    limited: true,
    timeZone,
    isOpen(at) {
      const first = openingsFrom(at.getTime()).next();
      return !first.done && first.value.start <= at.getTime();
    },
    nextOpening(at) {
      const first = openingsFrom(at.getTime()).next();
      return first.done ? at : new Date(Math.max(first.value.start, at.getTime()));
    },
    addBusinessMinutes(at, minutes) {
      if (!(minutes > 0)) return at;
      let left = minutes * MINUTE;
      let last = at.getTime();
      for (const opening of openingsFrom(at.getTime())) {
        const start = Math.max(opening.start, at.getTime());
        if (opening.end - start >= left) return new Date(start + left);
        left -= opening.end - start;
        last = opening.end;
      }
      // No opening within the horizon: the rest counts every minute.
      return new Date(last + left);
    },
    businessMinutesBetween(a, b) {
      const end = b.getTime();
      let total = 0;
      for (const opening of openingsFrom(a.getTime())) {
        if (opening.start >= end) break;
        total += Math.min(opening.end, end) - Math.max(opening.start, a.getTime());
      }
      return Math.max(0, total) / MINUTE;
    },
  };
  return calendar;
}
