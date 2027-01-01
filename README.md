# Tendkit

**[Live demo](https://tendkit.softwaresavants.dev/demo) · [Docs](https://tendkit.softwaresavants.dev/docs)**

Customer support you own. Tendkit is a shared inbox, tickets and a customer portal that you copy into your own app, shadcn-style. There's no hosted service and no package to keep upgrading. The code lives in your repo, reads your own database, and looks like the rest of your product because it uses your components.

- **Native.** The ticket screen shows your customer's account (their orders, payments, plan) from your own database, next to the conversation.
- **Every channel through one interface.** Email via Resend, Microsoft 365, Gmail or any SMTP/IMAP mailbox; SMS and WhatsApp via Twilio; WhatsApp Cloud API; Telegram; and a signed API for your own forms. Adapters use plain `fetch` and WebCrypto, so they run on Cloudflare Workers, Node, Bun and Deno.
- **Correct email.** Replies thread in the customer's mail client. Quoted history is trimmed, including Arabic and French. Out-of-office replies and bounces don't reopen tickets. Copies of the same email collapse into one, and a reply address token keeps threading working when headers are lost.
- **Built for real teams.** It covers assignment, internal notes, "waiting" timers against a response target, spam that blocks the sender, unknown senders you link once, read state per agent, and a portal where customers see their requests and send files. Agents can answer from the alert email itself: a reply goes to the customer, "send" sends the suggested reply, and a reply that would cross another is kept as a note instead. Replies can be scheduled, from the reply box or with a first line such as "send tomorrow at 9", and one that the customer or a teammate has overtaken by then is kept as a note, not sent. When a customer goes quiet, follow-ups go for your team: up to three, each a set number of days later, in the customer's language, then the ticket is solved if you choose. Any reply stops them, and an agent can move or turn off a ticket's. Saved replies with variables go in with "/", macros reply, tag, set fields, assign and change the status in one click (reply text waits for the agent to send it), and tags and custom fields on tickets and customers filter the inbox and break down Insights. Set business hours and SLA targets for first reply, next reply and resolution, by urgency, channel or customer tier: the clocks count open hours, pause while you wait on the customer, warn before a miss and can reassign after one.
- **AI when you want it.** Optional, with any [AI SDK](https://ai-sdk.dev) model: every message gets a topic, an urgency and a one-line summary, and the ticket opens with a reply written from your docs for an agent to review. Agents can also speak: rough notes become a finished reply, and "shorter, and mention the call" changes one. It remembers what your team teaches it: answers you approve become its first source and one-keystroke replies, the edits agents make shape later drafts, and the questions it couldn't answer are listed for you to close. And it can act: declare what your product can do for a customer (look up an invoice, resend an email, extend a trial), and it looks things up while drafting and proposes changes for an agent to approve. Nothing it learns changes your guidance, and no change is made in your product, on its own. Replies are sent by your agents, until your team decides otherwise: Autopilot shows each topic's track record (how many drafts agents sent as written, edited or threw away), and once a topic has earned it, someone on your team can let it answer alone, held for review or at once. Every such reply must be confident, fully sourced and for a known customer; any agent can flag one, which pauses the topic.
- **Roles and an audit log.** Each agent is an admin, an agent or a viewer, from your directory, and the service checks the role on every write, through your own API too. Viewers read every ticket and write notes; only admins change settings. Every write, settings change, export and refused sign-in goes in an append-only log with the request's address, kept 365 days by default, that admins filter and export as CSV.
- **Insights.** A dashboard next to the inbox: median and 90th-percentile time to first reply and to solve, missed response targets, volume and backlog per channel, load per agent, the customers who write most, and reopened tickets, each against the period before and linked to the tickets behind it. With AI it adds what customers write about and which topics are growing, what became of every draft, the open gaps in your docs, and spikes: when many different customers raise one topic within a couple of hours, the inbox says so and your team is notified.
- **Proactive and self-serve.** The best ticket is the one never written. Agents can write to a customer first: New ticket opens a conversation that waits on the customer and threads like any other. Your product reports what it notices with `support.signal()` (payouts failing, webhooks erroring, a document expiring), and each signal becomes a drafted message in the inbox's Outreach queue, to the right contact and in their language, for an agent to send, edit or dismiss. A customer is never told the same thing twice in a row, and a kind of message sends on its own only after its track record has earned it and someone switched it on. When a spike is an incident, one approval writes to every customer who reported it, each in their own ticket. In the portal, an Ask box answers from your docs, your approved answers and the customer's own account, with its sources, and hands the conversation to your team instead of guessing. It is off until your team switches it on.
- **Multilingual.** English, French and Arabic, right-to-left included.

## What you get

| Item | What it installs |
|---|---|
| `starter` | Everything below, set up: the service and its API route configured from environment variables, the agent inbox at `/inbox`, the customer portal at `/support`, alert emails, attachments on disk or S3, a migration command and a development sign-in to replace with your auth |
| `support` | The core: ticket model, threading, auto-reply detection, the service your API calls (`lib/support`) |
| `support-postgres` | Drizzle schema, migrations and the store for Postgres |
| `support-d1` | The same for SQLite and Cloudflare D1 (no transactions needed) |
| `support-ai`, `support-ai-postgres`, `support-ai-d1` | Optional AI: the engine (depends only on `ai`), its tables and store |
| `support-handler` | One API route for the screens, the portal, webhooks, cron and file downloads, behind your own sign-in |
| `support-ui` | Inbox, ticket, composer, insights and customer-portal screens, and the fetch clients that call the route (`components/support`) |
| `support-alerts` | Alert emails for your team in English, French and Arabic, sent with Resend or your provider |
| `email-templates`, `email-templates-ui`, `email-templates-postgres`, `email-templates-d1` | Optional, and works without the rest: a block editor with a live preview for the emails your team sends, and the renderer that turns a template into HTML and plain text |
| `storage-disk`, `storage-s3`, `storage-supabase` | Where attachments live: a folder on your server, S3 and compatible stores (R2, MinIO), Supabase Storage |
| `channel-resend`, `channel-microsoft365`, `channel-gmail`, `channel-smtp`, `channel-twilio`, `channel-whatsapp`, `channel-telegram`, `channel-api` | One adapter each |

## Install

Tendkit targets Next.js (App Router), Tailwind 4, shadcn/ui (Base UI or Radix), TanStack Query and Drizzle. Other stacks work by editing the copied code, which is yours. With Postgres running:

```bash
npx shadcn@latest add https://tendkit.softwaresavants.dev/r/starter.json
# In .env.local: DATABASE_URL, and SUPPORT_FILES_SECRET and CRON_SECRET from `openssl rand -hex 32`
node lib/support/migrate.mjs     # src/lib/support/migrate.mjs with a src folder
npm run dev
```

Open `/support` to write a request as a customer and `/inbox` to answer it as an agent. Under `next dev` you're signed in as both; anywhere else nobody is until you replace `lib/support/auth.ts` and `lib/support/directory.ts` with the [recipe for your auth](https://tendkit.softwaresavants.dev/docs/directory). Email is printed to the server log until you set up Resend.

[Installation](https://tendkit.softwaresavants.dev/docs/installation) covers connecting your auth, email, deploying (storage and cron), Copilot, drizzle-kit, moving the screens, and adding the items one by one, monorepos included.

Tendkit runs in production at [Moosyl](https://moosyl.com) (Postgres on Supabase, Next.js on Workers) and [Moorsyl](https://moorsyl.com) (Cloudflare D1, R2 and Hono). In both, customers are organizations, agents are the team's admins, and an oRPC router exposes the service.

## Upgrading

Copied code doesn't update itself. To take a fix:

1. Run `npx shadcn add @tendkit/<item> --diff` to see what changed upstream.
2. Apply what you want.

Keep your own changes out of the engine files (`service.ts`, `text.ts`, `channels/*`) where you can. Put them in your directory, notifier and UI wrappers instead, so diffs stay small.

## Develop

```bash
pnpm install
pnpm typecheck   # browser and server (no DOM) builds
pnpm test        # core on Postgres (PGlite) and SQLite/D1, adapters against recorded provider payloads
pnpm registry:build
```

## Contributing

Adapters, translations and email-trimming fixes are the easiest way in. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

MIT
