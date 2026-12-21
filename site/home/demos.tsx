"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, Flag, MessageCircle, Sparkles } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { CHANNELS } from "../channels";
import { REGISTRY_URL } from "../config";

/*
 * The home page's working pieces. Each one is the shape of a real Tendkit screen, with its data
 * written here: what the visitor clicks behaves the way the product does.
 */

const Panel = ({ className, children }: { className?: string; children: React.ReactNode }) => (
  <div className={cn("rounded-xl border bg-card text-card-foreground shadow-[0_1px_2px_rgb(0_0_0/0.04)]", className)}>{children}</div>
);

function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: React.ReactNode }[]; onChange: (id: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          type="button"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "h-7 rounded-md px-2.5 text-xs font-medium whitespace-nowrap outline-none transition-[background-color,color,box-shadow] duration-200 focus-visible:ring-2 focus-visible:ring-ring",
            value === o.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Streams text in word by word once `run` changes; shows it whole with reduced motion. */
function useStream(text: string, run: unknown) {
  const [count, setCount] = useState(() => text.split(" ").length);
  const words = text.split(" ");
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCount(words.length);
      return;
    }
    setCount(0);
    let i = 0;
    const timer = window.setInterval(() => {
      i++;
      setCount(i);
      if (i >= words.length) window.clearInterval(timer);
    }, 38);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restart on a new run
  }, [text, run]);
  return { shown: words.slice(0, count).join(" "), done: count >= words.length };
}

/* ─── Reply from the alert email ─────────────────────────────────────────────────────────── */

type Way = "words" | "send" | "edit" | "answer" | "later";
const WAYS: { id: Way; label: string; typed: string; mono?: boolean; result: React.ReactNode }[] = [
  {
    id: "words",
    label: "Your words",
    typed: "Hi Emma, it left on Monday, so it's with you by Thursday at the latest.\n\nPriya",
    result: "Emma gets your reply from the ticket's address, threaded under her email. The quoted alert and your signature are left out.",
  },
  {
    id: "send",
    label: "“send”",
    typed: "send",
    mono: true,
    result: "Emma gets Copilot's suggested reply, as the alert showed it.",
  },
  {
    id: "edit",
    label: "Edit and send",
    typed: "Hi Emma, your payout of $1,240.00 left us on Monday. It should reach you by Thursday.\n-- \nWrite above this line.",
    result: "The button opens a new email with the suggestion in it. Change what you like; what's above the line goes out.",
  },
  {
    id: "answer",
    label: "Answer",
    typed: "Yes, Growth payouts go out every Monday.",
    result: "When Copilot asked you something, answer by email. Nothing goes to Emma: a new suggested reply comes back to you.",
  },
  {
    id: "later",
    label: "“send tomorrow at 9”",
    typed: "send tomorrow at 9",
    mono: true,
    result: "Scheduled for 09:00 in your time zone. If Emma writes again or a teammate replies first, it's kept as your note instead.",
  },
];

export function AlertReplyDemo() {
  const [way, setWay] = useState<Way>("words");
  const current = WAYS.find((w) => w.id === way)!;
  return (
    <div className="space-y-3">
      <Tabs label="How to answer from the alert" value={way} onChange={setWay} options={WAYS.map((w) => ({ id: w.id, label: w.label }))} />
      <Panel className="overflow-hidden">
        <div className="flex items-center justify-between border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          <span>To: Acme Support</span>
          <span className="font-mono text-[11px]" dir="ltr">
            support+a-…@in.acme.test
          </span>
        </div>
        <div className="px-4 pt-3 pb-4">
          <p className="text-xs text-muted-foreground">Re: New ticket: Payout not received</p>
          <div key={way} className="hl-swap mt-2 min-h-[5.5rem]">
            <p className={cn("text-sm leading-relaxed whitespace-pre-line", current.mono && "font-mono")}>{current.typed}</p>
            <div className="mt-3 border-s-2 border-border ps-3 text-xs leading-relaxed text-muted-foreground">
              New ticket: Payout not received · Emma Clarke · Northwind Coffee …
            </div>
          </div>
        </div>
        <div className="flex items-start gap-2.5 border-t bg-muted/30 px-4 py-3">
          <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-foreground text-background">
            <Check className="size-2.5" strokeWidth={3} />
          </span>
          <p key={way} className="hl-swap text-[13px] leading-relaxed">
            {current.result}
          </p>
        </div>
      </Panel>
    </div>
  );
}

/* ─── Copilot asks before it guesses ─────────────────────────────────────────────────────── */

const ANSWERS = [
  {
    id: "yes",
    label: "Yes, for the first year",
    draft:
      "Hi Daniel, yes. Switch Atlas Freight to annual billing from Settings → Billing and your current price carries over for the first year. The change starts with your next invoice.",
  },
  {
    id: "no",
    label: "No, annual uses today's list price",
    draft:
      "Hi Daniel, you can switch Atlas Freight to annual billing from Settings → Billing. Annual plans are billed at today's list price, which works out to two months free over the year.",
  },
] as const;

export function CopilotQuestionsDemo() {
  const [answer, setAnswer] = useState<(typeof ANSWERS)[number]["id"] | null>(null);
  const [remember, setRemember] = useState(true);
  const [written, setWritten] = useState<(typeof ANSWERS)[number]["id"] | null>(null);
  const draft = written ? ANSWERS.find((a) => a.id === written)!.draft : "Hi Daniel, you can switch Atlas Freight to annual billing from Settings → Billing.";
  const { shown, done } = useStream(draft, written);

  return (
    <Panel className="overflow-hidden">
      <div className="border-b px-4 py-3">
        <div className="flex items-center gap-2 text-xs">
          <MessageCircle className="size-3.5 text-muted-foreground" />
          <span className="font-medium">Daniel Kim</span>
          <span className="text-muted-foreground">WhatsApp · Atlas Freight</span>
        </div>
        <p className="mt-1.5 text-sm">Can we move to annual billing and keep our current price?</p>
      </div>
      <div className="space-y-3 px-4 py-3">
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Sparkles className="size-3" /> Suggested reply. Review it before you send.
        </p>
        <p className="min-h-[4.5rem] text-sm leading-relaxed" aria-live="polite">
          {shown}
          {!done && <span className="hl-caret ms-px inline-block h-3.5 w-px translate-y-0.5 bg-foreground" />}
        </p>
        <div className="flex flex-wrap items-center gap-1 text-[11px]">
          <span className="text-muted-foreground">Based on</span>
          <span className="rounded border px-1.5 leading-5">Billing help</span>
          <span className="rounded border px-1.5 leading-5">Account</span>
          {written && <span className="hl-swap rounded border border-primary/40 bg-primary/5 px-1.5 leading-5">Your answers</span>}
        </div>
      </div>

      <div className="relative border-t bg-muted/30">
        <div className={cn("space-y-3 px-4 py-3 transition-opacity duration-300", written && "pointer-events-none opacity-0")} aria-hidden={written ? true : undefined}>
          <p className="text-xs font-medium">Needed to answer in full</p>
          <fieldset>
            <legend className="text-[13px]">1. Does the current price carry over to annual billing?</legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ANSWERS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  tabIndex={written ? -1 : 0}
                  aria-pressed={answer === a.id}
                  onClick={() => setAnswer(a.id)}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    answer === a.id ? "border-foreground/60 bg-background font-medium" : "bg-background/60 text-muted-foreground hover:text-foreground"
                  )}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch checked={remember} onCheckedChange={setRemember} tabIndex={written ? -1 : 0} className="scale-90" />
              Remember for future replies
            </label>
            <button
              type="button"
              disabled={!answer}
              tabIndex={written ? -1 : 0}
              onClick={() => setWritten(answer)}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
            >
              Write the reply
            </button>
          </div>
        </div>
        {written && (
          <div className="hl-swap absolute inset-0 flex flex-col justify-center gap-2 px-4 text-[13px]">
            <p className="flex items-center gap-2">
              <Check className="size-4" /> Drafted again with your answer.
            </p>
            <p className="text-xs text-muted-foreground">
              {remember ? "Kept as an approved answer: the next customer who asks gets it first." : "Used for this reply only."}{" "}
              <button
                type="button"
                className="font-medium text-foreground underline underline-offset-2"
                onClick={() => {
                  setWritten(null);
                  setAnswer(null);
                }}
              >
                Start over
              </button>
            </p>
          </div>
        )}
      </div>
    </Panel>
  );
}

/* ─── Autopilot: per topic, once earned ──────────────────────────────────────────────────── */

export function AutopilotDemo() {
  const [stage, setStage] = useState<"ready" | "choosing" | "on">("ready");
  const [mode, setMode] = useState<"hold" | "immediate">("hold");
  const bars: [string, number, string][] = [
    ["As drafted", 22, "bg-foreground"],
    ["Lightly edited", 6, "bg-foreground/55"],
    ["Rewritten", 1, "bg-foreground/25"],
    ["Discarded", 1, "bg-amber-500/70"],
  ];
  return (
    <Panel className="divide-y">
      <div className="px-4 py-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold">Payouts</p>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-medium",
              stage === "on" ? "bg-primary text-primary-foreground" : "border border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            )}
          >
            {stage === "on" ? "On" : "Ready"}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">28 of the last 30 drafts sent as drafted or lightly edited (93%)</p>
        <div className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
          {bars.map(([label, n, cls], i) => (
            <span key={label} className={cn("hl-grow h-full origin-left rtl:origin-right", cls)} style={{ flexGrow: n, ["--i" as string]: i }} />
          ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {bars.map(([label, n, cls]) => (
            <li key={label} className="flex items-center gap-1.5">
              <span className={cn("size-1.5 rounded-full", cls)} />
              {n} {label.toLowerCase()}
            </li>
          ))}
        </ul>

        <div className="mt-4 min-h-[5.75rem]">
          {stage === "ready" && (
            <div className="hl-swap flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">Needs 30 drafts and 90%. The minimum is set in your code.</p>
              <button type="button" onClick={() => setStage("choosing")} className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Switch on
              </button>
            </div>
          )}
          {stage === "choosing" && (
            <div className="hl-swap space-y-2.5">
              <Tabs
                label="How Payouts replies are sent"
                value={mode}
                onChange={setMode}
                options={[
                  { id: "hold", label: "Hold for review" },
                  { id: "immediate", label: "Send immediately" },
                ]}
              />
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  {mode === "hold" ? "Each reply waits 10 minutes on its ticket, where any agent can stop it." : "Each reply goes out as soon as it's written."}
                </p>
                <button type="button" onClick={() => setStage("on")} className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Switch on
                </button>
              </div>
            </div>
          )}
          {stage === "on" && (
            <div className="hl-swap flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Switched on by you · just now · {mode === "hold" ? "held 10 minutes" : "sent at once"}
              </p>
              <button type="button" onClick={() => setStage("ready")} className="shrink-0 rounded-md border px-3 py-1.5 text-xs font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
                Switch off
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Billing</p>
          <p className="text-xs text-muted-foreground">17 of 30 drafts so far</p>
        </div>
        <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-muted">
          <span className="hl-grow block h-full w-[57%] origin-left rounded-full bg-foreground/50 rtl:origin-right" />
        </span>
      </div>
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Refunds</p>
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Flag className="mt-0.5 size-3 shrink-0" /> Paused: an agent flagged a reply as wrong. Read the drafts, then resume.
          </p>
        </div>
        <span className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Paused</span>
      </div>
    </Panel>
  );
}

/* ─── Proactive: follow-ups, signals, incidents, the Ask box ─────────────────────────────── */

export function FollowUpsDemo() {
  const steps = [
    { when: "Mon 14:05", who: "Priya", text: "Here's how to raise the export limit: Settings → Exports.", done: true },
    { when: "Thu 09:00", who: "Follow-up 1 of 2", text: "Hi Sara, I wanted to check in on this. Is there anything else we can help with?" },
    { when: "Mon 09:00", who: "Follow-up 2 of 2", text: "Hi Sara, just making sure this is sorted. Reply any time." },
    { when: "Thu", who: "Solved", text: "Unless Sara replies. Any reply stops the rest." },
  ];
  return (
    <ol className="relative space-y-4 ps-6 before:absolute before:start-[0.4375rem] before:top-2 before:bottom-2 before:w-px before:bg-border">
      {steps.map((s, i) => (
        <li key={s.when} className="hl-reveal relative" style={{ ["--i" as string]: i }}>
          <span className={cn("absolute -start-6 top-1 grid size-3.5 place-items-center rounded-full border-2 bg-card", s.done ? "border-foreground bg-foreground" : "border-border")} />
          <p className="flex items-baseline gap-2 text-xs">
            <span className="font-medium">{s.who}</span>
            <span className="text-muted-foreground tabular-nums">{s.when}</span>
          </p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{s.text}</p>
        </li>
      ))}
    </ol>
  );
}

const SIGNAL = `await support.signal({
  customerId: "cus_northwind",
  kind: "payouts_failing",
  title: "Payouts have failed 3 times since Monday",
  facts: [{ label: "Bank's reason", value: "Account closed" }],
});`;

export function SignalDemo() {
  const [state, setState] = useState<"waiting" | "sent" | "dismissed">("waiting");
  return (
    <div className="space-y-3">
      <pre dir="ltr" className="overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-[11.5px] leading-relaxed text-muted-foreground">
        {SIGNAL}
      </pre>
      <Panel className="p-4">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium">Outreach · Northwind Coffee</span>
          <span className="text-muted-foreground">to emma@northwind.test</span>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed">
          Hi Emma, your last three payouts to the account ending 4821 came back from your bank: it says the account is closed. Add a new one in Settings → Payouts and we&apos;ll resend them.
        </p>
        <div className="mt-3 flex h-8 items-center gap-2">
          {state === "waiting" ? (
            <>
              <button type="button" onClick={() => setState("sent")} className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Send
              </button>
              <button type="button" onClick={() => setState("dismissed")} className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                Dismiss
              </button>
            </>
          ) : (
            <p className="hl-swap flex items-center gap-2 text-xs">
              <Check className="size-3.5" />
              {state === "sent" ? "Sent. It opens a ticket that waits on Emma." : "Dismissed. Not proposed again for a while."}
              <button type="button" onClick={() => setState("waiting")} className="text-muted-foreground underline underline-offset-2 hover:text-foreground">
                Undo
              </button>
            </p>
          )}
        </div>
      </Panel>
    </div>
  );
}

// Payouts tickets per hour today: quiet, then six customers in an hour.
const HOURS = [1, 2, 1, 0, 2, 1, 3, 1, 2, 1, 2, 7];

export function SpikeDemo() {
  const max = Math.max(...HOURS);
  return (
    <div className="space-y-3">
    <div className="flex h-24 items-end gap-1.5" role="img" aria-label="Payouts tickets per hour: one or two an hour, then seven in the last hour">
      {HOURS.map((n, i) => (
        <span
          key={i}
          className={cn("hl-grow-y flex-1 rounded-t-[3px]", i === HOURS.length - 1 ? "bg-amber-500" : "bg-foreground/15")}
          style={{ height: `${Math.max(6, (n / max) * 100)}%`, ["--i" as string]: i }}
        />
      ))}
    </div>
    <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-4 py-3">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <div className="min-w-0 text-[13px]">
        <p className="font-medium">Likely incident: Payouts</p>
        <p className="mt-0.5 text-muted-foreground">6 customers have raised this since 08:11. Usual for this time of day: 1.4 tickets.</p>
        <p className="mt-2 text-xs font-medium underline underline-offset-2">Message customers</p>
      </div>
    </div>
    </div>
  );
}

export function AskDemo() {
  return (
    <Panel className="p-4">
      <p className="text-xs text-muted-foreground">Ask · in your customer portal</p>
      <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-[13px]">When will my payout arrive?</p>
      <p className="mt-2.5 text-[13px] leading-relaxed">
        Your last payout, $1,240.00, left on Monday. Banks take up to three business days, so expect it by Thursday.
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-1 text-[11px]">
        <span className="text-muted-foreground">From</span>
        <span className="rounded border px-1.5 leading-5">Payout schedule</span>
        <span className="rounded border px-1.5 leading-5">Your account</span>
      </div>
      <p className="mt-3 border-t pt-2.5 text-xs text-muted-foreground">
        Not what you needed? <span className="font-medium text-foreground underline underline-offset-2">Talk to a person</span>
      </p>
    </Panel>
  );
}

/* ─── Channels and languages ─────────────────────────────────────────────────────────────── */

export function ChannelsDemo() {
  const [on, setOn] = useState<Set<string>>(new Set(["channel-resend", "channel-twilio"]));
  const [copied, setCopied] = useState(false);
  const picked = CHANNELS.filter((c) => on.has(c.item));
  // The starter already brings Resend.
  const items = ["starter", ...picked.filter((c) => c.item !== "channel-resend").map((c) => c.item)];
  const command = `npx shadcn@latest add ${items.map((i) => `${REGISTRY_URL}/${i}.json`).join(" ")}`;
  return (
    <Panel className="overflow-hidden">
      <ul className="grid divide-y sm:grid-cols-2 sm:divide-y-0">
        {CHANNELS.map((c, i) => (
          <li key={c.item} className={cn("flex items-center justify-between gap-3 px-4 py-2.5", i >= 2 && "sm:border-t", i % 2 === 1 && "sm:border-s")}>
            <label htmlFor={`ch-${c.item}`} className="min-w-0 text-sm">
              {c.name}
              <span className="block text-xs text-muted-foreground">{c.kind}</span>
            </label>
            <Switch
              id={`ch-${c.item}`}
              checked={on.has(c.item)}
              onCheckedChange={(v) =>
                setOn((s) => {
                  const n = new Set(s);
                  if (v) n.add(c.item);
                  else n.delete(c.item);
                  return n;
                })
              }
            />
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(command);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        }}
        className="flex w-full items-center gap-3 border-t bg-muted/40 px-4 py-3 text-start outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        aria-label="Copy the install command for these channels"
      >
        <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          npx shadcn add starter{items.slice(1).map((i) => ` ${i}`).join("")}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium">
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </span>
      </button>
    </Panel>
  );
}

const LANGUAGES = {
  en: {
    label: "English",
    dir: "ltr",
    name: "Emma Clarke",
    message: "Hi, last week's payout hasn't reached our bank account yet. Could you check?",
    reply: "Hi Emma, your payout of $1,240.00 left us on Monday. It should reach you by Thursday.",
  },
  fr: {
    label: "Français",
    dir: "ltr",
    name: "Camille Moreau",
    message: "Bonjour, le versement de la semaine dernière n'est toujours pas arrivé sur notre compte. Pouvez-vous vérifier ?",
    reply: "Bonjour Camille, votre versement de 1 240,00 $ est parti lundi. Il devrait arriver d'ici jeudi.",
  },
  ar: {
    label: "العربية",
    dir: "rtl",
    name: "ليلى حداد",
    message: "مرحباً، لم يصل تحويل الأسبوع الماضي إلى حسابنا البنكي بعد. هل يمكنكم التحقق؟",
    reply: "مرحباً ليلى، غادر تحويلكم بقيمة 1,240.00 دولار يوم الاثنين، ومن المتوقع أن يصل قبل يوم الخميس.",
  },
} as const;

export function LanguagesDemo() {
  const [lang, setLang] = useState<keyof typeof LANGUAGES>("ar");
  const l = LANGUAGES[lang];
  return (
    <div className="space-y-3">
      <Tabs
        label="Language"
        value={lang}
        onChange={setLang}
        options={(Object.keys(LANGUAGES) as (keyof typeof LANGUAGES)[]).map((k) => ({ id: k, label: LANGUAGES[k].label }))}
      />
      <Panel className="p-4">
        <div key={lang} dir={l.dir} lang={lang} className="hl-swap space-y-3">
          <div>
            <p className="text-xs font-medium">{l.name}</p>
            <p className="mt-1 rounded-lg bg-muted px-3 py-2 text-[13px] leading-relaxed">{l.message}</p>
          </div>
          <div>
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Sparkles className="size-3" /> <span dir="ltr">Suggested reply</span>
            </p>
            <p className="mt-1 rounded-lg border px-3 py-2 text-[13px] leading-relaxed">{l.reply}</p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
