"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AlertCircle, CheckCheck, ChevronLeft, ChevronRight, Clock, Inbox, Redo2, Search, SearchX, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSupport } from "./provider";
import type { TicketListItem, TicketStatus } from "./client";
import { contactLabel, formatDuration, formatSendAt, formatWhen, waitLevel } from "./format";
import { AgentAvatar, Kbd, ScreenState, ShortcutsDialog, ShortcutsHint, TICKET_SHORTCUTS, UnknownSenderBadge, useShortcuts } from "./parts";
import { UrgencyMark } from "./ai";
import { SpikeAlerts } from "./support-insights";
import { NewTicketButton } from "./new-ticket-dialog";
import { OutreachQueue } from "./outreach";

const TABS: TicketStatus[] = ["open", "waiting", "solved"];
const PAGE_SIZE = 25;

/** The shared inbox: what needs an answer, longest wait first. With AI, the most urgent come before that. */
export function SupportInbox() {
  const { client, t, viewerId, locale } = useSupport();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // Links from Insights narrow the list to a topic, a channel, a customer or the days tickets were opened in.
  const date = (key: string) => {
    const value = params.get(key) ? new Date(params.get(key)!) : null;
    return value && Number.isFinite(value.getTime()) ? value : null;
  };
  const filters = { topic: params.get("topic"), channel: params.get("channel"), customer: params.get("customer"), from: date("from"), to: date("to") };
  const filtered = Boolean(filters.topic || filters.channel || filters.customer || filters.from || filters.to);
  // Outreach is a queue of its own next to the ticket lists: messages waiting to be sent, not tickets yet.
  const hasOutreach = Boolean(client.ai?.listOutreach);
  const outreach = hasOutreach && !filtered && params.get("status") === "outreach";
  const status = (["open", "waiting", "solved", "spam", ...(filtered ? ["all"] : [])].includes(params.get("status") ?? "") ? params.get("status") : "open") as TicketStatus | "all";
  const assignee = params.get("assignee") ?? "any";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const search = params.get("q") ?? "";
  const [draft, setDraft] = useState(search);
  const searchBox = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLUListElement>(null);
  const [help, setHelp] = useState(false);

  const setParams = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!("page" in updates)) next.delete("page");
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
  };

  useEffect(() => setDraft(search), [search]);
  useEffect(() => {
    if (draft === search) return;
    const timer = setTimeout(() => setParams({ q: draft.trim() || null }), 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const counts = useQuery({ queryKey: ["support", "counts"], queryFn: () => client.counts(), refetchInterval: 30_000 });
  const agents = useQuery({ queryKey: ["support", "agents"], queryFn: () => client.listAgents(), staleTime: 5 * 60_000 });
  const assigneeLabel =
    assignee === "any"
      ? t("inbox.anyone")
      : assignee === "me"
        ? t("inbox.me")
        : assignee === "none"
          ? t("inbox.unassigned")
          : (agents.data?.find((a) => a.id === assignee)?.name ?? t("inbox.anyone"));
  const sort = client.ai && status === "open" ? ("priority" as const) : undefined;
  const list = useQuery({
    queryKey: ["support", "tickets", { status, assignee, page, search, sort, ...filters, from: filters.from?.getTime(), to: filters.to?.getTime() }],
    queryFn: () =>
      client.listTickets({
        ...(status === "all" ? {} : { status }),
        ...(filters.topic ? { topic: filters.topic } : {}),
        ...(filters.channel ? { channel: filters.channel } : {}),
        ...(filters.customer ? { customerId: filters.customer } : {}),
        ...(filters.from ? { createdFrom: filters.from } : {}),
        ...(filters.to ? { createdTo: filters.to } : {}),
        assignee: assignee === "any" ? undefined : assignee === "none" ? null : assignee,
        search: search || undefined,
        ...(sort ? { sort } : {}),
        page,
        pageSize: PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
    refetchInterval: 20_000,
    enabled: !outreach,
  });
  const proposals = useQuery({ queryKey: ["support", "ai", "outreach", "queue"], queryFn: () => client.ai!.listOutreach!(), enabled: hasOutreach, refetchInterval: 30_000 });

  const tabs: (TicketStatus | "all" | "outreach")[] = [
    ...(filtered ? ["all" as const] : []),
    ...TABS,
    ...(hasOutreach && !filtered ? ["outreach" as const] : []),
    ...(counts.data?.spam || status === "spam" ? ["spam" as const] : []),
  ];
  const current = outreach ? "outreach" : status;
  // Scrolls the tab strip, and nothing else, until the current tab shows. Counts arriving change its width.
  const strip = useRef<HTMLDivElement>(null);
  const tabCounts = `${counts.data?.open}/${counts.data?.waiting}/${counts.data?.spam}/${proposals.data?.length}`;
  useEffect(() => {
    const tab = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!tab || !strip.current) return;
    const [button, box] = [tab.getBoundingClientRect(), strip.current.getBoundingClientRect()];
    if (button.left < box.left || button.right > box.right) strip.current.scrollLeft += button.left - box.left - 12;
  }, [current, tabCounts]);
  const day = (value: Date) => value.toLocaleDateString(locale, { day: "numeric", month: "short" });
  const chips = [
    filters.topic && t("inbox.filters.topic", { value: filters.topic }),
    filters.channel && t("inbox.filters.channel", { value: filters.channel }),
    filters.customer && t("inbox.filters.customer", { value: list.data?.items.find((item) => item.customer?.id === filters.customer)?.customer?.name ?? filters.customer }),
    filters.from && (filters.to ? t("inbox.filters.opened", { from: day(filters.from), to: day(filters.to) }) : t("inbox.filters.openedSince", { from: day(filters.from) })),
  ].filter((chip): chip is string => Boolean(chip));
  const total = list.data?.total ?? 0;
  const from = total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const to = Math.min(page * PAGE_SIZE, total);

  // The keyboard: j and k (or the arrows) move through the list, Enter opens, / searches, ? lists them.
  const items = list.data?.items;
  const focusRow = (index: number) => {
    const links = rows.current?.querySelectorAll<HTMLAnchorElement>("[data-ticket-row]");
    if (!links?.length) return;
    const current = Array.from(links).indexOf(document.activeElement as HTMLAnchorElement);
    const next = index === Infinity ? Math.min(links.length - 1, current + 1) : index === -Infinity ? Math.max(0, current - 1) : index;
    links[current === -1 ? 0 : next]?.focus();
    links[current === -1 ? 0 : next]?.scrollIntoView({ block: "nearest" });
  };
  useShortcuts({
    j: () => focusRow(Infinity),
    k: () => focusRow(-Infinity),
    ArrowDown: () => focusRow(Infinity),
    ArrowUp: () => focusRow(-Infinity),
    "/": () => searchBox.current?.focus(),
    "?": () => setHelp(true),
  });
  // Back from a ticket, the row you opened has focus again, so j and k carry on from there.
  useEffect(() => {
    if (!items?.length) return;
    let last: string | null = null;
    try {
      last = sessionStorage.getItem(LAST_OPENED);
      sessionStorage.removeItem(LAST_OPENED);
    } catch {
      // No storage: start from the top.
    }
    if (!last) return;
    const row = rows.current?.querySelector<HTMLAnchorElement>(`[data-ticket-row="${CSS.escape(last)}"]`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(items?.length)]);

  const timeColumn = t(status === "open" ? "inbox.columns.waiting" : status === "solved" ? "inbox.columns.solved" : "inbox.columns.updated");

  return (
    <div className="@container space-y-4">
      {!filtered && <SpikeAlerts tickets={false} />}
      {filtered && (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <span key={chip} className="rounded-md border bg-card px-2 py-0.5 text-xs font-medium">
              <bdi>{chip}</bdi>
            </span>
          ))}
          <button
            type="button"
            onClick={() => setParams({ topic: null, channel: null, customer: null, from: null, to: null, status: status === "all" ? null : status })}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <X className="size-3.5" aria-hidden />
            {t("inbox.filters.clear")}
          </button>
        </div>
      )}
      <div className="flex flex-col gap-3 @3xl:flex-row @3xl:items-end @3xl:justify-between">
        {/* On a phone the tabs scroll sideways, and the one you're on is brought into view. */}
        <div ref={strip} className="-mx-1 flex min-w-0 max-w-full gap-0.5 overflow-x-auto px-1 [scrollbar-width:none]">
          {tabs.map((tab) => {
            const count =
              tab === "outreach" ? proposals.data?.length : !filtered && tab !== "solved" && tab !== "all" ? counts.data?.[tab] : undefined;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setParams({ status: tab === "open" ? null : tab })}
                aria-pressed={tab === current}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                  tab === current ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                )}
              >
                {t(`status.${tab}`)}
                {/* The counts are the whole inbox's, so they'd mislead next to a filtered list. */}
                {count ? <span className="text-xs tabular-nums text-muted-foreground">{count}</span> : null}
              </button>
            );
          })}
        </div>
        <div className={cn("flex flex-wrap items-center gap-2 @lg:flex-nowrap", outreach && "hidden")}>
          <div className="relative min-w-0 basis-full @lg:basis-auto @lg:flex-1 @3xl:w-60 @3xl:flex-none">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              ref={searchBox}
              type="search"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  if (draft) setDraft("");
                  else e.currentTarget.blur();
                } else if (e.key === "ArrowDown" || e.key === "Enter") {
                  e.preventDefault();
                  focusRow(0);
                }
              }}
              placeholder={t("inbox.search")}
              className="peer h-8 ps-8 pe-8 [&::-webkit-search-cancel-button]:hidden"
              aria-label={t("inbox.search")}
              aria-keyshortcuts="/"
            />
            <Kbd className="absolute end-1.5 top-1/2 hidden -translate-y-1/2 peer-placeholder-shown:@3xl:inline-flex peer-focus:hidden!">/</Kbd>
          </div>
          {/* Works with Radix and Base UI selects: the label is rendered here, and an empty value means "anyone". */}
          <Select value={assignee} onValueChange={(value) => setParams({ assignee: !value || value === "any" ? null : String(value) })}>
            <SelectTrigger size="sm" className="h-8 min-w-0 flex-1 data-[size=sm]:h-8 @lg:w-40 @lg:flex-none" aria-label={t("inbox.assignee")}>
              <SelectValue>{assigneeLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">{t("inbox.anyone")}</SelectItem>
              <SelectItem value="me">{t("inbox.me")}</SelectItem>
              <SelectItem value="none">{t("inbox.unassigned")}</SelectItem>
              {agents.data?.some((a) => a.id !== viewerId) && <SelectSeparator />}
              {agents.data
                ?.filter((a) => a.id !== viewerId)
                .map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <NewTicketButton variant="default" size="sm" className="h-8 shrink-0" />
        </div>
      </div>

      {outreach ? (
        <OutreachQueue />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="hidden h-8 grid-cols-[1.25rem_minmax(0,12rem)_minmax(0,1fr)_7rem_4.5rem] items-center gap-3 border-b px-3 text-xs text-muted-foreground @3xl:grid">
            <span />
            <span>{t("inbox.columns.customer")}</span>
            <span>{t("inbox.columns.subject")}</span>
            <span>{t("inbox.columns.assignee")}</span>
            <span className="text-end">{timeColumn}</span>
          </div>
          {list.error ? (
            <ScreenState
              icon={AlertCircle}
              tone="error"
              title={t("errors.load")}
              action={
                <Button variant="outline" size="sm" onClick={() => list.refetch()}>
                  {t("actions.retry")}
                </Button>
              }
            />
          ) : list.isPending ? (
            <div className="divide-y" aria-busy>
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="flex items-center gap-3 px-3 py-3 @3xl:h-11 @3xl:py-0">
                  <Skeleton className="size-2 rounded-full" />
                  <Skeleton className="h-3.5 w-32" />
                  <Skeleton className="hidden h-3.5 flex-1 @3xl:block" style={{ maxWidth: `${60 - ((i * 13) % 30)}%` }} />
                  <Skeleton className="ms-auto h-3.5 w-10" />
                </div>
              ))}
            </div>
          ) : items?.length ? (
            <ul ref={rows} className={cn("divide-y transition-opacity", list.isPlaceholderData && "opacity-60")}>
              {items.map((ticket) => (
                <TicketRow key={ticket.id} ticket={ticket} status={ticket.status} agents={agents.data ?? []} timeColumn={timeColumn} />
              ))}
            </ul>
          ) : (
            <ScreenState
              icon={search ? SearchX : status === "open" && !filtered ? CheckCheck : Inbox}
              title={search ? t("inbox.empty.search") : t(`inbox.empty.${filtered ? "all" : status}`)}
              body={t(`inbox.emptyBody.${search ? "search" : filtered ? "all" : status}`)}
              className="py-20"
            />
          )}
        </div>
      )}

      {!outreach && (
        <div className="flex min-h-8 items-center justify-between gap-2 text-sm text-muted-foreground">
          <ShortcutsHint onClick={() => setHelp(true)} />
          {total > PAGE_SIZE && (
            <div className="ms-auto flex items-center gap-2">
              <span className="tabular-nums">{t("inbox.range", { from, to, total })}</span>
              <Button variant="outline" size="icon" className="size-8" disabled={page <= 1} onClick={() => setParams({ page: String(page - 1) })} aria-label={t("actions.previous")}>
                <ChevronLeft className="size-4 rtl:rotate-180" />
              </Button>
              <Button variant="outline" size="icon" className="size-8" disabled={to >= total} onClick={() => setParams({ page: String(page + 1) })} aria-label={t("actions.next")}>
                <ChevronRight className="size-4 rtl:rotate-180" />
              </Button>
            </div>
          )}
        </div>
      )}
      <ShortcutsDialog
        open={help}
        onOpenChange={setHelp}
        groups={[
          {
            title: t("shortcuts.inbox"),
            shortcuts: [
              { keys: ["J", "K"], label: t("shortcuts.move") },
              { keys: ["\u21b5"], label: t("shortcuts.open") },
              { keys: ["/"], label: t("shortcuts.search") },
              { keys: ["?"], label: t("shortcuts.help") },
            ],
          },
          { title: t("shortcuts.ticket"), shortcuts: TICKET_SHORTCUTS(t) },
        ]}
      />
    </div>
  );
}

/** Set when a row is opened, read when the inbox comes back. */
const LAST_OPENED = "tendkit:inbox:last";

function TicketRow({
  ticket,
  status,
  agents,
  timeColumn,
}: {
  ticket: TicketListItem;
  status: TicketStatus;
  agents: { id: string; name: string }[];
  timeColumn: string;
}) {
  const { t, locale, ticketHref, responseTargetMinutes, viewerId } = useSupport();
  const who = contactLabel(ticket.contact);
  const previewAuthor =
    ticket.previewKind === "outbound"
      ? ticket.previewAuthorId === viewerId
        ? t("inbox.you")
        : agents.find((a) => a.id === ticket.previewAuthorId)?.name.split(" ")[0]
      : null;
  const level = ticket.waitingSince ? waitLevel(ticket.waitingSince, responseTargetMinutes) : "normal";
  // Once your team has answered, their reply says more than a summary of the question.
  const summary = ticket.previewKind !== "outbound" ? ticket.summary : null;
  const preview = summary ?? ticket.preview;
  const assignee = ticket.assignee ? (ticket.assignee.id === viewerId ? t("inbox.you") : ticket.assignee.name) : t("inbox.unassigned");
  const when = status === "open" && ticket.waitingSince ? formatDuration(ticket.waitingSince, locale) : formatWhen(ticket.lastMessageAt, locale);

  return (
    <li>
      <Link
        href={ticketHref(ticket.id)}
        data-ticket-row={ticket.id}
        onClick={() => {
          try {
            sessionStorage.setItem(LAST_OPENED, ticket.id);
          } catch {
            // No storage: nothing to come back to.
          }
        }}
        className={cn(
          "group relative grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2.5 outline-none",
          "transition-colors duration-150 hover:bg-muted/50 focus-visible:bg-muted/70",
          // The focused row is marked by a line at its leading edge, inside the list's frame.
          "before:absolute before:inset-y-0 before:start-0 before:w-0.5 before:bg-primary before:opacity-0 before:transition-opacity focus-visible:before:opacity-100",
          "@3xl:h-11 @3xl:grid-cols-[1.25rem_minmax(0,12rem)_minmax(0,1fr)_7rem_4.5rem] @3xl:py-0"
        )}
      >
        <span className="row-span-2 flex items-center justify-center self-start pt-1.5 @3xl:row-span-1 @3xl:self-center @3xl:pt-0">
          {ticket.unread && <span className="size-2 rounded-full bg-primary" role="img" aria-label={t("inbox.unread")} />}
        </span>
        <div className="flex min-w-0 items-center gap-2">
          <bdi className={cn("max-w-full shrink-0 truncate text-sm", ticket.unread ? "font-semibold" : "font-medium")}>{ticket.customer?.name ?? who}</bdi>
          {ticket.customer ? (
            <bdi className="hidden min-w-0 truncate text-xs text-muted-foreground @5xl:inline">{who}</bdi>
          ) : (
            <UnknownSenderBadge />
          )}
        </div>
        <div className="col-start-2 flex min-w-0 items-center gap-1.5 @3xl:col-start-3 @3xl:row-start-1">
          {status === "open" && <UrgencyMark urgency={ticket.urgency} />}
          <p dir="auto" className="min-w-0 truncate text-sm">
            <span className={cn(ticket.unread ? "font-medium text-foreground" : "text-foreground/90")}>{ticket.subject || t("inbox.noSubject")}</span>
            {/* What the customer needs, when AI has read their message; else the message itself. */}
            {preview && (
              <span className="text-muted-foreground">
                <span className="mx-1.5 hidden @lg:inline" aria-hidden>
                  ·
                </span>
                <span className="block truncate @lg:inline">
                  {!summary && previewAuthor && <span className="text-foreground/70">{previewAuthor}: </span>}
                  {preview}
                </span>
              </span>
            )}
          </p>
          {ticket.draftReady && <Sparkles className="size-3.5 shrink-0 text-primary" role="img" aria-label={t("ai.draftReady")} />}
          {ticket.scheduledAt && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-px text-[11px] text-muted-foreground tabular-nums" title={t("inbox.scheduled", { when: formatSendAt(ticket.scheduledAt, locale) })}>
              <Clock className="size-3" aria-hidden />
              <span className="hidden @5xl:inline">{t("inbox.scheduled", { when: formatSendAt(ticket.scheduledAt, locale) })}</span>
            </span>
          )}
          {ticket.followUpAt && !ticket.scheduledAt && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-px text-[11px] text-muted-foreground tabular-nums" title={t("inbox.followUp", { when: formatSendAt(ticket.followUpAt, locale) })}>
              <Redo2 className="size-3" aria-hidden />
              <span className="hidden @5xl:inline">{t("inbox.followUp", { when: formatSendAt(ticket.followUpAt, locale) })}</span>
            </span>
          )}
        </div>
        <div className="hidden min-w-0 items-center gap-2 text-sm text-muted-foreground @3xl:col-start-4 @3xl:row-start-1 @3xl:flex" title={assignee}>
          {ticket.assignee ? (
            <>
              <AgentAvatar name={ticket.assignee.name} className="size-5 text-[9px]" />
              <span className="truncate">{ticket.assignee.id === viewerId ? t("inbox.you") : ticket.assignee.name.split(" ")[0]}</span>
            </>
          ) : (
            <>
              <span className="size-5 shrink-0 rounded-full border border-dashed border-muted-foreground/40" aria-hidden />
              <span className="sr-only">{assignee}</span>
            </>
          )}
        </div>
        <div
          className={cn(
            "col-start-3 row-start-1 text-end text-xs tabular-nums whitespace-nowrap @3xl:col-start-5",
            level === "late" ? "font-medium text-destructive" : level === "soon" ? "font-medium text-foreground" : "text-muted-foreground"
          )}
          title={`${timeColumn}: ${when}`}
        >
          {when}
        </div>
      </Link>
    </li>
  );
}
