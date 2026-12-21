"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Building2, Check, Inbox, Mail, MessageCircle, Pause, Play, Reply, Smartphone, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { UrgencyIcon } from "@/registry/support-ui/ai";
import { StatusIcon } from "@/registry/support-ui/parts";

/*
 * The hero: one ticket's whole life in about twenty seconds. Emma's email lands in the inbox next
 * to her account, Copilot drafts a reply, Priya answers "send" to the alert email, and Emma's
 * answer threads back. Four chapters, each one a button: the film plays when it's on screen and
 * motion is welcome, and with reduced motion each chapter is a still frame you pick.
 *
 * Nothing in the stage moves layout: rows slide with transforms and every message has its place
 * reserved, so text appears without pushing anything.
 */

type Status = "open" | "waiting" | "solved";
type State = {
  arrived: boolean;
  opened: boolean;
  triaged: boolean;
  sources: boolean;
  words: number;
  alert: boolean;
  typed: number;
  sent: boolean;
  replied: boolean;
  status: Status;
  followUp: boolean;
  answer: boolean;
  solvedNote: boolean;
};

const INITIAL: State = {
  arrived: false,
  opened: false,
  triaged: false,
  sources: false,
  words: 0,
  alert: false,
  typed: 0,
  sent: false,
  replied: false,
  status: "open",
  followUp: false,
  answer: false,
  solvedNote: false,
};

const DRAFT =
  "Hi Emma, your payout of $1,240.00 left us on Monday. Banks take up to three business days to show it, so it should reach you by Thursday. If it hasn't, reply here and we'll trace it with the bank.";
const WORDS = DRAFT.split(" ");
const COMMAND = "send";

type Beat = { at: number; patch: Partial<State> };
type Chapter = { title: string; text: string; length: number; beats: Beat[] };

const CHAPTERS: Chapter[] = [
  {
    title: "A customer emails",
    text: "It becomes a ticket, next to her account.",
    length: 3800,
    beats: [
      { at: 0, patch: INITIAL },
      { at: 600, patch: { arrived: true } },
      { at: 1700, patch: { opened: true } },
      { at: 2500, patch: { triaged: true } },
    ],
  },
  {
    title: "Copilot drafts",
    text: "From your docs and her account, for you to review.",
    length: 4000,
    beats: [
      { at: 200, patch: { sources: true } },
      ...WORDS.map((_, i) => ({ at: 500 + i * 60, patch: { words: i + 1 } })),
    ],
  },
  {
    title: "Reply from the alert",
    text: "Answer “send” from your mail app. No inbox needed.",
    length: 4600,
    beats: [
      { at: 200, patch: { alert: true } },
      ...COMMAND.split("").map((_, i) => ({ at: 1900 + i * 170, patch: { typed: i + 1 } })),
      { at: 2900, patch: { sent: true } },
    ],
  },
  {
    title: "Threaded and solved",
    text: "It lands in her mail client. Her answer comes back here.",
    length: 5600,
    beats: [
      { at: 100, patch: { alert: false } },
      { at: 500, patch: { replied: true, status: "waiting" } },
      { at: 1100, patch: { followUp: true } },
      { at: 2700, patch: { answer: true, followUp: false, status: "open" } },
      { at: 3900, patch: { solvedNote: true, status: "solved" } },
    ],
  },
];

/** Everything that has happened by the end of a chapter. */
function stateAfter(index: number): State {
  let state = INITIAL;
  for (let i = 0; i <= index; i++) for (const beat of CHAPTERS[i]!.beats) state = { ...state, ...beat.patch };
  return state;
}
function stateBefore(index: number): State {
  return index === 0 ? INITIAL : stateAfter(index - 1);
}

export function HeroLoop() {
  const stage = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const [chapter, setChapter] = useState(0);
  const [state, setState] = useState<State>(INITIAL);
  const [playing, setPlaying] = useState(true);
  const [still, setStill] = useState(false);
  const [visible, setVisible] = useState(false);
  // Bumped on every (re)start so the progress bar's animation restarts with it.
  const [run, setRun] = useState(0);
  const [replay, setReplay] = useState(0);

  const clear = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };

  // Reduced motion: no film, a still frame per chapter. The alert is the most telling one.
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      setStill(query.matches);
      if (query.matches) {
        setPlaying(false);
        setChapter(2);
        setState(stateAfter(2));
      }
    };
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  // Only play while the stage is on screen and the tab is visible.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting) && !document.hidden), { threshold: 0.35 });
    observer.observe(el);
    const onVisibility = () => {
      if (document.hidden) setVisible(false);
      else {
        const rect = el.getBoundingClientRect();
        setVisible(rect.top < window.innerHeight && rect.bottom > 0);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Play the current chapter from its start, then move to the next one.
  useEffect(() => {
    clear();
    if (!playing || !visible || still) return;
    const current = CHAPTERS[chapter]!;
    setState(stateBefore(chapter));
    setRun((r) => r + 1);
    for (const beat of current.beats) {
      timers.current.push(window.setTimeout(() => setState((s) => ({ ...s, ...beat.patch })), beat.at));
    }
    timers.current.push(window.setTimeout(() => setChapter((c) => (c + 1) % CHAPTERS.length), current.length));
    return clear;
  }, [chapter, playing, visible, still, replay]);

  const pick = useCallback(
    (index: number) => {
      if (still || !playing) {
        clear();
        setChapter(index);
        setState(stateAfter(index));
        return;
      }
      if (index === chapter) {
        setReplay((r) => r + 1);
        return;
      }
      setChapter(index);
    },
    [chapter, playing, still]
  );

  const toggle = () => {
    if (playing) {
      clear();
      setPlaying(false);
      setState(stateAfter(chapter));
    } else {
      setPlaying(true);
      setStill(false);
    }
  };

  const active = chapter;

  return (
    <div className="hl" data-playing={playing && visible && !still ? "" : undefined}>
      <div ref={stage} aria-hidden className="relative">
        <Stage s={state} />
      </div>

      <div className="mt-4 flex items-stretch gap-2 sm:mt-5">
        <ol className="grid min-w-0 flex-1 grid-cols-4 gap-2 sm:gap-4" aria-label="What happens to a ticket">
          {CHAPTERS.map((c, i) => (
            <li key={c.title} className="min-w-0">
              <button
                type="button"
                onClick={() => pick(i)}
                aria-current={active === i ? "step" : undefined}
                className="group w-full rounded-md pt-0 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
              >
                <span className="relative block h-0.5 overflow-hidden rounded-full bg-border">
                  <span
                    key={active === i ? run : undefined}
                    className={cn(
                      "hl-progress absolute inset-0 origin-left rounded-full bg-foreground rtl:origin-right",
                      active === i ? "hl-progress-active" : i < active ? "scale-x-100" : "scale-x-0"
                    )}
                    style={{ ["--hl-length" as string]: `${c.length}ms` }}
                  />
                </span>
                <span className="mt-3 flex items-baseline gap-1.5 text-[13px] font-medium sm:text-sm">
                  <span className={cn("tabular-nums", active === i ? "text-foreground sm:text-muted-foreground" : "text-muted-foreground")}>{i + 1}</span>
                  <span className={cn("truncate transition-colors duration-300 max-sm:sr-only", active === i ? "text-foreground" : "text-muted-foreground group-hover:text-foreground")}>
                    {c.title}
                  </span>
                </span>
                <span className="mt-0.5 hidden text-[13px] leading-snug text-muted-foreground lg:block">{c.text}</span>
              </button>
            </li>
          ))}
        </ol>
        <button
          type="button"
          onClick={toggle}
          aria-label={playing && !still ? "Pause" : "Play"}
          className="-mt-2 grid size-9 shrink-0 place-items-center rounded-full border text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {playing && !still ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
        </button>
      </div>
      <p className="mt-1 text-[13px] leading-snug text-muted-foreground lg:hidden" aria-hidden>
        <span className="font-medium text-foreground sm:hidden">{CHAPTERS[active]!.title}. </span>
        {CHAPTERS[active]!.text}
      </p>
    </div>
  );
}

/* ─── The stage ────────────────────────────────────────────────────────────────────────────── */

type Row = { id: string; account: string; subject: string; channel: "email" | "whatsapp" | "sms"; wait: string; urgency?: "High" | "Urgent" };

const NEW_ROW: Row = { id: "nw", account: "Northwind Coffee", subject: "Payout not received", channel: "email", wait: "now", urgency: "High" };
const ROWS: Row[] = [
  { id: "cs", account: "Clínica Sol", subject: "Invoice needs our new address", channel: "sms", wait: "14 min", urgency: "Urgent" },
  { id: "at", account: "Atlas Freight", subject: "Add a second admin", channel: "whatsapp", wait: "41 min" },
  { id: "rs", account: "Rossi Studio", subject: "2FA codes not arriving", channel: "email", wait: "1 hr" },
  { id: "nv", account: "Nordvik", subject: "CSV export stops at 1,000 rows", channel: "email", wait: "2 hr" },
  { id: "hb", account: "Harbor Books", subject: "Trial ends tomorrow", channel: "whatsapp", wait: "3 hr" },
];
const CHANNEL = { email: Mail, whatsapp: MessageCircle, sms: Smartphone } as const;
const ROW_H = 62;

const ease = "duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]";

function Stage({ s }: { s: State }) {
  return (
    <div className="hl-stage relative h-[500px] overflow-hidden rounded-xl border bg-background shadow-[0_1px_2px_rgb(0_0_0/0.04),0_24px_60px_-24px_rgb(0_0_0/0.18)] sm:h-[540px] dark:shadow-[0_24px_60px_-24px_rgb(0_0_0/0.7)]">
      {/* The app's own header, as in the example shell. */}
      <div className="flex h-11 items-center gap-2 border-b bg-muted/40 px-4 text-[13px]">
        <span className="grid size-5 place-items-center rounded-[5px] bg-foreground text-[10px] font-semibold text-background">A</span>
        <span className="font-medium">Acme</span>
        <span className="text-muted-foreground">/</span>
        <span className="text-muted-foreground">Support</span>
        <span className="ms-auto hidden font-mono text-[11px] text-muted-foreground sm:block">acme.test/inbox</span>
      </div>

      <div className="relative grid h-[calc(100%-2.75rem)] md:grid-cols-[17rem_minmax(0,1fr)] lg:grid-cols-[18rem_minmax(0,1fr)_15rem]">
        <InboxPane s={s} />
        <TicketPane s={s} />
        <AccountPane s={s} />
        <AlertMail s={s} />
      </div>
    </div>
  );
}

function InboxPane({ s }: { s: State }) {
  const rows = s.arrived ? [NEW_ROW, ...ROWS] : ROWS;
  return (
    <section
      className={cn(
        "absolute inset-0 border-e bg-background transition-[transform,opacity] md:static md:translate-x-0! md:opacity-100!",
        ease,
        s.opened ? "-translate-x-[30%] opacity-0 rtl:translate-x-[30%]" : "translate-x-0 opacity-100"
      )}
    >
      <div className="flex items-center gap-4 border-b px-4 pt-3 text-[13px]">
        <span className="-mb-px border-b-2 border-foreground pb-2 font-medium">
          Open{" "}
          <span className="relative inline-grid text-xs text-muted-foreground tabular-nums">
            <span className={cn("col-start-1 row-start-1 transition-opacity duration-300", s.arrived && "opacity-0")}>12</span>
            <span className={cn("col-start-1 row-start-1 transition-opacity duration-300", !s.arrived && "opacity-0")}>13</span>
          </span>
        </span>
        <span className="pb-2 text-muted-foreground">Waiting 2</span>
        <span className="pb-2 text-muted-foreground max-md:hidden lg:inline">Outreach 1</span>
      </div>
      <ul className="relative">
        {[NEW_ROW, ...ROWS].map((row) => {
          const index = rows.indexOf(row);
          const isNew = row.id === NEW_ROW.id;
          const Icon = CHANNEL[row.channel];
          const selected = isNew && s.opened;
          return (
            <li
              key={row.id}
              className={cn("absolute inset-x-0 top-0 px-2 pt-1.5 transition-[transform,opacity]", ease, index < 0 && "opacity-0")}
              style={{ transform: `translateY(${(index < 0 ? -1 : index) * ROW_H}px)`, height: ROW_H }}
            >
              <div
                className={cn(
                  "flex h-full items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors duration-500",
                  selected ? "bg-muted" : isNew && s.arrived ? "bg-primary/[0.06]" : ""
                )}
              >
                <span
                  className={cn(
                    "mt-1.5 size-1.5 shrink-0 rounded-full bg-foreground transition-opacity duration-500",
                    (row.id === "at" || row.id === "hb" || (isNew && s.opened)) && "opacity-0"
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-semibold">{row.account}</span>
                    <span className={cn("shrink-0 text-xs tabular-nums", row.wait === "3 hr" ? "font-medium text-destructive" : "text-muted-foreground")}>
                      {isNew ? <NewWait s={s} /> : row.wait}
                    </span>
                  </div>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    {/* Urgency as the inbox shows it: signal bars, a filled mark when urgent. */}
                    {row.urgency && (
                      <span role="img" aria-label={row.urgency} title={row.urgency} className={cn("inline-flex shrink-0 transition-opacity duration-500", isNew && !s.triaged && "opacity-0")}>
                        <UrgencyIcon urgency={row.urgency === "Urgent" ? "urgent" : "high"} className="size-3" />
                      </span>
                    )}
                    <span className="truncate font-medium text-foreground/90">{row.subject}</span>
                    <Icon className="ms-auto size-3 shrink-0" />
                  </p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function NewWait({ s }: { s: State }) {
  const label = s.status === "solved" ? "Solved" : s.status === "waiting" ? "Waiting" : "now";
  return <span className="font-medium text-foreground">{label}</span>;
}

function TicketPane({ s }: { s: State }) {
  return (
    <section
      className={cn(
        "absolute inset-0 flex min-w-0 flex-col bg-background transition-[transform,opacity] md:static md:translate-x-0! md:opacity-100!",
        ease,
        s.opened ? "translate-x-0 opacity-100" : "translate-x-[30%] opacity-0 rtl:-translate-x-[30%]"
      )}
    >
      {/* Before a ticket is open: the inbox's empty side. */}
      <div className={cn("absolute inset-0 grid place-items-center text-[13px] text-muted-foreground transition-opacity duration-500 max-md:hidden", s.opened && "opacity-0")}>
        <span className="flex items-center gap-2">
          <Inbox className="size-4" /> Pick a ticket
        </span>
      </div>

      <div className={cn("flex min-h-0 flex-1 flex-col transition-opacity duration-500", !s.opened && "opacity-0")}>
        <header className="border-b px-4 py-3 sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="truncate text-[15px] font-semibold tracking-[-0.01em]">Payout not received</h3>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">Emma Clarke · emma@northwind.test</p>
            </div>
            <StatusBadge status={s.status} />
          </div>
          <div className={cn("mt-2 flex items-center gap-1.5 text-[11px] transition-[opacity,transform] duration-500", s.triaged ? "opacity-100" : "translate-y-1 opacity-0")}>
            <span className="inline-flex items-center gap-1 rounded-md border px-1.5 leading-5 whitespace-nowrap">
              <UrgencyIcon urgency="high" className="size-3" />
              High
            </span>
            <span className="rounded-md border px-1.5 leading-5 whitespace-nowrap text-muted-foreground"># Payouts</span>
            <span className="truncate text-muted-foreground max-lg:hidden">Last week&apos;s payout hasn&apos;t reached their bank</span>
          </div>
        </header>

        <div className="relative min-h-0 flex-1 px-4 pt-4 sm:px-5">
          <Message who="Emma Clarke" initials="EC" time="09:12">
            Hi, last week&apos;s payout hasn&apos;t reached our bank account yet. Could you check what happened?
          </Message>

          {/* The bottom half holds the composer, then the replies that follow it. */}
          <div className="absolute inset-x-4 top-[7.25rem] bottom-4 sm:inset-x-5">
            <Composer s={s} />
            <div className={cn("absolute inset-0 space-y-3", !s.replied && "pointer-events-none")}>
              <Appear on={s.replied}>
                <Message who="Priya Patel" initials="PP" time="09:16" agent note={<><Reply className="size-3" /> by email</>}>
                  {DRAFT}
                </Message>
              </Appear>
              <div className="relative h-10">
                <Appear on={s.followUp} className="absolute inset-0">
                  <p className="flex h-10 items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="size-1.5 rounded-full bg-muted-foreground/60" /> Follow-up 1 of 2 on Thursday, then solved
                  </p>
                </Appear>
                <Appear on={s.answer} className="absolute inset-0">
                  <Message who="Emma Clarke" initials="EC" time="Thu 10:02" compact>
                    It&apos;s arrived. Thank you, Priya!
                  </Message>
                </Appear>
              </div>
              <Appear on={s.solvedNote}>
                <p className="flex items-center justify-center gap-1.5 pt-6 text-xs text-muted-foreground">
                  <Check className="size-3.5" /> Priya Patel marked it solved
                </p>
              </Appear>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Composer({ s }: { s: State }) {
  const text = WORDS.slice(0, s.words).join(" ");
  const writing = s.words > 0 && s.words < WORDS.length;
  return (
    <div className={cn("absolute inset-x-0 bottom-0 rounded-lg border bg-card transition-[opacity,transform] duration-500", s.replied ? "translate-y-2 opacity-0" : "opacity-100")}>
      <div className="flex gap-4 border-b px-3 pt-2 text-xs">
        <span className="-mb-px border-b-2 border-foreground pb-1.5 font-medium">Reply</span>
        <span className="pb-1.5 text-muted-foreground">Internal note</span>
      </div>
      <div className="px-3 pt-2">
        <p className={cn("flex items-center gap-1.5 text-[11px] text-muted-foreground transition-opacity duration-500", !s.sources && "opacity-0")}>
          <Sparkles className="size-3" /> Suggested reply. Review it before you send.
        </p>
        <p className={cn("mt-1.5 flex flex-wrap items-center gap-1 text-[11px] transition-opacity delay-150 duration-500", !s.sources && "opacity-0")}>
          <span className="text-muted-foreground">Based on</span>
          <span className="rounded border px-1.5 leading-5">Payout schedule</span>
          <span className="rounded border px-1.5 leading-5">Last payout</span>
        </p>
        <p className="mt-2 h-[4.5rem] overflow-hidden text-[13px] leading-[1.5rem] sm:h-[4.5rem]">
          {text}
          {writing && <span className="hl-caret ms-px inline-block h-3.5 w-px translate-y-0.5 bg-foreground" />}
        </p>
      </div>
      <div className="flex items-center justify-end gap-2 px-3 py-2">
        <span className="rounded-md border px-2.5 py-1 text-xs font-medium max-sm:hidden">Send and mark solved</span>
        <span className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">Send</span>
      </div>
    </div>
  );
}

function AccountPane({ s }: { s: State }) {
  const rows: [string, string][] = [
    ["Plan", "Growth · 4 seats"],
    ["Customer since", "Mar 2025"],
    ["Last order", "#1043 · $86.00"],
    ["Last payout", "$1,240.00, Monday"],
  ];
  return (
    <aside className="hidden border-s bg-muted/25 p-4 lg:block">
      <div className={cn("transition-[opacity,transform] duration-700", s.opened ? "opacity-100" : "translate-y-2 opacity-0")}>
        <p className="flex items-center gap-1.5 text-[13px] font-semibold">
          <Building2 className="size-3.5 text-muted-foreground" /> Northwind Coffee
        </p>
        <p className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">customerPanel</p>
        <dl className="mt-4 space-y-2.5 text-xs">
          {rows.map(([label, value], i) => (
            <div key={label} className={cn("transition-opacity duration-500", s.opened ? "opacity-100" : "opacity-0")} style={{ transitionDelay: `${150 + i * 70}ms` }}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={cn("mt-0.5 font-medium tabular-nums", label === "Last payout" && s.sources && "hl-mark")}>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-5 border-t pt-3 text-[11px] leading-relaxed text-muted-foreground">Your own component, reading your own database.</p>
      </div>
    </aside>
  );
}

/** Priya's mail app, with the alert Tendkit sent her. */
function AlertMail({ s }: { s: State }) {
  return (
    <div
      className={cn(
        "absolute inset-x-3 bottom-3 z-10 overflow-hidden rounded-xl border bg-card shadow-[0_30px_80px_-20px_rgb(0_0_0/0.35)] transition-[transform,opacity] sm:inset-x-auto sm:end-5 sm:bottom-5 sm:w-[23rem]",
        ease,
        s.alert ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-8 opacity-0"
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b bg-muted/50 px-3.5 py-2 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Mail className="size-3" /> priya@acme.test
        </span>
        <span>now</span>
      </div>
      <div className="px-3.5 py-3">
        <p className="text-[11px] text-muted-foreground">Acme Support</p>
        <p className="text-[13px] font-semibold">New ticket: Payout not received</p>
        <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Emma Clarke · Northwind Coffee.</span> Hi, last week&apos;s payout hasn&apos;t reached our bank account yet.
        </p>
        <div className="mt-2.5 rounded-md border bg-background px-2.5 py-2">
          <p className="text-[10.5px] font-medium text-muted-foreground">Suggested reply</p>
          <p className="mt-0.5 line-clamp-2 text-xs">{DRAFT}</p>
        </div>
        <div className="mt-2.5 flex items-center gap-2">
          <span className="rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground">Edit and send</span>
          <span className="text-[10.5px] leading-tight text-muted-foreground">Or reply “send” to send it as it is.</span>
        </div>
      </div>
      <div className="border-t px-3.5 py-2.5">
        <div className="relative h-8">
          <div className={cn("absolute inset-0 flex items-center gap-2 transition-opacity duration-300", s.sent && "opacity-0")}>
            <span className="text-[11px] text-muted-foreground">Re:</span>
            <span className="flex-1 font-mono text-[13px]">
              {COMMAND.slice(0, s.typed)}
              {s.alert && !s.sent && <span className="hl-caret ms-px inline-block h-3.5 w-px translate-y-0.5 bg-foreground" />}
            </span>
            <span className={cn("grid size-7 place-items-center rounded-full bg-primary text-primary-foreground transition-transform duration-200", s.typed === COMMAND.length && "scale-110")}>
              <ArrowUp className="size-3.5" />
            </span>
          </div>
          <p className={cn("absolute inset-0 flex items-center gap-1.5 text-xs font-medium transition-opacity duration-300", !s.sent && "opacity-0")}>
            <span className="grid size-4 place-items-center rounded-full bg-primary text-primary-foreground">
              <Check className="size-2.5" strokeWidth={3} />
            </span>
            Sent to Emma, from the ticket&apos;s address
          </p>
        </div>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: Status }) {
  // Status as the ticket shows it: an outlined pill with the status's own icon.
  const all: [Status, string][] = [
    ["open", "Open"],
    ["waiting", "Waiting on customer"],
    ["solved", "Solved"],
  ];
  return (
    <span className="inline-grid shrink-0 justify-items-end">
      {all.map(([id, label]) => (
        <span
          key={id}
          className={cn(
            "col-start-1 row-start-1 inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-[opacity,transform] duration-500",
            status === id ? "scale-100 opacity-100" : "scale-95 opacity-0"
          )}
        >
          <StatusIcon status={id} className="size-3" />
          {label}
        </span>
      ))}
    </span>
  );
}

function Message({
  who,
  initials,
  time,
  agent,
  note,
  compact,
  children,
}: {
  who: string;
  initials: string;
  time: string;
  agent?: boolean;
  note?: React.ReactNode;
  compact?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("rounded-lg border px-3", compact ? "py-1.5" : "py-2.5", agent ? "bg-muted/50" : "bg-card")}>
      <div className={cn("flex items-center gap-2 text-xs", !compact && "mb-1")}>
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[9px] font-medium">{initials}</span>
        <span className="font-medium">{who}</span>
        {note && <span className="flex items-center gap-1 text-muted-foreground">{note}</span>}
        <span className="ms-auto text-[11px] text-muted-foreground tabular-nums">{time}</span>
        {compact && <span className="sr-only">: </span>}
      </div>
      <p className={cn("text-[13px] leading-relaxed", compact ? "line-clamp-1" : "line-clamp-3")}>{children}</p>
    </div>
  );
}

function Appear({ on, className, children }: { on: boolean; className?: string; children: React.ReactNode }) {
  return <div className={cn("transition-[opacity,transform] duration-500 ease-out", on ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0", className)}>{children}</div>;
}
