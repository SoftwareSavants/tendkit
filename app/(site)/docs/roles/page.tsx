import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, Props } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Roles and audit log",
  description: "Admins, agents and viewers, enforced on every write, and a record of who did what, from where, kept as long as you choose.",
  alternates: { canonical: "/docs/roles" },
};

const DIRECTORY = `async listAgents() {
  const members = await db.select().from(teamMembers);
  return members.map((m) => ({
    id: m.userId,
    name: m.name,
    email: m.email,
    // "admin", "agent" or "viewer". Without one, an agent is an admin.
    role: m.isOwner ? "admin" : m.readOnly ? "viewer" : "agent",
  }));
}`;

const OVERRIDES = `createSupport({
  // …
  // Agents may change settings too; viewers may assign.
  permissions: { settings: ["agent"], assign: ["agent", "viewer"] },
  // Someone your directory returns without a role is an agent, not an admin.
  defaultRole: "agent",
});`;

const OWN_API = `// In your own API layer (oRPC, tRPC, route handlers):
const context = { ip: request.headers.get("x-real-ip"), userAgent: request.headers.get("user-agent") };
const agent = (await s.listAgents()).find((a) => a.id === session.userId);
if (!agent) {
  await s.recordRefusedSignIn({ agentId: session.userId, context });
  throw new Response("Forbidden", { status: 403 });
}

// The session your screens read: SupportProvider's permissions.
const { role, permissions } = s.access(agent);

// Every write takes the agent, and context for the audit log.
await s.setStatus({ ticketId, status: "solved", actorId: agent.id, context });
await s.ai.updateSettings({ guidance, actorId: agent.id, context });`;

const AUDIT = `const page = await support.listAudit({
  agentId: admin.id,          // the admin reading it
  actor: "agent_priya",       // or "system", "autopilot", "follow-ups"
  action: "settings.",        // an action, or a group ending in "."
  from: new Date("2026-11-01"),
});
// page.items: { at, actor, agentId, agent, action, targetType, targetId, ticketId, data, ip, userAgent }[]
// page.next: pass it back as cursor for the next 50`;

export default function Roles() {
  return (
    <DocsShell
      href="/docs/roles"
      toc={[
        { id: "roles", title: "Roles" },
        { id: "set-roles", title: "Set roles" },
        { id: "permissions", title: "Permissions" },
        { id: "your-own-api", title: "Your own API" },
        { id: "email", title: "Email" },
        { id: "audit-log", title: "Audit log" },
        { id: "what-is-recorded", title: "What is recorded" },
        { id: "retention", title: "Retention and views" },
      ]}
    >
      <p>
        Each agent has a role, from your directory. The service checks it on every write, so a role is enforced the
        same way through <Link href="/docs/api">the API route</Link>, your own API layer and email. Every write, every
        settings change and every refusal goes in an append-only audit log, with the request&apos;s address.
      </p>

      <H2 id="roles">Roles</H2>
      <Props
        rows={[
          { name: "admin", type: "", description: "Everything: settings, Autopilot, broadcasts, deleting approved answers and the audit log, as well as everything an agent does." },
          { name: "agent", type: "", description: "The day-to-day work: replies, notes, assigning, status, spam, customers and contacts, follow-ups on a ticket, writing first, Copilot, approved answers, actions, outreach, and stopping Autopilot." },
          { name: "viewer", type: "", description: "Reads every ticket and writes internal notes, with files. Can't reply, assign, change status or change settings." },
        ]}
      />
      <p>
        Reading is open to every role: tickets, lists, insights and settings. Your API layer decides who is an agent at
        all.
      </p>
      <Callout title="Not yet: tickets by team or brand">
        Every role sees every ticket. Limiting what an agent sees to their team or brand comes with teams, which are
        planned and not built.
      </Callout>

      <H2 id="set-roles">Set roles</H2>
      <p>
        Return <code>role</code> on each agent from your directory&apos;s <code>listAgents</code>. An agent without one
        is an admin (<code>defaultRole</code>), so an inbox that upgrades without setting roles works exactly as before
        and nobody is locked out. A value that isn&apos;t one of the three is read as <code>viewer</code>: a typo never
        gives more than reading. The role is read from your directory on every write, so a change applies at once.
      </p>
      <Code title="lib/support/directory.ts" lang="ts" code={DIRECTORY} />

      <H2 id="permissions">Permissions</H2>
      <p>
        One table in <code>roles.ts</code> maps each permission to the roles that have it. Change it with{" "}
        <code>permissions</code>; admins always keep every permission.
      </p>
      <Props
        rows={[
          { name: "reply", type: "admin, agent", description: "Reply, schedule a reply (and edit, send now or cancel one), retry a failed message, answer an alert by email." },
          { name: "note / upload", type: "every role", description: "Write an internal note; upload a file to a ticket." },
          { name: "assign / status / spam / link", type: "admin, agent", description: "Assign, change status, mark as spam and undo it, change a ticket's customer or contact." },
          { name: "tag", type: "admin, agent", description: <>Change a ticket&apos;s tags and custom fields, and apply a macro that does. See <Link href="/docs/library">Saved replies, macros, tags and fields</Link>.</> },
          { name: "follow_up", type: "admin, agent", description: "Move or turn off one ticket's follow-ups." },
          { name: "start", type: "admin, agent", description: "Write to a customer first, with its uploads and a drafted opening." },
          { name: "copilot", type: "admin, agent", description: "Drafts, rewrites, voice, answering Copilot's questions, discarding a draft, correcting topic or urgency, gaps, articles, acknowledging a spike." },
          { name: "answers / actions / outreach", type: "admin, agent", description: "Save approved answers; run or skip an action; send, dismiss or stop outreach." },
          { name: "brakes", type: "admin, agent", description: "Stop Autopilot, switch a topic or outreach kind off, stop a held reply, flag what went out on its own." },
          { name: "settings", type: "admin", description: "AI settings, guidance, knowledge sync, actions on or off, follow-up settings, business hours and SLA targets." },
          { name: "autopilot", type: "admin", description: "Switch a topic or outreach kind on, start Autopilot again, change its thresholds. canManage still applies." },
          { name: "library", type: "admin", description: "Change the team's saved replies, macros, custom fields and tag list. Anyone keeps personal saved replies." },
          { name: "broadcast / delete / audit", type: "admin", description: "Message everyone behind a spike; delete an approved answer; read, export and set the audit log." },
        ]}
      />
      <Code title="lib/support/index.ts" lang="ts" code={OVERRIDES} />
      <p>
        A write the role doesn&apos;t allow throws <code>SupportError</code> <code>forbidden</code> with a message for
        the person, such as &quot;Viewers can&apos;t reply to customers. Ask an admin.&quot;, and is recorded as{" "}
        <code>access.denied</code>. The screens leave those controls out when you pass <code>permissions</code> to{" "}
        <code>SupportProvider</code>; see <Link href="/docs/screens#provider-props">Provider props</Link>.
      </p>

      <H2 id="your-own-api">Your own API</H2>
      <p>
        <code>createSupportHandler</code> does all of this for you. On your own API layer, pass the signed-in
        agent&apos;s id to every write, and <code>context</code> for the audit log:
      </p>
      <Code title="Your API" lang="ts" code={OWN_API} />

      <H2 id="email">Email</H2>
      <p>
        An alert gives a reply address only to roles that may reply. If someone answers an alert by email after their
        role changed, nothing goes to the customer: their words are kept on the ticket as their note, with any files,
        and they get <code>reply.not_sent</code> with the reason <code>not_allowed</code>. Autopilot, follow-ups and
        scheduled work act for the team, not as an agent, and are unaffected. A scheduled reply whose author can no
        longer reply when it is due is held as their note the same way.
      </p>

      <H2 id="audit-log">Audit log</H2>
      <p>
        Entries live in <code>support_audit</code> (<code>0014_audit.sql</code>, Postgres and D1). A trigger refuses
        updates; rows are deleted only past the retention. Reading it is for admins (the &quot;audit&quot; permission),
        and every export is itself recorded. Mount <code>SupportAuditLog</code> to see it:{" "}
        <Link href="/docs/screens#audit-log">Audit log screen</Link>.
      </p>
      <Code title="Reading the log" lang="ts" code={AUDIT} />
      <Props
        rows={[
          { name: "listAudit", type: "({ agentId, actor?, action?, target?, from?, to?, cursor?, limit? }) => { items, next }", description: "Newest first, 50 a page (up to 200). target matches a ticket's id or the id of what an entry is about." },
          { name: "exportAudit", type: "({ agentId, …filters }) => { filename, csv, rows, truncated }", description: "The same entries as CSV, up to 10,000. Cells a spreadsheet would run as a formula are escaped. Recorded as audit.exported, with its filters." },
          { name: "getAuditSettings / updateAuditSettings", type: "({ agentId, retentionDays?, views? })", description: "How long entries are kept and whether ticket views are recorded. Changing them is recorded with before and after." },
          { name: "recordRefusedSignIn", type: "({ agentId, context? })", description: "Someone signed in to your app who isn't on the team. The API route calls it for each 403; it records at most one entry per person every 30 minutes." },
        ]}
      />

      <H2 id="what-is-recorded">What is recorded</H2>
      <p>
        Each entry has when, who (<code>actor</code>: <code>agent</code>, or <code>email</code> with the agent who
        wrote, or <code>system</code>, <code>autopilot</code> or <code>follow-ups</code>), the action and what it was
        about, a small <code>data</code> object, and the request&apos;s <code>ip</code> and <code>userAgent</code> when
        there was a request.
      </p>
      <ul>
        <li>Every agent write: replies (with their delivery), notes, assigning, status, customers and contacts, uploads, scheduled replies, follow-ups on a ticket, writing first, Copilot, approved answers, outreach.</li>
        <li>Every settings change, with each field&apos;s before and after.</li>
        <li>Actions run or skipped, broadcasts, exports and deletions, and what Autopilot and follow-ups sent on their own.</li>
        <li>Refusals: sign-ins of people not on the team (<code>access.refused</code>, at most one per person every 30 minutes) and writes a role doesn&apos;t allow (<code>access.denied</code>).</li>
        <li>Ticket views, at most one per agent per ticket every 30 minutes.</li>
      </ul>
      <p>
        <code>data</code> never holds a message&apos;s text or a secret: long text such as guidance is recorded as its
        length. A change and its entry are written in one transaction where the store supports it, so a change
        can&apos;t go unrecorded; if the entry itself can&apos;t be written, the change still goes through and the
        failure is logged.
      </p>

      <H2 id="retention">Retention and views</H2>
      <p>
        Entries are kept 365 days by default, from 30 to 3,650; <code>runScheduled</code> deletes older ones once a
        run. Ticket views are recorded by default; turn them off with <code>updateAuditSettings</code> or the
        screen&apos;s switch.
      </p>
    </DocsShell>
  );
}
