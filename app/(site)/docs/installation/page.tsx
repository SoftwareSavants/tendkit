import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { REGISTRY_URL } from "@/site/config";
import { Callout, DocsShell, H2, H3, Props, Step, Steps } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Installation",
  description: "A working support inbox, customer portal and alert emails in a Next.js app in 15 minutes, with the shadcn CLI and Postgres.",
  alternates: { canonical: "/docs/installation" },
};

const R = REGISTRY_URL;

const CREATE = `npx create-next-app@latest acme --yes
cd acme
npx shadcn@latest init -d`;

const POSTGRES = `docker run -d --name acme-db -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:17`;

const ENV = `DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres
SUPPORT_FILES_SECRET=   # openssl rand -hex 32
CRON_SECRET=            # openssl rand -hex 32`;

const CRON_CURL = `curl -H "Authorization: Bearer <your CRON_SECRET>" http://localhost:3000/api/support/cron`;

const VERCEL = `{
  "crons": [{ "path": "/api/support/cron", "schedule": "*/5 * * * *" }]
}`;

const GITHUB_CRON = `name: Support cron

on:
  schedule:
    - cron: "*/5 * * * *"
  workflow_dispatch:

jobs:
  cron:
    # Set the repository variable SUPPORT_CRON_URL and the secret CRON_SECRET first.
    if: vars.SUPPORT_CRON_URL != ''
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - run: curl -fsS --max-time 240 -H "Authorization: Bearer $CRON_SECRET" "$SUPPORT_CRON_URL"
        env:
          SUPPORT_CRON_URL: \${{ vars.SUPPORT_CRON_URL }}
          CRON_SECRET: \${{ secrets.CRON_SECRET }}`;

const RESEND_ENV = `RESEND_API_KEY=re_…
RESEND_WEBHOOK_SECRET=whsec_…
SUPPORT_EMAIL_ADDRESS=support@acme.test
SUPPORT_REPLY_ADDRESS=support@in.acme.test
SUPPORT_ALERTS_FROM=alerts@acme.test`;

const S3_ENV = `SUPPORT_S3_BUCKET=acme-support
SUPPORT_S3_REGION=auto
SUPPORT_S3_ACCESS_KEY_ID=…
SUPPORT_S3_SECRET_ACCESS_KEY=…
SUPPORT_S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com   # leave out on AWS`;

const DRIZZLE = `import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: ["./db/schema.ts", "./lib/support/postgres/schema.ts", "./lib/support/postgres/ai-schema.ts"],
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL! },
});`;

const A_LA_CARTE = `npx shadcn@latest add @tendkit/support @tendkit/support-postgres @tendkit/support-handler @tendkit/support-ui @tendkit/channel-resend`;

const MONOREPO = `npx shadcn@latest add @tendkit/support @tendkit/support-d1 @tendkit/support-handler @tendkit/channel-resend --cwd packages/api
npx shadcn@latest add @tendkit/support-ui --cwd apps/web`;

const FILES: [string, string][] = [
  ["lib/support/index.ts", "The setup you edit: the service (store, storage, channels, alerts, directory, AI) and the API route's options, read from environment variables."],
  ["lib/support/auth.ts", "Who is signed in. Development identities until you connect your auth."],
  ["lib/support/directory.ts", "Which customer an email belongs to, and who your agents are. Development people until you connect your auth."],
  ["lib/support/db.ts", "A Drizzle client over DATABASE_URL. Return your own if you have one."],
  ["lib/support/outbox.ts", "Prints email to the server log until RESEND_API_KEY is set."],
  ["lib/support/migrate.mjs", "Creates and updates the support tables."],
  ["app/api/support/[...tendkit]/route.ts", "The API route: the screens, the portal, webhooks, cron and downloads."],
  ["app/inbox/", "The agent screens: the inbox, a ticket, Insights and AI settings."],
  ["app/support/", "The customer portal: a customer's requests and one request."],
  ["components/support/", "The screens, the fetch clients, and the two shells that set up TanStack Query and the providers."],
  ["lib/support/*", "The engine, the Postgres store, the AI engine, the API route, alerts, the Resend channel and the storage adapters."],
  [".data/.gitignore", "Keeps attachments stored on disk out of git."],
];

export default function Installation() {
  return (
    <DocsShell
      href="/docs/installation"
      toc={[
        { id: "install", title: "Install" },
        { id: "connect-your-auth", title: "Connect your auth" },
        { id: "email", title: "Email" },
        { id: "deploy", title: "Deploy" },
        { id: "copilot", title: "Copilot" },
        { id: "what-lands-where", title: "What lands where" },
        { id: "drizzle-kit", title: "Tables with drizzle-kit" },
        { id: "moving-the-screens", title: "Moving the screens" },
        { id: "a-la-carte", title: "À la carte" },
        { id: "monorepos", title: "Monorepos" },
      ]}
    >
      <p>
        The starter gives a Next.js App Router app a working support inbox, customer portal and alert emails: one
        command, two secrets and a database. You need Node 20.12 or later, and a Postgres database or Docker to run
        one.
      </p>

      <H2 id="install">Install</H2>
      <Steps>
        <Step title="Create an app">
          <p className="text-muted-foreground">
            Skip this with an existing app that has shadcn/ui and Tailwind 4. Base UI (the default) and Radix projects
            both work.
          </p>
          <Code title="Terminal" lang="bash" code={CREATE} className="mt-3" />
        </Step>
        <Step title="Start Postgres">
          <p className="text-muted-foreground">Skip this with a database of your own, local or hosted.</p>
          <Code title="Terminal" lang="bash" code={POSTGRES} className="mt-3" />
        </Step>
        <Step title="Add the starter">
          <Code title="Terminal" lang="bash" code={`npx shadcn@latest add ${R}/starter.json`} className="mt-1" />
          <p className="mt-3 text-muted-foreground">
            It adds the engine, the screens and the API route (see <a href="#what-lands-where">What lands where</a>),
            installs <code>drizzle-orm</code>, <code>postgres</code>, TanStack Query and the <code>ai</code> package,
            and adds the settings to <code>.env.local</code> with empty values.
          </p>
        </Step>
        <Step title="Fill in .env.local">
          <p className="text-muted-foreground">
            Set the two secrets to the output of <code>openssl rand -hex 32</code>, one each. Point{" "}
            <code>DATABASE_URL</code> at your database if it isn&apos;t the one from step 2. Leave the rest empty for now.
          </p>
          <Code title=".env.local" lang="bash" code={ENV} className="mt-3" />
        </Step>
        <Step title="Create the tables">
          <Code title="Terminal" lang="bash" code="node src/lib/support/migrate.mjs" className="mt-1" />
          <p className="mt-3 text-muted-foreground">
            Without a <code>src</code> folder, it&apos;s <code>node lib/support/migrate.mjs</code>.
            It runs the SQL files in <code>lib/support/postgres</code> in order and records each in{" "}
            <code>support_migrations</code>. Run it again after an update adds a file: it applies only the new ones.
            Using drizzle-kit for your own tables? See <a href="#drizzle-kit">Tables with drizzle-kit</a>.
          </p>
        </Step>
        <Step title="Try it">
          <Code title="Terminal" lang="bash" code="npm run dev" className="mt-1" />
          <ol className="mt-3 list-decimal space-y-1.5 ps-5 text-muted-foreground">
            <li>
              Open <code>localhost:3000/support</code>, the portal, as Priya Patel at Acme. Choose{" "}
              <strong>New request</strong> and send one.
            </li>
            <li>
              Open <code>localhost:3000/inbox</code> as Emma Clarke, an agent. Open the request, attach a file, write a
              reply and send it.
            </li>
            <li>Back in the portal, the reply is there, with the file to download.</li>
            <li>
              Run the scheduled job once with your <code>CRON_SECRET</code>:
              <Code title="Terminal" lang="bash" code={CRON_CURL} className="mt-2" />
            </li>
          </ol>
          <p className="mt-3 text-muted-foreground">
            Until email is set up, what would be emailed (the reply to Priya, Emma&apos;s alert) is printed in the
            terminal running <code>npm run dev</code>.
          </p>
        </Step>
      </Steps>

      <Callout title="Development sign-in">
        Until you connect your auth, everyone is Emma in the inbox and Priya in the portal, and only under{" "}
        <code>next dev</code>. Under <code>next start</code> and on a deployed app nobody gets in, and the server log
        says why, so a deploy that skipped the next step is locked rather than open.
      </Callout>

      <H2 id="connect-your-auth">Connect your auth</H2>
      <p>
        Replace <code>lib/support/auth.ts</code> (who is signed in) and <code>lib/support/directory.ts</code> (who your
        customers and agents are) with the recipe for your auth: <Link href="/docs/directory">Better Auth, Supabase
        Auth, Clerk, Auth.js or your own tables</Link>. Nothing else changes. Agents are the users your directory&apos;s{" "}
        <code>listAgents</code> returns; any other signed-in user gets a 403 from the inbox.
      </p>

      <H2 id="email">Email</H2>
      <p>
        With Resend, customers write to your support address and get your replies by email, and agents get alert emails
        they can answer from. Webhooks need a public URL: deploy first, or use a tunnel in development.
      </p>
      <Steps>
        <Step title="Verify your sending domain">
          <p className="text-muted-foreground">
            In Resend, add and verify the domain you send from, such as <code>acme.test</code>.
          </p>
        </Step>
        <Step title="Add a receiving domain">
          <p className="text-muted-foreground">
            Add a subdomain such as <code>in.acme.test</code> for receiving, with the MX record Resend shows. To keep
            your mailbox at <code>support@acme.test</code>, forward or Bcc its mail to <code>support@in.acme.test</code>.
          </p>
        </Step>
        <Step title="Add the webhook">
          <p className="text-muted-foreground">
            Endpoint: <code>https://acme.test/api/support/webhooks/email</code> (the channel&apos;s id is{" "}
            <code>email</code>). Events: <code>email.received</code>, <code>email.sent</code>,{" "}
            <code>email.delivered</code>, <code>email.bounced</code>, <code>email.failed</code>,{" "}
            <code>email.suppressed</code> and <code>email.complained</code>. Copy its signing secret.
          </p>
        </Step>
        <Step title="Create an API key">
          <p className="text-muted-foreground">Full access: reading received mail needs more than a sending key.</p>
        </Step>
        <Step title="Set the variables and restart">
          <Code title=".env.local" lang="bash" code={RESEND_ENV} className="mt-1" />
          <p className="mt-3 text-muted-foreground">
            Alerts come from <code>SUPPORT_ALERTS_FROM</code>, on your verified domain, and never become tickets. Replies
            to an alert go to the customer. Set <code>APP_URL</code> to your app&apos;s address so alert links work.
          </p>
        </Step>
      </Steps>
      <p>
        More in <Link href="/docs/channels/resend">Resend</Link>, <Link href="/docs/email">Email setup</Link> and{" "}
        <Link href="/docs/alerts">Alert emails</Link>. Other providers are a channel away: see{" "}
        <Link href="/docs/channels">Channels</Link>.
      </p>

      <H2 id="deploy">Deploy</H2>
      <ul>
        <li>
          <strong>Settings:</strong> set the variables from <code>.env.local</code> on your host, with new secrets, and{" "}
          <code>APP_URL</code>.
        </li>
        <li>
          <strong>Tables:</strong> run <code>migrate.mjs</code> against the production database, by hand or as a
          release step. It takes a lock, so two runs at once are safe.
        </li>
        <li>
          <strong>Attachments:</strong> files on disk last on a single server. On Vercel and other serverless hosts, set
          the S3 variables (AWS S3, Cloudflare R2, MinIO and other S3 stores) and the starter stores files there instead.
          See <Link href="/docs/storage">Storage</Link>.
        </li>
      </ul>
      <Code title="Environment" lang="bash" code={S3_ENV} />
      <H3 id="cron">Cron</H3>
      <p>
        Call <code>/api/support/cron</code> every few minutes with <code>Authorization: Bearer $CRON_SECRET</code>. It
        polls mailboxes, retries sends that never finished and, with Copilot, does the work that waits for later.
      </p>
      <p>
        On Vercel Pro, add a cron: Vercel sends <code>CRON_SECRET</code> with every cron request.
      </p>
      <Code title="vercel.json" lang="json" code={VERCEL} />
      <p>
        Vercel Hobby runs crons once a day at most, and refuses to deploy this schedule. Use a scheduler that runs every
        few minutes instead, such as GitHub Actions. Scheduled workflows can start a few minutes late, and in a public
        repository GitHub turns them off after 60 days without activity.
      </p>
      <Code title=".github/workflows/support-cron.yml" lang="yaml" code={GITHUB_CRON} />
      <p>
        Anywhere else, any scheduler that can send the header works: system cron, your platform&apos;s scheduled jobs,
        or an uptime monitor.
      </p>

      <H2 id="copilot">Copilot</H2>
      <p>
        AI is installed and off. Set <code>SUPPORT_AI_MODEL</code> to an AI Gateway model id and{" "}
        <code>AI_GATEWAY_API_KEY</code>, then restart, and the inbox gains triage, summaries and suggested replies. For
        a provider package instead (<code>@ai-sdk/anthropic</code>, <code>@ai-sdk/openai</code>…), pass its model in{" "}
        <code>lib/support/index.ts</code>. Give drafts your docs through <code>knowledge</code> there. See{" "}
        <Link href="/docs/ai">AI</Link>.
      </p>

      <H2 id="what-lands-where">What lands where</H2>
      <p>
        In a project with a <code>src</code> folder, everything but <code>.data</code> lands under <code>src</code>.
      </p>
      <div className="my-6 overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">Path</th>
              <th className="px-3 py-2 text-start font-medium">What</th>
            </tr>
          </thead>
          <tbody className="divide-y align-top">
            {FILES.map(([path, what]) => (
              <tr key={path}>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <code className="font-mono text-[0.85em] font-medium text-foreground">{path}</code>
                </td>
                <td className="px-3 py-2.5 text-muted-foreground">{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <H2 id="drizzle-kit">Tables with drizzle-kit</H2>
      <p>
        If drizzle-kit already manages your tables, let it manage these too, instead of <code>migrate.mjs</code>. Add
        the support schema to your config (under <code>./src</code> with a <code>src</code> folder), then generate and
        apply a migration as usual:
      </p>
      <Code title="drizzle.config.ts" lang="ts" code={DRIZZLE} />
      <Code title="Terminal" lang="bash" code={`npx drizzle-kit generate\nnpx drizzle-kit migrate`} />
      <p>
        The tables come out the same as with <code>migrate.mjs</code>. Use one or the other on a database, not both, and
        delete <code>migrate.mjs</code> if you go this way.
      </p>

      <H2 id="moving-the-screens">Moving the screens</H2>
      <p>
        The inbox is at <code>/inbox</code> and the portal at <code>/support</code>. If your app already uses either
        path, or you want them under <code>/admin</code> or <code>/account</code>, move the folder and change two
        lines:
      </p>
      <ul>
        <li>
          <code>app/inbox</code>: <code>BASE</code> in <code>components/support/inbox-shell.tsx</code>, and{" "}
          <code>inboxUrl</code> in <code>lib/support/index.ts</code> (the alerts&apos; links).
        </li>
        <li>
          <code>app/support</code>: <code>BASE</code> in <code>components/support/portal-shell.tsx</code>.
        </li>
      </ul>
      <p>
        The API route stays at <code>/api/support</code>. To move it, set <code>basePath</code> on the handler and{" "}
        <code>baseUrl</code> on the clients: see <Link href="/docs/api">API route</Link>.
      </p>

      <H2 id="a-la-carte">À la carte</H2>
      <p>
        The starter is the items below, set up. To wire them yourself, or to use SQLite and Cloudflare D1, add the ones
        you need. With the <code>@tendkit</code> registry in <code>components.json</code>:
      </p>
      <Code title="components.json" lang="json" code={`{\n  "registries": {\n    "@tendkit": "${R}/{name}.json"\n  }\n}`} />
      <Code title="Terminal" lang="bash" code={A_LA_CARTE} />
      <p>
        Without the registry entry, use the URLs: <code>{`${R}/support.json`}</code>, and so on. Then create{" "}
        <Link href="/docs/service">the service</Link>, write <Link href="/docs/directory">your directory</Link>, mount{" "}
        <Link href="/docs/api">the API route</Link> and <Link href="/docs/screens">the screens</Link>.
      </p>
      <Props
        rows={[
          { name: "support", type: "lib/support", description: "The engine: tickets, threading, automatic-mail detection and the service. No dependencies." },
          { name: "support-postgres", type: "lib/support/postgres", description: "Drizzle schema, migrations and the store for Postgres." },
          { name: "support-d1", type: "lib/support/d1", description: "The same for SQLite and Cloudflare D1." },
          { name: "support-ai, support-ai-postgres, support-ai-d1", type: "lib/support", description: <>Optional AI and its tables. See <Link href="/docs/ai">AI</Link>.</> },
          { name: "support-handler", type: "lib/support/handler.ts", description: <>One API route for everything. See <Link href="/docs/api">API route</Link>.</> },
          { name: "support-ui", type: "components/support", description: <>The screens and their fetch clients. See <Link href="/docs/screens">Inbox and tickets</Link>.</> },
          { name: "support-alerts", type: "lib/support/alerts", description: <>Alert emails for your team. See <Link href="/docs/alerts">Alert emails</Link>.</> },
          { name: "storage-disk, storage-s3, storage-supabase", type: "lib/support/storage", description: <>Where attachments live. See <Link href="/docs/storage">Storage</Link>.</> },
          { name: "channel-*", type: "lib/support/channels", description: <>One adapter each. See <Link href="/docs/channels">Channels</Link>.</> },
        ]}
      />
      <Callout title="Dependencies">
        The CLI installs them. The screens use TanStack Query, <code>dompurify</code> (to sanitize HTML email),{" "}
        <code>lucide-react</code> and your shadcn/ui button, badge, input, textarea, select, dialog, dropdown menu,
        skeleton and switch. The stores use <code>drizzle-orm</code>, AI uses <code>ai</code>, and the Gmail and SMTP
        adapters use <code>postal-mime</code>. The engine itself has none.
      </Callout>

      <H2 id="monorepos">Monorepos</H2>
      <p>
        Install server items where your API lives and the screens where your web app lives, then fix the few imports that
        cross packages (the screens only import types from the engine):
      </p>
      <Code title="Terminal" lang="bash" code={MONOREPO} />
    </DocsShell>
  );
}
