import type { Identity, IdentityKind } from "./types";

/**
 * Normalizes an identity so the same person always maps to the same contact.
 * Emails are lower-cased and trimmed, nothing more: dots and +tags are left alone, because
 * jane.doe@ and janedoe@ are different people on most providers.
 */
export function normalizeIdentity(kind: IdentityKind, value: string): Identity {
  const trimmed = value.trim();
  if (kind === "email") return { kind, value: trimmed.toLowerCase() };
  if (kind === "phone" || kind === "whatsapp") {
    const raw = trimmed.replace(/^whatsapp:/i, "");
    // WhatsApp users who hide their number arrive with a business-scoped id ("US.1349…"): keep it as is.
    if (/[a-z]/i.test(raw)) return { kind, value: raw };
    const digits = raw.replace(/[^\d+]/g, "");
    return { kind, value: digits.startsWith("+") ? digits : digits ? `+${digits}` : trimmed };
  }
  return { kind, value: trimmed };
}

/** "Re: Re: Fwd: Payout" → "Payout", for comparing subjects across a thread. */
export function baseSubject(subject: string | null | undefined): string {
  let s = (subject ?? "").trim();
  const prefix = /^(re|fw|fwd|tr|aw|wg|sv|vs|rv|réf|ref|رد|إعادة توجيه)\s*(\[\d+\])?\s*:\s*/i;
  while (prefix.test(s)) s = s.replace(prefix, "").trim();
  return s.replace(/\s+/g, " ");
}

export function replySubject(subject: string | null | undefined): string {
  const base = (subject ?? "").trim();
  return /^re\s*:/i.test(base) ? base : `Re: ${base}`;
}

/** Returns the ticket token from a reply address like "support+t-abc123@in.acme.com". */
export function tokenFromAddress(address: string): string | null {
  const local = address.split("@")[0] ?? "";
  return /\+t-([a-z0-9]{10,40})$/i.exec(local)?.[1]?.toLowerCase() ?? null;
}

/** "support@in.acme.com" + token → "support+t-<token>@in.acme.com". */
export function addressWithToken(address: string, token: string): string {
  const [local, domain] = address.split("@");
  return `${local}+t-${token}@${domain}`;
}

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** A new token for an alert's reply address: 20 random lowercase base32 characters (100 bits). */
export function agentToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => BASE32[b & 31]).join("");
}

/** Returns the token from an alert's reply address like "support+a-<token>@in.acme.com". */
export function agentTokenFromAddress(address: string): string | null {
  const local = address.split("@")[0] ?? "";
  return /\+a-([a-z2-7]{16,40})$/i.exec(local)?.[1]?.toLowerCase() ?? null;
}

/**
 * "support@in.acme.com" + token → "support+a-<token>@in.acme.com", or null when the part before
 * the @ would reach 64 characters, the most mail servers accept.
 */
export function addressWithAgentToken(address: string, token: string): string | null {
  const [local, domain] = address.split("@");
  const tagged = `${local}+a-${token}`;
  return domain && tagged.length < 64 ? `${tagged}@${domain}` : null;
}

/** Longer links are cut or refused by some mail apps. */
const MAX_MAILTO_LENGTH = 6000;

/**
 * A mailto: link that opens an email to `to` with this subject and body, or null when the link
 * would be longer than `maxLength`. Line breaks become CRLF, as RFC 6068 asks.
 */
export function mailtoLink(to: string, subject: string, body: string, maxLength = MAX_MAILTO_LENGTH): string | null {
  const [local, domain] = to.split("@");
  const encode = (value: string) => encodeURIComponent(value.replace(/\r\n?|\n/g, "\r\n"));
  const link = `mailto:${encodeURIComponent(local ?? "")}@${domain ?? ""}?subject=${encode(subject)}&body=${encode(body)}`;
  return link.length <= maxLength ? link : null;
}

/**
 * "Edit and send": an email to the alert's `draft` address with the suggested reply in it. It
 * ends with a "-- " line (RFC 3676): everything from there down, such as the mail app's own
 * signature, is dropped when it arrives. Null when the draft is too long for a link.
 */
export function draftMailto(address: string, subject: string, draft: string, maxLength?: number): string | null {
  return mailtoLink(address, replySubject(subject), `${draft.trim()}\n\n-- \n`, maxLength);
}

/** "Answer": an email to the alert's `answer` address with the questions numbered, room under each. */
export function answerMailto(address: string, subject: string, questions: string[], maxLength?: number): string | null {
  const body = questions.map((question, i) => `${i + 1}. ${question.trim()}\n\n\n`).join("");
  return mailtoLink(address, replySubject(subject), `${body}-- \n`, maxLength);
}

export function displayName(name: string | null | undefined, address: string): string {
  return name?.trim() || address;
}
