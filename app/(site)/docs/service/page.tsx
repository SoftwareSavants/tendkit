import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, Props } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "The service",
  description: "createSupport: storage, channels, team notifications, automatic replies and every option.",
  alternates: { canonical: "/docs/service" },
};

const SERVICE = `import { createSupport } from "@/lib/support/service";
import { createPostgresStore } from "@/lib/support/postgres/store";
import { resendChannel } from "@/lib/support/channels/resend";
import { directory } from "./directory";
import { storage } from "./storage";

export const support = () =>
  createSupport({
    store: createPostgresStore(db),
    storage,
    channels: [
      resendChannel({
        id: "email",
        apiKey: process.env.RESEND_API_KEY!,
        webhookSecret: process.env.RESEND_WEBHOOK_SECRET!,
        address: "support@acme.com",
        replyAddress: "support@in.acme.com",
      }),
    ],
    directory,
    notify: async (n) => {
      if (n.type === "ticket.created") await emailTeam("New ticket", n.ticket.subject);
    },
    acknowledgement: () => ({
      text: "Thanks for writing to Acme. We've received your message and will reply to this email.",
    }),
    fromName: "Acme Support",
    portalChannelId: "email",
    ignoreFrom: ["noreply@acme.com"],
  });`;

const STORAGE = `import type { AttachmentStorage } from "@/lib/support/service";

// S3, R2, Supabase Storage, a disk: anything that can store bytes and hand out a download link.
export const storage: AttachmentStorage = {
  async put(key, body, contentType) {
    await bucket.put(key, body, { contentType });
  },
  async get(key) {
    return new Uint8Array(await bucket.get(key).arrayBuffer());
  },
  async url(key, { filename, expiresInSeconds }) {
    // A short-lived link that downloads (Content-Disposition: attachment).
    return bucket.signedUrl(key, { expiresIn: expiresInSeconds, downloadAs: filename });
  },
};`;

const FOLLOW_UPS = `await support.updateFollowUpSettings({
  agentId: agent.id,
  enabled: true,
  steps: [
    {
      days: 3,
      text: "Hi {name}, I wanted to check in on this. Is there anything else we can help with?",
      translations: [{ locale: "fr", text: "Bonjour {name}, je reviens vers vous : pouvons-nous vous aider avec autre chose ?" }],
    },
    {
      days: 4,
      text: "Hi {name}, we haven't heard back, so we'll close this request for now. If you still need help, just reply to this message.",
      translations: [],
    },
  ],
  solveAfterDays: 0, // solved as the last one goes
});`;

const SLA = `await support.updateBusinessHours({
  agentId: agent.id,
  enabled: true,
  timeZone: "America/New_York",
  week: [[], ...Array(5).fill([{ from: "09:00", to: "17:00" }]), []], // Sunday first
  holidays: ["2026-12-25"],
});

await support.updateSlaSettings({
  agentId: agent.id,
  enabled: true,
  targets: { firstReply: 240, nextReply: 480, resolution: 2880 }, // business minutes
  rules: [
    { name: "Enterprise", when: { tier: "enterprise" }, targets: { firstReply: 60 } },
    { name: "WhatsApp", when: { channel: "whatsapp" }, targets: { firstReply: 30, nextReply: 60 } },
  ],
  warnAt: 80, // percent of a target gone
  escalate: { assignTo: "agent_priya", raiseUrgency: false },
});`;

export default function Service() {
  return (
    <DocsShell
      href="/docs/service"
      toc={[
        { id: "create-the-service", title: "Create the service" },
        { id: "options", title: "Options" },
        { id: "attachment-storage", title: "Attachment storage" },
        { id: "notifications", title: "Notifications" },
        { id: "automatic-replies", title: "Automatic replies" },
        { id: "methods", title: "Methods" },
        { id: "send-later", title: "Send later" },
        { id: "follow-ups", title: "Follow-ups" },
        { id: "slas", title: "SLAs and business hours" },
        { id: "errors", title: "Errors" },
      ]}
    >
      <H2 id="create-the-service">Create the service</H2>
      <p>
        <code>createSupport</code> returns the object your webhook route, scheduled job and API call. It holds no state of
        its own, so create it once per request (or once per worker) with your database client.
      </p>
      <Code title="lib/support/index.ts" lang="ts" code={SERVICE} />

      <H2 id="options">Options</H2>
      <Props
        rows={[
          { name: "store", type: "SupportStore", required: true, description: "createPostgresStore(db) or createD1Store(db)." },
          { name: "storage", type: "AttachmentStorage", required: true, description: "Where attachment bytes live. See below." },
          { name: "channels", type: "Channel[]", required: true, description: <>The adapters you use. Each needs a unique, permanent <code>id</code>.</> },
          { name: "directory", type: "SupportDirectory", required: true, description: <>Who people are. See <Link href="/docs/directory">Auth and directory</Link>.</> },
          { name: "notify", type: "(n) => Promise<void>", description: "Alerts to your team. Errors are logged, never thrown into ingestion." },
          { name: "acknowledgement", type: "(ctx) => { text } | null", description: "The automatic first reply to new tickets. Return null to skip one." },
          { name: "signature", type: "(agent) => string", default: "the agent's first name", description: "Appended to email replies only; the stored text stays what the agent wrote." },
          { name: "fromName", type: "string", description: 'The display name replies are sent as, such as "Acme Support".' },
          { name: "portalChannelId", type: "string", description: "The email channel that portal requests and contact forms reply on." },
          { name: "ignoreFrom", type: "string[]", description: "Senders whose mail never becomes a ticket, such as your app's no-reply address." },
          { name: "team", type: "{ addresses?, domains? }", default: "your agents' emails", description: <>Who counts as your team, besides your agents. See <Link href="/docs/email#team-email">Email from your team</Link>.</> },
          { name: "teamEmail", type: '"loop-in" | "customer"', default: '"loop-in"', description: "Whether a teammate's email to the support address hands the conversation to the inbox, or is handled like anyone else's." },
          { name: "replyAll", type: "boolean", default: "true", description: "Replies copy everyone else on the latest email, minus your addresses and your team. Agents can change it per reply." },
          { name: "reopenWindowDays", type: "number", default: "14", description: "A reply within this many days reopens a solved ticket; later replies open a new one that links back." },
          { name: "maxAttachmentBytes", type: "number", default: "25 MB", description: "Larger inbound files are skipped; larger uploads are refused." },
          { name: "timeZone", type: "string", default: '"UTC"', description: <>Your team&apos;s IANA time zone, such as &quot;America/New_York&quot;. An emailed &quot;send at 9&quot; is read in it for agents without a <code>timeZone</code> in your directory (see <a href="#send-later">Send later</a>), a follow-up due between 20:00 and 9:00 there waits until 9:00 (see <a href="#follow-ups">Follow-ups</a>), and it&apos;s the default for business hours (see <a href="#slas">SLAs and business hours</a>).</> },
          { name: "defaultRole", type: '"admin" | "agent" | "viewer"', default: '"admin"', description: <>The role of an agent your directory returns without one, so an inbox that upgrades without roles works as before. See <Link href="/docs/roles">Roles and audit log</Link>.</> },
          { name: "permissions", type: "{ [permission]: role[] }", description: <>Changes which roles may do what. Admins always keep every permission. See <Link href="/docs/roles#permissions">Permissions</Link>.</> },
          { name: "ai", type: "supportAi({ model, store, … })", description: <>Optional triage, summaries and suggested replies. See <Link href="/docs/ai">AI</Link>.</> },
          { name: "now", type: "() => Date", description: "For tests." },
          { name: "log", type: "(level, message, data) => void", default: "console", description: "Where warnings and errors go." },
        ]}
      />

      <H2 id="attachment-storage">Attachment storage</H2>
      <p>
        Inbound attachments are copied into your storage as they arrive, and agents upload files to replies and notes.
        Download links are created on demand and expire after five minutes.
      </p>
      <p>
        <Link href="/docs/storage">Storage</Link> has adapters for S3 and compatible stores, Supabase Storage and a folder
        on disk. Any other store takes three methods:
      </p>
      <Code title="lib/support/storage.ts" lang="ts" code={STORAGE} />
      <Callout title="Serve files as downloads">
        Customer files are untrusted. Make <code>url</code> return links that download rather than display, ideally from a
        different origin than your app, so an HTML or SVG attachment can never run as a page on your domain.
      </Callout>

      <H2 id="notifications">Notifications</H2>
      <p>
        <code>notify</code> receives one of these events. Send them however your team works: email, Slack, push.
      </p>
      <Props
        rows={[
          { name: "ticket.created", type: "{ ticket, message, contact, suggestion, replyAddresses }", description: "A new ticket, including ones opened from the portal. Not sent for automatic mail or tickets marked as spam. With Copilot drafting on arrival and defer, it waits for the draft (five minutes at most) and suggestion holds it; otherwise suggestion is null." },
          { name: "ticket.customer_replied", type: "{ ticket, message, contact, suggestion, replyAddresses }", description: "The customer wrote again. Usually goes to the assignee, or everyone when unassigned. Waits for the draft the same way." },
          { name: "ticket.assigned", type: "{ ticket, assigneeId, actorId }", description: "Someone assigned the ticket." },
          { name: "message.failed", type: "{ ticket, message }", description: "A reply bounced or couldn't be delivered; message.deliveryError says why." },
          { name: "insights.spike", type: "{ spike }", description: "With AI: many different customers raised one topic in a short window. Sent once per spike. See Insights." },
          { name: "ticket.redrafted", type: "{ ticket, message, contact, suggestion, agentId, replyAddresses }", description: "For agentId only: Copilot drafted again with the answers they emailed from an alert. Nothing was sent to the customer." },
          { name: "reply.not_sent", type: "{ ticket, agentId, reason, noted, via, error, from, command? }", description: "For agentId only, at their address from your directory, never at from: what was emailed to an alert's address, or a reply they scheduled (via \"scheduled\"), didn't reach the customer. reason says why, including wrong_sender, unverified and expired for mail that couldn't be trusted; from is the address it came from (null for emailed answers handled later and for scheduled replies); noted is true when their words were kept as an internal note; command is the \"send at …\" line when reason is unclear because of it." },
          { name: "reply.scheduled", type: "{ ticket, agentId, scheduledReply, timeZone }", description: "For agentId only: their email to an alert's address scheduled a reply. scheduledReply.sendAt is when it goes; timeZone is the one the time was read in, to show it." },
          { name: "sla.warning", type: "{ ticket, target, dueAt }", description: "An SLA target (firstReply, nextReply or resolution) is due soon: warnAt percent of it has gone. Once per target per ticket (per customer message for nextReply). See SLAs and business hours." },
          { name: "sla.breached", type: "{ ticket, target, dueAt, escalated }", description: "A target was missed at dueAt while its clock ran. escalated: { assignedTo, urgency }, what your escalation did (null when nothing). Once per target per ticket. Usually goes to the assignee, or everyone when unassigned." },
          { name: "ticket.solved_by_follow_ups", type: "{ ticket, followUps }", description: "The customer stayed quiet through the ticket's follow-ups and the sequence solved it. followUps is how many went out. emailAlerts doesn't email it." },
        ]}
      />
      <p>
        Switch on <code>type</code> and ignore the types you don&apos;t handle: later versions add new ones. For all of
        them by email, in each agent&apos;s language, pass <code>emailAlerts</code>: see{" "}
        <Link href="/docs/alerts">Alert emails</Link>. To let agents answer from your own alerts, see{" "}
        <a href="/docs/email#reply-from-the-alert">Reply from the alert</a>.
      </p>

      <H2 id="automatic-replies">Automatic replies</H2>
      <p>
        <code>acknowledgement</code> runs for new tickets from senders your directory matched to a customer. Strangers, spam
        and spoofed senders never get one, so the inbox can&apos;t be used to send mail to arbitrary addresses. The reply
        carries <code>Auto-Submitted: auto-replied</code> so other systems don&apos;t answer it.
      </p>

      <H2 id="methods">Methods</H2>
      <p>
        What the service returns. The <Link href="/docs/api">API route</Link> serves the agent methods and the portal
        behind your sign-in; on your own API, call them with the signed-in agent or customer from your session. Every
        write checks that agent&apos;s role and throws <code>forbidden</code> when it doesn&apos;t allow it (see{" "}
        <Link href="/docs/roles">Roles and audit log</Link>), and takes an optional <code>context</code>,{" "}
        <code>{"{ ip, userAgent }"}</code>, for the audit log.
      </p>
      <Props
        rows={[
          { name: "handleWebhook", type: "(channelId, request) => Response", description: <>For your webhook route. See <Link href="/docs/webhooks">Webhooks</Link>.</> },
          { name: "runScheduled", type: "() => Promise<summary>", description: "Polls channels, renews subscriptions, sends scheduled replies and follow-ups that are due, warns of SLA targets due soon and escalates missed ones, fails sends that never finished, removes alert reply addresses older than 90 days (they work for 30) and audit log entries past their retention. With AI, also retries answers emailed to an alert, sends alerts that waited five minutes for their draft, handles queued messages, the daily knowledge sync and memory review, held Autopilot replies, the spike check, and outreach that is waiting to be drafted or due to send." },
          { name: "ingest", type: "(channelId, event)", description: "Feed an event directly, for tests or custom transports." },
          { name: "listTickets / getTicket / counts", type: "", description: "What the inbox and ticket screens read. getTicket includes accountFacts from your directory's describeCustomer." },
          { name: "reply / retry / addNote", type: "", description: "Send a reply (status and attachments included), retry a failed one, or add an internal note." },
          { name: "scheduleReply / editScheduledReply / sendScheduledReply / cancelScheduledReply", type: "", description: <>A reply that waits for a better time. See <a href="#send-later">Send later</a>.</> },
          { name: "getFollowUpSettings / updateFollowUpSettings / setFollowUp", type: "", description: <>Follow-ups to customers who went quiet, and a ticket&apos;s own. See <a href="#follow-ups">Follow-ups</a>.</> },
          { name: "saved replies, macros, tags, fields", type: "", description: <>listSavedReplies, saveSavedReply, applyMacro, setTags, setField and the rest. See <Link href="/docs/library#methods">Saved replies, macros, tags and fields</Link>.</> },
          { name: "getBusinessHours / updateBusinessHours / getSlaSettings / updateSlaSettings", type: "", description: <>When your team is open, and its reply and resolution targets. See <a href="#slas">SLAs and business hours</a>.</> },
          { name: "startTicket", type: "({ to, text, agentId, channelId?, customerId?, cc?, subject?, attachmentIds? }) => { ticket, message }", description: <>Opens a ticket by writing to a customer first: Waiting on customer, assigned to the agent, sent like a reply. <code>to</code> is <code>{"{ contactId }"}</code> or <code>{"{ address, name? }"}</code>. See <Link href="/docs/proactive#start-a-conversation">Start a conversation</Link>.</> },
          { name: "listChannels", type: "() => { id, kind, address, identityKind, capabilities, startBlockedReason, default }[]", description: <>Your channels, with whether your team can write first on each (<code>startBlockedReason</code> is null, &quot;needs_template&quot; or &quot;not_supported&quot;) and which one a new conversation uses by default.</> },
          { name: "listContacts", type: "({ customerId?, search?, limit? }) => { id, name, identities, customer }[]", description: "A customer's people, or the people matching a search: who a new conversation can go to. Blocked people are left out. Empty without a customer or a search; limit defaults to 20, at most 50." },
          { name: "signal", type: "({ customerId, kind, title, facts?, dedupeKey?, to? }) => SignalResult", description: <>Something your product noticed that a customer should hear about. With AI it becomes a drafted message in the Outreach queue; the result is proposed, duplicate or suppressed with a reason. Without AI it answers suppressed with &quot;unavailable&quot;. See <Link href="/docs/proactive#signals">Signals</Link>.</> },
          { name: "assign / setStatus / linkCustomer", type: "", description: "Assignment, status (open, waiting, solved, spam) and linking a sender to a customer." },
          { name: "changeContact", type: "({ ticketId, address, actorId })", description: "Makes someone else the ticket's contact. Replies go to them, and they're matched to an account as usual." },
          { name: "uploadAttachment / attachmentUrl", type: "", description: "Agent uploads, and short-lived download links with access checks. uploadAttachment takes ticketId: null for a file that startTicket is about to send; only its uploader can send it." },
          { name: "searchCustomers / listAgents / markRead", type: "", description: "Pickers and read state per agent." },
          { name: "portal.list / get / create / reply / upload", type: "", description: <>The customer portal. See <Link href="/docs/portal">Customer portal</Link>.</> },
          { name: "portal.ask / rateAnswer / escalate", type: "", description: <>With AI: the portal&apos;s Ask box, its thumbs and its hand-off to a ticket. See <Link href="/docs/proactive#self-serve">Self-serve</Link>.</> },
          { name: "listAudit / exportAudit / getAuditSettings / updateAuditSettings", type: "", description: <>The audit log, for admins. See <Link href="/docs/roles#audit-log">Audit log</Link>.</> },
          { name: "access / recordRefusedSignIn", type: "", description: <>An agent&apos;s role and permissions, for your screens; and recording a signed-in person who isn&apos;t on the team. See <Link href="/docs/roles">Roles and audit log</Link>.</> },
          { name: "ai.*", type: "", description: <>Only when <code>ai</code> is configured. See <Link href="/docs/ai#methods">AI</Link>.</> },
        ]}
      />

      <H2 id="send-later">Send later</H2>
      <p>
        An agent can schedule a reply instead of sending it. <code>scheduleReply</code> takes what <code>reply</code>{" "}
        takes (<code>ticketId</code>, <code>agentId</code>, <code>text</code>, <code>attachmentIds</code>,{" "}
        <code>status</code>, <code>cc</code>, <code>suggestionId</code>) and <code>sendAt</code>, a <code>Date</code>{" "}
        in the future and at most 30 days ahead. It is checked as a reply would be now, and refused if the
        channel&apos;s reply window closes before <code>sendAt</code>. Each agent has at most one scheduled reply per
        ticket; a second is refused, so edit the first.
      </p>
      <p>
        <code>runScheduled</code> sends what is due through <code>reply</code>, so signatures, copies, attachments,
        delivery tracking and Autopilot behave as for any reply, and it goes as its author&apos;s. Each reply is claimed
        before it&apos;s sent, so two runs that overlap never both send it. At its time it is not sent, but kept as the
        author&apos;s internal note, when the customer wrote, or someone else replied, after it was scheduled or last
        edited, or when the inbox refuses it (the channel is gone, the ticket was marked as spam). The author gets{" "}
        <code>reply.not_sent</code> with <code>via: &quot;scheduled&quot;</code>. When the channel doesn&apos;t take
        it, it is on the ticket marked failed, to retry, and the author is told the same way.
      </p>
      <Props
        rows={[
          { name: "scheduleReply", type: "({ ticketId, agentId, text, sendAt, attachmentIds?, status?, cc?, suggestionId? }) => ScheduledReply", description: "Keeps the reply until sendAt. A reply Autopilot was holding on the ticket no longer goes." },
          { name: "editScheduledReply", type: "({ id, agentId, text?, sendAt?, attachmentIds?, status?, cc? }) => ScheduledReply", description: "Any agent may. It stays its author's. What was written on the ticket before the edit no longer holds it back." },
          { name: "sendScheduledReply", type: "({ id, agentId }) => { message, ticket }", description: "Sends it now, as its author's, without the checks above: the agent is looking at the ticket." },
          { name: "cancelScheduledReply", type: "({ id, agentId })", description: "Removes it. Its text is gone." },
        ]}
      />
      <p>
        <code>getTicket</code> returns them as <code>scheduledReplies</code>, soonest first, each with its{" "}
        <code>author</code> and <code>attachments</code>, and <code>listTickets</code> gives each ticket{" "}
        <code>scheduledAt</code>, so others can see it is answered. While a run sends one its <code>state</code> is{" "}
        <code>&quot;sending&quot;</code>, and it can&apos;t be changed. Agents can also schedule from the alert email:
        see <a href="/docs/email#send-later">Send later by email</a>.
      </p>

      <H2 id="follow-ups">Follow-ups</H2>
      <p>
        When a ticket waits on the customer and they go quiet, the inbox can follow up for your team: up to three
        messages, each a number of days after the one before, and then, if you choose, solve the ticket. It works
        without AI. The settings are your team&apos;s, kept in the core store, and start off.
      </p>
      <Code title="Two follow-ups, then solve" lang="ts" code={FOLLOW_UPS} />
      <Props
        rows={[
          { name: "enabled", type: "boolean", default: "false", description: "Tickets waiting on the customer after a reply from your team." },
          { name: "started", type: "boolean", default: "false", description: "Conversations your team started (startTicket, outreach) that the receiver never answered." },
          { name: "steps", type: "{ days, text, translations }[]", required: true, description: "One to three. days (1 to 30) counts from your team's previous message: the reply for the first, the follow-up before it for the others. text may hold {name} (the customer's first name), {agent} (the first name it's signed with) and {ticket} (the subject); a placeholder with nothing to fill it goes, with the space before it. translations: { locale, text }[]; the contact's locale picks one (pt-BR, then pt), anyone else gets text." },
          { name: "solveAfterDays", type: "number | null", default: "0", description: "After the last step: null leaves the ticket waiting, 0 solves it as the last follow-up goes, 1 to 30 solves it that many days later if nobody replied." },
        ]}
      />
      <p>
        <code>runScheduled</code> sends what is due through the same path as Autopilot&apos;s replies: from your team
        (no author), to whoever a reply goes to with its copies, threaded in the conversation, signed on email like the
        agent on the ticket (its assignee, else the agent who wrote last). It goes only on tickets in Waiting with a last
        message from your team, counting from it, and never while a reply is scheduled on the ticket: once that goes,
        they count from it. A message from the customer moves the ticket to Open and stops them; any reply from your
        team starts again at the first step. A step due between 20:00 and 9:00 in your <code>timeZone</code> waits until
        9:00, or, with <a href="#slas">business hours</a> on, until your next opening. Each step is claimed before it is sent, so two runs that overlap never both send it, and a step is never
        sent twice: one the channel didn&apos;t take stays on the ticket marked failed, to retry, and the ticket
        isn&apos;t solved then. When a step can&apos;t go (the channel&apos;s reply window has closed, as WhatsApp&apos;s
        24 hours, the channel is gone, there is no address, or the text is too long), nothing is sent, the ticket says
        why once, and its follow-ups stop until your team replies again.
      </p>
      <Props
        rows={[
          { name: "getFollowUpSettings", type: "() => FollowUpSettings", description: "As saved, else the defaults: off, with two steps (3 days, then 4) ready to switch on." },
          { name: "updateFollowUpSettings", type: "({ agentId, enabled?, started?, steps?, solveAfterDays? }) => FollowUpSettings", description: "What's given replaces what's saved. Refused with a message when a step has no text, there are more than three, or days are out of range. Every ticket's next follow-up is worked out again." },
          { name: "setFollowUp", type: "({ ticketId, agentId, off?, at? }) => FollowUpView | null", description: "off: turns them off on this ticket, through any later reply, until someone turns them on. at: when the next one goes, within 30 days, instead of the schedule; null goes back to it. A new reply from your team forgets at. Each change is an event on the ticket." },
        ]}
      />
      <p>
        <code>getTicket</code> returns <code>followUp</code>, null when your settings send none for a ticket like it:{" "}
        <code>next</code> (<code>{"{ action: \"send\", step, of, at, solve }"}</code> or{" "}
        <code>{"{ action: \"solve\", at }"}</code>, or null), <code>off</code>, <code>changed</code> (an agent chose{" "}
        <code>at</code>), <code>stopped</code> (why), <code>sent</code> and <code>held</code> (a reply is scheduled).{" "}
        <code>listTickets</code> gives each ticket <code>followUpAt</code>. On the timeline, a follow-up is a message with
        no author and a <code>follow_up_sent</code> event (<code>messageId</code>, <code>step</code>, <code>of</code>); a
        step that couldn&apos;t go is <code>follow_up_skipped</code>, an agent&apos;s change{" "}
        <code>follow_ups_changed</code>, and solving a <code>status_changed</code> event with no actor and{" "}
        <code>by: &quot;follow_ups&quot;</code>. Then <code>notify</code> gets <code>ticket.solved_by_follow_ups</code>.
        Follow-ups need <code>0013_follow_ups.sql</code>: see <Link href="/docs/upgrading">Upgrading</Link>.
      </p>
      <Callout title="Not yet: follow-ups Copilot writes">
        Each step is a template your team writes. Drafting a step from the conversation with Copilot, held for an
        agent to approve, is planned and not built.
      </Callout>

      <H2 id="slas">SLAs and business hours</H2>
      <p>
        Business hours say when your team is open; SLA targets say how fast each ticket should get its first reply,
        each next reply and its resolution. Both are your team&apos;s settings, kept in the core store, and start off:
        until you switch them on, nothing changes. They work without AI.
      </p>
      <Code title="Weekdays 9 to 5 in New York, and faster targets for some tickets" lang="ts" code={SLA} />
      <Props
        rows={[
          { name: "hours.enabled", type: "boolean", default: "false", description: "SLA clocks count only open time, follow-ups due while you're closed go at the next opening, and Send later offers it." },
          { name: "hours.timeZone", type: "string | null", default: "null", description: "An IANA time zone. Null: createSupport's timeZone." },
          { name: "hours.week", type: "{ from, to }[][]", required: true, description: "Seven days, Sunday first, each with up to four ranges in 24-hour \"HH:MM\". A day with none is closed. A range that ends before it starts, or at 24:00, runs past midnight. Ranges can't overlap. Daylight saving time is handled: 9:00 is 9:00 all year." },
          { name: "hours.holidays", type: "string[]", default: "[]", description: "Dates (\"YYYY-MM-DD\") you're closed, up to 200. A range that starts on one doesn't open." },
          { name: "sla.enabled", type: "boolean", default: "false", description: "Track targets. Tickets already open when you switch it on count from that moment." },
          { name: "sla.targets", type: "{ firstReply, nextReply, resolution }", required: true, description: "Business minutes, 1 to 43,200, or null for no target. Defaults: 4, 8 and 72 hours." },
          { name: "sla.rules", type: "{ name, when, targets }[]", default: "[]", description: "Up to 20, checked in order: the first whose when matches gives its targets, a target it leaves out is the default. when takes urgency (needs AI), channel (a channel's id or kind) and tier (the customer's, from your directory's getCustomers), all of which must match, ignoring case." },
          { name: "sla.warnAt", type: "number | null", default: "80", description: "Send sla.warning when this percent of a target has gone, 50 to 95. Null: no warnings." },
          { name: "sla.escalate", type: "{ assignTo, raiseUrgency }", default: "{ null, false }", description: "When a target is missed: assign the ticket to this agent (who must be on your team), and raise its urgency one step (needs AI). Recorded in the audit log as the system." },
        ]}
      />
      <p>
        Each ticket has up to three clocks. First reply runs from the customer&apos;s first message to your team&apos;s
        first reply (a conversation your team started has none); next reply runs from a customer message that came after
        a reply to the reply after it; resolution runs until the ticket is solved and carries on if it&apos;s reopened.
        A clock runs only while the ticket is Open: waiting on the customer pauses it, and so do Solved and Spam. The
        clocks move with every change to the ticket, and <code>runScheduled</code> catches the rest: it sends{" "}
        <code>sla.warning</code> and <code>sla.breached</code>, each once per target (once per next reply), even when two
        runs overlap, and escalates. A missed target is a <code>sla_breached</code> event on the ticket. A target met
        late is recorded but not announced. The customer&apos;s <code>tier</code> is an optional field your directory
        returns from <code>getCustomers</code>.
      </p>
      <Props
        rows={[
          { name: "getBusinessHours / getSlaSettings", type: "() => BusinessHours | SlaSettings", description: "As saved, else the defaults: off, with weekdays 9:00 to 17:00 and the default targets ready to switch on." },
          { name: "updateBusinessHours", type: "({ agentId, enabled?, timeZone?, week?, holidays? }) => BusinessHours", description: "Needs the settings permission. What's given replaces what's saved. Refused with a message when the time zone is unknown, a time isn't HH:MM, ranges overlap, or a date isn't valid." },
          { name: "updateSlaSettings", type: "({ agentId, enabled?, targets?, rules?, warnAt?, escalate? }) => SlaSettings", description: "Needs the settings permission. Refused with a message when a target is out of range, a rule has no condition, or assignTo isn't on your team. SlaSettings.since is when SLAs were last switched on." },
        ]}
      />
      <p>
        <code>getTicket</code> returns <code>sla</code> (null while SLAs are off): <code>rule</code> (the matching
        rule&apos;s name, or null), <code>clocks</code> (each <code>{"{ target, minutes, state, dueAt, leftMinutes, metAt, breachedAt }"}</code>,
        state <code>&quot;running&quot;</code>, <code>&quot;paused&quot;</code>, <code>&quot;met&quot;</code> or{" "}
        <code>&quot;breached&quot;</code>) and <code>current</code>, the one due soonest or missed. It also returns{" "}
        <code>nextOpeningAt</code>, when you open next if you&apos;re closed now. <code>listTickets</code> gives each
        ticket <code>sla</code>, its current clock, and <code>stats</code> gives <code>sla</code>: targets met and missed
        by tickets opened in the period, and the period before. SLAs need <code>0015_sla.sql</code>: see{" "}
        <Link href="/docs/upgrading">Upgrading</Link>.
      </p>
      <Callout title="Not yet: a schedule per team">
        One schedule covers your whole team. Hours for each team or brand come with teams.
      </Callout>

      <H2 id="errors">Errors</H2>
      <p>
        Methods throw <code>SupportError</code> with a <code>code</code> of <code>not_found</code>, <code>forbidden</code>,{" "}
        <code>invalid</code>, <code>reply_window_closed</code> or <code>too_large</code>, and a message written for the
        person using the screen. A role that doesn&apos;t allow a write gets <code>forbidden</code>, such as
        &quot;Viewers can&apos;t reply to customers. Ask an admin.&quot; The <Link href="/docs/api#errors">API route</Link> answers each code with its own
        status; on your own API, map it to your error type and show the message as is.
      </p>
    </DocsShell>
  );
}
