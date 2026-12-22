"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Ban, Check, CheckCheck, ChevronLeft, ChevronRight, Clock, Inbox, ListFilter, Loader2, Minus, Redo2, Search, SearchX, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SlaBadge } from "./sla";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSupport, useCan } from "./provider";
import type { TicketListItem, TicketStatus } from "./client";
import { contactLabel, formatDuration, formatSendAt, formatWhen, waitLevel } from "./format";
import { AgentAvatar, Kbd, ScreenState, ShortcutsDialog, ShortcutsHint, StatusIcon, TICKET_SHORTCUTS, UnknownSenderBadge, commandShortcut, useModKey, useShortcuts, useWorkspace } from "./parts";
import { SupportCommandMenu } from "./support-command";
import { UrgencyMark } from "./ai";
import { SpikeAlerts } from "./support-insights";
import { NewTicketButton } from "./new-ticket-dialog";
import { OutreachQueue } from "./outreach";
import { TagChips, hasTicketActions, useMacros } from "./macros";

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
  // A field filter is "key:value" in the URL.
  const fieldParam = params.get("field");
  const field = fieldParam && fieldParam.includes(":") ? { key: fieldParam.slice(0, fieldParam.indexOf(":")), value: fieldParam.slice(fieldParam.indexOf(":") + 1) } : null;
  const filters = { topic: params.get("topic"), channel: params.get("channel"), customer: params.get("customer"), tag: params.get("tag"), field: fieldParam, from: date("from"), to: date("to") };
  const filtered = Boolean(filters.topic || filters.channel || filters.customer || filters.tag || field || filters.from || filters.to);
  // Outreach is a queue of its own next to the ticket lists: messages waiting to be sent, not tickets yet.
  const hasOutreach = Boolean(client.ai?.listOutreach);
  const outreach = hasOutreach && !filtered && params.get("status") === "outreach";
  const status = (["open", "waiting", "solved", "spam", ...(filtered ? ["all"] : [])].includes(params.get("status") ?? "") ? params.get("status") : "open") as TicketStatus | "all";
  const assignee = params.get("assignee") ?? "any";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const search = params.get("q") ?? "";
  const [draft, setDraft] = useState(search);
  const searchBox = useRef<HTMLInputElement>(null);
  const workspace = useWorkspace();
  const activeId = workspace?.ticketId ?? null;
  const { ticketHref } = useSupport();
  const mod = useModKey();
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
        ...(filters.tag ? { tag: filters.tag } : {}),
        ...(field ? { field } : {}),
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
  // The counts are the whole inbox's, so they'd mislead next to a filtered list.
  const tabCount = (tab: (typeof tabs)[number]) =>
    tab === "outreach" ? proposals.data?.length : !filtered && tab !== "solved" && tab !== "all" ? counts.data?.[tab] : undefined;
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
  // Tags and choice fields to filter by, when the client lists them.
  const tagList = useQuery({ queryKey: ["support", "tags"], queryFn: () => client.listTags!(), enabled: Boolean(client.listTags), staleTime: 60_000 });
  const fieldList = useQuery({ queryKey: ["support", "fields"], queryFn: () => client.listFields!(), enabled: Boolean(client.listFields), staleTime: 60_000 });
  const fieldLabel = field ? (fieldList.data?.find((f) => f.key === field.key)?.label ?? field.key) : null;
  const chips = [
    filters.topic && t("inbox.filters.topic", { value: filters.topic }),
    filters.channel && t("inbox.filters.channel", { value: filters.channel }),
    filters.customer && t("inbox.filters.customer", { value: list.data?.items.find((item) => item.customer?.id === filters.customer)?.customer?.name ?? filters.customer }),
    filters.tag && t("inbox.filters.tag", { value: filters.tag }),
    field && t("inbox.filters.field", { field: fieldLabel ?? field.key, value: field.value }),
    filters.from && (filters.to ? t("inbox.filters.opened", { from: day(filters.from), to: day(filters.to) }) : t("inbox.filters.openedSince", { from: day(filters.from) })),
  ].filter((chip): chip is string => Boolean(chip));
  const total = list.data?.total ?? 0;
  const from = total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const to = Math.min(page * PAGE_SIZE, total);

  // The keyboard: j and k (or the arrows) move through the list, Enter opens, / searches, ? lists them.
  // Next to an open ticket (a split workspace) they open the next one instead.
  const items = list.data?.items;
  const ids = items?.map((item) => item.id) ?? [];
  const rowLinks = () => Array.from(rows.current?.querySelectorAll<HTMLAnchorElement>("[data-ticket-row]") ?? []);
  /** The row the keyboard is on: the focused one, else the open ticket's. */
  const currentId = () => {
    const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-ticket-row]")?.dataset.ticketRow;
    return focused ?? (activeId && ids.includes(activeId) ? activeId : null);
  };
  const focusId = (id: string) => {
    const row = rows.current?.querySelector<HTMLAnchorElement>(`[data-ticket-row="${CSS.escape(id)}"]`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };
  const step = (by: 1 | -1) => {
    if (!ids.length) return null;
    const at = ids.indexOf(currentId() ?? "");
    return ids[at === -1 ? 0 : Math.min(ids.length - 1, Math.max(0, at + by))]!;
  };
  const move = (by: 1 | -1) => {
    const id = step(by);
    if (!id) return;
    focusId(id);
    if (workspace?.split && activeId && id !== activeId) router.replace(ticketHref(id), { scroll: false });
  };
  const focusRow = (index: number) => {
    const links = rowLinks();
    links[index]?.focus();
    links[index]?.scrollIntoView({ block: "nearest" });
  };

  // Selection: x toggles a row, shift extends from the last one toggled, the bar acts on them all.
  const can = useCan();
  const bulkAllowed = can("assign") || can("status") || can("spam");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const view = `${status}|${assignee}|${page}|${search}|${outreach}|${filters.topic}|${filters.channel}|${filters.customer}|${filters.tag}|${filters.field}`;
  useEffect(() => {
    setSelected(new Set());
    anchor.current = null;
  }, [view]);
  const toggle = (id: string, extend = false) => {
    if (!bulkAllowed) return;
    setSelected((current) => {
      const next = new Set(current);
      const from = extend && anchor.current ? ids.indexOf(anchor.current) : -1;
      const to = ids.indexOf(id);
      if (from !== -1 && to !== -1) {
        for (const each of ids.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(each);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    anchor.current = id;
  };
  const extend = (by: 1 | -1) => {
    const here = currentId() ?? ids[0];
    const there = step(by);
    if (!here || !there || !bulkAllowed) return;
    setSelected((current) => new Set([...current, here, there]));
    anchor.current ??= here;
    focusId(there);
  };
  const selectAll = () => bulkAllowed && setSelected(new Set(ids));

  useShortcuts({
    j: () => move(1),
    k: () => move(-1),
    ArrowDown: () => move(1),
    ArrowUp: () => move(-1),
    J: () => extend(1),
    K: () => extend(-1),
    x: () => {
      const id = currentId();
      if (id) toggle(id);
    },
    Escape: selected.size ? () => setSelected(new Set()) : null,
    "/": () => searchBox.current?.focus(),
    "?": () => setHelp(true),
  });
  // The ticket open next to the list stays in view as J and K move through it.
  useEffect(() => {
    if (!activeId) return;
    rows.current?.querySelector(`[data-ticket-row="${CSS.escape(activeId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeId, Boolean(items?.length)]);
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
    if (!last || activeId) return;
    const row = rows.current?.querySelector<HTMLAnchorElement>(`[data-ticket-row="${CSS.escape(last)}"]`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(items?.length)]);

  const timeColumn = t(status === "open" ? "inbox.columns.waiting" : status === "solved" ? "inbox.columns.solved" : "inbox.columns.updated");

  return (
    <div className="@container/inbox space-y-4">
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
            onClick={() => setParams({ topic: null, channel: null, customer: null, tag: null, field: null, from: null, to: null, status: status === "all" ? null : status })}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <X className="size-3.5" aria-hidden />
            {t("inbox.filters.clear")}
          </button>
        </div>
      )}
      <div className="flex flex-col gap-3 @3xl:flex-row @3xl:items-end @3xl:justify-between">
        {/* In a narrow column the views are one menu; wider, they're a row of tabs. */}
        <Select value={current} onValueChange={(value) => value && setParams({ status: value === "open" ? null : String(value) })}>
          <SelectTrigger size="sm" className="h-8 w-full font-medium data-[size=sm]:h-8 @lg:hidden" aria-label={t("inbox.view")}>
            <SelectValue>
              <span className="flex items-center gap-2">
                {current === "outreach" || current === "all" ? null : <StatusIcon status={current} />}
                {t(`status.${current}`)}
                {tabCount(current) ? <span className="text-xs text-muted-foreground tabular-nums">{tabCount(current)}</span> : null}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {tabs.map((tab) => (
              <SelectItem key={tab} value={tab}>
                {tab === "outreach" || tab === "all" ? null : <StatusIcon status={tab} />}
                {t(`status.${tab}`)}
                {tabCount(tab) ? <span className="ms-auto ps-3 text-xs text-muted-foreground tabular-nums">{tabCount(tab)}</span> : null}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div ref={strip} className="-mx-1 hidden min-w-0 max-w-full gap-0.5 overflow-x-auto px-1 [scrollbar-width:none] @lg:flex">
          {tabs.map((tab) => {
            const count = tabCount(tab);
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
          <InboxFilter
            tags={(tagList.data ?? []).filter((tag) => tag.tickets > 0).slice(0, 15).map((tag) => tag.tag)}
            fields={(fieldList.data ?? []).filter((f) => f.type === "choice")}
            tag={filters.tag}
            field={field}
            onChange={(next) => setParams(next)}
          />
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
            <ul
              ref={rows}
              className={cn("divide-y transition-opacity", list.isPlaceholderData && "opacity-60")}
              onKeyDown={(e) => {
                if (e.key.toLowerCase() === "a" && (e.metaKey || e.ctrlKey) && bulkAllowed) {
                  e.preventDefault();
                  selectAll();
                }
              }}
            >
              {items.map((ticket) => (
                <TicketRow
                  key={ticket.id}
                  ticket={ticket}
                  status={ticket.status}
                  agents={agents.data ?? []}
                  timeColumn={timeColumn}
                  active={ticket.id === activeId}
                  selected={selected.has(ticket.id)}
                  selecting={selected.size > 0}
                  onToggle={bulkAllowed ? (extendRange) => toggle(ticket.id, extendRange) : undefined}
                />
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

      {!outreach && selected.size > 0 && (
        <BulkBar
          ids={[...selected]}
          total={ids.length}
          onSelectAll={selectAll}
          onClear={() => setSelected(new Set())}
          onDone={(failed) => setSelected(new Set(failed))}
        />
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
      {!workspace && <SupportCommandMenu />}
      <ShortcutsDialog
        open={help}
        onOpenChange={setHelp}
        groups={[
          {
            title: t("shortcuts.inbox"),
            shortcuts: [
              { keys: ["J", "K"], label: t(workspace?.split ? "shortcuts.moveOpen" : "shortcuts.move") },
              { keys: ["\u21b5"], label: t("shortcuts.open") },
              { keys: ["/"], label: t("shortcuts.search") },
              commandShortcut(t, mod),
              { keys: ["?"], label: t("shortcuts.help") },
            ],
          },
          ...(bulkAllowed
            ? [
                {
                  title: t("shortcuts.selection"),
                  shortcuts: [
                    { keys: ["X"], label: t("shortcuts.select") },
                    { keys: ["\u21e7", "J"], label: t("shortcuts.extend") },
                    { keys: [mod, "A"], label: t("shortcuts.selectAll") },
                    { keys: ["Esc"], label: t("shortcuts.clearSelection") },
                  ],
                },
              ]
            : []),
          { title: t("shortcuts.ticket"), shortcuts: TICKET_SHORTCUTS(t) },
        ]}
      />
    </div>
  );
}

/** Set when a row is opened, read when the inbox comes back. */
const LAST_OPENED = "tendkit:inbox:last";

/** Acts on the selected tickets one by one with the client's own methods, so each change is checked and recorded as usual. */
function BulkBar({
  ids,
  total,
  onSelectAll,
  onClear,
  onDone,
}: {
  ids: string[];
  total: number;
  onSelectAll: () => void;
  onClear: () => void;
  /** With the ids that couldn't be changed, which stay selected. */
  onDone: (failed: string[]) => void;
}) {
  const { client, t, viewerId } = useSupport();
  const can = useCan();
  const queryClient = useQueryClient();
  const agents = useQuery({ queryKey: ["support", "agents"], queryFn: () => client.listAgents(), staleTime: 5 * 60_000 });
  const [menu, setMenu] = useState<"assign" | "status" | "macro" | null>(null);
  const [failed, setFailed] = useState(0);
  // Macros that do more than fill a reply box: applied to each ticket, reply text left out.
  const macros = (useMacros().data ?? []).filter(hasTicketActions);
  const run = useMutation({
    mutationFn: async (change: { assigneeId: string | null } | { status: TicketStatus } | { macroId: string }) => {
      const results = await Promise.allSettled(
        ids.map((ticketId) =>
          "macroId" in change
            ? client.applyMacro!({ ticketId, macroId: change.macroId })
            : "status" in change
              ? client.setStatus({ ticketId, status: change.status })
              : client.assign({ ticketId, assigneeId: change.assigneeId })
        )
      );
      return ids.filter((_, i) => results[i]!.status === "rejected");
    },
    onSuccess: (left) => {
      setFailed(left.length);
      onDone(left);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
      queryClient.invalidateQueries({ queryKey: ["support", "counts"] });
      queryClient.invalidateQueries({ queryKey: ["support", "ticket"] });
    },
  });
  const pick = (change: { assigneeId: string | null } | { status: TicketStatus } | { macroId: string }) => {
    setMenu(null);
    run.mutate(change);
  };
  const button = "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-sm font-medium transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50 data-[popup-open]:bg-muted data-[state=open]:bg-muted";

  return (
    <div className="pointer-events-none sticky bottom-4 z-20 flex justify-center">
      <div
        role="toolbar"
        aria-label={t("inbox.bulk.label")}
        className="pointer-events-auto flex max-w-full flex-wrap items-center gap-0.5 whitespace-nowrap rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-200"
      >
        <span className="flex items-center gap-2 ps-2 pe-1 text-sm font-medium tabular-nums" role="status">
          {run.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
          {t("inbox.bulk.selected", { count: ids.length })}
        </span>
        {ids.length < total && (
          <button type="button" className={cn(button, "hidden text-muted-foreground @lg/inbox:inline-flex")} onClick={onSelectAll}>
            {t("inbox.bulk.selectAll", { count: total })}
          </button>
        )}
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
        {can("assign") && (
          <DropdownMenu open={menu === "assign"} onOpenChange={(open) => setMenu(open ? "assign" : null)}>
            <DropdownMenuTrigger className={button} disabled={run.isPending}>
              {t("inbox.bulk.assign")}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" side="top" className="max-h-72 w-auto min-w-44 overflow-y-auto">
              <DropdownMenuItem onClick={() => pick({ assigneeId: viewerId })}>{t("ticket.assignToMe")}</DropdownMenuItem>
              {agents.data
                ?.filter((agent) => agent.id !== viewerId)
                .map((agent) => (
                  <DropdownMenuItem key={agent.id} onClick={() => pick({ assigneeId: agent.id })}>
                    <AgentAvatar name={agent.name} className="size-4 text-[8px]" />
                    {agent.name}
                  </DropdownMenuItem>
                ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => pick({ assigneeId: null })}>
                <Minus className="size-4" />
                {t("inbox.unassigned")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {can("status") && (
          <DropdownMenu open={menu === "status"} onOpenChange={(open) => setMenu(open ? "status" : null)}>
            <DropdownMenuTrigger className={button} disabled={run.isPending}>
              {t("inbox.bulk.status")}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" side="top" className="w-auto min-w-44">
              {(["open", "waiting", "solved"] as const).map((value) => (
                <DropdownMenuItem key={value} onClick={() => pick({ status: value })}>
                  <StatusIcon status={value} />
                  {t(`status.${value}`)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {macros.length > 0 && (
          <DropdownMenu open={menu === "macro"} onOpenChange={(open) => setMenu(open ? "macro" : null)}>
            <DropdownMenuTrigger className={button} disabled={run.isPending}>
              {t("inbox.bulk.macro")}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center" side="top" className="max-h-72 w-auto min-w-48 max-w-72 overflow-y-auto">
              {macros.map((macro) => (
                <DropdownMenuItem key={macro.id} onClick={() => pick({ macroId: macro.id })}>
                  <span className="truncate">{macro.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {can("status") && (
          <button type="button" className={button} disabled={run.isPending} onClick={() => pick({ status: "solved" })} aria-label={t("inbox.bulk.solve")} title={t("inbox.bulk.solve")}>
            <StatusIcon status="solved" />
            <span className="hidden @lg/inbox:inline">{t("inbox.bulk.solve")}</span>
          </button>
        )}
        {can("spam") && (
          <button
            type="button"
            className={cn(button, "text-destructive hover:bg-destructive/10")}
            disabled={run.isPending}
            onClick={() => pick({ status: "spam" })}
            aria-label={t("inbox.bulk.spam")}
            title={t("inbox.bulk.spam")}
          >
            <Ban className="size-3.5" aria-hidden />
            <span className="hidden @lg/inbox:inline">{t("inbox.bulk.spam")}</span>
          </button>
        )}
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
        <button type="button" className={cn(button, "px-1.5 text-muted-foreground")} onClick={onClear} aria-label={t("inbox.bulk.clear")} title={`${t("inbox.bulk.clear")} (Esc)`}>
          <X className="size-4" />
        </button>
        {failed > 0 && (
          <p role="alert" className="basis-full px-2 pb-1 text-xs text-destructive">
            {t("inbox.bulk.failed", { count: failed })}
          </p>
        )}
      </div>
    </div>
  );
}

/** Filter by a tag or a choice field's value. Shown when there are tags in use or choice fields. */
function InboxFilter({
  tags,
  fields,
  tag,
  field,
  onChange,
}: {
  tags: string[];
  fields: { key: string; label: string; choices: string[] }[];
  tag: string | null;
  field: { key: string; value: string } | null;
  onChange: (params: { tag?: string | null; field?: string | null }) => void;
}) {
  const { t } = useSupport();
  const [open, setOpen] = useState(false);
  if (!tags.length && !fields.length) return null;
  const choose = (params: { tag?: string | null; field?: string | null }) => {
    setOpen(false);
    onChange(params);
  };
  const active = Boolean(tag || field);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border bg-background px-2.5 text-sm shadow-xs transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none data-[popup-open]:bg-accent data-[state=open]:bg-accent dark:bg-input/30",
          active && "border-primary/40"
        )}
        aria-label={t("inbox.filters.label")}
        title={t("inbox.filters.label")}
      >
        <ListFilter className="size-4 text-muted-foreground" aria-hidden />
        <span className="hidden @3xl:inline">{t("inbox.filters.label")}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-auto min-w-48 max-w-72 overflow-y-auto">
        {/* Plain headings: a menu label needs a group around it in Base UI. */}
        {tags.length > 0 && <p className="px-2 py-1.5 text-xs font-medium text-muted-foreground">{t("inbox.filters.tags")}</p>}
        {tags.map((value) => (
          <DropdownMenuItem key={`tag:${value}`} onClick={() => choose({ tag: value === tag ? null : value })}>
            <Check className={cn("size-4", value === tag ? "opacity-100" : "opacity-0")} aria-hidden />
            <span dir="auto" className="truncate">
              {value}
            </span>
          </DropdownMenuItem>
        ))}
        {fields.map((f, i) => (
          <div key={f.key} role="group" aria-label={f.label}>
            {(i > 0 || tags.length > 0) && <DropdownMenuSeparator />}
            <p className="px-2 py-1.5 text-xs font-medium text-muted-foreground">{f.label}</p>
            {f.choices.map((choice) => {
              const on = field?.key === f.key && field.value === choice;
              return (
                <DropdownMenuItem key={choice} onClick={() => choose({ field: on ? null : `${f.key}:${choice}` })}>
                  <Check className={cn("size-4", on ? "opacity-100" : "opacity-0")} aria-hidden />
                  <span dir="auto" className="truncate">
                    {choice}
                  </span>
                </DropdownMenuItem>
              );
            })}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TicketRow({
  ticket,
  status,
  agents,
  timeColumn,
  active = false,
  selected = false,
  selecting = false,
  onToggle,
}: {
  ticket: TicketListItem;
  status: TicketStatus;
  agents: { id: string; name: string }[];
  timeColumn: string;
  /** Open next to the list. */
  active?: boolean;
  selected?: boolean;
  /** Some row is selected, so every row shows its checkbox. */
  selecting?: boolean;
  /** Present when the agent may act on several tickets at once. */
  onToggle?: (extend: boolean) => void;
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
    <li className="group/row relative">
      <Link
        href={ticketHref(ticket.id)}
        data-ticket-row={ticket.id}
        aria-current={active ? "page" : undefined}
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
          selected && "bg-primary/[0.06] hover:bg-primary/10",
          active && "bg-muted",
          // The focused row, and the one open next to the list, are marked by a line at the leading edge.
          "before:absolute before:inset-y-0 before:start-0 before:w-0.5 before:bg-primary before:opacity-0 before:transition-opacity focus-visible:before:opacity-100",
          active && "before:opacity-100",
          "@3xl:h-11 @3xl:grid-cols-[1.25rem_minmax(0,12rem)_minmax(0,1fr)_7rem_4.5rem] @3xl:py-0"
        )}
      >
        <span className="row-span-2 flex items-center justify-center self-start pt-1.5 @3xl:row-span-1 @3xl:self-center @3xl:pt-0">
          {ticket.unread && (
            <span
              className={cn("size-2 rounded-full bg-primary transition-opacity", onToggle && (selecting ? "opacity-0" : "group-focus-within/row:opacity-0 group-hover/row:opacity-0"))}
              role="img"
              aria-label={t("inbox.unread")}
            />
          )}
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
                <span className="mx-1.5" aria-hidden>
                  ·
                </span>
                <span>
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
          <SlaBadge sla={ticket.sla} />
          {/* One tag in a narrow list, two when there's room; the rest as +N. */}
          <TagChips tags={ticket.tags} max={1} className="@md/inbox:hidden" />
          <TagChips tags={ticket.tags} className="hidden @md/inbox:inline-flex" />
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
      {/* Outside the link, so it can be its own control. Shows on hover and focus, and on every row once one is selected. */}
      {onToggle && (
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={t("inbox.select", { subject: ticket.subject || t("inbox.noSubject") })}
          tabIndex={-1}
          onClick={(e) => onToggle(e.shiftKey)}
          className={cn(
            "absolute start-3 top-3 grid size-5 place-items-center rounded-sm outline-none transition-opacity @3xl:top-1/2 @3xl:-translate-y-1/2",
            selecting || selected ? "opacity-100" : "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100"
          )}
        >
          <span
            className={cn(
              "grid size-4 place-items-center rounded-[4px] border shadow-xs transition-colors",
              selected ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"
            )}
          >
            {selected && <Check className="size-3" strokeWidth={3} aria-hidden />}
          </span>
        </button>
      )}
    </li>
  );
}
