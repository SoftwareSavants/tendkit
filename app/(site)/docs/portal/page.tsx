import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, Props } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Customer portal",
  description: "Let customers open and follow their support requests inside your app.",
  alternates: { canonical: "/docs/portal" },
};

const ROUTE = `// app/api/support/[...tendkit]/route.ts
const handler = createSupportHandler({
  // …support, agent, cronSecret
  customer: async () => {
    const user = await getUser();
    if (!user) return null;
    return {
      customerId: user.accountId,
      userId: user.id,
      email: user.email,
      name: user.name,
      locale: user.locale,
      seesAll: user.isAccountAdmin,
    };
  },
});

// app/support/client.ts
import { createSupportPortalClient } from "@/components/support/fetch-client";

export const portalClient = createSupportPortalClient();`;

const API = `const s = support();
const access = { customerId: user.accountId, userId: user.isAccountAdmin ? null : user.id };

// List and read: only this customer's requests (and only their own, with userId).
await s.portal.list({ ...access, readerId: user.id });
await s.portal.get({ ticketId, ...access, readerId: user.id });

// A file for a message they're still writing. Only the person who uploaded it can send it.
const file = await s.portal.upload({ userId: user.id, filename, contentType, bytes });

// Open a request: becomes a ticket on portalChannelId; replies also go out by email.
await s.portal.create({
  customerId: user.accountId,
  userId: user.id,
  email: user.email,
  name: user.name,
  locale: user.locale,
  subject,
  text,
  attachmentIds: [file.id],
});

// Reply from the portal, with attachmentIds the same way.
await s.portal.reply({ ticketId, customerId: user.accountId, userId: user.id, onlyOwn: !user.isAccountAdmin, email: user.email, name: user.name, text });`;

const PAGES = `"use client";

<SupportPortalProvider client={portalClient} listHref="/support" requestHref={(id) => \`/support/\${id}\`}>
  <SupportRequests newRequestOpen={open} onNewRequestOpenChange={setOpen} />
</SupportPortalProvider>

// app/support/[id]/page.tsx
<SupportPortalProvider client={portalClient} listHref="/support" requestHref={(id) => \`/support/\${id}\`}>
  <SupportRequest id={id} />
</SupportPortalProvider>`;

export default function Portal() {
  return (
    <DocsShell
      href="/docs/portal"
      toc={[
        { id: "how-it-works", title: "How it works" },
        { id: "api", title: "API" },
        { id: "screens", title: "Screens" },
        { id: "files", title: "Files" },
        { id: "ask", title: "The Ask box" },
        { id: "access", title: "Who sees what" },
      ]}
    >
      <H2 id="how-it-works">How it works</H2>
      <p>
        Customers see their requests and your replies, and can open new ones, without leaving your app. A request opened in
        the portal is a ticket like any other: it arrives in the inbox, and your replies also go out by email on{" "}
        <code>portalChannelId</code>, so the customer can answer from their mail client too. Internal notes and automatic
        mail are never shown.
      </p>

      <H2 id="api">API</H2>
      <p>
        Give the <Link href="/docs/api">API route</Link> the signed-in customer with <code>customer</code>, and use{" "}
        <code>createSupportPortalClient</code> as the client:
      </p>
      <Code title="The route and the client" lang="ts" code={ROUTE} />
      <p>On your own API instead, these are the calls, with who is asking taken from your session:</p>
      <Code title="Your API" lang="ts" code={API} />

      <H2 id="screens">Screens</H2>
      <Code title="app/support" lang="tsx" code={PAGES} />
      <Props
        rows={[
          { name: "client", type: "SupportPortalClient", required: true, description: "createSupportPortalClient(), or your own: list, get, create, reply and attachmentUrl, and optionally upload for files, and ask, rateAnswer and escalate for the Ask box." },
          { name: "listHref", type: "string", required: true, description: "The requests list." },
          { name: "requestHref", type: "(id) => string", required: true, description: "One request." },
          { name: "t / locale", type: "", description: "As for the agent screens." },
        ]}
      />
      <p>
        To show one request inside a page of your own, under your own title, use <code>RequestThread</code> (the
        conversation and the reply box) and <code>RequestStatus</code> (whose turn it is) in place of{" "}
        <code>SupportRequest</code>.
      </p>

      <H2 id="files">Files</H2>
      <p>
        Customers can attach files to a new request and to a reply: up to 5 to a message, each up to 10 MB, or your{" "}
        <code>maxAttachmentBytes</code> when it is lower. A file uploads as soon as it is picked, and your team gets it
        on the ticket like one that came by email. Until it is sent, only the person who uploaded it can send it, and
        nobody can open it from the portal.
      </p>
      <p>
        The attach buttons show when the portal client has <code>upload</code>, and{" "}
        <code>createSupportPortalClient</code> does. On your own API, back it with <code>support.portal.upload</code>{" "}
        and the <code>userId</code> from your session, or leave it out and the portal takes text only.
      </p>

      <H2 id="ask">The Ask box</H2>
      <p>
        With <Link href="/docs/ai">AI</Link>, <code>SupportRequests</code> can show an Ask box above the requests (
        <code>SupportAsk</code>, in <code>support-ask.tsx</code>). A customer types a question and gets an answer at
        once, written from your docs, your approved answers and their own account, with its sources and a thumbs-up
        or thumbs-down. When it can&apos;t answer, or the customer asks for a person, it offers to send the question to
        your team as a request that carries what was asked and what was already tried.
      </p>
      <p>
        It appears when the portal client has <code>ask</code> and <code>list()</code> returns <code>ask: true</code>,
        which <code>support.portal.list</code> does once your team has switched instant answers on in AI settings.{" "}
        <code>createSupportPortalClient</code> has <code>ask</code>, <code>rateAnswer</code> and <code>escalate</code>;
        on your own API, back them with <code>support.portal.ask</code>, <code>rateAnswer</code> and{" "}
        <code>escalate</code> with the <code>customerId</code> and <code>userId</code> from your session. See{" "}
        <Link href="/docs/proactive#self-serve">Self-serve in the portal</Link> for the wiring, what it answers from
        and what keeps it safe.
      </p>
      <p>
        Tickets your team starts with <Link href="/docs/proactive#start-a-conversation">New ticket</Link> or sends from
        the Outreach queue show in the customer&apos;s portal like any other, as unread.
      </p>

      <H2 id="access">Who sees what</H2>
      <Callout>
        You decide. <code>customerId</code> scopes everything to one customer account, and a person sees only the
        requests they opened unless you return <code>seesAll: true</code> (on your own API, <code>userId</code> narrows
        it, and null widens it). Attachment links go through the same check.
      </Callout>
    </DocsShell>
  );
}
