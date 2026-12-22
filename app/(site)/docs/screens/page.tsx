import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, Props } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Inbox and tickets",
  description: "Mount the support inbox and ticket screens behind your own sign-in.",
  alternates: { canonical: "/docs/screens" },
};

const CLIENT = `import { createSupportClient } from "@/components/support/fetch-client";

export const supportClient = createSupportClient();`;

const PAGES = `// app/admin/support/layout.tsx
"use client";

import { SupportProvider } from "@/components/support/provider";
import { supportClient } from "./client";

export default function Layout({ children }: { children: React.ReactNode }) {
  const user = useCurrentUser();
  return (
    <SupportProvider
      client={supportClient}
      viewerId={user.id}
      inboxHref="/admin/support"
      ticketHref={(id) => \`/admin/support/\${id}\`}
      customerPanel={(detail) => (detail.customer ? <AccountPanel id={detail.customer.id} /> : null)}
    >
      {children}
    </SupportProvider>
  );
}

// app/admin/support/page.tsx
export default function Page() {
  return <SupportWorkspace />;
}

// app/admin/support/[id]/page.tsx
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <SupportWorkspace ticketId={id} />;
}`;

export default function Screens() {
  return (
    <DocsShell
      href="/docs/screens"
      toc={[
        { id: "connect-the-api", title: "Connect the API" },
        { id: "mount-the-screens", title: "Mount the screens" },
        { id: "provider-props", title: "Provider props" },
        { id: "keyboard", title: "Keyboard" },
        { id: "writing-first", title: "Writing first" },
        { id: "send-later", title: "Send later" },
        { id: "follow-ups", title: "Follow-ups" },
        { id: "slas", title: "SLAs and business hours" },
        { id: "library", title: "Saved replies and macros" },
        { id: "audit-log", title: "Audit log" },
        { id: "ai", title: "AI" },
        { id: "translations", title: "Translations" },
      ]}
    >
      <p>
        The screens never talk to the database. They call a <code>SupportClient</code>, which calls your server, so
        your sign-in decides who&apos;s an agent. TanStack Query must be set up in your app (a{" "}
        <code>QueryClientProvider</code> above the screens).
      </p>

      <H2 id="connect-the-api">Connect the API</H2>
      <p>
        Mount the <Link href="/docs/api">API route</Link>, then create the client. Pass <code>ai: true</code> when
        your service has AI.
      </p>
      <Code title="app/admin/support/client.ts" lang="ts" code={CLIENT} />
      <p>
        To use your own API layer instead (route handlers, server actions, oRPC, tRPC), implement{" "}
        <code>SupportClient</code> from <code>components/support/client.ts</code>. Each method calls the service with
        the signed-in agent&apos;s id from your session, never from the request. Dates may arrive as <code>Date</code>{" "}
        objects or ISO strings; the screens accept both.
      </p>

      <H2 id="mount-the-screens">Mount the screens</H2>
      <Code title="app/admin/support" lang="tsx" code={PAGES} />
      <p>
        <code>SupportWorkspace</code> puts the list and the open ticket side by side once it is at least{" "}
        <code>minSplitWidth</code> wide (960 pixels by default, measured on the workspace, not the window), so{" "}
        <kbd>J</kbd> and <kbd>K</kbd> flip the open ticket without leaving the list. Narrower, it shows one at a time,
        as the list and ticket pages always have. Pass <code>stickyTop</code> (the height of your app&apos;s header) and{" "}
        <code>listHeight</code> if the list column should stop short of the window. To keep the list and the ticket on
        separate pages, render <code>SupportInbox</code> and <code>SupportTicket</code> instead; both still work on
        their own.
      </p>

      <H2 id="provider-props">Provider props</H2>
      <Props
        rows={[
          { name: "client", type: "SupportClient", required: true, description: "createSupportClient(), or your own implementation." },
          { name: "viewerId", type: "string", required: true, description: "The signed-in agent's id, as listAgents returns it. getSupportSession() returns it too." },
          { name: "permissions", type: "SupportPermission[]", description: <>What the signed-in agent&apos;s role allows: getSupportSession() returns it. The screens leave out what it doesn&apos;t (a viewer gets the Note tab only, no status or assignee changes, no Copilot). Leave it out and every control shows; the server refuses what the role doesn&apos;t allow either way. See <Link href="/docs/roles">Roles and audit log</Link>.</> },
          { name: "inboxHref", type: "string", required: true, description: "Where the ticket screen's back link goes." },
          { name: "ticketHref", type: "(id) => string", required: true, description: "The URL of a ticket." },
          { name: "customerPanel", type: "(detail) => ReactNode", description: "Your own component next to every ticket. For a plain list of account details, return them from your directory's describeCustomer instead." },
          { name: "responseTargetMinutes", type: "number", default: "240", description: "How long a customer may wait before the wait shows as late, in your destructive color. From three quarters of it, the wait is set in bold." },
          { name: "t", type: "(key, values) => string", default: "English", description: "Translations. See below." },
          { name: "locale", type: "string", default: '"en"', description: "For dates and numbers." },
          { name: "speechLocale", type: "string", default: "locale", description: 'The language voice listens in when the browser does the listening. Speech recognition wants a region, such as "fr-FR", where a UI locale is often just "fr".' },
        ]}
      />
      <Callout title="Try the props">
        The <Link href="/demo">demo</Link> lets you change the theme, the response target and the account panel live.
      </Callout>

      <H2 id="keyboard">Keyboard</H2>
      <p>
        The inbox and the ticket answer to single keys whenever nobody is typing: <kbd>J</kbd> and <kbd>K</kbd> move through
        the list (and, on a ticket, to the next and previous one in it), <kbd>Enter</kbd> opens, <kbd>/</kbd> searches,{" "}
        <kbd>R</kbd> writes a reply, <kbd>N</kbd> an internal note, <kbd>E</kbd> marks the ticket solved and <kbd>U</kbd> goes
        back to the inbox. <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>Enter</kbd> sends, <kbd>Esc</kbd> leaves the reply box, and{" "}
        <kbd>?</kbd> lists them all. Nothing fires inside a text field, a menu or a dialog, or with a modifier held, so the
        keys don&apos;t collide with your app&apos;s own shortcuts.
      </p>
      <p>
        <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>K</kbd> opens the command menu: search tickets, go to a view, and act on the
        open ticket (reply, note, status, assign, spam, the customer&apos;s other tickets). It lists only what the
        agent&apos;s role allows. In the inbox, <kbd>X</kbd> selects a ticket, <kbd>Shift</kbd> + <kbd>J</kbd>/<kbd>K</kbd>{" "}
        or a shift-click extends the selection, <kbd>Cmd</kbd>/<kbd>Ctrl</kbd> + <kbd>A</kbd> selects the page and{" "}
        <kbd>Esc</kbd> clears it. The bar that appears assigns, sets the status, solves or marks spam for all of them,
        one ticket at a time through the client, so each change is checked and recorded as if made by hand.
      </p>

      <H2 id="writing-first">Writing first</H2>
      <p>
        With <code>startTicket</code> on the client, the inbox shows New ticket, and a ticket&apos;s customer card
        shows Message: a dialog (<code>NewTicketDialog</code>, in <code>new-ticket-dialog.tsx</code>) where an agent
        picks a person or types an address, writes a subject and a message, and sends. The ticket opens as Waiting on
        customer, assigned to them. <code>createSupportClient</code> has it, and the methods below; leave{" "}
        <code>startTicket</code> off your own client and both buttons are hidden.
      </p>
      <Props
        rows={[
          { name: "startTicket", type: "(input) => Promise<{ ticketId }>", description: "support.startTicket with your signed-in agent's id as agentId on the server. Return the new ticket's id." },
          { name: "listChannels", type: "() => Promise<StartChannel[]>", description: "support.listChannels(). Lets the agent choose the channel and explains the ones that can't write first." },
          { name: "listContacts", type: "({ customerId?, search? }) => Promise<Recipient[]>", description: "support.listContacts. Finds people the inbox already knows." },
          { name: "uploadForNewTicket", type: "({ file }) => Promise<FileInfo>", description: "support.uploadAttachment with ticketId: null and your agent's id as uploadedBy. Adds attachments to the dialog." },
        ]}
      />
      <p>
        With AI, <code>client.ai.draftOpening</code> adds a draft from one line of intent to the dialog, and{" "}
        <code>client.ai.listOutreach</code> adds an Outreach tab to the inbox: the messages proposed from your
        product&apos;s signals, for an agent to send, edit or dismiss. See{" "}
        <Link href="/docs/proactive">Proactive and self-serve</Link>.
      </p>

      <H2 id="send-later">Send later</H2>
      <p>
        With <code>scheduleReply</code> on the client, the reply box gains a clock button next to Send: Tomorrow at 9:00,
        Monday at 9:00 (unless tomorrow is Monday), or a date and time of the agent&apos;s choosing. Times are in the
        browser&apos;s time zone, which the dialog names. Scheduled replies show after the conversation with when they
        go, and Edit, Send now and Cancel; the inbox marks the ticket &quot;Scheduled&quot; with the time. An agent with a
        reply scheduled on a ticket edits it rather than scheduling another. <code>createSupportClient</code> has all
        four methods (<code>send-later.tsx</code> holds the menu, the dialog and the card); leave them off your own client
        and none of it shows.
      </p>
      <Props
        rows={[
          { name: "scheduleReply", type: "(input & { sendAt: Date }) => Promise<{ id, sendAt }>", description: "support.scheduleReply with your signed-in agent's id. Takes what reply takes, and sendAt." },
          { name: "editScheduledReply", type: "({ id, text?, sendAt? }) => Promise<{ id, sendAt }>", description: "support.editScheduledReply. Adds Edit." },
          { name: "sendScheduledReply", type: "({ id }) => Promise<unknown>", description: "support.sendScheduledReply. Adds Send now." },
          { name: "cancelScheduledReply", type: "({ id }) => Promise<unknown>", description: "support.cancelScheduledReply. Adds Cancel." },
        ]}
      />

      <H2 id="follow-ups">Follow-ups</H2>
      <p>
        Mount <code>SupportFollowUpSettings</code> from <code>follow-ups.tsx</code> where your team keeps its
        settings, next to <code>SupportAiSettings</code> or on a page of its own (the starter&apos;s is at{" "}
        <code>/inbox/follow-ups</code>). It switches follow-ups on for replies and for conversations your team started,
        and edits each step: its days, its text with {"{name}"}, {"{agent}"} and {"{ticket}"}, its text in other
        languages, and what happens after the last. It works without AI.
      </p>
      <p>
        A ticket whose follow-ups are coming shows, after its conversation, &quot;Follow-up 1 of 2 on Thu 10:00&quot;
        with Change (a date and time, in the browser&apos;s time zone) and Turn off; one turned off shows Turn on, and
        one whose follow-ups stopped says why. A follow-up on the timeline is marked &quot;Follow-up 1 of 2, sent
        automatically&quot;, for agents only, and the inbox marks the ticket &quot;Follow-up&quot; with the time.{" "}
        <code>createSupportClient</code> has the three methods; leave them off your own client and none of it shows,
        apart from the marks.
      </p>
      <Props
        rows={[
          { name: "getFollowUpSettings", type: "() => Promise<FollowUpSettings>", description: "support.getFollowUpSettings." },
          { name: "updateFollowUpSettings", type: "(Partial<FollowUpSettings>) => Promise<FollowUpSettings>", description: "support.updateFollowUpSettings with your signed-in agent's id. Admins only." },
          { name: "setFollowUp", type: "({ ticketId, off?, at? }) => Promise<FollowUp | null>", description: "support.setFollowUp with your signed-in agent's id. Adds Change, Turn off and Turn on." },
        ]}
      />

      <H2 id="slas">SLAs and business hours</H2>
      <p>
        Mount <code>SupportSlaSettings</code> from <code>sla.tsx</code> on a settings page (the starter&apos;s is at{" "}
        <code>/inbox/sla</code>). It sets your business hours (each day&apos;s ranges, the time zone and holidays) and
        your targets: the defaults, rules by urgency, channel or customer tier, when to warn and what to do when a target
        is missed. Each half saves on its own. Rules by urgency and raising urgency show only with AI.
      </p>
      <p>
        With SLAs on, the ticket&apos;s sidebar lists each target with the time left, Paused, Met or Missed, and the
        inbox marks a ticket with the target due soonest, in red once missed. Insights adds an SLAs section. With
        business hours on and your team closed, Send later offers &quot;At the next opening&quot;.{" "}
        <code>createSupportClient</code> has the four methods; leave them off your own client and the settings page
        renders nothing, apart from the marks.
      </p>
      <Props
        rows={[
          { name: "getBusinessHours / getSlaSettings", type: "() => Promise<BusinessHours | SlaSettings>", description: "support.getBusinessHours and support.getSlaSettings." },
          { name: "updateBusinessHours / updateSlaSettings", type: "(Partial<...>) => Promise<...>", description: "The update methods with your signed-in agent's id. Admins only (the settings permission)." },
        ]}
      />

      <H2 id="library">Saved replies and macros</H2>
      <p>
        Mount <code>SupportLibrary</code> from <code>library.tsx</code> on a page (the starter&apos;s is at{" "}
        <code>/inbox/library</code>) for saved replies, macros, custom fields and the tag list. With them set up,{" "}
        <code>/</code> in the reply box lists saved replies above approved answers, the reply box and the command menu
        apply macros, the bulk bar applies them to several tickets, the ticket&apos;s sidebar shows its tags and fields,
        and the inbox&apos;s Filter menu narrows by tag or choice field. See{" "}
        <Link href="/docs/library">Saved replies, macros, tags and fields</Link>.
      </p>

      <H2 id="audit-log">Audit log</H2>
      <p>
        Mount <code>SupportAuditLog</code> from <code>audit-log.tsx</code> on a page for admins (the starter&apos;s is at{" "}
        <code>/inbox/audit</code>, linked for roles with the &quot;audit&quot; permission). It filters by who, what, a
        ticket or item id and dates, shows 50 entries a page with Newer and Older, exports the same entries as CSV, and
        sets how long entries are kept and whether ticket views are recorded. It shows when the client has{" "}
        <code>listAudit</code>; <code>createSupportClient</code> has all four methods.
      </p>
      <Props
        rows={[
          { name: "listAudit", type: "(filters & { cursor?, limit? }) => Promise<{ items, next }>", description: "support.listAudit with your signed-in agent's id and the request's context." },
          { name: "exportAudit", type: "(filters) => Promise<{ filename, csv, rows, truncated }>", description: "support.exportAudit. The export is itself recorded." },
          { name: "getAuditSettings / updateAuditSettings", type: "", description: "Retention (30 to 3,650 days) and ticket views." },
        ]}
      />

      <H2 id="ai">AI</H2>
      <p>
        Pass <code>ai: true</code> to <code>createSupportClient</code>, or add an <code>ai</code> object to your own
        client, and the screens gain an inbox sorted by urgency with one-line
        summaries, suggested replies with their sources, rewrite controls in the reply box, translation, and the{" "}
        <code>SupportAiSettings</code> screen. Without it, none of that renders. See <Link href="/docs/ai#screens">AI</Link>.
      </p>

      <H2 id="translations">Translations</H2>
      <p>
        Every string lives in <code>components/support/messages/en.json</code>. With next-intl, add that file to your
        messages under a <code>support</code> namespace and pass <code>useTranslations(&quot;support&quot;)</code> as{" "}
        <code>t</code>. Without an i18n library, call <code>createTranslator(messages)</code> with your own copy. The screens
        support right-to-left languages.
      </p>
    </DocsShell>
  );
}
