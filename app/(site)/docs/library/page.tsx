import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, Props } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Saved replies, macros, tags and fields",
  description: "Replies your team writes once, one-click macros, tags and custom fields on tickets and customers, filterable in the inbox and in Insights.",
  alternates: { canonical: "/docs/library" },
};

const SETUP = `// Team-wide: admins (the library permission).
await support.saveSavedReply({
  agentId: admin.id,
  title: "Payout timing",
  shortcut: "payout",
  body: "Hi {customer.firstName}, payouts reach your bank within 2 business days.\\n\\n{agent.firstName}",
});

await support.saveField({ agentId: admin.id, label: "Reason", type: "choice", appliesTo: "ticket", choices: ["Billing question", "Refund", "Bug"] });
await support.saveField({ agentId: admin.id, label: "Region", type: "choice", appliesTo: "customer", choices: ["Europe", "North America"] });

await support.saveMacro({
  agentId: admin.id,
  name: "Refund on its way",
  actions: [
    { type: "reply", text: "Hi {customer.firstName}, your refund for {ticket.number} is on its way." },
    { type: "addTags", tags: ["refund"] },
    { type: "setField", key: "reason", value: "Refund" },
    { type: "assign", assignee: "me" },
    { type: "status", status: "solved" },
  ],
});`;

const APPLY = `const result = await support.applyMacro({ ticketId, macroId, agentId: agent.id, fillReply: true });
// result.reply:  "Hi Emma, your refund for #1041 is on its way."  (nothing was sent)
// result.status: "solved"  (send the reply with it)
// result.tags:   ["refund"]
// result.applied: ["addTags", "setField", "assign"]`;

const VARIABLES = `import { renderTemplate, templateValues } from "@/lib/support/library";

const values = templateValues({
  contact: { name: "Emma Clarke" },
  customer: { name: "Northwind Coffee" },
  agent: { name: "Priya Patel" },
  ticket: { number: 1041, subject: "Payout not received" },
  fields: [{ key: "plan", value: "Pro" }],
});
renderTemplate("Hi {customer.firstName}, about {ticket} on {field.plan}. {agent.firstName}", values);
// "Hi Emma, about #1041 on Pro. Priya"
renderTemplate("Hi {name}, see {field.order_id}.", { ...values, name: "" });
// "Hi, see {field.order_id}."  (an empty value goes, an unknown variable stays)`;

export default function Library() {
  return (
    <DocsShell
      href="/docs/library"
      toc={[
        { id: "overview", title: "Overview" },
        { id: "saved-replies", title: "Saved replies" },
        { id: "variables", title: "Variables" },
        { id: "macros", title: "Macros" },
        { id: "tags", title: "Tags" },
        { id: "fields", title: "Custom fields" },
        { id: "screens", title: "Screens" },
        { id: "permissions", title: "Permissions and the audit log" },
        { id: "methods", title: "Methods" },
      ]}
    >
      <H2 id="overview">Overview</H2>
      <p>
        Four things your team sets up once and uses on every ticket. They live in the core store (
        <code>0016_library.sql</code>), work without AI, and start empty: until someone adds one, the screens look as
        before.
      </p>
      <ul>
        <li>
          <strong>Saved replies</strong>: text an agent inserts with <code>/</code> in the reply box, filled in for the
          ticket.
        </li>
        <li>
          <strong>Macros</strong>: one click to fill a reply, tag, set fields, assign, change the status and add a note.
        </li>
        <li>
          <strong>Tags</strong>: free labels on tickets, with a team list the picker suggests.
        </li>
        <li>
          <strong>Custom fields</strong>: text, choice, number or date, on tickets or on customers.
        </li>
      </ul>
      <Code title="Set up the library" lang="ts" code={SETUP} />

      <H2 id="saved-replies">Saved replies</H2>
      <p>
        A saved reply has a title, a body and an optional shortcut. The team&apos;s are shared and need the{" "}
        <code>library</code> permission to change. Anyone can keep personal ones (<code>personal: true</code>), which
        only they see. Shortcuts are unique among the replies an agent sees.
      </p>
      <p>
        In the reply box, <code>/</code> at the start of a line opens one list: saved replies first, then Copilot&apos;s
        approved answers when AI is on, each under its own heading. Typing narrows it by shortcut, title or text, and
        Enter inserts the reply with the ticket&apos;s values filled in. Nothing is sent until the agent sends it.
      </p>

      <H2 id="variables">Variables</H2>
      <Props
        rows={[
          { name: "{customer.name} / {customer.firstName}", type: "", description: "The person who wrote in. {name} is an alias of {customer.firstName}." },
          { name: "{customer.company}", type: "", description: "The ticket's customer (the account), from your directory." },
          { name: "{agent.name} / {agent.firstName}", type: "", description: "Whoever inserts the reply or applies the macro." },
          { name: "{ticket.number} / {ticket.subject}", type: "", description: "\"#1041\" and the subject. {ticket} is an alias of {ticket.number}." },
          { name: "{field.key}", type: "", description: "A custom field's value on this ticket, or on its customer." },
        ]}
      />
      <p>
        A variable with nothing to fill it, such as a contact without a name, is left out with the space before it, so
        &quot;Hi {"{name}"},&quot; becomes &quot;Hi,&quot;. A variable it doesn&apos;t know, a typo or a field with no
        value, stays as written, so the agent sees it before sending. The renderer is pure and ships in{" "}
        <code>library.ts</code>; <code>getTicket</code> returns the ticket&apos;s values as <code>variables</code>.
      </p>
      <Code title="The renderer" lang="ts" code={VARIABLES} />

      <H2 id="macros">Macros</H2>
      <p>
        A macro is a name and up to 20 actions: <code>reply</code> (text for the reply box), <code>note</code>,{" "}
        <code>addTags</code>, <code>removeTags</code>, <code>setField</code>, <code>assign</code> (
        <code>&quot;me&quot;</code>, an agent&apos;s id, or <code>null</code> to unassign) and <code>status</code>. Reply,
        note, assign and status appear once each.
      </p>
      <p>
        Applying one changes tags and fields first, then the assignee and the status, then adds the note, through the
        same service methods an agent uses, so roles apply and each change is in the audit log. It is all or nothing on
        permissions: an agent who may not do one of its actions can&apos;t apply it. Reply text is never sent: with{" "}
        <code>fillReply</code>, it comes back filled in for the reply box, and a status action waits to go with that
        reply, so the ticket isn&apos;t solved before the customer hears back. The reply box says &quot;Sends as
        Solved&quot; and the agent can undo that.
      </p>
      <Code title="Apply a macro" lang="ts" code={APPLY} />
      <p>
        Agents apply macros from the reply box, the command menu (<code>Cmd K</code>, &quot;Apply a macro&quot;) and the
        inbox&apos;s bulk bar. In bulk, a macro applies to each ticket without its reply text, so only macros with other
        actions are offered there. A customer field on a ticket without a customer is skipped.
      </p>

      <H2 id="tags">Tags</H2>
      <p>
        Tags are trimmed and lowercased (&quot; VIP &quot; is <code>vip</code>), up to 50 characters without commas, up
        to 20 per ticket. Any agent who can change a ticket&apos;s status can tag it with anything. The team list, set by
        admins, is what the tag picker suggests first. The inbox filters by tag, each row shows up to two tags then
        &quot;+N&quot;, and Insights lists the tags most used on the period&apos;s tickets against the period before.
      </p>

      <H2 id="fields">Custom fields</H2>
      <Props
        rows={[
          { name: "label", type: "string", required: true, description: "What agents see, up to 80 characters. The key is made from it (\"Order number\" is order_number) and never changes." },
          { name: "type", type: '"text" | "choice" | "number" | "date"', required: true, description: "Numbers are kept as written; dates as YYYY-MM-DD. A choice value must be one of choices. Can't change later." },
          { name: "appliesTo", type: '"ticket" | "customer"', required: true, description: "A ticket field has a value per ticket. A customer field has one per customer, kept by customerId and shown on each of their tickets once the ticket has a customer. Can't change later." },
          { name: "choices", type: "string[]", description: "For choice fields: up to 50, in the order they show." },
        ]}
      />
      <p>
        Fields show in the ticket&apos;s sidebar, where agents set them in place. The inbox filters by a choice
        field&apos;s value (<code>field=reason:Refund</code> in the URL), and Insights breaks each choice field down for
        the period. A field a macro sets can&apos;t be deleted until the macro changes; deleting a field deletes its
        values.
      </p>
      <Callout>
        Customer values are kept in the support store today. Your directory may supply them in a later version, so a
        plan or a region can come from your own database.
      </Callout>

      <H2 id="screens">Screens</H2>
      <p>
        Mount <code>SupportLibrary</code> from <code>library.tsx</code> on a page (the starter&apos;s is at{" "}
        <code>/inbox/library</code>). It shows saved replies, macros, fields and the tag list, each only when your client
        has its methods. Agents without the <code>library</code> permission see the team&apos;s and manage their own
        saved replies. Everything else (the <code>/</code> list, the reply box&apos;s Macros menu, the sidebar&apos;s
        tags and fields, the inbox&apos;s Filter menu and bulk Macro, the command menu, Insights) comes with the updated
        screens. <code>createSupportClient</code> has every method; leave them off your own client and the screens look
        as before.
      </p>

      <H2 id="permissions">Permissions and the audit log</H2>
      <p>
        Two permissions cover the library (see <Link href="/docs/roles#permissions">Permissions</Link>):{" "}
        <code>tag</code> (admins and agents) to change a ticket&apos;s tags and fields, and <code>library</code> (admins)
        to change the team&apos;s saved replies, macros, fields and tag list. Each change is recorded:{" "}
        <code>ticket.tagged</code>, <code>ticket.field_set</code>, <code>customer.field_set</code>,{" "}
        <code>macro.applied</code>, <code>settings.tags</code>, and <code>created</code>, <code>updated</code> and{" "}
        <code>deleted</code> for <code>saved_reply</code>, <code>macro</code> and <code>field</code>.
      </p>

      <H2 id="methods">Methods</H2>
      <p>On the service, each write takes the signed-in agent&apos;s <code>agentId</code> and an optional <code>context</code>.</p>
      <Props
        rows={[
          { name: "listSavedReplies", type: "({ agentId }) => SavedReply[]", description: "The team's and the agent's own, by title." },
          { name: "saveSavedReply / deleteSavedReply", type: "({ id?, title, body, shortcut?, personal? }) / ({ id })", description: "Create or edit one; personal ones need no permission, the team's need library. Up to 500." },
          { name: "listMacros / saveMacro / deleteMacro", type: "() / ({ id?, name, actions }) / ({ id })", description: "The team's macros; changes need library. Up to 200." },
          { name: "applyMacro", type: "({ ticketId, macroId, fillReply? }) => { ticket, reply, status, tags, applied }", description: "Apply one to a ticket. See Macros." },
          { name: "listTags / updateTags", type: "() => { tag, team, tickets }[] / ({ tags })", description: "Tags in use with how many tickets carry each, and the team list (up to 200; library)." },
          { name: "setTags", type: "({ ticketId, add?, remove? }) => string[]", description: "Change a ticket's tags (the tag permission)." },
          { name: "listFields / saveField / deleteField", type: "() / ({ key?, label, type, appliesTo, choices?, position? }) / ({ key })", description: "The team's fields, up to 50; changes need library." },
          { name: "setField", type: "({ ticketId, key, value }) => FieldView", description: "Set or clear (null) a field on a ticket, or on its customer (the tag permission)." },
          { name: "listTickets", type: "{ tag?, field?: { key, value } }", description: "Filter by a tag or a field's value. Each item has tags." },
          { name: "getTicket", type: "{ tags, fields, variables }", description: "The ticket's tags, every field with its value, and the values for variables." },
          { name: "stats", type: "{ tags, fields }", description: "The period's top tags with the period before, and each choice field's values." },
        ]}
      />
    </DocsShell>
  );
}
