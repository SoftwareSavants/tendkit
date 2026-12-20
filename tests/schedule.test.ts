import { describe, expect, it } from "vitest";
import { isTimeZone, parseSendLater, zonedTime } from "../registry/support/schedule";

/* Reading "send tomorrow at 9" from an agent's email. */

// A Tuesday, 09:00 UTC.
const TUESDAY = new Date("2026-11-03T09:00:00Z");
const read = (line: string, timeZone = "UTC", now = TUESDAY) => {
  const result = parseSendLater(line, { now, timeZone });
  return result && "sendAt" in result ? result.sendAt.toISOString() : result;
};

describe("parseSendLater", () => {
  it("reads English commands, on a 24-hour clock unless they say am or pm", () => {
    expect(read("send at 9:30")).toBe("2026-11-03T09:30:00.000Z");
    expect(read("Send at 14:00.")).toBe("2026-11-03T14:00:00.000Z");
    expect(read("send at 17")).toBe("2026-11-03T17:00:00.000Z");
    expect(read("send tomorrow")).toBe("2026-11-04T09:00:00.000Z");
    expect(read("send tomorrow at 14:00")).toBe("2026-11-04T14:00:00.000Z");
    expect(read("send monday 9am")).toBe("2026-11-09T09:00:00.000Z");
    expect(read("Send Monday at 2:30 p.m.")).toBe("2026-11-09T14:30:00.000Z");
    expect(read("send at 12am tomorrow")).toBe("2026-11-04T00:00:00.000Z");
    expect(read("send fri")).toBe("2026-11-06T09:00:00.000Z");
    expect(read("send today at 17h")).toBe("2026-11-03T17:00:00.000Z");
  });

  it("reads French and Arabic, with Arabic digits and vowel marks", () => {
    expect(read("envoyer demain à 9h")).toBe("2026-11-04T09:00:00.000Z");
    expect(read("Envoyer lundi 14h30")).toBe("2026-11-09T14:30:00.000Z");
    expect(read("envoie à 18h")).toBe("2026-11-03T18:00:00.000Z");
    expect(read("أرسل غداً الساعة 9")).toBe("2026-11-04T09:00:00.000Z");
    expect(read("ارسل الساعة ٩:٣٠")).toBe("2026-11-03T09:30:00.000Z");
    expect(read("أرسل يوم الاثنين الساعة 9 صباحاً")).toBe("2026-11-09T09:00:00.000Z");
    expect(read("أرسل غدا، الساعة 5 مساءً")).toBe("2026-11-04T17:00:00.000Z");
  });

  it("moves a time that has passed today to tomorrow, but not one said to be today", () => {
    expect(read("send at 9")).toBe("2026-11-04T09:00:00.000Z");
    expect(read("send at 8:59")).toBe("2026-11-04T08:59:00.000Z");
    expect(read("send today at 8")).toEqual({ unclear: true });
    expect(read("send today")).toEqual({ unclear: true });
  });

  it("reads times in the agent's time zone", () => {
    // 04:00 in New York: 9:00 there is 14:00 UTC.
    expect(read("send at 9", "America/New_York")).toBe("2026-11-03T14:00:00.000Z");
    // 18:00 in Tokyo: 9:00 has passed, so it's tomorrow morning there, midnight UTC.
    expect(read("send at 9", "Asia/Tokyo")).toBe("2026-11-04T00:00:00.000Z");
    // 16:00 UTC on Tuesday is 01:00 on Wednesday in Tokyo, so "tomorrow" is Thursday there.
    expect(read("send tomorrow", "Asia/Tokyo", new Date("2026-11-03T16:00:00Z"))).toBe("2026-11-05T00:00:00.000Z");
  });

  it("keeps the wall-clock time across a daylight saving change, and moves a skipped time on", () => {
    const saturdayBeforeSpring = new Date("2026-03-07T17:00:00Z");
    // New York switches to EDT (UTC-4) at 2:00 on Sunday 8 March: 2:30 doesn't exist that day.
    expect(read("send tomorrow at 9", "America/New_York", saturdayBeforeSpring)).toBe("2026-03-08T13:00:00.000Z");
    expect(read("send tomorrow at 2:30", "America/New_York", saturdayBeforeSpring)).toBe("2026-03-08T07:30:00.000Z");
    // Back to EST at 2:00 on Sunday 1 November: 1:30 happens twice, and the first one counts.
    expect(read("send tomorrow at 1:30", "America/New_York", new Date("2026-10-31T17:00:00Z"))).toBe("2026-11-01T05:30:00.000Z");
    expect(zonedTime({ year: 2026, month: 3, day: 29 }, { hour: 9, minute: 0 }, "Europe/Paris").toISOString()).toBe("2026-03-29T07:00:00.000Z");
  });

  it("isn't a command without a day or a time, or when the verb isn't first", () => {
    for (const line of ["send", "Send!", "Send me the invoice", "Sending it now", "please send at 9", "Thanks, sent at 9"]) {
      expect(read(line)).toBeNull();
    }
  });

  it("is unclear when it names a time it can't read for sure", () => {
    for (const line of [
      "send at 25",
      "send at 9:75",
      "send at 13pm",
      "send tomorrow at 9 please",
      "send tomorrow monday",
      "send at 9 at 10",
      "send it tomorrow",
      // Today is Tuesday: this one, or next week's?
      "send tuesday at 10",
      "send 2 files tomorrow",
    ]) {
      expect(read(line), line).toEqual({ unclear: true });
    }
  });

  it("knows a time zone from a typo", () => {
    expect(isTimeZone("Europe/Paris")).toBe(true);
    expect(isTimeZone("Europe/Pariss")).toBe(false);
    expect(isTimeZone("")).toBe(false);
    expect(isTimeZone(null)).toBe(false);
  });
});
