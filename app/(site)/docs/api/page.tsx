import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, Props } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "API route",
  description: "createSupportHandler: one route for the screens, the portal, webhooks and scheduled work, behind your own sign-in.",
  alternates: { canonical: "/docs/api" },
};

const ROUTE = `import { createSupportHandler } from "@/lib/support/handler";
import { support } from "@/lib/support";
import { getUser } from "@/lib/auth"; // your sign-in

const handler = createSupportHandler({
  support,
  // Who is signed in. Only ids your directory's listAgents returns get in.
  agent: async () => {
    const user = await getUser();
    return user ? { id: user.id } : null;
  },
  // The portal's customer. Leave it out if you don't mount the portal.
  customer: async () => {
    const user = await getUser();
    if (!user) return null;
    return { customerId: user.accountId, userId: user.id, email: user.email, name: user.name, seesAll: user.isAccountAdmin };
  },
  cronSecret: process.env.CRON_SECRET,
});

export const GET = handler;
export const POST = handler;`;

const CLIENTS = `// app/admin/support/client.ts
import { createSupportClient } from "@/components/support/fetch-client";

// ai: true when createSupport has ai.
export const supportClient = createSupportClient({ ai: true });

// app/support/client.ts
import { createSupportPortalClient } from "@/components/support/fetch-client";

export const portalClient = createSupportPortalClient();`;

const VERCEL = `{
  "crons": [{ "path": "/api/support/cron", "schedule": "*/5 * * * *" }]
}`;

const CURL = `curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://acme.test/api/support/cron`;

const DISK = `import { diskStorage } from "@/lib/support/storage/disk";

export const storage = diskStorage({
  directory: ".data/support",
  secret: process.env.SUPPORT_FILES_SECRET!, // openssl rand -hex 32
});

// createSupport({ storage, … }) stores the files;
// createSupportHandler({ files: storage, … }) serves their links.`;

const HONO = `const handler = createSupportHandler({ support, agent, customer, cronSecret });

app.all("/api/support/*", (c) => handler(c.req.raw));`;

export default function ApiRoute() {
  return (
    <DocsShell
      href="/docs/api"
      toc={[
        { id: "add-the-route", title: "Add the route" },
        { id: "connect-the-screens", title: "Connect the screens" },
        { id: "options", title: "Options" },
        { id: "routes", title: "Routes" },
        { id: "security", title: "Security" },
        { id: "errors", title: "Errors" },
        { id: "scheduled-work", title: "Scheduled work" },
        { id: "files-on-disk", title: "Files on disk" },
        { id: "other-frameworks", title: "Other frameworks" },
      ]}
    >
      <p>
        <code>createSupportHandler</code> turns the service into one API route: every method the inbox, the AI screens
        and the portal call, your channels&apos; webhooks and the scheduled job. Your sign-in decides who is an agent
        and who is a customer. It takes a <code>Request</code> and returns a <code>Response</code>, using only{" "}
        <code>fetch</code> and WebCrypto, so it runs on Node, Cloudflare Workers, Bun and Deno.
      </p>

      <H2 id="add-the-route">Add the route</H2>
      <Code title="Terminal" lang="bash" code="npx shadcn@latest add @tendkit/support-handler" />
      <p>Mount it at a catch-all route:</p>
      <Code title="app/api/support/[...tendkit]/route.ts" lang="ts" code={ROUTE} />

      <H2 id="connect-the-screens">Connect the screens</H2>
      <p>
        The fetch clients in <code>support-ui</code> call the route from your own pages, with your cookies and the
        header the route asks for. Pass them to <code>SupportProvider</code> and <code>SupportPortalProvider</code>:
      </p>
      <Code title="Clients" lang="ts" code={CLIENTS} />
      <p>
        <code>getSupportSession()</code> returns the signed-in agent as{" "}
        <code>{"{ id, ai, role, permissions }"}</code>: the <code>viewerId</code> for <code>SupportProvider</code>,
        whether the server has AI, and their <Link href="/docs/roles">role</Link> and what it allows, for{" "}
        <code>SupportProvider</code>&apos;s <code>permissions</code>. It throws for anyone who isn&apos;t an agent. See <Link href="/docs/screens">Inbox and tickets</Link> and{" "}
        <Link href="/docs/portal">Customer portal</Link> for the pages.
      </p>
      <Props
        rows={[
          { name: "baseUrl", type: "string", default: '"/api/support"', description: "Where the route is mounted." },
          { name: "ai", type: "boolean", default: "false", description: "Adds every AI method. Turn it on when createSupport has ai: without it, the AI routes answer 404." },
          { name: "transcribe", type: "boolean", default: "false", description: <>Voice goes to <code>support.ai.transcribe</code>, which needs a <code>transcriptionModel</code>. Off, the browser&apos;s own speech recognition listens. See <Link href="/docs/ai#voice">Voice</Link>.</> },
          { name: "fetch", type: "(url, init) => Promise<Response>", default: "fetch", description: "Your own fetch, such as one that adds a header." },
        ]}
      />
      <p>
        <code>createSupportPortalClient</code> takes <code>baseUrl</code> and <code>fetch</code>. A refused call throws
        a <code>SupportApiError</code> with the route&apos;s <code>message</code>, <code>status</code> and{" "}
        <code>code</code>; the screens show the message as it is.
      </p>

      <H2 id="options">Options</H2>
      <Props
        rows={[
          { name: "support", type: "Support | (request) => Support", required: true, description: "Your service, or a function that creates it for a request." },
          { name: "agent", type: "(request) => Promise<{ id } | null>", required: true, description: "The signed-in agent's id from your session, or null. The route checks the id is one your directory's listAgents returns, on every call." },
          { name: "customer", type: "(request) => Promise<SupportCustomer | null>", description: <>The signed-in customer: <code>customerId</code>, <code>userId</code>, <code>email</code>, and optionally <code>name</code>, <code>locale</code> and <code>seesAll</code>. Leave it out and there are no portal routes.</> },
          { name: "cronSecret", type: "string", description: "What your scheduler sends as Authorization: Bearer <secret>. Leave it out and there is no cron route." },
          { name: "basePath", type: "string", default: '"/api/support"', description: "Where the route is mounted." },
          { name: "maxUploadBytes", type: "number", default: "25 MB", description: "The largest file an upload may carry, voice recordings included. The service's maxAttachmentBytes still applies." },
          { name: "files", type: "SupportFiles", description: <>Serves the download links of <code>diskStorage</code>: pass the storage itself. See <a href="#files-on-disk">Files on disk</a>.</> },
          { name: "log", type: "(level, message, data) => void", default: "console", description: "Where unexpected errors go, with their stack." },
          { name: "requestContext", type: "(request) => { ip?, userAgent? }", description: <>Where a request came from, for the <Link href="/docs/roles#audit-log">audit log</Link>. Defaults to the first of <code>cf-connecting-ip</code>, <code>x-real-ip</code> and <code>x-forwarded-for</code>, and <code>user-agent</code>. Those headers are what your host or proxy sets; behind one that doesn&apos;t, a caller can write them.</> },
        ]}
      />
      <p>
        <code>seesAll</code> lets a customer see every request of their account, not only the ones they opened: an
        account admin, say. Writing a request needs an <code>email</code>; replies to it go there too.
      </p>

      <H2 id="routes">Routes</H2>
      <p>Under the base path:</p>
      <Props
        rows={[
          { name: "POST /agent/<method>", type: "SupportClient", description: "Every method the inbox and ticket screens call." },
          { name: "POST /agent/ai/<method>", type: "SupportAiClient", description: "Every AI method, when createSupport has ai. Otherwise 404." },
          { name: "POST /agent/session", type: "{ id, ai, role, permissions }", description: "The signed-in agent, for getSupportSession." },
          { name: "POST /portal/<method>", type: "SupportPortalClient", description: "Every portal method, with the Ask box, when you pass customer." },
          { name: "GET, POST /webhooks/<channel id>", type: "handleWebhook", description: <>Your channels&apos; webhooks, handed to <code>support.handleWebhook</code> untouched. No header or sign-in: each channel checks its provider&apos;s signature. See <Link href="/docs/webhooks">Webhooks and scheduling</Link>.</> },
          { name: "GET, POST /cron", type: "runScheduled", description: "The scheduled job, with your cronSecret. See below." },
          { name: "GET /files", type: "diskStorage", description: "Downloads from signed links, when you pass files." },
        ]}
      />
      <p>
        A method takes its input as a JSON body and answers with JSON. Uploads (<code>upload</code>,{" "}
        <code>uploadForNewTicket</code> and <code>ai/transcribe</code>) are <code>multipart/form-data</code>. Dates
        travel as ISO 8601 strings, in both directions. A write with nothing to return answers{" "}
        <code>{"{ ok: true }"}</code>, and <code>attachmentUrl</code> answers <code>{"{ url }"}</code>.
      </p>

      <H2 id="security">Security</H2>
      <ul>
        <li>
          <strong>Who is acting comes from your session.</strong> The agent ids the service records (as{" "}
          <code>agentId</code>, <code>actorId</code> and <code>uploadedBy</code>) come from <code>agent()</code>, and
          the customer, person and address a portal call acts as come from <code>customer()</code>. Each input is
          rebuilt field by field, so whatever else a request sends is dropped.
        </li>
        <li>
          <strong>Only your team gets into the inbox.</strong> Nobody signed in gets 401, and an id your directory
          doesn&apos;t list as an agent gets 403, recorded in the audit log as <code>access.refused</code> with the
          request&apos;s address. An assignee must be on the team too.
        </li>
        <li>
          <strong>Each role does only what it allows.</strong> The service checks the agent&apos;s role on every
          write and the route answers 403 with its message. See <Link href="/docs/roles">Roles and audit log</Link>.
        </li>
        <li>
          <strong>Customers see only their own.</strong> Their account&apos;s requests, and without{" "}
          <code>seesAll</code> only the ones they opened. Attachment links go through the same check, and files on
          internal notes are never theirs. An answer from the Ask box shows the links of your help articles; its other
          sources (their account&apos;s facts, approved answers) show only their title.
        </li>
        <li>
          <strong>No forged requests.</strong> Agent and portal calls must be POST with the header{" "}
          <code>x-tendkit: 1</code>. A form or an image on another site can&apos;t send a header, and a script there
          needs a CORS preflight the route never allows. Requests the browser marks <code>Sec-Fetch-Site:
          cross-site</code> are refused as well.
        </li>
        <li>
          <strong>Every field is checked.</strong> Types, lengths and list sizes are checked before the service runs,
          ids Tendkit creates must be UUIDs and dates ISO 8601, so a malformed request is a 400 that names the field,
          never a database error. JSON bodies are capped at 1 MB.
        </li>
      </ul>

      <H2 id="errors">Errors</H2>
      <p>
        Errors answer <code>{"{ error: { code, message } }"}</code>. The message is written for the person using the
        screen.
      </p>
      <Props
        rows={[
          { name: "400", type: "invalid", description: "A field failed its check, or the service refused what was asked." },
          { name: "401", type: "unauthorized", description: "Nobody is signed in, or the cron secret is wrong." },
          { name: "403", type: "forbidden", description: "Not on the team, the header is missing, the request came from another site, or the service refused." },
          { name: "404", type: "not_found", description: "No such route or record: an AI route without ai, a portal route without customer, another customer's request." },
          { name: "405", type: "method_not_allowed", description: "Agent and portal routes take POST only." },
          { name: "409", type: "reply_window_closed", description: "The channel's reply window has closed, such as WhatsApp's 24 hours." },
          { name: "413", type: "too_large", description: "A file over maxUploadBytes, a JSON body over 1 MB, or more than the channel takes." },
          { name: "500", type: "internal", description: "Anything else. It is logged with its stack, and the answer says only that something went wrong." },
        ]}
      />
      <Callout title="Hosts cap request bodies too">
        On Vercel, a function takes a request body of 4.5 MB at most, whatever <code>maxUploadBytes</code> says.
      </Callout>

      <H2 id="scheduled-work">Scheduled work</H2>
      <p>
        Call the cron route every few minutes: it runs <code>runScheduled()</code>, which polls mailboxes, renews
        subscriptions, fails sends that never finished and, with AI, does the work that waits for later. It answers with
        the summary <code>runScheduled</code> returns. The secret is compared in constant time.
      </p>
      <p>
        On Vercel, add a cron and set <code>CRON_SECRET</code> in the project&apos;s environment variables: Vercel sends
        it as <code>Authorization: Bearer</code> with every cron request.
      </p>
      <Code title="vercel.json" lang="json" code={VERCEL} />
      <p>Anywhere else, any scheduler that sends the header works:</p>
      <Code title="Terminal" lang="bash" code={CURL} />
      <p>
        On Cloudflare Workers, call <code>runScheduled</code> from the scheduled handler instead, as in{" "}
        <Link href="/docs/webhooks#other-runtimes">Webhooks and scheduling</Link>.
      </p>

      <H2 id="files-on-disk">Files on disk</H2>
      <p>
        <code>diskStorage</code> keeps attachments in a folder on your server, and the route serves them: for
        development, and for a single server whose disk lasts. It needs Node. Serverless hosts lose their disk between
        requests, so use object storage there.
      </p>
      <Code title="Terminal" lang="bash" code="npx shadcn@latest add @tendkit/storage-disk" />
      <Code title="lib/support/storage.ts" lang="ts" code={DISK} />
      <Props
        rows={[
          { name: "directory", type: "string", required: true, description: "The folder files go in. Created when missing; keep it out of git." },
          { name: "secret", type: "string", required: true, description: "Signs download links. 32 characters or more." },
          { name: "url", type: "string", default: '"/api/support/files"', description: "Where the route serves files: its base path and /files. Use an absolute URL when links leave your app." },
        ]}
      />
      <p>
        A download link is signed with HMAC-SHA256 over the file&apos;s key, its name and the expiry, five minutes
        later, and checked in constant time. The route sends every file as a download (
        <code>Content-Disposition: attachment</code>) with <code>X-Content-Type-Options: nosniff</code> and a sandboxing
        Content-Security-Policy. Images, PDF, plain text, CSV, audio and video keep their type; anything else, HTML and
        SVG included, is sent as <code>application/octet-stream</code>. Each part of a key becomes a percent-encoded file
        name, so no key reaches outside the folder, and files are written to a temporary name, then renamed into place.
      </p>

      <H2 id="other-frameworks">Other frameworks</H2>
      <p>
        Anything that hands over a <code>Request</code> and takes a <code>Response</code> back works the same way. With
        Hono:
      </p>
      <Code title="app.ts" lang="ts" code={HONO} />
      <p>
        <code>Bun.serve</code>, <code>Deno.serve</code> and a Worker&apos;s <code>fetch</code> take the handler as it
        is. Set <code>basePath</code> when you mount it somewhere else. On Workers, build the service where the
        bindings are: pass <code>support</code> as a function, or create the handler inside <code>fetch</code>.
      </p>
    </DocsShell>
  );
}
