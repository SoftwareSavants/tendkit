import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, H3, Props } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Auth and directory",
  description:
    "Who is signed in, which customer a sender belongs to and who your agents are, with recipes for Better Auth, Supabase Auth, Clerk and Auth.js.",
  alternates: { canonical: "/docs/directory" },
};

const ROUTE = `import { createSupportHandler } from "@/lib/support/handler";
import { support } from "@/lib/support";
import { agent, customer } from "@/lib/support/auth";

const handler = createSupportHandler({
  support,
  agent,
  customer,
  cronSecret: process.env.CRON_SECRET,
});

export const GET = handler;
export const POST = handler;`;

const BETTER_AUTH = `import { auth } from "@/lib/auth";

// Any signed-in user. The handler lets in only the ids directory.listAgents() returns.
export async function agent(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  return session ? { id: session.user.id } : null;
}

// Each user is their own customer.
export async function customer(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const { user } = session;
  return { customerId: user.id, userId: user.id, email: user.email, name: user.name };
}`;

const BETTER_AUTH_DIRECTORY = `import { and, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { user } from "@/db/schema";
import type { SupportDirectory } from "@/lib/support/service";

export const directory: SupportDirectory = {
  async identify({ kind, value }) {
    // value is a lowercase address. Only verified addresses are matched.
    if (kind !== "email") return null;
    const [found] = await db
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(and(sql\`lower(\${user.email}) = \${value}\`, eq(user.emailVerified, true)))
      .limit(1);
    return found ? { customerId: found.id, userId: found.id, name: found.name } : null;
  },

  searchCustomers: (query) =>
    db
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(or(ilike(user.name, \`%\${query}%\`), ilike(user.email, \`%\${query}%\`)))
      .limit(10),

  getCustomers: (ids) => db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids)),

  // Agents: users with the admin plugin's "admin" role. A user's roles are comma-separated.
  listAgents: () =>
    db
      .select({ id: user.id, name: user.name, email: user.email })
      .from(user)
      .where(sql\`'admin' = any(string_to_array(\${user.role}, ','))\`),
};`;

const BETTER_AUTH_AGENTS = `// Your team's sign-in addresses.
const AGENTS = ["emma@northwind.test", "daniel@northwind.test"];

export const directory: SupportDirectory = {
  // identify, searchCustomers and getCustomers as above.

  listAgents: () =>
    db
      .select({ id: user.id, name: user.name, email: user.email })
      .from(user)
      .where(and(inArray(user.email, AGENTS), eq(user.emailVerified, true))),
};`;

const BETTER_AUTH_ORG = `import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { member } from "@/db/schema";
import { auth } from "@/lib/auth";

// The customer is the user's active organization. Its owners and admins see all its requests.
export async function customer(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  const organizationId = session?.session.activeOrganizationId;
  if (!session || !organizationId) return null;
  const [membership] = await db
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, session.user.id)))
    .limit(1);
  if (!membership) return null;
  const roles = membership.role.split(",");
  return {
    customerId: organizationId,
    userId: session.user.id,
    email: session.user.email,
    name: session.user.name,
    seesAll: roles.includes("owner") || roles.includes("admin"),
  };
}`;

const BETTER_AUTH_ORG_DIRECTORY = `import { and, count, eq, ilike, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { member, organization, user } from "@/db/schema";
import type { SupportDirectory } from "@/lib/support/service";

export const directory: SupportDirectory = {
  async identify({ kind, value }) {
    if (kind !== "email") return null;
    // Someone in several organizations is filed under the first they joined.
    const [found] = await db
      .select({ userId: user.id, name: user.name, organizationId: member.organizationId })
      .from(user)
      .leftJoin(member, eq(member.userId, user.id))
      .where(and(sql\`lower(\${user.email}) = \${value}\`, eq(user.emailVerified, true)))
      .orderBy(member.createdAt)
      .limit(1);
    return found ? { customerId: found.organizationId, userId: found.userId, name: found.name } : null;
  },

  searchCustomers: (query) =>
    db
      .select({ id: organization.id, name: organization.name })
      .from(organization)
      .where(ilike(organization.name, \`%\${query}%\`))
      .limit(10),

  getCustomers: (ids) =>
    db.select({ id: organization.id, name: organization.name }).from(organization).where(inArray(organization.id, ids)),

  listAgents: () =>
    db
      .select({ id: user.id, name: user.name, email: user.email })
      .from(user)
      .where(sql\`'admin' = any(string_to_array(\${user.role}, ','))\`),

  // Optional: a few lines for the ticket's Customer card.
  async describeCustomer(customerId) {
    const [org] = await db
      .select({ createdAt: organization.createdAt, members: count(member.id) })
      .from(organization)
      .leftJoin(member, eq(member.organizationId, organization.id))
      .where(eq(organization.id, customerId))
      .groupBy(organization.id);
    if (!org) return [];
    return [
      { label: "Members", value: String(org.members) },
      { label: "Customer since", value: org.createdAt.toISOString().slice(0, 10) },
    ];
  },
};`;

const SUPABASE = `import { createClient } from "@/lib/supabase/server";

// The signed-in user. getClaims verifies the session's token: don't trust getSession on the server.
export async function signedInUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data) return null;
  const { sub, email, user_metadata } = data.claims;
  return { id: sub, email, name: user_metadata?.full_name as string | undefined };
}

// Any signed-in user. The handler lets in only the ids directory.listAgents() returns.
export async function agent() {
  const user = await signedInUser();
  return user ? { id: user.id } : null;
}

// Each user is their own customer.
export async function customer() {
  const user = await signedInUser();
  if (!user?.email) return null;
  return { customerId: user.id, userId: user.id, email: user.email, name: user.name };
}`;

const SUPABASE_DIRECTORY = `import { and, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import { jsonb, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { db } from "@/db";
import type { SupportDirectory } from "@/lib/support/service";

// Supabase Auth's users, read over DATABASE_URL. Only the columns used here.
const users = pgSchema("auth").table("users", {
  id: uuid("id").primaryKey(),
  email: text("email"),
  emailConfirmedAt: timestamp("email_confirmed_at", { withTimezone: true }),
  appMetadata: jsonb("raw_app_meta_data").$type<{ support_agent?: boolean }>(),
  userMetadata: jsonb("raw_user_meta_data").$type<{ full_name?: string }>(),
});

// OAuth providers fill in full_name. Otherwise, the address.
const name = sql<string>\`coalesce(\${users.userMetadata}->>'full_name', \${users.email})\`;

export const directory: SupportDirectory = {
  async identify({ kind, value }) {
    if (kind !== "email") return null;
    const [found] = await db
      .select({ id: users.id, name })
      .from(users)
      .where(and(sql\`lower(\${users.email}) = \${value}\`, isNotNull(users.emailConfirmedAt)))
      .limit(1);
    return found ? { customerId: found.id, userId: found.id, name: found.name } : null;
  },

  searchCustomers: (query) =>
    db
      .select({ id: users.id, name })
      .from(users)
      .where(or(ilike(name, \`%\${query}%\`), ilike(users.email, \`%\${query}%\`)))
      .limit(10),

  getCustomers: (ids) => db.select({ id: users.id, name }).from(users).where(inArray(users.id, ids)),

  // Agents: users whose app_metadata has support_agent: true. Users can't change app_metadata.
  listAgents: () =>
    db
      .select({ id: users.id, name, email: users.email })
      .from(users)
      .where(sql\`\${users.appMetadata}->>'support_agent' = 'true'\`),
};`;

const CLERK = `import { auth, currentUser } from "@clerk/nextjs/server";

// Any signed-in user. The handler lets in only the ids directory.listAgents() returns.
export async function agent() {
  const { userId } = await auth();
  return userId ? { id: userId } : null;
}

// Each user is their own customer.
export async function customer() {
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!user || !email) return null;
  return { customerId: user.id, userId: user.id, email, name: user.fullName };
}`;

const CLERK_DIRECTORY = `import { clerkClient, type User } from "@clerk/nextjs/server";
import type { SupportDirectory } from "@/lib/support/service";

// Your team's sign-in addresses.
const AGENTS = ["emma@northwind.test", "daniel@northwind.test"];

const nameOf = (user: User) => user.fullName ?? user.primaryEmailAddress?.emailAddress ?? user.id;
const hasVerified = (user: User, address: string) =>
  user.emailAddresses.some((e) => e.emailAddress.toLowerCase() === address && e.verification?.status === "verified");

export const directory: SupportDirectory = {
  async identify({ kind, value }) {
    if (kind !== "email") return null;
    const clerk = await clerkClient();
    const { data } = await clerk.users.getUserList({ emailAddress: [value] });
    const user = data.find((u) => hasVerified(u, value));
    return user ? { customerId: user.id, userId: user.id, name: user.fullName } : null;
  },

  async searchCustomers(query) {
    const clerk = await clerkClient();
    const { data } = await clerk.users.getUserList({ query, limit: 10 });
    return data.map((user) => ({ id: user.id, name: nameOf(user) }));
  },

  async getCustomers(ids) {
    if (ids.length === 0) return []; // No filter would list every user.
    const clerk = await clerkClient();
    const { data } = await clerk.users.getUserList({ userId: ids, limit: 100 });
    return data.map((user) => ({ id: user.id, name: nameOf(user) }));
  },

  async listAgents() {
    const clerk = await clerkClient();
    const { data } = await clerk.users.getUserList({ emailAddress: AGENTS, limit: 100 });
    return data
      .filter((user) => AGENTS.some((address) => hasVerified(user, address)))
      .map((user) => ({ id: user.id, name: nameOf(user), email: user.primaryEmailAddress?.emailAddress }));
  },
};`;

const CLERK_ORG = `import { auth, currentUser } from "@clerk/nextjs/server";

// The customer is the user's active organization. Its admins see all its requests.
export async function customer() {
  const { userId, orgId, orgRole } = await auth();
  if (!userId || !orgId) return null;
  const user = await currentUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  if (!user || !email) return null;
  return { customerId: orgId, userId, email, name: user.fullName, seesAll: orgRole === "org:admin" };
}`;

const CLERK_ORG_DIRECTORY = `import { clerkClient, type User } from "@clerk/nextjs/server";
import type { SupportDirectory } from "@/lib/support/service";

const AGENTS = ["emma@northwind.test", "daniel@northwind.test"];

const nameOf = (user: User) => user.fullName ?? user.primaryEmailAddress?.emailAddress ?? user.id;
const hasVerified = (user: User, address: string) =>
  user.emailAddresses.some((e) => e.emailAddress.toLowerCase() === address && e.verification?.status === "verified");

export const directory: SupportDirectory = {
  async identify({ kind, value }) {
    if (kind !== "email") return null;
    const clerk = await clerkClient();
    const { data } = await clerk.users.getUserList({ emailAddress: [value] });
    const user = data.find((u) => hasVerified(u, value));
    if (!user) return null;
    // Memberships come newest first: someone in several organizations is filed under the latest they joined.
    const { data: memberships } = await clerk.users.getOrganizationMembershipList({ userId: user.id, limit: 1 });
    return { customerId: memberships[0]?.organization.id ?? null, userId: user.id, name: user.fullName };
  },

  async searchCustomers(query) {
    const clerk = await clerkClient();
    const { data } = await clerk.organizations.getOrganizationList({ query, limit: 10 });
    return data.map((org) => ({ id: org.id, name: org.name }));
  },

  async getCustomers(ids) {
    if (ids.length === 0) return []; // No filter would list every organization.
    const clerk = await clerkClient();
    const { data } = await clerk.organizations.getOrganizationList({ organizationId: ids, limit: 100 });
    return data.map((org) => ({ id: org.id, name: org.name }));
  },

  async listAgents() {
    const clerk = await clerkClient();
    const { data } = await clerk.users.getUserList({ emailAddress: AGENTS, limit: 100 });
    return data
      .filter((user) => AGENTS.some((address) => hasVerified(user, address)))
      .map((user) => ({ id: user.id, name: nameOf(user), email: user.primaryEmailAddress?.emailAddress }));
  },
};`;

const AUTHJS_CONFIG = `import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { db } from "@/db";
import { accounts, sessions, users, verificationTokens } from "@/db/schema";

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),
  providers: [GitHub],
  callbacks: {
    // The session leaves out the user's id unless you add it.
    session({ session, user }) {
      session.user.id = user.id;
      return session;
    },
  },
});`;

const AUTHJS = `import { auth } from "@/auth";

// The signed-in user.
export async function signedInUser() {
  const user = (await auth())?.user;
  return user?.id ? { id: user.id, email: user.email, name: user.name } : null;
}

// Any signed-in user. The handler lets in only the ids directory.listAgents() returns.
export async function agent() {
  const user = await signedInUser();
  return user ? { id: user.id } : null;
}

// Each user is their own customer.
export async function customer() {
  const user = await signedInUser();
  if (!user?.email) return null;
  return { customerId: user.id, userId: user.id, email: user.email, name: user.name };
}`;

const AUTHJS_DIRECTORY = `import { ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import type { SupportDirectory } from "@/lib/support/service";

// Your team's sign-in addresses.
const AGENTS = ["emma@northwind.test", "daniel@northwind.test"];

// Auth.js allows a user without a name or an email.
const name = sql<string>\`coalesce(\${users.name}, \${users.email}, \${users.id})\`;

export const directory: SupportDirectory = {
  async identify({ kind, value }) {
    if (kind !== "email") return null;
    const [found] = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(sql\`lower(\${users.email}) = \${value}\`)
      .limit(1);
    return found ? { customerId: found.id, userId: found.id, name: found.name } : null;
  },

  searchCustomers: (query) =>
    db
      .select({ id: users.id, name })
      .from(users)
      .where(or(ilike(users.name, \`%\${query}%\`), ilike(users.email, \`%\${query}%\`)))
      .limit(10),

  getCustomers: (ids) => db.select({ id: users.id, name }).from(users).where(inArray(users.id, ids)),

  listAgents: () => db.select({ id: users.id, name, email: users.email }).from(users).where(inArray(users.email, AGENTS)),
};`;

const ORGS = `import { eq } from "drizzle-orm";
import { db } from "@/db";
import { memberships } from "@/db/schema";

// signedInUser and agent stay as they are.

// The customer is the user's organization: the first they joined, as in identify. Its admins see all its requests.
export async function customer() {
  const user = await signedInUser();
  if (!user?.email) return null;
  const [membership] = await db
    .select({ organizationId: memberships.organizationId, role: memberships.role })
    .from(memberships)
    .where(eq(memberships.userId, user.id))
    .orderBy(memberships.createdAt)
    .limit(1);
  if (!membership) return null;
  return {
    customerId: membership.organizationId,
    userId: user.id,
    email: user.email,
    name: user.name,
    seesAll: membership.role === "admin",
  };
}`;

const ORGS_DIRECTORY = `import { eq, ilike, inArray } from "drizzle-orm";
import { db } from "@/db";
import { memberships, organizations } from "@/db/schema";
import type { SupportDirectory } from "@/lib/support/service";
import { people } from "./people";

export const directory: SupportDirectory = {
  // listAgents and the rest stay as in your auth's directory.
  ...people,

  // The person comes from your auth's directory. Their customer is the first organization they joined.
  async identify(identity) {
    const person = await people.identify(identity);
    if (!person?.userId) return person;
    const [membership] = await db
      .select({ organizationId: memberships.organizationId })
      .from(memberships)
      .where(eq(memberships.userId, person.userId))
      .orderBy(memberships.createdAt)
      .limit(1);
    return { ...person, customerId: membership?.organizationId ?? null };
  },

  searchCustomers: (query) =>
    db
      .select({ id: organizations.id, name: organizations.name })
      .from(organizations)
      .where(ilike(organizations.name, \`%\${query}%\`))
      .limit(10),

  getCustomers: (ids) =>
    db.select({ id: organizations.id, name: organizations.name }).from(organizations).where(inArray(organizations.id, ids)),
};`;

export default function Directory() {
  return (
    <DocsShell
      href="/docs/directory"
      toc={[
        { id: "how-it-fits", title: "How it fits" },
        { id: "better-auth", title: "Better Auth" },
        { id: "supabase-auth", title: "Supabase Auth" },
        { id: "clerk", title: "Clerk" },
        { id: "authjs", title: "Auth.js" },
        { id: "your-organizations", title: "Organizations in your tables" },
        { id: "the-interface", title: "The interface" },
        { id: "unknown-senders", title: "Unknown senders" },
        { id: "trust", title: "Trust" },
      ]}
    >
      <p>
        Tendkit doesn&apos;t keep its own list of users, customers or agents. Two functions tell the API route who is
        signed in, and your directory tells the service which customer a sender belongs to and who your agents are, from
        your database. Below are both for Better Auth, Supabase Auth, Clerk and Auth.js.
      </p>

      <H2 id="how-it-fits">How it fits</H2>
      <p>
        <code>agent</code> and <code>customer</code> go to the <Link href="/docs/api">API route</Link>.{" "}
        <code>agent</code> returns the signed-in user&apos;s id, or null. It can return anyone signed in: only the ids{" "}
        <code>directory.listAgents()</code> returns get in. <code>customer</code> returns the signed-in customer, for the
        portal, or null.
      </p>
      <Code title="app/api/support/[...tendkit]/route.ts" lang="ts" code={ROUTE} />
      <p>What <code>customer</code> returns:</p>
      <Props
        rows={[
          { name: "customerId", type: "string", required: true, description: "The account their requests are filed under: the user's own id when each user is a customer, their organization's when organizations are." },
          { name: "userId", type: "string", required: true, description: "The person signed in." },
          { name: "email", type: "string", required: true, description: "Where replies to their requests go." },
          { name: "name", type: "string", description: "Their name." },
          { name: "locale", type: "string", description: 'The language they use your product in, such as "fr".' },
          { name: "seesAll", type: "boolean", default: "false", description: "Sees every request of their customer, not only their own: an organization's admins, say." },
        ]}
      />
      <p>
        The directory goes to <Link href="/docs/service">createSupport</Link>. Its <code>identify</code> must return the
        same <code>customerId</code> and <code>userId</code> for a person as <code>customer</code> does: the portal shows
        the customer&apos;s requests whose sender has the signed-in <code>userId</code> (all of them with{" "}
        <code>seesAll</code>), so matching ids are what put the requests someone emails into their portal.
      </p>
      <p>
        Each recipe comes in two shapes: each user is a customer, or each organization is, with its admins seeing all of
        its requests.
      </p>

      <H2 id="better-auth">Better Auth</H2>
      <p>
        With the Drizzle adapter. The directory reads the tables <code>npx auth@latest generate</code> writes:{" "}
        <code>user</code>, with <code>role</code> from the admin plugin, and for organizations <code>organization</code>{" "}
        and <code>member</code> from the organization plugin. Import them from where you keep that schema, here{" "}
        <code>@/db/schema</code>.
      </p>
      <Code title="lib/support/auth.ts" lang="ts" code={BETTER_AUTH} />
      <Code title="lib/support/directory.ts" lang="ts" code={BETTER_AUTH_DIRECTORY} className="mt-4" />
      <p>Agents here are users with the admin plugin&apos;s <code>admin</code> role. To name them by address instead:</p>
      <Code title="lib/support/directory.ts" lang="ts" code={BETTER_AUTH_AGENTS} />

      <H3 id="better-auth-organizations">With organizations</H3>
      <p>
        With the organization plugin, the customer is the session&apos;s active organization, and its owners and admins
        see all its requests. Replace <code>customer</code>:
      </p>
      <Code title="lib/support/auth.ts" lang="ts" code={BETTER_AUTH_ORG} />
      <Code title="lib/support/directory.ts" lang="ts" code={BETTER_AUTH_ORG_DIRECTORY} className="mt-4" />
      <p>
        Email from someone in several organizations is filed under the first they joined, and an agent can change a
        ticket&apos;s customer from the ticket. <code>describeCustomer</code> is optional.
      </p>

      <H2 id="supabase-auth">Supabase Auth</H2>
      <p>
        The functions read the session with the server client from Supabase&apos;s Next.js guide (
        <code>lib/supabase/server.ts</code>). <code>getClaims()</code> verifies the session&apos;s token, which{" "}
        <code>getSession()</code> doesn&apos;t.
      </p>
      <Code title="lib/support/auth.ts" lang="ts" code={SUPABASE} />
      <p>
        The directory reads Supabase Auth&apos;s <code>auth.users</code> table with Drizzle, over your{" "}
        <code>DATABASE_URL</code>: Supabase&apos;s Data API doesn&apos;t expose that schema. It uses <code>email</code>,{" "}
        <code>email_confirmed_at</code>, <code>raw_app_meta_data</code> and <code>raw_user_meta_data</code>.
      </p>
      <Code title="lib/support/directory.ts" lang="ts" code={SUPABASE_DIRECTORY} />
      <p>
        Agents are users whose <code>app_metadata</code> has <code>support_agent: true</code>. Set it from your server
        with your secret key:{" "}
        <code>{"supabase.auth.admin.updateUserById(id, { app_metadata: { support_agent: true } })"}</code>. Never use{" "}
        <code>user_metadata</code> for this: people can change their own. For organizations, see{" "}
        <a href="#your-organizations">Organizations in your tables</a>.
      </p>

      <H2 id="clerk">Clerk</H2>
      <p>
        With <code>@clerk/nextjs</code>. <code>auth()</code> needs <code>clerkMiddleware()</code> to run on the API
        route, and the matcher in Clerk&apos;s docs runs it on every <code>/api</code> route. <code>currentUser()</code>{" "}
        calls Clerk&apos;s Backend API, which counts toward its rate limits.
      </p>
      <Code title="lib/support/auth.ts" lang="ts" code={CLERK} />
      <p>
        The directory looks people up with <code>clerkClient()</code>. Agents are your team&apos;s addresses, and only
        verified addresses match.
      </p>
      <Code title="lib/support/directory.ts" lang="ts" code={CLERK_DIRECTORY} />

      <H3 id="clerk-organizations">With organizations</H3>
      <p>
        With Clerk Organizations, the customer is the user&apos;s active organization, and its admins (
        <code>org:admin</code>) see all its requests. Replace <code>customer</code>:
      </p>
      <Code title="lib/support/auth.ts" lang="ts" code={CLERK_ORG} />
      <Code title="lib/support/directory.ts" lang="ts" code={CLERK_ORG_DIRECTORY} className="mt-4" />

      <H2 id="authjs">Auth.js</H2>
      <p>
        Auth.js (<code>next-auth</code> v5) with the Drizzle adapter and database sessions. The session leaves out the
        user&apos;s id, so add it. With JWT sessions, set it from <code>token.sub</code> instead.
      </p>
      <Code title="auth.ts" lang="ts" code={AUTHJS_CONFIG} />
      <Code title="lib/support/auth.ts" lang="ts" code={AUTHJS} className="mt-4" />
      <p>
        The directory reads the <code>user</code> table of the Drizzle adapter&apos;s schema (<code>id</code>,{" "}
        <code>name</code>, <code>email</code>), exported as <code>users</code>. Agents are your team&apos;s addresses.
      </p>
      <Code title="lib/support/directory.ts" lang="ts" code={AUTHJS_DIRECTORY} />
      <p>
        For organizations, see <a href="#your-organizations">Organizations in your tables</a>.
      </p>

      <H2 id="your-organizations">Organizations in your tables</H2>
      <p>
        Supabase Auth and Auth.js have no organizations of their own. If yours are in your tables, build on the recipe
        for your auth. This assumes <code>organizations</code> (<code>id</code>, <code>name</code>) and{" "}
        <code>memberships</code> (<code>organization_id</code>, <code>user_id</code>, <code>role</code>,{" "}
        <code>created_at</code>), where <code>role</code> is <code>&quot;admin&quot;</code> for the people who see all
        of their organization&apos;s requests.
      </p>
      <p>
        In <code>lib/support/auth.ts</code>, replace <code>customer</code>:
      </p>
      <Code title="lib/support/auth.ts" lang="ts" code={ORGS} />
      <p>
        Move your auth&apos;s directory to <code>lib/support/people.ts</code>, exported as <code>people</code>, and
        build on it:
      </p>
      <Code title="lib/support/directory.ts" lang="ts" code={ORGS_DIRECTORY} />

      <H2 id="the-interface">The interface</H2>
      <Props
        rows={[
          {
            name: "identify",
            type: "(identity) => { customerId, userId?, name?, locale? } | null",
            required: true,
            description: "Called for new senders, and for senders not yet linked to a customer. Return null for strangers.",
          },
          { name: "searchCustomers", type: "(query) => { id, name }[]", required: true, description: "Powers the link-to-customer picker and inbox search." },
          { name: "getCustomers", type: "(ids) => { id, name }[]", required: true, description: "Names for the customers shown in the inbox." },
          { name: "listAgents", type: "() => { id, name, email?, role? }[]", required: true, description: <>Your team: who can be assigned and, with the API route, who gets into the inbox. The ids are the ones agent returns. With an email, their own email to the support address counts as your team&apos;s. <code>role</code> is &quot;admin&quot;, &quot;agent&quot; or &quot;viewer&quot;; without one, an agent is an admin. See <Link href="/docs/roles">Roles and audit log</Link>.</> },
          { name: "describeCustomer", type: "(customerId) => { label, value, url? }[]", description: <>A few lines about the account (plan, balance, last order), shown in the ticket&apos;s sidebar and used by <Link href="/docs/ai#account-facts">AI</Link>. Only called for tickets linked to a customer.</> },
          { name: "outreachContact", type: "({ customerId, kind }) => { address, name?, locale? } | null", description: <>Who at a customer should hear about a <Link href="/docs/proactive#signals">signal</Link> of this kind, such as the billing contact for a failing payout or the developer for a failing webhook. Without it, or when it returns null or throws, the message goes to the person at the customer who wrote to you last.</> },
        ]}
      />
      <p>
        <code>identify</code> receives one identity, <code>{"{ kind, value }"}</code>, where <code>kind</code> is the
        channel&apos;s, such as <code>&quot;email&quot;</code>, <code>&quot;phone&quot;</code> or{" "}
        <code>&quot;whatsapp&quot;</code>. Email addresses arrive trimmed and lowercased, and phone numbers as a{" "}
        <code>+</code> and digits. The recipes above match email only: match phone numbers the same way if your users
        have them.
      </p>
      <p>
        <code>locale</code> is optional. When you return it, it&apos;s stored on the contact and passed to{" "}
        <code>acknowledgement</code>, so you can answer in the customer&apos;s language.
      </p>

      <H2 id="unknown-senders">Unknown senders</H2>
      <p>
        Mail from an address <code>identify</code> doesn&apos;t know still opens a ticket, marked as an unknown sender. An
        agent links it to a customer once from the ticket. The link is stored on the contact, so that sender&apos;s
        other unlinked tickets and every future message land on the right account.
      </p>

      <H2 id="trust">Trust</H2>
      <p>
        Match verified addresses only. <code>identify</code> files a sender&apos;s mail under the account it returns,
        where that account&apos;s people can read it in the portal, and an address in your agents&apos; list opens the
        inbox. The recipes check <code>emailVerified</code> in Better Auth, <code>email_confirmed_at</code> in Supabase
        and each address&apos;s verification in Clerk. Auth.js keeps the addresses your sign-in providers return, so use
        providers that verify them.
      </p>
      <Callout title="Spoofed senders are never linked">
        A message that fails DMARC, or fails both SPF and DKIM, isn&apos;t matched to an account even when the address is
        known, gets no automatic reply, and can only thread into a ticket through the reply address token. Account holders
        are never blocked by a spam mark, since a mark may have come from a spoofed message.
      </Callout>
    </DocsShell>
  );
}
