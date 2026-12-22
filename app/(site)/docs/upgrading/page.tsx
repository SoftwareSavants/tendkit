import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { DocsShell, H2 } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Upgrading",
  description: "Take upstream Tendkit fixes into code you've copied and changed.",
  alternates: { canonical: "/docs/upgrading" },
};

export default function Upgrading() {
  return (
    <DocsShell
      href="/docs/upgrading"
      toc={[
        { id: "see-what-changed", title: "See what changed" },
        { id: "keep-diffs-small", title: "Keep diffs small" },
        { id: "schema-changes", title: "Schema changes" },
        { id: "library", title: "Taking saved replies, macros, tags and fields" },
        { id: "slas", title: "Taking SLAs and business hours" },
        { id: "roles", title: "Taking roles and the audit log" },
        { id: "follow-ups", title: "Taking follow-ups" },
        { id: "send-later", title: "Taking send later" },
        { id: "reply-from-the-alert", title: "Taking reply from the alert" },
        { id: "proactive", title: "Taking Proactive and self-serve" },
      ]}
    >
      <p>Copied code doesn&apos;t update itself. That&apos;s the point: you choose what to take, and when.</p>

      <H2 id="see-what-changed">See what changed</H2>
      <Code title="Terminal" lang="bash" code={`npx shadcn@latest add @tendkit/support --diff\nnpx shadcn@latest add @tendkit/channel-resend --diff`} />
      <p>Apply the parts you want. The GitHub history explains why each change was made.</p>

      <H2 id="keep-diffs-small">Keep diffs small</H2>
      <ul>
        <li>
          Keep the engine files (<code>service.ts</code>, <code>text.ts</code>, <code>channels/*</code>) as they are.
          Product logic belongs in your directory, notifier, storage and API.
        </li>
        <li>Wrap the screens instead of editing them where you can: your provider, pages and customer panel.</li>
        <li>When you do change a shared file, a short comment marking why makes the next diff easy to read.</li>
      </ul>

      <H2 id="schema-changes">Schema changes</H2>
      <p>
        When an update changes the support schema, regenerate your migration with Drizzle and review it like any other.
        Tendkit never migrates your database for you.
      </p>
      <p>
        Each schema change also ships as a numbered reference migration next to your store, so you can see exactly what
        an update adds: <code>0001_ai.sql</code> for the AI tables, <code>0002_memory.sql</code> for AI memory (approved
        answers, corrections, guidance suggestions and gaps, plus two columns on <code>support_ai_settings</code>),{" "}
        <code>0003_actions.sql</code> for AI actions (the <code>support_action_runs</code> log, plus a column each on{" "}
        <code>support_suggestions</code> and <code>support_ai_settings</code>), <code>0004_autopilot.sql</code> for
        Autopilot (the <code>support_autopilot_topics</code> table and columns on <code>support_suggestions</code>,{" "}
        <code>support_ticket_insights</code> and <code>support_ai_settings</code>; its two closing <code>UPDATE</code>{" "}
        statements file the outcomes you already recorded under their topics, so keep them when you write your own
        migration), <code>0005_insights.sql</code> for <a href="/docs/insights">Insights</a> (three indexes on{" "}
        <code>support_tickets</code> and <code>support_events</code>; it ships with the store, so apply it with or
        without AI), <code>0006_insights_ai.sql</code> for Insights with AI (the <code>support_spikes</code> table
        and an index on <code>support_suggestions</code>), and <code>0007_proactive.sql</code> with{" "}
        <code>0008_outreach_record.sql</code> for{" "}
        <Link href="/docs/proactive">Proactive and self-serve</Link> (the <code>support_signals</code>,{" "}
        <code>support_outreach</code>, <code>support_outreach_kinds</code> and <code>support_ask_sessions</code> tables,
        and a <code>self_serve</code> column on <code>support_ai_settings</code>; 0008 adds <code>follow_up</code> and
        the flag columns to <code>support_outreach</code> and <code>pause_reason</code> to{" "}
        <code>support_outreach_kinds</code>), and <code>0009_questions.sql</code> for the{" "}
        <Link href="/docs/ai#questions">questions a draft asks the agent</Link> (a <code>questions</code> column on{" "}
        <code>support_suggestions</code>), <code>0010_reply_by_email.sql</code> for{" "}
        <Link href="/docs/email#reply-from-the-alert">replying from the alert</Link> (the{" "}
        <code>support_agent_tokens</code> table; it ships with the store), <code>0011_alerts.sql</code> for alerts
        that wait for Copilot&apos;s draft (three columns and an index on <code>support_ticket_insights</code>) and{" "}
        <code>0012_scheduled_replies.sql</code> for <Link href="/docs/service#send-later">send later</Link> (the{" "}
        <code>support_scheduled_replies</code> table; it ships with the store) and{" "}
        <code>0013_follow_ups.sql</code> for <Link href="/docs/service#follow-ups">follow-ups</Link> (the{" "}
        <code>support_settings</code> and <code>support_follow_ups</code> tables; it ships with the store) and{" "}
        <code>0014_audit.sql</code> for the <Link href="/docs/roles#audit-log">audit log</Link> (the{" "}
        <code>support_audit</code> table, a trigger that refuses updates to it, and an <code>audit</code> column on{" "}
        <code>support_settings</code>; it ships with the store) and <code>0015_sla.sql</code> for{" "}
        <Link href="/docs/service#slas">SLAs and business hours</Link> (the <code>support_sla</code> table, and{" "}
        <code>hours</code> and <code>sla</code> columns on <code>support_settings</code>; it ships with the store) and{" "}
        <code>0016_library.sql</code> for <Link href="/docs/library">saved replies, macros, tags and fields</Link> (the{" "}
        <code>support_saved_replies</code>, <code>support_macros</code>, <code>support_ticket_tags</code>,{" "}
        <code>support_fields</code> and <code>support_field_values</code> tables, and a <code>tags</code> column on{" "}
        <code>support_settings</code>; it ships with the store). Apply the migration before you deploy the updated code.
      </p>

      <H2 id="library">Taking saved replies, macros, tags and fields</H2>
      <p>
        Apply <code>0016_library.sql</code> and take the new core file <code>library.ts</code> (the <code>support</code>{" "}
        item), with the updated <code>service.ts</code>, <code>roles.ts</code>, <code>audit.ts</code>, store and handler,
        and <code>macros.tsx</code> and <code>library.tsx</code> with the updated screens. Everything starts empty, so
        nothing changes until someone adds a saved reply, a macro, a tag or a field. Until the migration runs, the
        library reads as empty and each read that failed is logged. Check these:
      </p>
      <ul>
        <li>
          <strong>Your own <code>SupportStore</code>.</strong> Add the methods under &quot;Saved replies, macros, tags and custom fields&quot; in{" "}
          <code>store.ts</code> (saved replies, macros, the team&apos;s tags, ticket tags, fields and their values,{" "}
          <code>libraryCounts</code>), and the <code>tag</code> and <code>field</code> filters on{" "}
          <code>listTickets</code>.
        </li>
        <li>
          <strong>Your permissions.</strong> Two new ones, <code>tag</code> (admins and agents) and{" "}
          <code>library</code> (admins). If you override <code>permissions</code>, decide who gets them.
        </li>
        <li>
          <strong>Your API, if you don&apos;t use <code>createSupportHandler</code>.</strong> Add routes for the methods
          your screens use (see <Link href="/docs/library#methods">Methods</Link>), each with the signed-in agent&apos;s
          id, and pass <code>tag</code> and <code>field</code> through to <code>listTickets</code>.
        </li>
        <li>
          <strong>Your screens.</strong> Add a page with <code>SupportLibrary</code> (the starter&apos;s is{" "}
          <code>/inbox/library</code>). <code>createSupportClient</code> has the new methods.
        </li>
      </ul>

      <H2 id="slas">Taking SLAs and business hours</H2>
      <p>
        Apply <code>0015_sla.sql</code> and take the new core files <code>hours.ts</code> and <code>sla.ts</code> (the{" "}
        <code>support</code> item), with the updated <code>service.ts</code>, store, handler and alerts, and{" "}
        <code>sla.tsx</code> with the updated screens. Both start off, so nothing changes until an admin switches them
        on. Check these:
      </p>
      <ul>
        <li>
          <strong>Your own <code>SupportStore</code>.</strong> Add the methods under &quot;SLAs&quot; in{" "}
          <code>store.ts</code>: <code>getBusinessHours</code>, <code>saveBusinessHours</code>,{" "}
          <code>getSlaSettings</code>, <code>saveSlaSettings</code>, <code>getSlaStates</code>,{" "}
          <code>saveSlaState</code> (a conditional write on <code>version</code>, so a warning is sent once),{" "}
          <code>listSlaCandidates</code>, <code>recheckSla</code> and <code>slaCounts</code>.
        </li>
        <li>
          <strong>Your directory, for rules by tier.</strong> Return <code>tier</code> on each customer from{" "}
          <code>getCustomers</code>, such as <code>&quot;enterprise&quot;</code>. It&apos;s only read when a rule uses it.
        </li>
        <li>
          <strong>Your screens.</strong> Add a page with <code>SupportSlaSettings</code> (the starter&apos;s is{" "}
          <code>/inbox/sla</code>). Your client needs <code>getBusinessHours</code>, <code>updateBusinessHours</code>,{" "}
          <code>getSlaSettings</code> and <code>updateSlaSettings</code>; <code>createSupportClient</code> has them.
        </li>
        <li>
          <strong>Your notifier, if you don&apos;t use <code>emailAlerts</code>.</strong> Handle{" "}
          <code>sla.warning</code> and <code>sla.breached</code>, or ignore them.
        </li>
      </ul>

      <H2 id="roles">Taking roles and the audit log</H2>
      <p>
        Apply <code>0014_audit.sql</code> and take the new core files <code>roles.ts</code> and <code>audit.ts</code> (the{" "}
        <code>support</code> item), which <code>service.ts</code> and the store import. An agent your directory returns
        without a <code>role</code> is an admin, so nothing changes for your team until you set roles. Until the
        migration runs, actions still work and each entry that couldn&apos;t be written is logged. Check these:
      </p>
      <ul>
        <li>
          <strong>Your directory.</strong> Return <code>role</code> on each agent: <code>&quot;admin&quot;</code>,{" "}
          <code>&quot;agent&quot;</code> or <code>&quot;viewer&quot;</code>. See{" "}
          <Link href="/docs/roles#set-roles">Set roles</Link>.
        </li>
        <li>
          <strong>Your own <code>SupportStore</code>.</strong> Add the methods under &quot;Audit log&quot; in{" "}
          <code>store.ts</code>: <code>insertAudit</code>, <code>insertAuditOnce</code>, <code>listAudit</code>,{" "}
          <code>deleteAudit</code>, <code>getAuditSettings</code> and <code>saveAuditSettings</code>. Inside{" "}
          <code>transaction</code>, <code>insertAudit</code> must not undo the change it records when it fails.
        </li>
        <li>
          <strong>Your API, if you don&apos;t use <code>createSupportHandler</code>.</strong> AI writes now take the
          signed-in agent&apos;s id: <code>actorId</code> on <code>updateSettings</code>, <code>syncKnowledge</code>,{" "}
          <code>draft</code>, <code>refine</code>, <code>writeUp</code>, <code>transcribe</code>,{" "}
          <code>generaliseAnswer</code>, <code>draftArticle</code>, <code>setActionEnabled</code>,{" "}
          <code>draftOpening</code>, <code>previewBroadcast</code> and <code>draftBroadcast</code>, and a second
          argument on <code>discardSuggestion(id, actorId)</code> and <code>deleteApprovedAnswer(id, actorId)</code>.
          Pass <code>context: {"{ ip, userAgent }"}</code> to each write, call <code>recordRefusedSignIn</code> where you
          refuse someone who isn&apos;t on the team, and give your screens <code>access(agent).permissions</code>.
        </li>
        <li>
          <strong>Your screens.</strong> Pass <code>permissions</code> to <code>SupportProvider</code> so a viewer
          doesn&apos;t see controls the server will refuse, and mount <code>SupportAuditLog</code> for admins.
        </li>
        <li>
          <strong>Your <code>notify</code>.</strong> <code>reply.not_sent</code> has a new reason,{" "}
          <code>not_allowed</code>: someone whose role can&apos;t reply answered an alert by email.
        </li>
      </ul>

      <H2 id="follow-ups">Taking follow-ups</H2>
      <p>
        Apply <code>0013_follow_ups.sql</code> and take the new core file <code>follow-ups.ts</code> (the{" "}
        <code>support</code> item), which <code>service.ts</code> and the store import. Follow-ups start off, go out
        from <code>runScheduled</code>, and need no AI. If you changed or replaced any of these, check them:
      </p>
      <ul>
        <li>
          <strong>Your own <code>SupportStore</code>.</strong> Add the methods under &quot;Follow-ups&quot; in{" "}
          <code>store.ts</code>: <code>getFollowUpSettings</code>, <code>saveFollowUpSettings</code>,{" "}
          <code>getFollowUps</code>, <code>startFollowUp</code>, <code>updateFollowUp</code>,{" "}
          <code>claimFollowUp</code>, <code>finishFollowUp</code>, <code>clearFollowUpTimes</code> and{" "}
          <code>listFollowUpCandidates</code>. <code>claimFollowUp</code> must be one conditional update, so only one
          caller gets a step.
        </li>
        <li>
          <strong>Your <code>notify</code>.</strong> <code>ticket.solved_by_follow_ups</code> is new. The built-in alerts
          don&apos;t email it.
        </li>
        <li>
          <strong>Your <code>timeZone</code>.</strong> A follow-up due between 20:00 and 9:00 there goes at 9:00. Set it
          to your team&apos;s if you left it at UTC.
        </li>
        <li>
          <strong>Your API.</strong> <code>TicketDetail</code> gains <code>followUp</code>, <code>TicketListItem</code>{" "}
          gains <code>followUpAt</code>, and the timeline has three new event types: <code>follow_up_sent</code>,{" "}
          <code>follow_up_skipped</code> and <code>follow_ups_changed</code>. If you don&apos;t use{" "}
          <code>createSupportHandler</code>, add <code>getFollowUpSettings</code>, <code>updateFollowUpSettings</code>{" "}
          and <code>setFollowUp</code> to your client, with the signed-in agent&apos;s id as <code>agentId</code>.
        </li>
        <li>
          <strong>The screens.</strong> One new file, <code>follow-ups.tsx</code>, used by the ticket and the inbox, and{" "}
          <code>SendAtDialog</code> in <code>send-later.tsx</code> is now exported. Mount{" "}
          <code>SupportFollowUpSettings</code> where your team keeps its settings.
        </li>
      </ul>

      <H2 id="send-later">Taking send later</H2>
      <p>
        Apply <code>0012_scheduled_replies.sql</code> and take the new core file <code>schedule.ts</code> (the{" "}
        <code>support</code> item), which <code>service.ts</code> and the alerts import. Scheduled replies go out from{" "}
        <code>runScheduled</code>, so nothing new needs to run. If you changed or replaced any of these, check them:
      </p>
      <ul>
        <li>
          <strong>Your own <code>SupportStore</code>.</strong> Add the methods under &quot;Scheduled replies&quot; in{" "}
          <code>store.ts</code>: <code>insertScheduledReply</code>, <code>getScheduledReply</code>,{" "}
          <code>listScheduledReplies</code>, <code>updateScheduledReply</code>, <code>claimScheduledReply</code>,{" "}
          <code>releaseScheduledReply</code>, <code>deleteScheduledReply</code> and{" "}
          <code>listDueScheduledReplies</code>. <code>claimScheduledReply</code> must be one conditional update, so
          only one caller gets a reply.
        </li>
        <li>
          <strong>Your <code>notify</code>.</strong> <code>reply.not_sent</code> can now have <code>via</code>{" "}
          <code>&quot;scheduled&quot;</code> (a scheduled reply held back at its time), and with{" "}
          <code>&quot;unclear&quot;</code>, a <code>command</code>: the &quot;send at …&quot; line that couldn&apos;t be
          read. <code>reply.scheduled</code> is new: an agent scheduled a reply from an alert. The built-in alerts handle
          both.
        </li>
        <li>
          <strong>Your directory.</strong> <code>Agent</code> gains an optional <code>timeZone</code>, and{" "}
          <code>createSupport</code> a <code>timeZone</code> option for agents without one (UTC by default). An email
          that says &quot;send at 9&quot; means 9:00 there.
        </li>
        <li>
          <strong>Your API.</strong> <code>TicketDetail</code> gains <code>scheduledReplies</code> and{" "}
          <code>TicketListItem</code> gains <code>scheduledAt</code>. If you don&apos;t use{" "}
          <code>createSupportHandler</code>, add <code>scheduleReply</code>, <code>editScheduledReply</code>,{" "}
          <code>sendScheduledReply</code> and <code>cancelScheduledReply</code> to your client, with the signed-in
          agent&apos;s id as <code>agentId</code>.
        </li>
        <li>
          <strong>The screens.</strong> One new file, <code>send-later.tsx</code>. Send later shows only when the client
          has <code>scheduleReply</code>.
        </li>
      </ul>

      <H2 id="reply-from-the-alert">Taking reply from the alert</H2>
      <p>
        Apply <code>0010_reply_by_email.sql</code>, and with AI <code>0011_alerts.sql</code>. Nothing changes for your
        team until your <code>notify</code> uses <code>replyAddresses</code>. If you changed or replaced any of these,
        check them:
      </p>
      <ul>
        <li>
          <strong>Your <code>notify</code>.</strong> <code>ticket.created</code> and <code>ticket.customer_replied</code>{" "}
          gain <code>suggestion</code> and <code>replyAddresses</code>, and two types are new:{" "}
          <code>ticket.redrafted</code> and <code>reply.not_sent</code>. Ignore the types you don&apos;t handle. Send{" "}
          <code>reply.not_sent</code> to <code>agentId</code>&apos;s address from your directory, never to its{" "}
          <code>from</code>. With AI, <code>defer</code> and drafting on arrival, the two alerts now arrive once the
          draft is ready, five minutes later at most.
        </li>
        <li>
          <strong>Your own <code>SupportStore</code>.</strong> Add <code>insertAgentTokens</code>,{" "}
          <code>getAgentToken</code>, <code>claimAgentToken</code>, <code>releaseAgentToken</code>,{" "}
          <code>deleteAgentTokens</code>, and for answers emailed to Copilot <code>keepAgentAnswer</code>,{" "}
          <code>claimAgentAnswer</code>, <code>clearAgentAnswer</code> and <code>listAgentAnswers</code>.
        </li>
        <li>
          <strong>Your own <code>AiStore</code>.</strong> <code>queueInsight</code> takes the alert as a fourth
          argument; add <code>claimAlert</code> and <code>listOwedAlerts</code>.
        </li>
      </ul>

      <H2 id="proactive">Taking Proactive and self-serve</H2>
      <p>
        This update adds <code>startTicket</code>, signals and outreach, incident broadcast and the portal&apos;s Ask
        box. If you use the shipped stores and adapters as they are, take the files and apply{" "}
        <code>0007_proactive.sql</code> and <code>0008_outreach_record.sql</code> (with AI only; starting a
        conversation needs no migration). If you changed or replaced any of these, check them:
      </p>
      <ul>
        <li>
          <strong>A new core file.</strong> <code>proactive.ts</code> comes with the <code>support</code> item.{" "}
          <code>service.ts</code>, <code>insights.ts</code>, <code>autopilot.ts</code> and the AI files import from it.
        </li>
        <li>
          <strong>Your own <code>SupportStore</code>.</strong> Add{" "}
          <code>listContacts({"{ customerId?, userId?, search?, limit }"})</code>: the people of a customer, or the
          people whose name or address holds <code>search</code>, most recently updated first. And{" "}
          <code>insertAttachment</code> now accepts <code>ticketId: null</code>, for a file uploaded before its ticket
          exists.
        </li>
        <li>
          <strong>Your own <code>AiStore</code>.</strong> Add the methods under &quot;Proactive and self-serve&quot; in{" "}
          <code>ai-store.ts</code>: signals, outreach, outreach kinds, Ask sessions and <code>selfServeStats</code>.
          Settings gain <code>selfServe</code>, false by default. Since <code>0008_outreach_record.sql</code>, that
          list includes <code>flagOutreach</code> and <code>reviewOutreachFlags</code>,{" "}
          <code>pauseOutreachKind</code> takes an optional reason, an outreach row carries <code>followUp</code> and
          its flag fields, and a kind carries <code>pauseReason</code>.
        </li>
        <li>
          <strong>Actions.</strong> <code>SupportAction.run</code> and <code>available</code> now receive{" "}
          <code>ticket: Ticket | null</code>. It is null only for lookups you mark <code>portal: true</code>, so
          existing actions keep working; TypeScript will ask you to handle null where you read the ticket.
        </li>
        <li>
          <strong>Your own channel adapters.</strong> <code>canStartConversation</code> is an optional capability.
          Left out, a channel can write first when it has no reply window and its kind isn&apos;t{" "}
          <code>&quot;api&quot;</code>. Set it to <code>false</code> for a channel where the customer has to write
          first.
        </li>
        <li>
          <strong>The screens.</strong> Three new files: <code>new-ticket-dialog.tsx</code>, <code>outreach.tsx</code>{" "}
          and <code>support-ask.tsx</code>. Every new client method is optional, and nothing new shows until you add
          it. <code>portal.list()</code> now also returns <code>ask</code>.
        </li>
      </ul>
    </DocsShell>
  );
}
