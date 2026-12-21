import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, Props, Step, Steps } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Alert emails",
  description: "Email your team about new tickets, replies, assignments, bounces and likely incidents, in each agent's language. Agents answer from their inbox.",
  alternates: { canonical: "/docs/alerts" },
};

const WIRING = `import { createSupport } from "@/lib/support/service";
import { emailAlerts } from "@/lib/support/alerts";
import { resendSender } from "@/lib/support/alerts/resend";

export const support = () =>
  createSupport({
    // store, storage, channels…
    directory,
    notify: emailAlerts({
      directory,
      inboxUrl: "https://app.acme.test/admin/support",
      teamName: "Acme",
      send: resendSender({
        apiKey: process.env.RESEND_API_KEY!,
        from: "Acme Support <alerts@acme.test>",
      }),
    }),
    // Alerts copied into support@ don't open tickets.
    ignoreFrom: ["alerts@acme.test"],
  });`;

const PROVIDER = `notify: emailAlerts({
  directory,
  inboxUrl: "https://app.acme.test/admin/support",
  send: async (email) => {
    // Pass the fields on to your provider. Throw when it isn't sent.
    await transport.sendMail({
      from: "Acme Support <alerts@acme.test>",
      to: email.to,
      subject: email.subject,
      html: email.html,
      text: email.text,
      replyTo: email.replyTo,
      headers: email.headers,
    });
  },
}),`;

const LOCALE = `emailAlerts({
  // …
  // "en", "fr", "ar", or a locale such as "fr-CA". Anything else, and null, is English.
  locale: async (agent) => (await getUser(agent.id))?.language,
  timeZone: "America/New_York",
});`;

const RECIPIENTS = [
  ["ticket.created", "New ticket", "Every agent."],
  ["ticket.customer_replied", "New reply", "The assignee. Everyone when nobody is assigned, or the assignee isn't an agent with an email."],
  ["ticket.assigned", "Assigned to you", "The new assignee, unless they assigned it to themselves."],
  ["message.failed", "Reply not delivered", "The assignee, or everyone."],
  ["insights.spike", "Likely incident", "Every agent. With AI only."],
  ["ticket.redrafted", "New suggested reply", "Only the agent who emailed the answers."],
  ["reply.not_sent", "Your reply wasn't sent", "Only the agent whose alert it was, or who scheduled the reply, at their email from listAgents. Never at the address it came from: whoever sent it may have forged it."],
  ["reply.scheduled", "Reply scheduled", "Only the agent who scheduled it by email."],
  ["sla.warning", "SLA target due soon", "The assignee, or everyone."],
  ["sla.breached", "SLA target missed", "The assignee after any escalation, or everyone. Says who it was assigned to and the urgency it was raised to."],
];

export default function Alerts() {
  return (
    <DocsShell
      href="/docs/alerts"
      toc={[
        { id: "set-up", title: "Set up" },
        { id: "options", title: "Options" },
        { id: "who-gets-what", title: "Who gets what" },
        { id: "what-each-alert-holds", title: "What each alert holds" },
        { id: "replying", title: "Replying from the alert" },
        { id: "threads-and-retries", title: "Threads and retries" },
        { id: "other-providers", title: "Other providers" },
        { id: "languages", title: "Languages" },
      ]}
    >
      <p>
        <code>support-alerts</code> is a ready <code>notify</code> for <code>createSupport</code>. It emails your agents
        about new tickets, customer replies, assignments, replies that bounced and likely incidents, each in their own
        language. With a <code>replyAddress</code> on your email channel, they answer the customer, send Copilot&apos;s
        suggested reply or answer its questions from their inbox.
      </p>

      <H2 id="set-up">Set up</H2>
      <Steps>
        <Step title="Add the item">
          <Code title="Terminal" lang="bash" code="npx shadcn@latest add @tendkit/support-alerts" className="mt-1" />
          <p className="text-muted-foreground">
            It adds <code>lib/support/alerts/</code>: the notifier, its templates, its wording in each language and a sender
            for Resend. It needs nothing but <code>fetch</code> and WebCrypto.
          </p>
        </Step>
        <Step title="Pass it as notify">
          <Code lang="ts" code={WIRING} className="mt-1" />
          <p className="text-muted-foreground">
            Send from an address on a domain verified in Resend, and list it in <code>ignoreFrom</code>.
          </p>
        </Step>
      </Steps>

      <H2 id="options">Options</H2>
      <Props
        rows={[
          { name: "directory", type: "{ listAgents, getCustomers }", required: true, description: "Your agents and their emails, and the customer names alerts show. Your directory works as it is." },
          { name: "send", type: "(email: AlertEmail) => Promise<void>", required: true, description: <>Sends one email: <code>resendSender</code>, or <a href="#other-providers">your provider</a>. Throw when it isn&apos;t sent: the failure is logged and the other agents still get theirs.</> },
          { name: "inboxUrl", type: "string", required: true, description: "Your inbox page's absolute URL. Ticket links start from it, and the incident alert links to it filtered to the spike's tickets. emailAlerts throws when it isn't an absolute http(s) URL." },
          { name: "ticketUrl", type: "(ticketId: string) => string", description: "A ticket's absolute URL.", default: "inboxUrl followed by /<ticket id>" },
          { name: "teamName", type: "string", description: <>Your team&apos;s name, at the end of each alert: &quot;You&apos;re receiving this because you&apos;re on the Acme team.&quot; Without it, &quot;the support team&quot;.</> },
          { name: "locale", type: "(agent) => string | null", description: <>The language an agent reads alerts in, and it can be async. See <a href="#languages">Languages</a>. If it throws, that agent gets English.</>, default: "English for everyone" },
          { name: "timeZone", type: "string", description: "The time zone of the times in alerts, such as when Autopilot sends a reply it holds. Reply scheduled uses the agent's own instead. emailAlerts throws for an unknown one.", default: '"UTC"' },
          { name: "threadDomain", type: "string", description: "The domain of the thread id a ticket's alerts share.", default: "inboxUrl's host" },
          { name: "log", type: "(level, message, data?) => void", description: "Where failures go.", default: "console" },
        ]}
      />
      <p>
        <code>resendSender</code> takes <code>apiKey</code> (a sending access key is enough) and <code>from</code>, and
        for tests <code>fetch</code> and <code>baseUrl</code>.
      </p>

      <H2 id="who-gets-what">Who gets what</H2>
      <div className="my-6 overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">Notification</th>
              <th className="px-3 py-2 text-start font-medium">Alert</th>
              <th className="px-3 py-2 text-start font-medium">Goes to</th>
            </tr>
          </thead>
          <tbody className="divide-y align-top">
            {RECIPIENTS.map(([type, alert, to]) => (
              <tr key={type}>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <code className="font-mono text-[0.85em] font-medium text-foreground">{type}</code>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{alert}</td>
                <td className="px-3 py-2.5 text-muted-foreground">{to}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Agents without an email are skipped, and an address two agents share gets one email. Other notification types are
        ignored.
      </p>

      <H2 id="what-each-alert-holds">What each alert holds</H2>
      <ul>
        <li>
          <strong>New ticket and New reply:</strong> who wrote, with their address and customer (or &quot;Not linked to a
          customer&quot;); the message, up to 2,000 characters, with a note when it&apos;s shortened; attachments by
          name; Copilot&apos;s suggested reply with <strong>Edit and send</strong>; its questions with{" "}
          <strong>Answer</strong>; and a link to the ticket. A reply Autopilot holds says when it goes. One Autopilot sent
          shows as sent, with nothing to send.
        </li>
        <li>
          <strong>New suggested reply:</strong> the same, for the draft Copilot wrote again with the agent&apos;s answers.
        </li>
        <li>
          <strong>Assigned to you:</strong> who assigned it, and the customer&apos;s latest message.
        </li>
        <li>
          <strong>Reply not delivered:</strong> where the reply was going and why it bounced. The agent retries it from the
          ticket.
        </li>
        <li>
          <strong>Your reply wasn&apos;t sent:</strong> why, what to do instead, and whether their words were kept on the
          ticket as an internal note. For a scheduled reply, &quot;Your scheduled reply wasn&apos;t sent&quot;, and for a
          &quot;send at …&quot; line it couldn&apos;t read, the line itself.
        </li>
        <li>
          <strong>Reply scheduled:</strong> when the reply goes, in the agent&apos;s time zone with its name (&quot;Wed,
          Nov 4, 09:00 EST&quot;), the reply, and that it isn&apos;t sent if the customer writes again or someone else
          replies first.
        </li>
        <li>
          <strong>Likely incident:</strong> the topic, how many customers opened how many tickets since when, what&apos;s
          usual at that time of day, and a link to those tickets in the inbox.
        </li>
      </ul>
      <p>
        Every alert has an HTML part, built with tables and inline styles for Gmail, Outlook and Apple Mail in light and
        dark mode, and a plain-text part. Everything a customer wrote (names, subjects, messages, filenames) is escaped.
      </p>

      <H2 id="replying">Replying from the alert</H2>
      <p>
        Each agent gets their own <Link href="/docs/email#reply-from-the-alert">reply addresses</Link>. On New ticket, New
        reply and New suggested reply, the Reply-To is that agent&apos;s: what they reply goes to the customer, and
        &quot;send&quot; alone sends the suggested reply. Edit and send and Answer open emails to their other two addresses.
        The alert says so under the suggested reply, and its footer says replies go to the customer and how to send
        later: a first line such as &quot;send tomorrow at 9:00&quot; <Link href="/docs/email#send-later">schedules the
        reply</Link>.
      </p>
      <ul>
        <li>
          Without reply addresses (no email channel has a <code>replyAddress</code>), alerts have no Reply-To, no Edit and
          send or Answer, and don&apos;t say replies reach the customer.
        </li>
        <li>
          Edit and send or Answer is left out when its link would be over 6,000 characters, too long for some mail apps.
          &quot;send&quot; still works.
        </li>
        <li>
          Once Autopilot has sent the reply, the alert doesn&apos;t offer to send it. A reply to it still reaches the inbox,
          which keeps the agent&apos;s words as a note and tells them why it wasn&apos;t sent.
        </li>
      </ul>

      <H2 id="threads-and-retries">Threads and retries</H2>
      <ul>
        <li>
          Every alert about a ticket has the same subject, <code>#42 · Payout not received</code>, and the same{" "}
          <code>References</code> and <code>In-Reply-To</code>, <code>&lt;ticket-&lt;id&gt;@&lt;threadDomain&gt;&gt;</code>,
          so mail apps keep them in one conversation.
        </li>
        <li>
          <code>Auto-Submitted: auto-generated</code> and <code>X-Auto-Response-Suppress: OOF, AutoReply</code> keep
          out-of-office replies away.
        </li>
        <li>
          Each email has an <code>idempotencyKey</code>: the same for the same message, draft or spike and agent.{" "}
          <code>resendSender</code> sends it as Resend&apos;s <code>Idempotency-Key</code>, so the same alert within 24
          hours is sent once. When Resend is busy (a rate limit, an outage) or can&apos;t be reached, it tries once more.
        </li>
        <li>
          Agents are emailed one at a time. A failure is logged and the others still get theirs, and the notifier never
          throws into the service.
        </li>
      </ul>

      <H2 id="other-providers">Other providers</H2>
      <p>
        <code>send</code> gets one <code>AlertEmail</code> per agent. Pass its fields to any provider:
      </p>
      <Code lang="ts" code={PROVIDER} />
      <Props
        rows={[
          { name: "to", type: "string", description: "The agent's email." },
          { name: "subject / html / text", type: "string", description: "The subject, and the alert as HTML and as plain text." },
          { name: "replyTo", type: "string | undefined", description: "This agent's reply address for this alert, on New ticket, New reply and New suggested reply. Unset without reply addresses, and on the other alerts." },
          { name: "headers", type: "Record<string, string>", description: "Threading and Auto-Submitted. Send them as they are." },
          { name: "idempotencyKey", type: "string", description: "The same on every attempt at this email. Pass it on if your provider takes one." },
        ]}
      />

      <H2 id="languages">Languages</H2>
      <p>
        Alerts come in English, French and Arabic. Arabic alerts read right to left, and each name and message keeps its
        own direction inside them. Dates and times are written the way each language writes them.
      </p>
      <Code lang="ts" code={LOCALE} />
      <Callout title="Add a language">
        Add a block for it to <code>alertMessages</code> in <code>lib/support/alerts/messages.ts</code>, under its
        language code. TypeScript lists every string it needs, and counts are functions, for each language&apos;s plural
        rules. Nothing else changes. Edit the same file to change the wording.
      </Callout>
    </DocsShell>
  );
}
