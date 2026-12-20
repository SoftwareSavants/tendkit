# Working on Tendkit

Tendkit is an open-source (MIT) customer support kit distributed as a **shadcn registry**: a shared inbox, tickets, a customer portal and channel adapters that people copy into their own apps with the shadcn CLI. There's no hosted service and no npm package. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [PRODUCT.md](PRODUCT.md) (design context) too.

- **Repo:** https://github.com/SoftwareSavants/tendkit (public)
- **Site:** https://tendkit.softwaresavants.dev (landing page, docs, live demo, and the registry at `/r`)
- **In production at:** Moosyl (Postgres) and Moorsyl (Cloudflare D1). Each keeps its own copy; see "Shipping a change to the apps" below.

## Layout

| Path | What |
|---|---|
| `registry/support/` | The engine: `service.ts` (`createSupport`), `store.ts`, `channel.ts`, `types.ts`, `text.ts` (reply trimming, signatures, automated-mail detection), `address.ts` |
| Reply from the alert email | Agents answer a customer from the alert itself. `service.ts`: alerts (`ticket.created`, `ticket.customer_replied`) carry `suggestion` and `replyAddresses(agentId)`, which mints one token per purpose (reply, draft, answer) in `support_agent_tokens` (`0010_reply_by_email.sql`, core); `ingestMessage` intercepts mail to `support+a-<token>@` before the team's loop-in (`ingestAgentEmail`: automated mail and unknown tokens are dropped without a word; a wrong sender, failed authentication or a token over 30 days sends nothing, keeps nothing and tells the token's agent with `reply.not_sent` (`wrong_sender`, `unverified`, `expired`, with `from`), never the sender; tokens are kept 90 days for that), sends through `reply()`, and holds what could cross another reply (the customer writing again, another agent or Autopilot replying; not the agent's own earlier reply, and `sentAlready` drops a redelivered email that went out already; an Edit and send for a suggestion that went out is held too, `draft_sent`) as the agent's note with `reply.not_sent`. Emailed answers are kept on the token row (`keepAgentAnswer`), run in the background (`answerAttempt`, one at a time via `claimAgentAnswer`) through `ai.answerByEmail` (a fast-model call maps them to the questions; on a retry it doesn't keep or draft twice) and come back as `ticket.redrafted`; `runScheduled` retries what's left after two minutes and gives up after three attempts with `reply.not_sent` "failed". `address.ts` has the token and `mailto:` helpers (`draftMailto`, `answerMailto`), `text.ts` `isSendCommand` and the strict `visibleReply`. With `defer` and drafting on arrival, `ai.ts` keeps the alert on the insight row (`0011_alerts.sql`, AI stores) until the draft is ready (`releaseAlert`, claimed once), sends it without one when a newer message arrives or drafting fails for good, and `runScheduled` sends any alert kept over five minutes. Tests: `tests/email-replies.test.ts`. |
| Scheduled replies | Send later. `service.ts`: `scheduleReply`, `editScheduledReply`, `sendScheduledReply`, `cancelScheduledReply`, and `sendDueReplies` in `runScheduled`. They live in their own table, `support_scheduled_replies` (`0012_scheduled_replies.sql`, core), never as a message, so no message query (portal, recipients, stats, search, AI) sees an unsent reply; the row is deleted once sent, held or cancelled, and one per agent per ticket is unique. A run claims each due row (`claimScheduledReply`, one conditional update) before sending through `reply()`; a claim left over 10 minutes is recovered (deleted when the author has written since, else sent). At its time a reply the customer or another agent has overtaken since `updatedAt` (scheduled or last edited), or that `reply()` refuses, is kept as the author's note with `reply.not_sent` (`via: "scheduled"`); Send now skips those checks. By email: `handleAgentEmail` reads a first line like "send tomorrow at 9" with `schedule.ts` (`parseSendLater`, en/fr/ar, in the agent's `timeZone`, else `createSupport`'s, else UTC; anything it can't read for sure is held as `unclear` with `command`) and answers with `reply.scheduled`. Screens: `support-ui/send-later.tsx`. Tests: `tests/schedule.test.ts` (the parser), `tests/scheduled-replies.test.ts`. |
| Follow-ups | Messages to a customer who went quiet, without AI. `follow-ups.ts` (core, model-free) holds the settings shape and its check, the templates (`followUpTemplate` picks a locale, `fillFollowUp` fills {name}, {agent}, {ticket}), the night rule (`inDaytime`, 20:00 to 9:00 in `createSupport`'s `timeZone`) and `planFollowUp`, which says what a ticket's next step is and when. Settings live in `support_settings` (one row, `id = 'default'`, the `follow_ups` JSON column), each ticket's progress in `support_follow_ups` (`0013_follow_ups.sql`, core): `baseAt` is the team message the sequence counts from, `step` how many went, `nextAt` a cached due time (cleared when settings change), `off`/`dueAt` an agent's choice, `stopped` why a step couldn't go. A ticket continues its sequence while its `lastOutboundAt` is not after `lastSentAt ?? baseAt`; a newer team message starts a fresh one. `sendDueFollowUps` in `runScheduled` reads `listFollowUpCandidates`, claims each step (`claimFollowUp`, one conditional update keyed on `baseAt` and `step`; a claim left over 10 minutes is recovered from whether the message exists), re-reads the ticket, then solves or sends through `sendUnattended`. A pending scheduled reply holds it. Service: `getFollowUpSettings`, `updateFollowUpSettings`, `setFollowUp`; events `follow_up_sent`, `follow_up_skipped`, `follow_ups_changed`; notification `ticket.solved_by_follow_ups` (not emailed by alerts). Screens: `support-ui/follow-ups.tsx`, starter `app/inbox/follow-ups`. Not built: Copilot-drafted follow-ups, business hours (#17). Tests: `tests/follow-ups.test.ts`. |
| `registry/support/insights.ts`, `postgres/stats.ts`, `d1/stats.ts` | Insights: `insights.ts` holds the model-free and database-free parts (the shapes, the percentile both stores share, the daily series and backlog, the spike detector `usualVolume` and `isSpike`) and says how each number is defined. `stats.ts` holds the aggregate queries behind `support.stats()`, the same file in each dialect apart from four helpers at the top. Nothing is tracked or rolled up: every number is computed from tickets, messages and events through the indexes in `0005_insights.sql` (core, shipped with the store items), and percentiles are ranked in SQL so a distribution comes back as four rows. With AI, `ai.ts` adds `ai.insights()`, `detectSpikes` (run last in `runScheduled`), `listSpikes` and `acknowledgeSpike`; their queries are in the AI stores and their table and index in `0006_insights_ai.sql`. The screen is `support-ui/support-insights.tsx` (hand-rolled SVG charts, `SpikeAlerts` also mounted in the inbox). |
| `registry/support/postgres/`, `registry/support/d1/` | Drizzle schema, migration and store for each database. D1 has no transactions: its store deletes what it created if a later write fails. |
| `registry/support/channels/` | One file per adapter: resend, microsoft365, gmail, smtp (+ `mime.ts`), twilio, whatsapp, telegram, api, plus `crypto.ts` |
| `registry/support/ai.ts`, `ai-store.ts`, `knowledge.ts`, `memory.ts`, `actions.ts`, `autopilot.ts` | Optional AI ("Copilot"): `supportAi()` plugs into `createSupport({ ai })`. Triage, suggested replies (a draft asks the agent what its sources don't hold instead of promising a follow-up: `questions` on the suggestion, answered through `answerQuestions`, which drafts again and keeps the remembered answers as approved answers), refine, knowledge sync, memory (approved answers, lessons from edited drafts, guidance suggestions, gaps, articles) and actions (`supportAi({ actions })`: lookups run while drafting as AI SDK tools; changes are only ever proposed by the model and run through `ai.runAction` with an agent's id, for the ticket's own customer; `actions.ts` holds the model-free parts: the form built from a schema, the timeout, run states). `ai.ts` is the only file that imports the `ai` package; `service.ts` never does. `memory.ts` holds the model-free parts, including `safeLesson`, the check that keeps one customer's details out of another's draft. Autopilot (`supportAi({ autopilot })`) sends replies on topics the team switched on: `autopilot.ts` holds the model-free parts (`editWeight`, `trackRecord`, `isEligible`, `autopilotBlock`, the guard a reply passes), `ai.ts` plans and sends (`planAutopilot`, `deliver`, `runAutopilot`), and `service.ts` exposes the one unattended send path to it (`sendUnattended`). A topic is only ever switched on by `setAutopilotTopic` with an agent's id, and only when eligible; any failure leaves the draft to a person. Stores and migrations are `postgres/ai-*` and `d1/ai-*` (`0001_ai.sql`, `0002_memory.sql`, `0003_actions.sql`, `0004_autopilot.sql`, `0007_proactive.sql`, `0008_outreach_record.sql`, `0009_questions.sql`; migrations are generated with `drizzle-kit generate` and `--config drizzle.d1.config.ts`, and 0004 ends with two hand-written backfill statements). Model calls never run inside a store transaction. |
| `registry/support/proactive.ts` | Proactive and self-serve, the model-free and database-free parts, shipped with the core item: what a signal is and when one is left unsent (`signalDecision`, `PROACTIVE_DEFAULTS`), `validKind`, `personalise` for a broadcast's {name} and {company}, and the checks a portal answer passes (`looksLikeInjection`, `revealsInternal`, `handoffNote`, `SELF_SERVE_DEFAULTS`). `service.ts` holds writing first (`startTicket`, `openConversation`, `listChannels`, `listContacts`, `signal`, `portal.ask`, `rateAnswer`, `escalate`) and `channel.ts` the capability behind it (`canStartConversation`, `startBlockedReason`). `ai.ts` does the rest: `signal` and `recipientFor`, `draftOpening`, the Outreach queue (`listOutreach`, `sendOutreach`, `dismissOutreach`, `holdOutreach`), kinds that send on their own (`planOutreach`, `deliverOutreach`, `runProactive`, `getOutreachKinds`, `setOutreachKind`, `flagOutreach`; a kind's record is read through `outreachOutcome` in `autopilot.ts`, hears of an unhappy answer through `noteFollowUp`, and Autopilot's kill switch stops it), incident broadcast (`previewBroadcast`, `draftBroadcast`, `sendBroadcast`, one message per spike and customer by a unique index) and the Ask box (`ask`, answering only for the customer the service passed). Tables and the `self_serve` setting are in `0007_proactive.sql`, and a kind's record after sending (follow-up, flags, pause reason) in `0008_outreach_record.sql` (AI stores). |
| `registry/support-ui/` | The screens: inbox, ticket, composer, link-customer dialog, portal (`support-requests.tsx`), the AI parts (`ai.tsx`, with `DraftQuestions` above the reply box when the client has `answerQuestions`, `support-ai-settings.tsx`, `memory.tsx` with the approved-answer and article dialogs and the reply box's "/" picker, `actions.tsx` with the proposed-action cards and the run dialog, `autopilot.tsx` with the readiness view, the held reply, the "Sent by Autopilot" mark and `OutreachMark`, the same flag on a message outreach sent on its own, and `voice.tsx`, the reply box's voice mode; all shown only when the client has `ai`, and each memory part only when the client has its method), the proactive parts (`new-ticket-dialog.tsx` with `NewTicketDialog` and `NewTicketButton`, shown when the client has `startTicket`; `outreach.tsx` with `OutreachQueue`, the inbox's Outreach tab, `OutreachKinds` inside AI settings and `BroadcastDialog` behind a spike's "Message customers"; `support-ask.tsx` with `SupportAsk`, the portal's Ask box, shown when the portal client has `ask` and `list()` says so), `provider.tsx`, `client.ts` (the `SupportClient` contract), `messages/en.json` |
| `registry/support/handler.ts` | `createSupportHandler`: one fetch handler (`Request` → `Response`) for every agent, AI and portal method, webhooks, cron and disk downloads. Who is calling comes only from the app's `agent()` and `customer()`; every input is rebuilt field by field; agent and portal calls need POST and `x-tendkit: 1`. Tests: `tests/handler.test.ts`. |
| `registry/support-ui/fetch-client.ts` | `createSupportClient`, `createSupportPortalClient` and `getSupportSession`: the screens' clients over the handler, shipped with `support-ui`. |
| `registry/support/alerts/` | `emailAlerts` (`index.ts`: who gets what, one email per agent in their language), `templates.ts` (HTML and text), `messages.ts` (en, fr, ar) and `resendSender` (`resend.ts`). Tests: `tests/alerts.test.ts`. |
| `registry/support/storage/` | `diskStorage` (Node, signed links served by the handler's `/files`), `s3Storage` (SigV4 over fetch: S3, R2, MinIO) and `supabaseStorage`. Tests: `tests/storage.test.ts`. |
| `registry/starter/` | The `starter` item: `lib/support/index.ts` (the setup the developer edits, read from env vars, built on the first request so `next build` needs none), `auth.ts` and `directory.ts` (development identities, only under `NODE_ENV=development`; replaced by the recipes in `/docs/directory`), `db.ts`, `outbox.ts` (email to the log until `RESEND_API_KEY`), `migrate.mjs`, the route, `app/inbox` and `app/support` behind `components/support/inbox-shell.tsx` and `portal-shell.tsx`. Its files import each other by `@/`, as app code does; `tsconfig.json` maps those paths for `pnpm typecheck`. Tests: `tests/starter.test.ts`, and the install job. |
| `tests/install/` | The install job's tools: `serve-registry.mjs` (serves `public/r` with production URLs rewritten), `smoke.mjs` (the round trip over HTTP), `click-through.mjs` (Playwright), and `app/` (the sign-in the job swaps in, as a developer would). |
| `registry.json` → `public/r/` | Registry items, built by `pnpm registry:build`. **Commit `public/r`**; CI fails if it's stale. |
| `tests/` | Vitest. The service, AI, memory, actions, autopilot, insights, proactive, email reply, scheduled reply, handler and alerts suites run on PGlite and again on SQLite/D1 (`TENDKIT_STORE=d1`); `ai-helpers.ts` has the scripted model they share. AI tests use the AI SDK's mock model (`ai/test`). Adapters are tested against recorded payloads. |
| `app/(site)/`, `site/` | The website (Next.js static export). `site/docs/nav.ts` drives the docs sidebar, prev/next and ⌘K search; adapter docs pages are generated from `site/docs/channels-data.tsx`. |
| `site/demo-client.ts` | The demo's in-browser backend (agent and portal clients sharing one state). `app/demo-frame/` is the app inside the demo's iframe. |
| `site/wall.tsx` | The home page's wall of working cards. |
| `site/theme*.ts(x)` | Theme presets (color, radius, font, mode) applied to `<html>`; `globals.css` derives every token from `--hue`. |

## Commands

```bash
pnpm install
pnpm typecheck        # strict check (tsconfig.check.json) + server build without DOM (tsconfig.server.json)
pnpm test             # Postgres (PGlite) then D1 (node:sqlite)
pnpm registry:build   # rebuild public/r after any change under registry/ or to registry.json
pnpm build            # the site (static export to out/)
pnpm run deploy:site  # build + wrangler deploy to tendkit.softwaresavants.dev
```

`pnpm deploy` is a pnpm built-in that silently does something else: always use `pnpm run deploy:site`. The site deploys to the Software Savants Cloudflare account (see `wrangler.jsonc`); wrangler is already logged in on the maintainer's machine.

Before calling any change done: `pnpm typecheck`, `pnpm test`, `pnpm registry:build` (commit `public/r`), `pnpm build`. If you changed the site, look at it in light and dark, at 375px, and in a real browser.

## Rules that matter

- **The registry is copied into people's apps.** Keep `registry/` dependency-light, readable and runtime-agnostic: adapters use only `fetch` and WebCrypto (Workers, Node, Bun, Deno). Verify every webhook signature.
- **The screens must work with Radix and Base UI shadcn projects** (shadcn's default is now Base UI, `base-nova`). Use only APIs both share:
  - menu items use `onClick`, never `onSelect`;
  - `SelectValue` gets its label as children;
  - menus that should close on choice are controlled (`open` and `onOpenChange`);
  - no `asChild` inside `registry/support-ui`.
  Run the end-to-end install test (below) after changing the screens.
- **Registry dependencies are full URLs** (`https://tendkit.softwaresavants.dev/r/<item>.json`), so installs work without a `components.json` registry entry.
- **Targets are project-relative** (`lib/support/…`, `components/support/…`, `app/…`), never `~/…`: the CLI puts them under `src/` when the project has one, as create-next-app does by default. Only `.data/.gitignore` is `~/`, since the disk storage folder is relative to the project root.
- **Untrusted input stays untrusted.** Messages with `source: "api"` (the signed API channel, contact forms) or that fail DMARC (or both SPF and DKIM) never link to an account and never get an acknowledgement. Account holders are never blocked by a spam mark.
- **Worldwide examples only.** Site copy, demo data, docs snippets, test fixtures and comments use invented international names: Emma Clarke at Northwind Coffee, Acme, Priya Patel, Daniel Kim, `.test` domains, +1 415 555 01xx numbers, USD. No local or real names.
- **Claims must match the code.** Every option, default and behaviour on the site and in the docs is checked against `registry/`. When behaviour changes, update `site/docs/*`, `site/docs/channels-data.tsx`, `public/llms.txt` and the README.
- **Copy style:** plain, exact, no hype. No em dashes. Every UI element earns its place.
- **Design:** native to shadcn/ui (neutral by default, components as the hero). See PRODUCT.md.

## Testing an install end to end

The `Install` workflow (`.github/workflows/install.yml`) does it on every push and pull request, for Base UI and Radix: it creates a Next.js app, adds the starter from this commit's `public/r` (served by `tests/install/serve-registry.mjs`, which rewrites the production URLs), type-checks and builds, migrates a Postgres service container twice, checks that a production build with the development sign-in lets nobody in, swaps in `tests/install/app/lib/support/{auth,directory}.ts` as a developer would, then runs `tests/install/smoke.mjs` (portal request, inbox, reply with a file, download, a tampered link, cron with and without the secret) and `tests/install/click-through.mjs` in Chromium (the assignee filter label, "…" → Change customer, the status and assignee menus, an attachment and a reply, Send later with Edit, Send now and Cancel, the Follow-ups settings page). Run it after changing the screens, the handler or the starter.

To run it by hand, with Postgres on `localhost:5432`:

```bash
node tests/install/serve-registry.mjs 4100 &
npx create-next-app@latest acme --yes && cd acme
npx shadcn@latest init -d                       # Base UI;  Radix: npx shadcn@latest init -b radix -p nova -y --no-monorepo
npx shadcn@latest add http://localhost:4100/r/starter.json
# .env.local: SUPPORT_FILES_SECRET and CRON_SECRET (openssl rand -hex 32)
node src/lib/support/migrate.mjs && npm run dev
CRON_SECRET=… node <tendkit>/tests/install/smoke.mjs http://localhost:3000
npm i --no-save playwright && npx playwright install chromium && cp <tendkit>/tests/install/click-through.mjs . && node click-through.mjs
```

Under `next dev` the starter's development identities sign in both sides, so no cookies are needed.

## Shipping a change to the apps

Each app has its own copy, adapted to its stack. Change Tendkit first, test, rebuild the registry, then copy the changed files:

- **Moosyl:** the repo at `~/Desktop/SoftwareSavants/Products/Moosyl/moosyl` (worktrees under `.verun/worktrees/`). Its copies are in `packages/api/src/support/` (core, Postgres store, Resend channel) and `apps/web/components/support/` (Radix). Its wiring lives in `moosyl.ts` and `router/support.ts`. Push straight to `main`.
- **Moorsyl:** the repo at `~/Desktop/SoftwareSavants/Products/Moorsyl/moorsyl`. Its copies are in `packages/api/src/support/` (core, D1 store, Resend channel) and `apps/web/src/components/support/` (Base UI, with square corners and typed-route casts). Its wiring lives in `moorsyl.ts` and `routers/support.ts`. Changes go through a PR to `main`.

Diff a copied file against `registry/` before overwriting it: the apps' UI copies carry small local adaptations.

## Status and open threads

- **shadcn registry directory:** PR shadcn-ui/ui#12646 adds `@tendkit` (from the fork `iabdousd/ui`). Once merged, `npx shadcn add @tendkit/support` works without any configuration.
- **Good first issues #1 to #7:** adapters for Postmark, SES, SendGrid, Mailgun, Slack and Discord, and translations.
- **Not done yet:** buying tendkit.dev; a launch (Show HN and similar).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
