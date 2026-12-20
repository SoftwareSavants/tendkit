/**
 * Scheduled replies, the parts with no database: reading "send tomorrow at 9" from an agent's
 * email, and wall-clock times in a time zone. Only `Intl`, so it runs anywhere.
 */

/** How far ahead a reply can be scheduled. */
export const SCHEDULE_HORIZON_DAYS = 30;
/** The time a day without one means: "send tomorrow", "send monday". */
export const DEFAULT_SEND_HOUR = 9;

/** Whether `timeZone` is an IANA time zone this runtime knows, such as "Europe/Paris". */
export function isTimeZone(timeZone: string | null | undefined): timeZone is string {
  if (!timeZone?.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

type WallClock = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

const formats = new Map<string, Intl.DateTimeFormat>();
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The date and time an instant shows in a time zone. `weekday`: 0 is Sunday. */
export function wallClock(instant: Date, timeZone: string): WallClock {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
    });
    formats.set(timeZone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(instant).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: WEEKDAYS.indexOf(String(parts.weekday).toLowerCase().slice(0, 3)),
  };
}

/**
 * The instant a wall-clock time in a time zone stands for. A time the clocks skip (spring
 * forward) moves on by the size of the jump, so 2:30 becomes 3:30; a time that happens twice
 * (fall back) is the first of the two.
 */
export function zonedTime(date: { year: number; month: number; day: number }, time: { hour: number; minute: number }, timeZone: string): Date {
  const asUtc = Date.UTC(date.year, date.month - 1, date.day, time.hour, time.minute);
  const offset = (instant: number) => {
    const w = wallClock(new Date(instant), timeZone);
    return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - Math.floor(instant / 60_000) * 60_000;
  };
  const candidates = [...new Set([asUtc - offset(asUtc - 86_400_000), asUtc - offset(asUtc + 86_400_000)])].sort((a, b) => a - b);
  const shows = (instant: number) => {
    const w = wallClock(new Date(instant), timeZone);
    return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) === asUtc;
  };
  return new Date(candidates.find(shows) ?? candidates.at(-1)!);
}

/** A calendar date `days` after another, in no time zone. */
function addDays(date: { year: number; month: number; day: number }, days: number) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** What a schedule command says, or that one couldn't be read. */
export type SendLater = { sendAt: Date } | { unclear: true };

const VERBS = new Set(["send", "envoyer", "envoie", "envoyez", "ارسل", "ارسال"]);
/** Words that only join the parts: "at", "on", "à", "le", "الساعة", "يوم". */
const FILLERS = new Set(["at", "on", "@", "à", "a", "le", "vers", "الساعة", "الساعه", "ساعة", "يوم", "في"]);
const DAYS: Record<string, "today" | "tomorrow" | number> = {
  today: "today",
  tomorrow: "tomorrow",
  "aujourd'hui": "today",
  "aujourd’hui": "today",
  demain: "tomorrow",
  اليوم: "today",
  غدا: "tomorrow",
  بكرة: "tomorrow",
  بكره: "tomorrow",
  ...Object.fromEntries(
    [
      ["sunday", "sun", "dimanche", "الاحد"],
      ["monday", "mon", "lundi", "الاثنين", "الاتنين"],
      ["tuesday", "tue", "tues", "mardi", "الثلاثاء"],
      ["wednesday", "wed", "mercredi", "الاربعاء"],
      ["thursday", "thu", "thur", "thurs", "jeudi", "الخميس"],
      ["friday", "fri", "vendredi", "الجمعة", "الجمعه"],
      ["saturday", "sat", "samedi", "السبت"],
    ].flatMap((names, weekday) => names.map((name) => [name, weekday]))
  ),
};
const MERIDIEMS: Record<string, "am" | "pm"> = { am: "am", pm: "pm", صباحا: "am", مساء: "pm", مساءا: "pm" };
const TIME = /^(\d{1,2})(?:[:.h](\d{2}))?(am|pm|h)?$/;

/** Lower case, Latin digits, Arabic without its vowel marks and with one alef, no direction marks. */
function normalise(line: string) {
  return line
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u0640]/g, "")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .replace(/([ap])\.m\.?(?=\s|$)/g, "$1m")
    .replace(/[\s\p{P}]+$/u, "")
    .replace(/(\d)\s+(am|pm|h)(?=\s|$)/g, "$1$2")
    .trim();
}

/**
 * Reads the first line of an agent's email as a schedule command: "send at 9", "send at 9:30",
 * "send tomorrow", "send tomorrow at 14:00", "send monday 9am", "envoyer demain à 9h",
 * "أرسل غدا الساعة 9". Times are on a 24-hour clock unless they say am or pm, and in `timeZone`.
 * A day without a time is 9:00. A time alone that has passed today is tomorrow.
 *
 * Null when the line isn't one: "send" alone, or no day or time in it. `{ unclear: true }` when it
 * names a day or time but can't be read for sure: anything else on the line, a time that doesn't
 * exist, today at a time that has passed, or today's weekday ("send monday" on a Monday).
 */
export function parseSendLater(line: string, options: { now: Date; timeZone: string }): SendLater | null {
  const words = normalise(line).split(/[\s,،]+/).filter(Boolean);
  if (!words.length || !VERBS.has(words[0]!)) return null;
  let day: "today" | "tomorrow" | number | null = null;
  let time: { hour: number; minute: number; meridiem: "am" | "pm" | null } | null = null;
  let unknown = false;
  let twice = false;
  for (const word of words.slice(1)) {
    if (FILLERS.has(word)) continue;
    if (Object.hasOwn(DAYS, word)) {
      if (day !== null) twice = true;
      day = DAYS[word]!;
      continue;
    }
    const match = TIME.exec(word);
    if (match) {
      if (time) twice = true;
      const suffix = match[3];
      time = { hour: Number(match[1]), minute: Number(match[2] ?? 0), meridiem: suffix === "am" || suffix === "pm" ? suffix : null };
      continue;
    }
    if (Object.hasOwn(MERIDIEMS, word) && time && !time.meridiem) {
      time.meridiem = MERIDIEMS[word]!;
      continue;
    }
    unknown = true;
  }
  if (day === null && time === null) return null;
  const unclear = { unclear: true } as const;
  if (unknown || twice) return unclear;

  let hour = DEFAULT_SEND_HOUR;
  let minute = 0;
  if (time) {
    if (time.minute > 59) return unclear;
    if (time.meridiem) {
      if (time.hour < 1 || time.hour > 12) return unclear;
      hour = (time.hour % 12) + (time.meridiem === "pm" ? 12 : 0);
    } else {
      if (time.hour > 23) return unclear;
      hour = time.hour;
    }
    minute = time.minute;
  }

  const { now, timeZone } = options;
  const today = wallClock(now, timeZone);
  const at = (days: number) => zonedTime(addDays(today, days), { hour, minute }, timeZone);
  if (day === null) {
    const sendAt = at(0);
    return { sendAt: sendAt > now ? sendAt : at(1) };
  }
  if (day === "today") {
    const sendAt = at(0);
    return time && sendAt > now ? { sendAt } : unclear;
  }
  if (day === "tomorrow") return { sendAt: at(1) };
  const ahead = (day - today.weekday + 7) % 7;
  return ahead === 0 ? unclear : { sendAt: at(ahead) };
}
