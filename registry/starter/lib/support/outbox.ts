/**
 * Email that is printed instead of sent. It stands in for Resend until RESEND_API_KEY is set, so
 * the inbox, the portal and alerts work before your email is. Customers see replies in the
 * portal; nothing reaches a mailbox, and nothing arrives by email.
 */

import type { AlertEmail } from "@/lib/support/alerts";
import type { Channel } from "@/lib/support/channel";
import type { Address } from "@/lib/support/types";

/** An email channel whose messages go to the server log. */
export function outboxChannel(options: { id: string; address: string }): Channel {
  return {
    id: options.id,
    kind: "email",
    identityKind: "email",
    address: options.address,
    capabilities: {
      subject: true,
      attachments: { maxBytes: 25 * 1024 * 1024, maxCount: 20 },
      maxTextLength: null,
      conversation: "thread",
      replyWindowHours: null,
      deliveryReceipts: false,
      canStartConversation: true,
    },
    async send(message) {
      const files = message.attachments?.length ? `\n(${message.attachments.map((a) => a.filename).join(", ")})` : "";
      console.info(`[support] Not sent, no RESEND_API_KEY. Email to ${addresses(message.to)}: ${message.subject ?? ""}\n${message.text}${files}`);
      return { providerMessageId: `outbox-${message.id}`, status: "sent" };
    },
  };
}

/** Alert emails to the server log. */
export function outboxSender(): (email: AlertEmail) => Promise<void> {
  return async (email) => {
    console.info(`[support] Not sent, no RESEND_API_KEY. Alert to ${email.to}: ${email.subject}`);
  };
}

function addresses(list: Address[]) {
  return list.map((a) => a.address).join(", ");
}
