/**
 * Your support setup: the service and its API route. This is the file you edit.
 *
 * It reads its settings from the environment (.env.local in development):
 *
 *   DATABASE_URL            Postgres. Create the tables with `node lib/support/migrate.mjs`.
 *   SUPPORT_FILES_SECRET    Signs attachment links: `openssl rand -hex 32`.
 *   CRON_SECRET             What your scheduler sends to /api/support/cron.
 *   APP_URL                 Where your app runs, for the links in alert emails. Default http://localhost:3000.
 *
 * Email (until RESEND_API_KEY is set, email is printed to the server log instead of sent):
 *
 *   RESEND_API_KEY, RESEND_WEBHOOK_SECRET, SUPPORT_EMAIL_ADDRESS, SUPPORT_REPLY_ADDRESS, SUPPORT_ALERTS_FROM
 *
 * Attachments go to .data/support on this server's disk, or to S3 (or R2, MinIO…) once
 * SUPPORT_S3_BUCKET is set, with SUPPORT_S3_REGION, SUPPORT_S3_ACCESS_KEY_ID,
 * SUPPORT_S3_SECRET_ACCESS_KEY and, outside AWS, SUPPORT_S3_ENDPOINT.
 *
 * Copilot (AI) is off until SUPPORT_AI_MODEL (an AI Gateway model id) and AI_GATEWAY_API_KEY are
 * set. To use a provider package instead, pass its model below.
 *
 * Nothing here runs until the first request, so `next build` works without these settings.
 */

import { after } from "next/server";
import { supportAi } from "@/lib/support/ai";
import { emailAlerts } from "@/lib/support/alerts";
import { resendSender } from "@/lib/support/alerts/resend";
import { agent, customer } from "@/lib/support/auth";
import { resendChannel } from "@/lib/support/channels/resend";
import { db } from "@/lib/support/db";
import { directory } from "@/lib/support/directory";
import { createSupportHandler, type SupportFiles } from "@/lib/support/handler";
import { outboxChannel, outboxSender } from "@/lib/support/outbox";
import { createPostgresAiStore } from "@/lib/support/postgres/ai-store";
import { createPostgresStore } from "@/lib/support/postgres/store";
import { createSupport, type AttachmentStorage } from "@/lib/support/service";
import { diskStorage } from "@/lib/support/storage/disk";
import { s3Storage } from "@/lib/support/storage/s3";

/** Your team's name: replies and alerts are sent as "<name> Support". */
const TEAM_NAME = "Northwind Coffee";

const APP_URL = (env("APP_URL") ?? "http://localhost:3000").replace(/\/+$/, "");

/** Where attachments go, and for files on disk, how the route serves their links. */
function createStorage(): { storage: AttachmentStorage; files?: SupportFiles } {
  const bucket = env("SUPPORT_S3_BUCKET");
  if (bucket) {
    const storage = s3Storage({
      bucket,
      region: env("SUPPORT_S3_REGION") ?? "auto",
      accessKeyId: required("SUPPORT_S3_ACCESS_KEY_ID"),
      secretAccessKey: required("SUPPORT_S3_SECRET_ACCESS_KEY"),
      endpoint: env("SUPPORT_S3_ENDPOINT"),
      prefix: "support",
    });
    return { storage };
  }
  // Disk lasts on one server, not on serverless hosts: use S3 there.
  const disk = diskStorage({ directory: ".data/support", secret: required("SUPPORT_FILES_SECRET", "openssl rand -hex 32") });
  return { storage: disk, files: disk };
}

function createService() {
  const { storage, files } = createStorage();
  const resendKey = env("RESEND_API_KEY");
  const alertsFrom = env("SUPPORT_ALERTS_FROM");
  const aiModel = env("SUPPORT_AI_MODEL");

  const service = createSupport({
    store: createPostgresStore(db()),
    storage,
    directory,
    channels: [
      resendKey
        ? resendChannel({
            id: "email",
            apiKey: resendKey,
            webhookSecret: required("RESEND_WEBHOOK_SECRET"),
            address: required("SUPPORT_EMAIL_ADDRESS"),
            replyAddress: required("SUPPORT_REPLY_ADDRESS"),
          })
        : outboxChannel({ id: "email", address: env("SUPPORT_EMAIL_ADDRESS") ?? "support@northwind.test" }),
    ],
    // Requests opened in the portal are answered by email on this channel.
    portalChannelId: "email",
    fromName: `${TEAM_NAME} Support`,
    notify: emailAlerts({
      directory,
      send: resendKey && alertsFrom ? resendSender({ apiKey: resendKey, from: `${TEAM_NAME} Support <${alertsFrom}>` }) : outboxSender(),
      // Where app/inbox is mounted, for the links in alerts.
      inboxUrl: `${APP_URL}/inbox`,
      teamName: TEAM_NAME,
    }),
    // An alert that lands in a mailbox copied to the inbox never becomes a ticket.
    ignoreFrom: alertsFrom ? [alertsFrom] : [],
    acknowledgement: () => ({ text: "Thanks for writing. We've received your message and will reply to this email." }),
    ai:
      aiModel && env("AI_GATEWAY_API_KEY")
        ? supportAi({
            model: aiModel,
            fastModel: env("SUPPORT_AI_FAST_MODEL") ?? aiModel,
            store: createPostgresAiStore(db()),
            // What drafts answer from, such as docsFromUrl("https://acme.test/llms-full.txt") from "@/lib/support/knowledge".
            knowledge: [],
            defer: (work) => after(() => work),
          })
        : undefined,
  });
  return { service, files };
}

let created: ReturnType<typeof createService> | undefined;
const setup = () => (created ??= createService());

/** The support service, for your own server code: `support().signal(…)`, `support().portal.create(…)`. */
export const support = () => setup().service;

/** Serves /api/support: the inbox, the portal, webhooks, cron and file downloads. */
export const handler = createSupportHandler({
  support,
  agent,
  customer,
  cronSecret: env("CRON_SECRET"),
  files: { open: async (url) => (await setup().files?.open(url)) ?? null },
});

function env(name: string) {
  return process.env[name]?.trim() || undefined;
}

function required(name: string, hint?: string) {
  const value = env(name);
  if (!value) throw new Error(`Set ${name} in your environment (.env.local in development)${hint ? `: ${hint}` : ""}.`);
  return value;
}
