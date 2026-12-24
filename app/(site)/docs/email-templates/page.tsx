import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, Props, Step, Steps } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Email templates",
  description: "A block editor with a live preview for the emails your team sends, saved in your own database and rendered for Gmail, Outlook and Apple Mail.",
  alternates: { canonical: "/docs/email-templates" },
};

const INSTALL = `npx shadcn@latest add \\
  https://tendkit.softwaresavants.dev/r/email-templates-ui.json \\
  https://tendkit.softwaresavants.dev/r/email-templates-postgres.json`;

const SETUP = `// lib/email-templates/index.ts
import { db } from "@/lib/db";
import { createPostgresEmailTemplateStore } from "@/lib/email-templates/postgres/store";
import { createEmailTemplates } from "@/lib/email-templates/service";
import { emailStarters } from "@/lib/email-templates/starters";

export const templates = createEmailTemplates({
  store: createPostgresEmailTemplateStore(db),
  brand: {
    name: "Acme",
    logoUrl: "https://acme.test/logo.png",
    color: "#1d4ed8",
    footer: ["Acme Inc., 100 Market Street, San Francisco"],
  },
  variables: [
    { key: "firstName", label: "First name", sample: "Emma" },
    { key: "link", label: "Personal link", sample: "https://acme.test/p/abc" },
  ],
  starters: emailStarters,
});`;

const ROUTE = `// app/api/email-templates/[...method]/route.ts
import { getSession } from "@/lib/auth";
import { templates } from "@/lib/email-templates";
import { createEmailTemplatesHandler } from "@/lib/email-templates/handler";

export const POST = createEmailTemplatesHandler({
  templates,
  async user(request) {
    const session = await getSession(request);
    if (session?.role !== "admin") return null;
    return { id: session.userId, canEdit: true };
  },
});`;

const SCREEN = `"use client";

import { createEmailTemplatesClient } from "@/components/email-templates/client";
import { EmailTemplates } from "@/components/email-templates/email-templates";
import { EmailTemplatesProvider } from "@/components/email-templates/provider";

const client = createEmailTemplatesClient();

export default function Page() {
  return (
    <EmailTemplatesProvider client={client}>
      <EmailTemplates />
    </EmailTemplatesProvider>
  );
}`;

const SEND = `const email = await templates.render(templateId, { firstName: "Emma", link });
if (email.missing.length) throw new Error(\`No value for \${email.missing.join(", ")}\`);

await resend.emails.send({
  from: "Acme <hello@acme.test>",
  to: "emma@northwind.test",
  subject: email.subject,
  html: email.html,
  text: email.text,
});`;

const LANGUAGE = `import { createEmailTemplatesTranslator } from "@/components/email-templates/provider";
import fr from "@/components/email-templates/messages/fr.json";

const t = createEmailTemplatesTranslator(fr);
// <EmailTemplatesProvider client={client} t={t} locale="fr" languages={["fr", "en", "ar"]}>`;

export default function EmailTemplatesDocs() {
  return (
    <DocsShell
      href="/docs/email-templates"
      toc={[
        { id: "overview", title: "Overview" },
        { id: "set-up", title: "Set up" },
        { id: "options", title: "Options" },
        { id: "blocks", title: "Blocks and styles" },
        { id: "variables", title: "Variables" },
        { id: "sending", title: "Sending" },
        { id: "languages", title: "Languages" },
        { id: "safety", title: "What's checked" },
      ]}
    >
      <H2 id="overview">Overview</H2>
      <p>
        An editor for the emails your team writes once and sends again: announcements, reminders, a note to everyone on a
        plan. People stack blocks and see the email as it will arrive, on a computer or a phone. Templates live in your
        database, in one table.
      </p>
      <p>
        It&apos;s an add-on, and it stands alone: it doesn&apos;t need the inbox, and the inbox doesn&apos;t need it. Try
        it in the <a href="/demo-frame?screen=templates">demo</a>.
      </p>
      <Callout title="It doesn't send">
        You get the subject, the HTML and the plain text for each person, and send them with your own provider. Choosing
        who gets an email, scheduling it and unsubscribing people are your app&apos;s job.
      </Callout>

      <H2 id="set-up">Set up</H2>
      <Steps>
        <Step title="Add the items">
          <Code title="Terminal" lang="bash" code={INSTALL} className="mt-1" />
          <p className="text-muted-foreground">
            On SQLite or Cloudflare D1, take <code>email-templates-d1</code> and{" "}
            <code>createD1EmailTemplateStore</code> instead. Both screens and store bring the core,{" "}
            <code>email-templates</code>.
          </p>
        </Step>
        <Step title="Create the table">
          <p className="text-muted-foreground">
            In <code>lib/email-templates/postgres</code>, apply <code>0000_email_templates.sql</code>, or add{" "}
            <code>schema.ts</code> to your drizzle-kit schema and generate a migration.
          </p>
        </Step>
        <Step title="Set up the service">
          <Code lang="ts" code={SETUP} className="mt-1" />
        </Step>
        <Step title="Mount the route">
          <Code lang="ts" code={ROUTE} className="mt-1" />
          <p className="text-muted-foreground">
            <code>user</code> decides who gets in: return null for anyone who shouldn&apos;t see templates, and{" "}
            <code>canEdit: false</code> for someone who may only look. With tRPC, oRPC or your own API, skip the route and
            write the five methods of <code>EmailTemplatesClient</code>.
          </p>
        </Step>
        <Step title="Add the page">
          <Code lang="tsx" code={SCREEN} className="mt-1" />
          <p className="text-muted-foreground">
            Inside a TanStack <code>QueryClientProvider</code>. To give each template its own address, mount{" "}
            <code>EmailTemplateList</code> and <code>EmailTemplateEditor</code> on pages of their own.
          </p>
        </Step>
      </Steps>

      <H2 id="options">Options</H2>
      <Props
        rows={[
          { name: "store", type: "EmailTemplateStore", required: true, description: "Where templates are kept: the Postgres store, the D1 store, or your own." },
          { name: "brand", type: "EmailBrand", required: true, description: <>What every email shares: <code>name</code>, <code>logoUrl</code> (PNG or JPEG, https), <code>logoWidth</code> (120), <code>color</code> (written like #1d4ed8; near-black without it) and <code>footer</code>, one line per entry.</> },
          { name: "variables", type: "EmailVariable[]", description: "What your app fills in for each person. The editor offers them, the preview shows their sample, and a template that uses any other is refused.", default: "any variable is taken" },
          { name: "starters", type: "EmailStarter[]", description: <>Emails to start from, under New template. <code>emailStarters</code> has three to rewrite.</>, default: "none" },
        ]}
      />
      <p>
        A mistake in the brand, the variables or a starter throws when the service is created, not when an email goes out.
      </p>

      <H2 id="blocks">Blocks and styles</H2>
      <p>
        An email is a list of up to 50 blocks: heading, text, list, button, image, highlighted note and line. Text takes{" "}
        <code>**bold**</code>, <code>[links](https://…)</code> and line breaks. There&apos;s no free HTML, so whatever
        someone writes still looks right in Gmail, Outlook and Apple Mail. Images are addresses of files already online:
        there&apos;s no upload.
      </p>
      <ul>
        <li>
          <strong>Plain</strong> reads like an email a person typed.
        </li>
        <li>
          <strong>Card</strong> puts your logo over a framed card.
        </li>
        <li>
          <strong>Banner</strong> puts your logo in a band of your brand&apos;s color.
        </li>
      </ul>
      <p>
        To add a block of your own, add it to <code>EmailBlock</code> in <code>blocks.ts</code>: TypeScript then lists each
        place that has to handle it.
      </p>

      <H2 id="variables">Variables</H2>
      <p>
        <code>{"{firstName}"}</code> is filled in for each person, in the subject, the text and the links. Write{" "}
        <code>{"{firstName|there}"}</code> to say what to put when there&apos;s no value. Without one, the variable goes
        with the space before it: &quot;Hi {"{firstName}"},&quot; becomes &quot;Hi,&quot;, and <code>missing</code> names it.
      </p>
      <p>
        A link can be a variable (<code>{"{link}"}</code>) or hold one (<code>{"https://acme.test/{orderId}"}</code>), where
        the value is encoded.
      </p>

      <H2 id="sending">Sending</H2>
      <Code lang="ts" code={SEND} />
      <p>
        <code>render</code> returns <code>subject</code>, <code>html</code>, <code>text</code> and <code>missing</code>:
        the variables with neither a value nor a fallback. <code>renderEmail</code> in <code>render.ts</code> does the same
        for content you hold yourself. It has no dependencies and runs on Workers, Node and in the browser, where it draws
        the editor&apos;s preview.
      </p>

      <H2 id="languages">Languages</H2>
      <p>
        The screens come in English, French and Arabic. Each template has a language of its own, and Arabic, Hebrew,
        Persian and Urdu emails run right to left.
      </p>
      <Code lang="tsx" code={LANGUAGE} />

      <H2 id="safety">What&apos;s checked</H2>
      <ul>
        <li>Every field of a template is rebuilt and checked on the server when it&apos;s saved, whatever the request holds.</li>
        <li>Everything is escaped. Variables are filled in after bold and links are read, so a name can&apos;t add a link.</li>
        <li>
          Links open web addresses, email addresses and phone numbers only, and are checked again once their variables are
          filled in.
        </li>
        <li>
          The preview runs in a sandboxed frame without scripts. The route needs POST and the header{" "}
          <code>x-tendkit: 1</code>, as the <Link href="/docs/api">support route</Link> does.
        </li>
        <li>The last save wins when two people edit the same template at once.</li>
      </ul>
    </DocsShell>
  );
}
