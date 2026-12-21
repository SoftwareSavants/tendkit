import { describe, expect, it } from "vitest";
import { HOURS_DEFAULTS, businessCalendar, checkBusinessHours, type BusinessHours, type OpeningRange } from "../registry/support/hours";

/* Business hours: time counted only while the team is open, in its time zone. */

const at = (iso: string) => new Date(iso);
const closed: OpeningRange[] = [];
/** Hours open on the given weekdays (0 is Sunday), switched on. */
function hours(days: Record<number, OpeningRange[]>, more: Partial<BusinessHours> = {}): BusinessHours {
  return { enabled: true, timeZone: null, week: [0, 1, 2, 3, 4, 5, 6].map((d) => days[d] ?? closed), holidays: [], ...more };
}
const weekdays = (ranges: OpeningRange[]) => ({ 1: ranges, 2: ranges, 3: ranges, 4: ranges, 5: ranges });

describe("business hours", () => {
  it("count every minute without hours, with hours switched off, or with no opening on any day", () => {
    for (const calendar of [
      businessCalendar(null, "UTC"),
      businessCalendar({ ...hours(weekdays([{ from: "09:00", to: "17:00" }])), enabled: false }, "UTC"),
      businessCalendar(hours({}), "UTC"),
    ]) {
      expect(calendar.limited).toBe(false);
      expect(calendar.isOpen(at("2026-11-08T03:00:00Z"))).toBe(true);
      expect(calendar.addBusinessMinutes(at("2026-11-07T23:30:00Z"), 90)).toEqual(at("2026-11-08T01:00:00Z"));
      expect(calendar.businessMinutesBetween(at("2026-11-07T23:30:00Z"), at("2026-11-08T01:00:00Z"))).toBe(90);
    }
  });

  it("carry time over evenings and weekends, and across a lunch break, in their own time zone", () => {
    // New York, Monday to Friday, 9:00 to 12:00 and 13:00 to 17:00 (UTC-5 in November).
    const calendar = businessCalendar(hours(weekdays([{ from: "09:00", to: "12:00" }, { from: "13:00", to: "17:00" }]), { timeZone: "America/New_York" }), "UTC");
    expect(calendar.timeZone).toBe("America/New_York");
    // Friday 16:00 plus two hours: one on Friday, one on Monday morning.
    expect(calendar.addBusinessMinutes(at("2026-11-06T21:00:00Z"), 120)).toEqual(at("2026-11-09T15:00:00Z"));
    expect(calendar.businessMinutesBetween(at("2026-11-06T21:00:00Z"), at("2026-11-09T15:00:00Z"))).toBe(120);
    // 11:30 plus an hour skips lunch.
    expect(calendar.addBusinessMinutes(at("2026-11-04T16:30:00Z"), 60)).toEqual(at("2026-11-04T18:30:00Z"));
    expect(calendar.isOpen(at("2026-11-04T17:30:00Z"))).toBe(false);
    expect(calendar.nextOpening(at("2026-11-04T17:30:00Z"))).toEqual(at("2026-11-04T18:00:00Z"));
    // Saturday night: Monday 9:00.
    expect(calendar.nextOpening(at("2026-11-08T03:00:00Z"))).toEqual(at("2026-11-09T14:00:00Z"));
    expect(calendar.nextOpening(at("2026-11-04T15:00:00Z"))).toEqual(at("2026-11-04T15:00:00Z"));
    // A whole week holds 35 business hours.
    expect(calendar.businessMinutesBetween(at("2026-11-08T00:00:00Z"), at("2026-11-15T00:00:00Z"))).toBe(35 * 60);
    expect(calendar.businessMinutesBetween(at("2026-11-09T15:00:00Z"), at("2026-11-09T14:00:00Z"))).toBe(0);
  });

  it("count a day the clocks change as long as it really is", () => {
    // Paris, Sundays 1:00 to 5:00. On 29 March 2026 the clocks skip 2:00 to 3:00; on 25 October 3:00 happens twice.
    const calendar = businessCalendar(hours({ 0: [{ from: "01:00", to: "05:00" }] }, { timeZone: "Europe/Paris" }), "UTC");
    expect(calendar.businessMinutesBetween(at("2026-03-28T12:00:00Z"), at("2026-03-29T12:00:00Z"))).toBe(3 * 60);
    expect(calendar.businessMinutesBetween(at("2026-10-24T12:00:00Z"), at("2026-10-25T12:00:00Z"))).toBe(5 * 60);
    expect(calendar.businessMinutesBetween(at("2026-03-21T12:00:00Z"), at("2026-03-22T12:00:00Z"))).toBe(4 * 60);
    // 1:00 Paris is 0:00 UTC before the change and 23:00 UTC the day before after it.
    expect(calendar.nextOpening(at("2026-03-28T12:00:00Z"))).toEqual(at("2026-03-29T00:00:00Z"));
    expect(calendar.addBusinessMinutes(at("2026-03-29T00:00:00Z"), 180)).toEqual(at("2026-03-29T03:00:00Z"));
    expect(calendar.nextOpening(at("2026-10-24T12:00:00Z"))).toEqual(at("2026-10-24T23:00:00Z"));
    expect(calendar.addBusinessMinutes(at("2026-10-24T23:00:00Z"), 300)).toEqual(at("2026-10-25T04:00:00Z"));
  });

  it("run a range past midnight into the next day, and join ranges that meet", () => {
    // UTC. Monday 22:00 to 6:00, Tuesday 9:00 to 24:00 and Wednesday 0:00 to 2:00.
    const calendar = businessCalendar(hours({ 1: [{ from: "22:00", to: "06:00" }], 2: [{ from: "09:00", to: "24:00" }], 3: [{ from: "00:00", to: "02:00" }] }), "UTC");
    expect(calendar.isOpen(at("2026-11-10T05:59:00Z"))).toBe(true);
    expect(calendar.isOpen(at("2026-11-10T06:00:00Z"))).toBe(false);
    expect(calendar.addBusinessMinutes(at("2026-11-09T23:00:00Z"), 60)).toEqual(at("2026-11-10T00:00:00Z"));
    expect(calendar.addBusinessMinutes(at("2026-11-10T05:00:00Z"), 120)).toEqual(at("2026-11-10T10:00:00Z"));
    // Tuesday evening runs on into Wednesday.
    expect(calendar.addBusinessMinutes(at("2026-11-10T23:00:00Z"), 150)).toEqual(at("2026-11-11T01:30:00Z"));
    expect(calendar.nextOpening(at("2026-11-11T03:00:00Z"))).toEqual(at("2026-11-16T22:00:00Z"));
  });

  it("close on holidays, while a range from the evening before ends as it would", () => {
    const calendar = businessCalendar(
      hours({ 1: [{ from: "20:00", to: "02:00" }], 2: [{ from: "09:00", to: "17:00" }], 3: [{ from: "09:00", to: "17:00" }] }, { timeZone: "Europe/Paris", holidays: ["2026-11-10"] }),
      "UTC"
    );
    // Tuesday 10 November is a holiday: Monday's evening still ends at 2:00, and Wednesday 9:00 comes next.
    expect(calendar.isOpen(at("2026-11-10T00:30:00Z"))).toBe(true);
    expect(calendar.nextOpening(at("2026-11-10T01:00:00Z"))).toEqual(at("2026-11-11T08:00:00Z"));
    expect(calendar.businessMinutesBetween(at("2026-11-09T12:00:00Z"), at("2026-11-11T12:00:00Z"))).toBe(6 * 60 + 4 * 60);
  });

  it("are checked before they're saved", () => {
    const refused = (input: Partial<BusinessHours>) => {
      const result = checkBusinessHours({ ...HOURS_DEFAULTS, ...input });
      return "error" in result ? result.error : null;
    };
    expect(refused({ timeZone: "Mars/Olympus" })).toBe('"Mars/Olympus" isn\'t a time zone. Use one such as "America/New_York".');
    expect(refused({ week: [[], []] })).toBe("Give the hours of all seven days, Sunday first.");
    expect(refused(hours({ 1: [{ from: "9:00", to: "17:00" }] }))).toBe("Monday: write times as HH:MM, such as 09:00.");
    expect(refused(hours({ 2: [{ from: "09:00", to: "13:00" }, { from: "12:00", to: "17:00" }] }))).toBe("Tuesday: ranges can't overlap.");
    expect(refused(hours({ 3: [{ from: "09:00", to: "09:00" }] }))).toBe("Wednesday: a range can't start and end at 09:00.");
    expect(refused(hours({ 5: [{ from: "22:00", to: "10:00" }], 6: [{ from: "09:00", to: "12:00" }] }))).toBe("Friday: the range past midnight runs into Saturday's.");
    expect(refused({ holidays: ["2026-02-30"] })).toBe('"2026-02-30" isn\'t a date. Write holidays as YYYY-MM-DD.');
    // Ranges come back in order, and holidays sorted without repeats.
    const saved = checkBusinessHours(hours({ 1: [{ from: "13:00", to: "17:00" }, { from: "09:00", to: "12:00" }] }, { holidays: ["2026-12-25", "2026-01-01", "2026-12-25"] }));
    expect(saved).toEqual({ hours: hours({ 1: [{ from: "09:00", to: "12:00" }, { from: "13:00", to: "17:00" }] }, { holidays: ["2026-01-01", "2026-12-25"] }) });
  });
});
