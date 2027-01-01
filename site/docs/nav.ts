/** Every docs page, in reading order. Drives the sidebar, previous/next links and search. */
export type DocLink = { title: string; href: string; description: string };
export type DocGroup = { title: string; pages: DocLink[] };

export const DOCS: DocGroup[] = [
  {
    title: "Getting started",
    pages: [
      { title: "Introduction", href: "/docs", description: "What Tendkit is, what you get, and how the pieces fit together." },
      { title: "Installation", href: "/docs/installation", description: "A working inbox, customer portal and alert emails in a Next.js app in 15 minutes, then auth, email and deploying." },
      { title: "The service", href: "/docs/service", description: "createSupport: storage, channels, notifications, automatic replies and every option." },
      { title: "Auth and directory", href: "/docs/directory", description: "Who is signed in, which customer a sender belongs to and who your agents are, for Better Auth, Supabase Auth, Clerk or Auth.js." },
      { title: "Roles and audit log", href: "/docs/roles", description: "Admins, agents and viewers, enforced on every write, and a record of who did what, from where." },
      { title: "Storage", href: "/docs/storage", description: "Where attachments live: S3 and compatible stores, Supabase Storage, a folder on disk, or your own." },
      { title: "API route", href: "/docs/api", description: "createSupportHandler: one route for the screens, the portal, webhooks and scheduled work, behind your own sign-in." },
      { title: "Webhooks and scheduling", href: "/docs/webhooks", description: "Receive provider webhooks and run the job that polls and renews channels." },
    ],
  },
  {
    title: "Screens",
    pages: [
      { title: "Inbox and tickets", href: "/docs/screens", description: "Mount SupportInbox and SupportTicket behind your own API and auth." },
      { title: "Saved replies, macros, tags and fields", href: "/docs/library", description: "Replies your team writes once, one-click macros, tags and custom fields on tickets and customers, filterable in the inbox and in Insights." },
      { title: "Insights", href: "/docs/insights", description: "A dashboard next to the inbox: response times, volume, backlog, topics, AI drafts and spikes." },
      { title: "Customer portal", href: "/docs/portal", description: "Let customers open and follow their requests inside your app." },
      { title: "Theming", href: "/docs/theming", description: "The screens use your shadcn/ui components and tokens. Change anything." },
    ],
  },
  {
    title: "AI",
    pages: [
      { title: "AI", href: "/docs/ai", description: "Optional: triage, suggested replies from your docs, a memory of what your team teaches it, and Autopilot for the topics that have earned it, with any AI SDK model." },
      { title: "Proactive and self-serve", href: "/docs/proactive", description: "Write to customers before they ask, tell everyone an incident affects on one approval, and let the portal answer from your docs and the customer's own account." },
    ],
  },
  {
    title: "Email",
    pages: [
      { title: "Email setup", href: "/docs/email", description: "Receiving domains, threading, trimming, replying from the alert, automatic mail and sender authentication." },
      { title: "Alert emails", href: "/docs/alerts", description: "Email your team about new tickets, replies, assignments, bounces and likely incidents, in each agent's language. Agents answer from their inbox." },
      { title: "Email templates", href: "/docs/email-templates", description: "An optional block editor with a live preview for the emails your team sends, saved in your own database. Works without the inbox." },
    ],
  },
  {
    title: "Channels",
    pages: [
      { title: "Overview", href: "/docs/channels", description: "Every adapter, how channels are identified, and how to choose." },
      { title: "Resend", href: "/docs/channels/resend", description: "Send with Resend and receive on a Resend receiving domain." },
      { title: "Microsoft 365", href: "/docs/channels/microsoft365", description: "A shared or user mailbox through Microsoft Graph, scoped to one mailbox." },
      { title: "Gmail", href: "/docs/channels/gmail", description: "Google Workspace or Gmail through the Gmail API, with optional Pub/Sub push." },
      { title: "SMTP and IMAP", href: "/docs/channels/smtp", description: "Any mailbox: you bring the SMTP transport and IMAP poller for your runtime." },
      { title: "Twilio", href: "/docs/channels/twilio", description: "SMS and WhatsApp through a Twilio number or Messaging Service." },
      { title: "WhatsApp Cloud API", href: "/docs/channels/whatsapp", description: "WhatsApp Business directly with Meta." },
      { title: "Telegram", href: "/docs/channels/telegram", description: "A Telegram bot your customers message." },
      { title: "Signed API", href: "/docs/channels/api", description: "Tickets from your own forms and backends, with signed requests." },
      { title: "Write an adapter", href: "/docs/channels/custom", description: "Implement the Channel interface for any provider." },
    ],
  },
  {
    title: "Project",
    pages: [{ title: "Upgrading", href: "/docs/upgrading", description: "Take upstream fixes into code you've copied and changed." }],
  },
];

export const ALL_PAGES = DOCS.flatMap((g) => g.pages);
