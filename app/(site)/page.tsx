import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Code } from "@/site/code";
import { GITHUB_URL, REGISTRY_URL } from "@/site/config";
import { GitHubMark } from "@/site/header";
import { AlertReplyDemo, AskDemo, AutopilotDemo, ChannelsDemo, CopilotQuestionsDemo, FollowUpsDemo, LanguagesDemo, SignalDemo, SpikeDemo } from "@/site/home/demos";
import { HeroLoop } from "@/site/home/hero-loop";
import { InstallCommand } from "@/site/home/install-command";
import { LiveDemo } from "@/site/home/live-demo";

const INSTALL = `npx shadcn@latest add ${REGISTRY_URL}/starter.json`;

const OWNERSHIP: [string, string, string][] = [
  ["Where it runs", "Their app, their login", "Your app, behind your sign-in"],
  ["Customer data", "Copied to their servers", "Your Postgres or Cloudflare D1"],
  ["Next to a ticket", "What you sync to them", "Your own component, reading your own tables"],
  ["How it looks", "Their widget and brand", "Your shadcn/ui components and tokens"],
  ["What it costs", "Per seat, every month", "MIT licensed. No seats."],
  ["When it's missing something", "A feature request", "Change the code. It's yours."],
];

const H2 = "text-[clamp(1.9rem,3.6vw,2.75rem)] leading-[1.05] font-semibold tracking-[-0.035em] text-balance";
const SECTION = "mx-auto max-w-7xl px-4 pt-28 sm:px-6 sm:pt-40";

export default function Home() {
  return (
    <>
      {/* ─── Hero ─────────────────────────────────────────────────────────────────────────── */}
      <section className="mx-auto max-w-7xl px-4 pt-12 sm:px-6 sm:pt-20">
        <div className="grid grid-cols-1 gap-8 *:min-w-0 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <div>
            <a
              href={GITHUB_URL}
              className="inline-flex items-center gap-1.5 rounded-full border bg-muted/50 px-3 py-1 text-xs font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              Open source · MIT licensed
              <ArrowRight className="size-3 rtl:rotate-180" />
            </a>
            <h1 className="mt-5 text-[clamp(2.6rem,7.4vw,5.25rem)] leading-[0.98] font-semibold tracking-[-0.045em] text-balance">
              Customer support, inside your own app.
            </h1>
          </div>
          <div className="lg:pb-2">
            <p className="max-w-[34rem] text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg">
              A shared inbox, tickets, a customer portal and an AI Copilot that you copy into your Next.js app. Email, WhatsApp and SMS land
              next to the customer&apos;s account, in your database, with your components. No seats.
            </p>
            <InstallCommand command={INSTALL} className="mt-6 max-w-[34rem]" />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button asChild className="rounded-full px-4">
                <Link href="/docs/installation">Get started</Link>
              </Button>
              <Button asChild variant="ghost" className="rounded-full px-4">
                <Link href="/demo">
                  Try the live demo <ArrowRight className="rtl:rotate-180" />
                </Link>
              </Button>
            </div>
          </div>
        </div>

        <div className="hl-enter mt-12 sm:mt-16">
          <HeroLoop />
        </div>
      </section>

      {/* ─── Ownership ────────────────────────────────────────────────────────────────────── */}
      <section className={SECTION}>
        <div className="grid grid-cols-1 *:min-w-0 gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div className="reveal">
            <h2 className={H2}>A help desk that lives in your product, not next to it.</h2>
            <p className="mt-4 max-w-md leading-relaxed text-pretty text-muted-foreground">
              There&apos;s no hosted service and no package to keep upgrading. The shadcn CLI copies the code into your repo, where it reads your
              database and looks like the rest of your app.
            </p>
          </div>
          <table className="w-full text-start text-sm">
            <caption className="sr-only">A hosted help desk compared with Tendkit</caption>
            <thead className="max-sm:sr-only">
              <tr className="border-b text-xs text-muted-foreground">
                <td className="pb-3" />
                <th scope="col" className="pb-3 text-start font-normal">
                  A hosted help desk
                </th>
                <th scope="col" className="pb-3 text-start font-medium text-foreground">
                  Tendkit
                </th>
              </tr>
            </thead>
            <tbody>
              {OWNERSHIP.map(([q, them, us], i) => (
                <tr key={q} className="hl-reveal border-b max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-4 max-sm:py-4" style={{ ["--i" as string]: i * 0.5 }}>
                  <th scope="row" className="py-4 pe-4 text-start align-top font-normal text-muted-foreground max-sm:col-span-2 max-sm:p-0 max-sm:pb-1.5 max-sm:text-xs">
                    {q}
                  </th>
                  <td className="py-4 pe-4 align-top text-muted-foreground max-sm:p-0">{them}</td>
                  <td className="py-4 align-top font-medium max-sm:p-0">{us}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ─── Reply from the alert ─────────────────────────────────────────────────────────── */}
      <section className={SECTION}>
        <div className="grid grid-cols-1 *:min-w-0 gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div className="reveal">
            <h2 className={H2}>Answer from the alert email.</h2>
            <p className="mt-4 max-w-md leading-relaxed text-pretty text-muted-foreground">
              Every alert carries the customer&apos;s message and Copilot&apos;s suggested reply. Answer it from the mail app on your phone: it goes
              out from the ticket&apos;s address and threads like any other reply.
            </p>
            <ul className="mt-6 max-w-md space-y-3 border-t pt-5 text-sm text-muted-foreground">
              <li>A reply that would cross another (the customer wrote again, a teammate answered) is kept as your note, and you&apos;re told.</li>
              <li>Only the agent the alert went to can answer it, from that address.</li>
            </ul>
            <Link href="/docs/alerts" className="mt-6 inline-flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
              How alerts work <ArrowRight className="size-3.5 rtl:rotate-180" />
            </Link>
          </div>
          <div className="reveal">
            <AlertReplyDemo />
          </div>
        </div>
      </section>

      {/* ─── AI ───────────────────────────────────────────────────────────────────────────── */}
      <section className={SECTION}>
        <div className="reveal max-w-2xl">
          <h2 className={H2}>AI that asks first, then earns its trust.</h2>
          <p className="mt-4 leading-relaxed text-pretty text-muted-foreground">
            Copilot is optional and works with any AI SDK model. It drafts from your docs, the answers your team approved and the customer&apos;s
            account. Your agents send, until a topic has proved it can go alone.
          </p>
        </div>
        <div className="mt-10 grid grid-cols-1 *:min-w-0 gap-10 lg:grid-cols-2 lg:gap-6">
          <div className="reveal space-y-4">
            <div>
              <h3 className="font-semibold">It asks what it doesn&apos;t know</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">Instead of guessing, or promising to get back to them. Answer once and it can remember. Try it.</p>
            </div>
            <CopilotQuestionsDemo />
          </div>
          <div className="reveal space-y-4">
            <div>
              <h3 className="font-semibold">Autopilot, one topic at a time</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                Each topic shows how often agents sent its drafts as written. Once it has earned it, someone on your team can let it answer alone.
              </p>
            </div>
            <AutopilotDemo />
          </div>
        </div>
        <ul className="reveal mt-10 grid gap-x-6 gap-y-3 border-t pt-6 text-sm text-muted-foreground sm:grid-cols-3">
          <li>A reply it sends alone must be confident, fully sourced and for a known customer.</li>
          <li>Any agent can flag a reply as wrong, which pauses the topic.</li>
          <li>Changes in your product, like extending a trial, are only proposed. An agent approves each one.</li>
        </ul>
      </section>

      {/* ─── Proactive ────────────────────────────────────────────────────────────────────── */}
      <section className={SECTION}>
        <div className="reveal max-w-2xl">
          <h2 className={H2}>The best ticket is the one never written.</h2>
          <p className="mt-4 leading-relaxed text-pretty text-muted-foreground">
            Follow up when a customer goes quiet, tell them about a problem before they notice, and answer simple questions in the portal.
          </p>
        </div>
        <div className="mt-10 grid grid-cols-1 *:min-w-0 gap-4 md:grid-cols-6">
          <Tile className="md:col-span-3 lg:col-span-2" title="Follow-ups" text="Up to three, days apart, in the customer's language. No AI involved.">
            <FollowUpsDemo />
          </Tile>
          <Tile className="md:col-span-3 lg:col-span-4" title="Your product speaks first" text="Report what it notices. Each signal becomes a drafted message for an agent to send, edit or dismiss.">
            <SignalDemo />
          </Tile>
          <Tile className="md:col-span-3" title="Spikes" text="When many customers raise one topic within a couple of hours, the inbox says so. One approval writes to all of them.">
            <SpikeDemo />
          </Tile>
          <Tile className="md:col-span-3" title="The Ask box" text="Answers from your docs and the customer's own account, with sources, and hands over to your team instead of guessing. Off until you switch it on.">
            <AskDemo />
          </Tile>
        </div>
      </section>

      {/* ─── Channels and languages ───────────────────────────────────────────────────────── */}
      <section className={SECTION}>
        <div className="grid grid-cols-1 *:min-w-0 gap-16 lg:grid-cols-2 lg:gap-12">
          <div className="reveal space-y-6">
            <div>
              <h2 className={H2}>Every channel, one inbox.</h2>
              <p className="mt-4 leading-relaxed text-pretty text-muted-foreground">
                Each adapter is one file that uses only fetch and WebCrypto, so it runs on Workers, Node, Bun and Deno. Pick yours and copy the command.
              </p>
            </div>
            <ChannelsDemo />
          </div>
          <div className="reveal space-y-6">
            <div>
              <h2 className={H2}>In their language.</h2>
              <p className="mt-4 leading-relaxed text-pretty text-muted-foreground">
                Copilot drafts in the customer&apos;s language. Alerts and reply trimming speak English, French and Arabic, and the screens work right to left.
              </p>
            </div>
            <LanguagesDemo />
          </div>
        </div>
      </section>

      {/* ─── The real thing ───────────────────────────────────────────────────────────────── */}
      <section className={SECTION}>
        <div className="reveal mb-8 max-w-2xl">
          <h2 className={H2}>The real inbox. Make it yours.</h2>
          <p className="mt-4 leading-relaxed text-pretty text-muted-foreground">
            Tendkit&apos;s own screens, running in your browser with sample data. Reply to Emma and she writes back. Nothing is sent.
          </p>
        </div>
        <LiveDemo />
      </section>

      {/* ─── Install ──────────────────────────────────────────────────────────────────────── */}
      <section className={SECTION}>
        <div className="grid grid-cols-1 *:min-w-0 gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div className="reveal">
            <h2 className={H2}>Running in about ten minutes.</h2>
            <p className="mt-4 max-w-md leading-relaxed text-pretty text-muted-foreground">
              For Next.js (App Router) with Tailwind 4 and shadcn/ui, on Base UI or Radix. Drizzle with Postgres, or SQLite and Cloudflare D1.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Button asChild className="rounded-full px-4">
                <Link href="/docs/installation">Read the install guide</Link>
              </Button>
              <Button asChild variant="ghost" className="rounded-full px-4">
                <a href={GITHUB_URL}>
                  <GitHubMark className="size-4" /> Star on GitHub
                </a>
              </Button>
            </div>
          </div>
          <ol className="space-y-8">
            <Step n={1} title="Add the starter">
              <Code title="Terminal" lang="bash" code={INSTALL} />
            </Step>
            <Step n={2} title="Set three variables in .env.local">
              <Code title=".env.local" lang="bash" code={`DATABASE_URL=postgres://…\nSUPPORT_FILES_SECRET=…   # openssl rand -hex 32\nCRON_SECRET=…            # openssl rand -hex 32`} />
            </Step>
            <Step n={3} title="Migrate and run">
              <Code title="Terminal" lang="bash" code={`node lib/support/migrate.mjs\nnpm run dev`} />
              <p className="mt-3 text-sm text-muted-foreground">
                The inbox is at <code className="font-mono text-[13px] text-foreground">/inbox</code> and the customer portal at{" "}
                <code className="font-mono text-[13px] text-foreground">/support</code>. Email prints to the log until you add Resend.
              </p>
            </Step>
          </ol>
        </div>
      </section>

      {/* ─── Close ────────────────────────────────────────────────────────────────────────── */}
      <section className="mx-auto max-w-7xl px-4 pt-28 pb-24 sm:px-6 sm:pt-40 sm:pb-32">
        <div className="reveal border-t pt-14 text-center">
          <p className="mx-auto max-w-3xl text-[clamp(1.9rem,4.4vw,3.25rem)] leading-[1.02] font-semibold tracking-[-0.04em] text-balance">
            Your code, your data, your components. Your support.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-2">
            <Button asChild className="rounded-full px-4">
              <Link href="/docs">Read the docs</Link>
            </Button>
            <Button asChild variant="ghost" className="rounded-full px-4">
              <Link href="/demo">
                Open the live demo <ArrowUpRight />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}

function Tile({ title, text, className, children }: { title: string; text: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("reveal flex flex-col gap-5 rounded-2xl bg-muted/50 p-5 sm:p-6", className)}>
      <div>
        <h3 className="font-semibold">{title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-pretty text-muted-foreground">{text}</p>
      </div>
      <div className="mt-auto">{children}</div>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="reveal grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3">
      <span className="grid size-7 place-items-center rounded-full border text-xs font-medium tabular-nums">{n}</span>
      <div className="min-w-0">
        <p className="mb-3 pt-0.5 font-medium">{title}</p>
        {children}
      </div>
    </li>
  );
}
