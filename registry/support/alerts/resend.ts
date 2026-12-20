import type { AlertEmail } from "./index";

export type ResendSenderOptions = {
  /** A Resend API key. A sending access key is enough. */
  apiKey: string;
  /**
   * Who alerts come from, such as "Acme Support <alerts@acme.test>", on a domain verified in
   * Resend. Add the address to createSupport's `ignoreFrom`, so an alert never becomes a ticket.
   */
  from: string;
  fetch?: typeof fetch;
  baseUrl?: string;
};

/**
 * Sends alerts with Resend's Emails API: `emailAlerts({ send: resendSender({ ... }) })`.
 * The alert's key goes as Resend's Idempotency-Key, so a retry within 24 hours is never sent twice.
 * When Resend is busy (a rate limit, an outage) or can't be reached, it tries once more.
 */
export function resendSender(options: ResendSenderOptions): (email: AlertEmail) => Promise<void> {
  const baseUrl = (options.baseUrl ?? "https://api.resend.com").replace(/\/+$/, "");
  const fetchFn = options.fetch ?? ((input, init) => fetch(input, init));

  return async (email) => {
    const body = JSON.stringify({
      from: options.from,
      to: [email.to],
      subject: email.subject,
      html: email.html,
      text: email.text,
      ...(email.replyTo ? { reply_to: email.replyTo } : {}),
      ...(Object.keys(email.headers).length ? { headers: email.headers } : {}),
    });
    const key = await idempotencyKey(email.idempotencyKey);
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await fetchFn(`${baseUrl}/emails`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": key,
            // Resend rejects requests without one, and Workers' fetch doesn't add it.
            "User-Agent": "tendkit",
          },
          body,
        });
      } catch (error) {
        if (attempt === 1) {
          await wait(1);
          continue;
        }
        throw new Error(`Couldn't reach Resend: ${String(error)}`);
      }
      if (res.ok) return;
      const problem = await readError(res);
      // This key went with another email in the last 24 hours: this alert, with reply addresses made
      // for an earlier attempt. It was sent then.
      if (problem.name === "invalid_idempotent_request") return;
      const busy =
        problem.name === "concurrent_idempotent_requests" ||
        (res.status === 429 && problem.name !== "daily_quota_exceeded" && problem.name !== "monthly_quota_exceeded") ||
        res.status >= 500;
      if (busy && attempt === 1) {
        const after = res.headers.get("retry-after");
        await wait(after === null ? 1 : Number(after));
        continue;
      }
      throw new Error(`Resend didn't send the alert: ${problem.message}${problem.name ? ` (${problem.name})` : ""}.`);
    }
  };
}

async function readError(res: Response): Promise<{ name: string | null; message: string }> {
  let body: { name?: unknown; message?: unknown } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    // Not JSON: the status says enough.
  }
  const message = typeof body.message === "string" && body.message.trim() ? body.message.trim().replace(/\.$/, "") : `HTTP ${res.status}`;
  return { name: typeof body.name === "string" ? body.name : null, message };
}

/** Resend takes keys of up to 256 characters: a longer one is sent as its SHA-256. */
async function idempotencyKey(key: string) {
  if (key.length <= 256) return key;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Waits `seconds` (Resend's Retry-After), 1 when it's missing, 5 at most. */
const wait = (seconds: number) =>
  new Promise((resolve) => setTimeout(resolve, Math.min(Number.isFinite(seconds) && seconds >= 0 ? seconds : 1, 5) * 1000));
