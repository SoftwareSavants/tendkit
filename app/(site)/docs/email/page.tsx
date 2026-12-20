import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, Step, Steps } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Email setup",
  description: "Receiving domains, threading, trimming, replying from the alert, automatic mail and sender authentication.",
  alternates: { canonical: "/docs/email" },
};

const ALERT = `import { answerMailto, draftMailto } from "@/lib/support/address";

notify: async (n) => {
  if (n.type !== "ticket.created" && n.type !== "ticket.customer_replied") return;
  // One subject for every alert of a ticket, so mail apps keep them in one thread.
  const subject = \`#\${n.ticket.number} · \${n.ticket.subject ?? ""}\`;
  for (const agent of await agentsToAlert(n.ticket)) {
    const addresses = await n.replyAddresses(agent.id);
    const draft = n.suggestion?.text;
    await sendAlert({
      to: agent.email,
      subject,
      replyTo: addresses?.reply,
      headers: { "Auto-Submitted": "auto-generated", References: \`<ticket-\${n.ticket.id}@acme.com>\` },
      message: n.message.text,
      draft,
      // Null when there's no draft or the link would be too long: "send" still works.
      editAndSend: addresses?.draft && draft ? draftMailto(addresses.draft, subject, draft) : null,
      answer: addresses?.answer ? answerMailto(addresses.answer, subject, n.suggestion!.questions) : null,
    });
  }
},`;

export default function Email() {
  return (
    <DocsShell
      href="/docs/email"
      toc={[
        { id: "keep-your-mailbox", title: "Keep your mailbox" },
        { id: "threading", title: "Threading" },
        { id: "copies", title: "Copies" },
        { id: "team-email", title: "Email from your team" },
        { id: "reply-from-the-alert", title: "Reply from the alert" },
        { id: "send-later", title: "Send later by email" },
        { id: "what-the-ticket-shows", title: "What the ticket shows" },
        { id: "automatic-mail", title: "Automatic mail" },
        { id: "authentication", title: "Sender authentication" },
        { id: "deliverability", title: "Deliverability" },
      ]}
    >
      <H2 id="keep-your-mailbox">Keep your mailbox</H2>
      <p>
        You don&apos;t have to move <code>support@acme.com</code>. With an adapter that receives on its own domain (Resend),
        keep the mailbox where it is and copy its mail to a receiving subdomain:
      </p>
      <Steps>
        <Step title="Add a receiving subdomain">
          <p className="text-muted-foreground">
            For example <code>in.acme.com</code>, with its MX record pointing at your provider. The apex domain&apos;s MX
            stays on Microsoft 365 or Google Workspace.
          </p>
        </Step>
        <Step title="Copy support@ to it">
          <p className="text-muted-foreground">
            In Exchange, a mail flow rule: when the recipient (or, for a group, the To or Cc box) is{" "}
            <code>support@acme.com</code>, Bcc <code>support@in.acme.com</code>. In Google Workspace, a routing rule that
            adds a recipient. Your mailbox keeps its copy.
          </p>
        </Step>
        <Step title="Use the subdomain as replyAddress">
          <p className="text-muted-foreground">
            Replies go out from <code>support@acme.com</code> with a reply address on the subdomain, so answers come straight
            back to the ticket.
          </p>
        </Step>
      </Steps>
      <p>
        Prefer one place for everything? The <Link href="/docs/channels/microsoft365">Microsoft 365</Link> and{" "}
        <Link href="/docs/channels/gmail">Gmail</Link> adapters read and send from the mailbox itself, and record replies
        your team sends from Outlook or Gmail on the ticket.
      </p>

      <H2 id="threading">Threading</H2>
      <p>A message joins an existing ticket when, in this order:</p>
      <ul>
        <li>
          it was sent to the ticket&apos;s reply address, <code>support+t-&lt;token&gt;@in.acme.com</code>, which survives
          mail clients that drop headers;
        </li>
        <li>
          its <code>In-Reply-To</code> or <code>References</code> headers name a message on the ticket;
        </li>
        <li>the provider says it belongs to the same thread (Gmail, Microsoft 365);</li>
        <li>for SMS, WhatsApp and Telegram, it comes from the same person on the same channel.</li>
      </ul>
      <p>
        The sender must be the ticket&apos;s contact, someone at the same customer, or someone already on the conversation
        (copied on one of its emails). Anyone else opens a new ticket.
      </p>
      <p>
        A reply to a solved ticket reopens it within <code>reopenWindowDays</code> (14 by default); after that it opens a
        new ticket that links back.
      </p>

      <H2 id="copies">Copies</H2>
      <p>
        A reply goes to whoever wrote last and copies everyone else on the latest email, minus your own addresses and your
        team. Agents can remove or add people in the composer before sending, and the next reply keeps their list. Set{" "}
        <code>replyAll: false</code> to send to the customer alone by default.
      </p>

      <H2 id="team-email">Email from your team</H2>
      <p>
        Your team is your agents&apos; email addresses (from <code>listAgents</code>), plus any addresses and domains in the{" "}
        <code>team</code> option. With <code>teamEmail: &quot;loop-in&quot;</code>, the default, a teammate can hand a
        conversation to the inbox from their own mailbox:
      </p>
      <ul>
        <li>
          <strong>Reply to a customer and add the support address.</strong> The customer becomes the ticket&apos;s contact.
          Their email, read from the quote, and the teammate&apos;s reply both appear on the ticket. Nothing is sent: the
          teammate&apos;s mail client already delivered it.
        </li>
        <li>
          <strong>Forward a customer&apos;s email to the support address.</strong> The forwarded email&apos;s sender
          becomes the contact, and what the teammate wrote above it becomes an internal note.
        </li>
        <li>
          <strong>Reply on an existing ticket.</strong> An email to the customer is recorded as the teammate&apos;s reply;
          one to the support address alone becomes an internal note.
        </li>
      </ul>
      <p>
        Quotes are read from Outlook&apos;s From/Sent block, Gmail&apos;s &quot;On … wrote:&quot; line and Apple
        Mail&apos;s forwards. A hand-off gets no acknowledgement. Team mail that fails authentication is handled like
        anyone else&apos;s, and <code>teamEmail: &quot;customer&quot;</code> turns this off. When a ticket still ends up
        under the wrong person, <strong>Change contact</strong> on the ticket moves it.
      </p>

      <H2 id="reply-from-the-alert">Reply from the alert</H2>
      <p>
        Agents can answer a customer from the alert email itself. <code>ticket.created</code> and{" "}
        <code>ticket.customer_replied</code> carry <code>replyAddresses(agentId)</code>: addresses made for that agent on
        your <code>replyAddress</code>, like <code>support+a-&lt;token&gt;@in.acme.com</code>, or null when no email channel
        has a <code>replyAddress</code> or the agent has no email.
      </p>
      <ul>
        <li>
          <strong>reply</strong>, the alert&apos;s Reply-To. What the agent writes above the quoted alert goes to the
          customer through the same <code>reply</code> as the inbox&apos;s Send: signature, thread, copies and status are
          the same. &quot;send&quot; on its own (any case, with punctuation, or &quot;envoyer&quot;, &quot;إرسال&quot;,
          &quot;أرسل&quot;) sends the suggested reply as it is.
        </li>
        <li>
          <strong>draft</strong>, for an Edit and send link. <code>draftMailto</code> opens an email with the draft in it,
          ending with a <code>-- </code> line. What arrives above that line is sent, linked to the suggestion, so Copilot
          learns from the edit.
        </li>
        <li>
          <strong>answer</strong>, for an Answer link, when the suggestion has questions. <code>answerMailto</code> opens an
          email with the questions numbered. Copilot matches the answers to the questions in any format, keeps them as
          approved answers, drafts again and sends <code>ticket.redrafted</code> to that agent. Nothing reaches the
          customer. The answers are kept on the address until that&apos;s done, so a request cut short or a model error
          doesn&apos;t lose them: <code>runScheduled</code> tries again after two minutes, three tries in all, then tells
          the agent with <code>reply.not_sent</code> and keeps the answers as their note.
        </li>
      </ul>
      <p>
        <Link href="/docs/alerts">Alert emails</Link> send these for you, with Edit and send and Answer, in each
        agent&apos;s language. To build your own:
      </p>
      <Code lang="ts" code={ALERT} />
      <Callout title="Only the agent, only from their mailbox">
        An email to these addresses counts when it comes from that agent&apos;s email in <code>listAgents</code>, passes
        authentication, isn&apos;t automated mail such as an out-of-office, and the alert is under 30 days old. When the
        sender, the authentication or the age is wrong, nothing is sent or kept and <code>reply.not_sent</code> tells that
        agent why (<code>wrong_sender</code>, <code>unverified</code>, <code>expired</code>, with the address it came
        from), at their own address. Never email <code>from</code>: whoever sent it may have forged it. Automated mail,
        and mail to an address that doesn&apos;t exist or is over 90 days old, is dropped without a word.
      </Callout>
      <p>
        A reply isn&apos;t sent when the customer wrote again after the message the alert was about, when someone else
        replied after it (another agent, or Autopilot), when nothing was written above the quote, or for &quot;send&quot;
        with no suggested reply. The agent&apos;s words are kept on the ticket as their internal note, and{" "}
        <code>reply.not_sent</code> tells them why. Their own earlier reply doesn&apos;t hold the next: a follow-up to the
        same alert goes too, and the same email delivered twice goes once. A suggested reply goes out once, though:
        after it went out, &quot;send&quot; sends nothing (<code>no_draft</code>) and an Edit and send of it is kept as
        their note (<code>draft_sent</code>). Files attached to the email go with the reply;
        pictures in its body, such as a signature&apos;s logo, don&apos;t. A plain reply also takes over a reply Autopilot
        is holding.
      </p>
      <p>
        Apply <code>0010_reply_by_email</code>, and with Copilot <code>0011_alerts</code>. With Copilot drafting on arrival
        and <code>defer</code>, the alert waits for the draft, five minutes at most, so it can carry it.
      </p>

      <H2 id="send-later">Send later by email</H2>
      <p>
        A reply to the alert, or an Edit and send, whose first line is a time schedules the rest of the email instead
        of sending it (see <Link href="/docs/service#send-later">Send later</Link>). On its own, the line schedules the
        suggested reply as it is.
      </p>
      <Code
        title="The agent's reply"
        code={`send tomorrow at 9

Hi Emma, your payout left on Monday and reaches your bank by Thursday.`}
      />
      <ul>
        <li>
          <strong>English:</strong> &quot;send at 9&quot;, &quot;send at 9:30&quot;, &quot;send at 2pm&quot;, &quot;send
          tomorrow&quot;, &quot;send tomorrow at 14:00&quot;, &quot;send monday 9am&quot;, &quot;send today at 17:00&quot;.
        </li>
        <li>
          <strong>French:</strong> &quot;envoyer à 9h&quot;, &quot;envoyer demain à 9h30&quot;, &quot;envoyer lundi
          14h&quot;.
        </li>
        <li>
          <strong>Arabic:</strong> &quot;أرسل الساعة 9&quot;, &quot;أرسل غدا الساعة 9&quot;, &quot;أرسل يوم الاثنين الساعة 9
          صباحا&quot;, with Arabic or Latin digits.
        </li>
      </ul>
      <p>
        Times use a 24-hour clock unless they say am or pm (or صباحا, مساء), in the agent&apos;s <code>timeZone</code>{" "}
        from your directory, else <code>createSupport</code>&apos;s <code>timeZone</code>, else UTC. A day without a time
        means 9:00. A time that has passed today means tomorrow. Across a daylight saving change the clock time is kept,
        and a time the clocks skip moves on by the hour skipped.
      </p>
      <p>
        The agent gets <code>reply.scheduled</code> saying when it goes, and it replaces a reply they had scheduled on
        the ticket. A line that names a day or time but can&apos;t be read for sure schedules nothing:
        anything else on it (&quot;send tomorrow at 9 please&quot;), a time that doesn&apos;t exist, today at a time that
        has passed, or today&apos;s weekday (&quot;send monday&quot; on a Monday). Their words are kept as their note,
        and <code>reply.not_sent</code> says <code>unclear</code>, with the line as <code>command</code>. The checks of a
        reply sent now apply first: a reply that would cross another isn&apos;t scheduled.
      </p>

      <H2 id="what-the-ticket-shows">What the ticket shows</H2>
      <p>
        Only what the person wrote this time. Quoted history is cut at reply headers in English, French and Arabic, and at
        Outlook&apos;s From/Sent blocks. Signatures are removed when the mail client marks them (Outlook, Outlook mobile,
        Gmail, Thunderbird), and the &quot;Sent from my iPhone&quot; lines are dropped. The full message stays one click
        away, and HTML email renders sanitized in a sandboxed frame with remote images off until an agent allows them.
      </p>

      <H2 id="automatic-mail">Automatic mail</H2>
      <p>
        Out-of-office replies, bounces, mailing lists and other automated mail (detected from <code>Auto-Submitted</code>,{" "}
        <code>Precedence</code>, list headers, null return paths and delivery reports) are recorded on the ticket but never
        reopen it, notify anyone or get an acknowledgement. Mail from your own addresses and from <code>ignoreFrom</code> is
        dropped, so a copy rule can&apos;t loop.
      </p>

      <H2 id="authentication">Sender authentication</H2>
      <Callout title="Spoofing doesn't get anyone into an account">
        When the receiving provider reports that a message failed DMARC, or failed both SPF and DKIM, Tendkit treats the
        sender as untrusted: it isn&apos;t matched to an account, gets no automatic reply, and can only join a ticket through
        the reply address token.
      </Callout>

      <H2 id="deliverability">Deliverability</H2>
      <p>
        Replies are sent from your domain, so it needs SPF, DKIM and a DMARC record for every service that sends as it
        (your mailbox provider and your sending provider). Acknowledgements carry <code>Auto-Submitted: auto-replied</code>{" "}
        so other auto-responders don&apos;t answer them.
      </p>
    </DocsShell>
  );
}
