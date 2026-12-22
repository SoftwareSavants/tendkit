"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, Ban, ChevronDown, ChevronUp, Command, FileText, Keyboard, Link2, Lock, MoreHorizontal, RotateCw, UserPen, X, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { buttonVariants } from "@/components/ui/button";
import { NewTicketButton } from "./new-ticket-dialog";
import { useSupport, useCan } from "./provider";
import type { Agent, TicketAction, TicketDetail, TicketStatus, TimelineEvent, TimelineMessage } from "./client";
import { contactLabel, formatTimestamp, formatWhen } from "./format";
import { AgentAvatar, AttachmentChip, EmailFrame, MessageText, ScreenState, COMMAND_EVENT, ShortcutsDialog, StatusIcon, TICKET_SHORTCUTS, UnknownSenderBadge, commandShortcut, useModKey, useShortcuts, useWorkspace } from "./parts";
import { SupportCommandMenu } from "./support-command";
import { SupportComposer } from "./support-composer";
import { LinkCustomerDialog } from "./link-customer-dialog";
import { ChangeContactDialog } from "./change-contact-dialog";
import { TicketInsightBar, foreignLanguage, languageName, useMessageTranslation } from "./ai";
import { ApprovedAnswerDialog, ArticleDialog } from "./memory";
import { RunActionDialog } from "./actions";
import { AutopilotMark, OutreachMark, autopilotMark, outreachMark } from "./autopilot";
import { ScheduledReplies } from "./send-later";
import { FollowUpMark, TicketFollowUp, describeFollowUpEvent, followUpMark } from "./follow-ups";
import { TicketSla, describeSlaEvent } from "./sla";
import { TicketFields, TicketTags } from "./macros";

/** One ticket: the conversation, the reply box, and the customer next to it. */
export function SupportTicket({ ticketId }: { ticketId: string }) {
  const { client, t, inboxHref, ticketHref } = useSupport();
  const router = useRouter();
  const queryClient = useQueryClient();
  const can = useCan();
  const ticket = useQuery({
    queryKey: ["support", "ticket", ticketId],
    queryFn: () => client.getTicket(ticketId),
    refetchInterval: 15_000,
  });
  const agents = useQuery({ queryKey: ["support", "agents"], queryFn: () => client.listAgents(), staleTime: 5 * 60_000 });
  const solve = useTicketMutation(ticketId, (status: TicketStatus) => client.setStatus({ ticketId, status }));
  const [help, setHelp] = useState(false);
  const mod = useModKey();
  // Next to the list in a split workspace, the list moves between tickets and this one only closes.
  const workspace = useWorkspace();
  const embedded = Boolean(workspace?.split);

  // The tickets either side of this one, in the inbox list it was opened from, when that list is still loaded.
  // Read on every render (cheap): the cache changes without this component knowing.
  const neighbours = (() => {
    const lists = queryClient
      .getQueryCache()
      .findAll({ queryKey: ["support", "tickets"] })
      .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
    for (const query of lists) {
      const items = (query.state.data as { items?: { id: string }[] } | undefined)?.items;
      const at = items?.findIndex((item) => item.id === ticketId) ?? -1;
      if (items && at !== -1) return { previous: items[at - 1]?.id ?? null, next: items[at + 1]?.id ?? null };
    }
    return { previous: null, next: null };
  })();
  const go = (id: string | null) => {
    if (!id) return;
    try {
      sessionStorage.setItem("tendkit:inbox:last", id);
    } catch {
      // No storage: the inbox starts from the top.
    }
    router.push(ticketHref(id));
  };

  const status = ticket.data?.ticket.status;
  useShortcuts({
    j: embedded ? null : () => go(neighbours.next),
    k: embedded ? null : () => go(neighbours.previous),
    u: () => (embedded ? router.replace(inboxHref, { scroll: false }) : router.push(inboxHref)),
    e: can("status") && status && status !== "solved" && status !== "spam" && !solve.isPending ? () => solve.mutate("solved") : null,
    "?": () => setHelp(true),
  });

  if (ticket.error) {
    return (
      <div className="@container rounded-lg border bg-card">
        <ScreenState
          icon={AlertCircle}
          tone="error"
          title={t("errors.load")}
          action={
            <Button variant="outline" size="sm" onClick={() => ticket.refetch()}>
              {t("actions.retry")}
            </Button>
          }
        />
      </div>
    );
  }
  if (!ticket.data) {
    return (
      <div className="@container space-y-6" aria-busy>
        <div className="space-y-3">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-7 w-2/3 max-w-md" />
          <Skeleton className="h-4 w-1/2 max-w-sm" />
        </div>
        <div className="grid gap-6 @3xl:grid-cols-[minmax(0,1fr)_16rem] @5xl:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="space-y-4 rounded-lg border p-4">
            {[0, 1].map((i) => (
              <div key={i} className="flex gap-3">
                <Skeleton className="size-7 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-40" />
                  <Skeleton className="h-3.5 w-full" />
                  <Skeleton className="h-3.5 w-4/5" />
                </div>
              </div>
            ))}
          </div>
          <Skeleton className="h-48 rounded-lg" />
        </div>
      </div>
    );
  }

  const detail = ticket.data;
  const step = "size-7 text-muted-foreground";
  return (
    <div className="@container space-y-5">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          {embedded ? (
            <span className="text-sm text-muted-foreground tabular-nums">#{detail.ticket.number}</span>
          ) : (
            <Link
              href={inboxHref}
              className="-ms-1 inline-flex h-7 items-center gap-1 rounded-md px-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
              {t("ticket.back")}
            </Link>
          )}
          <div className="flex items-center gap-1">
            {!embedded && (neighbours.previous || neighbours.next) && (
              <>
                <Button variant="ghost" size="icon" className={step} disabled={!neighbours.previous} onClick={() => go(neighbours.previous)} aria-label={t("shortcuts.previous")} title={`${t("shortcuts.previous")} (K)`}>
                  <ChevronUp className="size-4" />
                </Button>
                <Button variant="ghost" size="icon" className={step} disabled={!neighbours.next} onClick={() => go(neighbours.next)} aria-label={t("shortcuts.next")} title={`${t("shortcuts.next")} (J)`}>
                  <ChevronDown className="size-4" />
                </Button>
              </>
            )}
            <Button variant="ghost" size="icon" className={cn(step, "hidden @3xl:inline-flex")} onClick={() => window.dispatchEvent(new Event(COMMAND_EVENT))} aria-label={t("command.open")} title={`${t("command.open")} (${mod}K)`}>
              <Command className="size-4" />
            </Button>
            <Button variant="ghost" size="icon" className={cn(step, "hidden @3xl:inline-flex")} onClick={() => setHelp(true)} aria-label={t("shortcuts.title")} title={t("shortcuts.title")}>
              <Keyboard className="size-4" />
            </Button>
            {embedded && (
              <Button variant="ghost" size="icon" className={step} onClick={() => router.replace(inboxHref, { scroll: false })} aria-label={t("ticket.close")} title={`${t("ticket.close")} (U)`}>
                <X className="size-4" />
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-3 @4xl:flex-row @4xl:items-start @4xl:justify-between @4xl:gap-6">
          <div className="min-w-0">
            <h1 dir="auto" className="text-xl font-semibold tracking-tight text-balance break-words">
              {detail.ticket.subject || t("inbox.noSubject")}
            </h1>
            <TicketInsightBar detail={detail} />
          </div>
          <TicketControls detail={detail} agents={agents.data ?? []} />
        </div>
      </div>

      <div className="grid items-start gap-6 @3xl:grid-cols-[minmax(0,1fr)_16rem] @5xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-3">
          <Timeline detail={detail} agents={agents.data ?? []} />
          <ScheduledReplies detail={detail} agents={agents.data ?? []} />
          <TicketFollowUp detail={detail} />
          {detail.ticket.status === "spam" ? (
            <p className="flex items-center gap-2 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
              <StatusIcon status="spam" />
              {t("ticket.spamNotice")}
            </p>
          ) : (
            <SupportComposer detail={detail} />
          )}
        </div>
        <CustomerSidebar detail={detail} />
      </div>
      {!workspace && <SupportCommandMenu ticketId={ticketId} />}
      <ShortcutsDialog
        open={help}
        onOpenChange={setHelp}
        groups={[
          {
            title: t("shortcuts.ticket"),
            shortcuts: [
              ...TICKET_SHORTCUTS(t).filter((shortcut) => !embedded || !["J", "K", "U"].includes(shortcut.keys[0]!)),
              ...(embedded ? [{ keys: ["J", "K"], label: t("shortcuts.moveOpen") }, { keys: ["U"], label: t("shortcuts.close") }] : []),
              commandShortcut(t, mod),
              { keys: ["?"], label: t("shortcuts.help") },
            ],
          },
          { title: t("shortcuts.reply"), shortcuts: [{ keys: [mod, "\u21b5"], label: t("shortcuts.send") }, { keys: ["Esc"], label: t("shortcuts.leave") }] },
        ]}
      />
    </div>
  );
}

function useTicketMutation<T>(ticketId: string, fn: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
      queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
      queryClient.invalidateQueries({ queryKey: ["support", "counts"] });
    },
  });
}

function TicketControls({ detail, agents }: { detail: TicketDetail; agents: Agent[] }) {
  const { client, t, viewerId } = useSupport();
  const can = useCan();
  const id = detail.ticket.id;
  const setStatus = useTicketMutation(id, (status: TicketStatus) => client.setStatus({ ticketId: id, status }));
  const assign = useTicketMutation(id, (assigneeId: string | null) => client.assign({ ticketId: id, assigneeId }));
  const [linking, setLinking] = useState(false);
  const [changingContact, setChangingContact] = useState(false);
  const [draftingArticle, setDraftingArticle] = useState(false);
  // What your product can do for this ticket's customer, when the client lists it.
  const canRun = Boolean(client.ai?.listActions && client.ai.runAction && detail.customer && detail.ticket.status !== "spam");
  const actions = useQuery({
    queryKey: ["support", "ai", "actions", id, detail.ticket.customerId],
    queryFn: () => client.ai!.listActions!({ ticketId: id }),
    enabled: canRun,
    staleTime: 60_000,
  });
  const [running, setRunning] = useState<TicketAction | null>(null);
  // Controlled, so picking an option closes the menu with Radix and Base UI alike.
  const [statusOpen, setStatusOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const assigneeName = detail.assignee ? (detail.assignee.id === viewerId ? t("inbox.you") : detail.assignee.name) : t("inbox.unassigned");
  const trigger = cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 gap-1.5 px-2.5 font-normal data-[popup-open]:bg-muted data-[state=open]:bg-muted");
  const article = Boolean(client.ai?.draftArticle) && detail.ticket.status === "solved";
  const runnable = canRun && Boolean(actions.data?.length);
  const more = can("link") || can("spam") || article || runnable;

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
      {detail.ticket.status !== "spam" && (
        <DropdownMenu open={statusOpen} onOpenChange={setStatusOpen}>
          <DropdownMenuTrigger className={trigger} disabled={setStatus.isPending || !can("status")}>
            <span className="sr-only">{t("ticket.statusLabel")} </span>
            <StatusIcon status={detail.ticket.status} />
            <span>{t(`status.${detail.ticket.status}`)}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-44">
            <DropdownMenuRadioGroup
              value={detail.ticket.status}
              onValueChange={(v) => {
                setStatusOpen(false);
                setStatus.mutate(v as TicketStatus);
              }}
            >
              {(["open", "waiting", "solved"] as const).map((status) => (
                <DropdownMenuRadioItem key={status} value={status}>
                  <StatusIcon status={status} />
                  {t(`status.${status}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <DropdownMenu open={assignOpen} onOpenChange={setAssignOpen}>
        <DropdownMenuTrigger className={trigger} disabled={assign.isPending || !can("assign")}>
          <span className="sr-only">{t("ticket.assigneeLabel")} </span>
          {detail.assignee ? (
            <AgentAvatar name={detail.assignee.name} className="size-5 text-[9px]" />
          ) : (
            <span className="size-4 shrink-0 rounded-full border border-dashed border-muted-foreground/50" aria-hidden />
          )}
          <span className="max-w-40 truncate">{assigneeName}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-80 w-auto min-w-44 overflow-y-auto">
          <DropdownMenuRadioGroup
            value={detail.ticket.assigneeId ?? ""}
            onValueChange={(v) => {
              setAssignOpen(false);
              assign.mutate(v || null);
            }}
          >
            <DropdownMenuRadioItem value={viewerId}>{t("ticket.assignToMe")}</DropdownMenuRadioItem>
            {agents
              .filter((a) => a.id !== viewerId)
              .map((agent) => (
                <DropdownMenuRadioItem key={agent.id} value={agent.id}>
                  {agent.name}
                </DropdownMenuRadioItem>
              ))}
            <DropdownMenuSeparator />
            <DropdownMenuRadioItem value="">{t("inbox.unassigned")}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {more && (
      <DropdownMenu>
        <DropdownMenuTrigger className={cn(buttonVariants({ variant: "outline", size: "icon" }), "size-8 data-[popup-open]:bg-muted data-[state=open]:bg-muted")} aria-label={t("ticket.more")}>
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-44">
          {can("link") && (
            <>
              <DropdownMenuItem onClick={() => setLinking(true)}>
                <Link2 className="size-4" />
                {detail.customer ? t("ticket.changeCustomer") : t("ticket.linkCustomer")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setChangingContact(true)}>
                <UserPen className="size-4" />
                {t("ticket.changeContact")}
              </DropdownMenuItem>
            </>
          )}
          {article && (
            <DropdownMenuItem onClick={() => setDraftingArticle(true)}>
              <FileText className="size-4" />
              {t("ai.article.draft")}
            </DropdownMenuItem>
          )}
          {runnable && (
            <>
              {(can("link") || article) && <DropdownMenuSeparator />}
              {actions.data!.map((action) => (
                <DropdownMenuItem key={action.name} onClick={() => setRunning(action)}>
                  <Zap className="size-4" />
                  {action.title}
                </DropdownMenuItem>
              ))}
              {can("spam") && <DropdownMenuSeparator />}
            </>
          )}
          {!can("spam") ? null : detail.ticket.status === "spam" ? (
            <DropdownMenuItem onClick={() => setStatus.mutate("open")}>
              <RotateCw className="size-4" />
              {t("ticket.notSpam")}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setStatus.mutate("spam")}>
              <Ban className="size-4" />
              {t("ticket.markSpam")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      )}
      <LinkCustomerDialog detail={detail} open={linking} onOpenChange={setLinking} />
      <ChangeContactDialog detail={detail} open={changingContact} onOpenChange={setChangingContact} />
      <ArticleDialog open={draftingArticle} onOpenChange={setDraftingArticle} from={{ ticketIds: [detail.ticket.id] }} />
      <RunActionDialog detail={detail} action={running} onClose={() => setRunning(null)} />
    </div>
  );
}

function Timeline({ detail, agents }: { detail: TicketDetail; agents: Agent[] }) {
  const { client, t, locale, viewerId } = useSupport();
  const agentName = (id: string | null) =>
    !id ? null : id === viewerId ? t("inbox.you") : agents.find((a) => a.id === id)?.name ?? t("ticket.formerAgent");

  // A reply already says who took the ticket and that it now waits on the customer; don't repeat it.
  const replies = detail.timeline.flatMap((e) =>
    e.type === "message" && e.message.kind === "outbound" && e.message.authorId ? [e.message] : []
  );
  const impliedByReply = (event: TimelineEvent) => {
    const selfAssigned = event.type === "assigned" && event.data.to === event.actorId;
    const nowWaiting = event.type === "status_changed" && event.data.to === "waiting";
    return (
      (selfAssigned || nowWaiting) &&
      replies.some(
        (m) => m.authorId === event.actorId && Math.abs(new Date(m.createdAt).getTime() - new Date(event.createdAt).getTime()) < 10_000
      )
    );
  };

  // Autopilot's send is marked on the reply itself. A flag raised by a client that no longer shows there still gets its line.
  const onItsMessage = (event: TimelineEvent) =>
    ((event.type === "autopilot_sent" || event.type === "autopilot_flagged" || event.type === "outreach_flagged" || event.type === "follow_up_sent") &&
      detail.timeline.some((e) => e.type === "message" && e.message.id === event.data.messageId)) ||
    // A message outreach sent on its own says so itself.
    (event.type === "ticket_started" && Boolean(client.ai) && detail.timeline.some((e) => e.type === "message" && outreachMark(detail, e.message)?.sent.id === event.id));

  // Messages that arrive while the ticket is open slide in; the ones there on load are simply there.
  const ids = detail.timeline.map((entry) => (entry.type === "message" ? entry.message.id : entry.event.id));
  const [seen] = useState(() => new Set(ids));
  const fresh = new Set(ids.filter((id) => !seen.has(id)));
  const arrive = "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-300";

  return (
    <ol className="divide-y overflow-hidden rounded-lg border bg-card" aria-label={t("ticket.conversation")}>
      {detail.timeline.filter((entry) => entry.type === "message" || !(impliedByReply(entry.event) || onItsMessage(entry.event))).map((entry) =>
        entry.type === "message" ? (
          <li key={entry.message.id} className={cn(fresh.has(entry.message.id) && arrive)}>
            <MessageCard message={entry.message} detail={detail} agents={agents} agentName={agentName} />
          </li>
        ) : (
          <li key={entry.event.id} className={cn("flex items-center gap-3 px-4 py-2 text-xs text-muted-foreground", fresh.has(entry.event.id) && arrive)}>
            <span className="flex w-7 shrink-0 justify-center" aria-hidden>
              <span className="size-1.5 rounded-full bg-muted-foreground/40" />
            </span>
            <span className="min-w-0 flex-1">{describeEvent(entry.event, t, locale, agentName)}</span>
            <time className="shrink-0 tabular-nums" dateTime={new Date(entry.event.createdAt).toISOString()}>
              {formatWhen(entry.event.createdAt, locale)}
            </time>
          </li>
        )
      )}
    </ol>
  );
}

function describeEvent(event: TimelineEvent, t: ReturnType<typeof useSupport>["t"], locale: string, agentName: (id: string | null) => string | null) {
  const actor = agentName(event.actorId) ?? t("ticket.events.system");
  const followUp = describeFollowUpEvent(event, t, locale, actor) ?? describeSlaEvent(event, t);
  if (followUp) return followUp;
  switch (event.type) {
    case "assigned": {
      const to = event.data.to as string | null;
      if (!to) return t("ticket.events.unassigned", { actor });
      if (to === event.actorId) return t("ticket.events.took", { actor });
      return t("ticket.events.assigned", { actor, assignee: agentName(to) ?? "" });
    }
    case "status_changed":
      if (event.data.by === "follow_ups") return t("followUps.events.solved");
      return t("ticket.events.status", { actor, status: t(`status.${event.data.to as TicketStatus}`) });
    case "customer_linked":
      return event.data.to ? t("ticket.events.linked", { actor }) : t("ticket.events.unlinked", { actor });
    case "reopened":
      return t("ticket.events.reopened");
    case "follow_up":
      return t("ticket.events.followUp", { number: String(event.data.number) });
    case "contact_changed":
      return t("ticket.events.contactChanged", { actor, address: String(event.data.address ?? "") });
    case "insight_changed": {
      const urgency = (event.data.urgency as { to?: string } | undefined)?.to;
      const topic = (event.data.topic as { to?: string } | undefined)?.to;
      if (urgency) return t("ticket.events.urgencyChanged", { actor, urgency: t(`ai.urgency.${urgency}`) });
      return t("ticket.events.topicChanged", { actor, topic: !topic || topic === "other" ? t("ai.otherTopic") : topic });
    }
    case "action_run": {
      const title = String(event.data.title ?? "");
      const status = event.data.status;
      const summary = typeof event.data.summary === "string" ? event.data.summary : "";
      const said = t(status === "succeeded" ? "ticket.events.actionRan" : status === "failed" ? "ticket.events.actionFailed" : "ticket.events.actionUnconfirmed", { actor, title });
      return summary ? `${said}: ${summary}` : said;
    }
    case "ticket_started":
      return event.actorId ? t("ticket.events.started", { actor }) : t("ticket.events.startedAuto");
    case "autopilot_sent":
      return t("ai.autopilot.sentBy", { topic: String(event.data.topic ?? "") });
    case "autopilot_flagged":
      return t("ticket.events.autopilotFlagged", { actor });
    case "outreach_flagged":
      return t("ticket.events.outreachFlagged", { actor });
    case "forwarded": {
      const from = event.data.from as { address: string; name?: string | null } | undefined;
      return t("ticket.events.forwarded", { actor: agentName(event.actorId) ?? from?.name ?? from?.address ?? actor });
    }
    default:
      return event.type;
  }
}

function MessageCard({
  message,
  detail,
  agents,
  agentName,
}: {
  message: TimelineMessage;
  detail: TicketDetail;
  agents: Agent[];
  agentName: (id: string | null) => string | null;
}) {
  const { client, t, locale } = useSupport();
  const canRetry = useCan()("reply");
  const [original, setOriginal] = useState(false);
  const retry = useTicketMutation(detail.ticket.id, () => client.retry({ messageId: message.id }));
  const translation = useMessageTranslation(message.id);
  const [saving, setSaving] = useState(false);

  if (message.auto && message.kind === "outbound") {
    return (
      <p className="flex items-center gap-3 px-4 py-2 text-xs text-muted-foreground">
        <span className="flex w-7 shrink-0 justify-center" aria-hidden>
          <span className="size-1.5 rounded-full bg-muted-foreground/40" />
        </span>
        <span className="min-w-0 flex-1">{t("ticket.autoReplySent")}</span>
        <span className="shrink-0 tabular-nums">{formatWhen(message.createdAt, locale)}</span>
      </p>
    );
  }

  // A reply nobody read first says so, to agents only: the customer sees a reply from the team.
  const autopilot = client.ai ? autopilotMark(detail, message) : null;
  const outreach = client.ai && !autopilot ? outreachMark(detail, message) : null;
  const followUp = !autopilot && !outreach ? followUpMark(detail, message) : null;
  const author =
    message.kind === "inbound"
      ? message.from?.name || message.from?.address || contactLabel(detail.contact)
      : autopilot
        ? t("ai.autopilot.name")
        : outreach
          ? message.from?.name || t("ticket.events.system")
          : agentName(message.authorId) ?? message.from?.name ?? t("ticket.formerAgent");
  // Initials come from the real name even when the label says "You".
  const avatarName =
    message.kind === "inbound" ? author : agents.find((a) => a.id === message.authorId)?.name ?? author;
  // Only offer the full message when it shows something more: quoted history, or layout and images.
  const hasMore =
    message.kind === "inbound" &&
    ((message.fullText !== null && message.fullText.trim() !== message.text.trim()) ||
      (message.html !== null && /<(table|img)\b/i.test(message.html)));
  const failed = message.deliveryStatus === "failed";
  // Offered only when the customer writes in another language than the agent reads.
  const foreign = client.ai && message.kind === "inbound" ? foreignLanguage(detail, locale) : null;
  // A reply that reached the customer can become an answer the whole team reuses.
  const reusable = Boolean(client.ai?.saveApprovedAnswer) && message.kind === "outbound" && !failed && message.text.trim().length > 0 && !autopilot?.flagged;

  return (
    <article
      className={cn(
        "grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 px-4 py-4",
        message.kind === "note" && "bg-muted/50",
        failed && "bg-destructive/5"
      )}
    >
      <AgentAvatar
        name={avatarName}
        className={cn("size-7 text-[10px]", message.kind === "inbound" && "bg-muted text-foreground/70", message.kind === "note" && "bg-background text-foreground/70 ring-1 ring-border")}
      />
      <div className="min-w-0">
      <header className="mb-1.5 flex min-h-7 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        <bdi className="text-sm font-medium text-foreground">{author}</bdi>
        {message.kind === "note" && (
          <span className="inline-flex items-center gap-1 rounded-md border bg-background px-1.5 py-px font-medium text-foreground/80">
            <Lock className="size-3" aria-hidden />
            {t("ticket.note")}
          </span>
        )}
        {message.kind === "inbound" && message.from && message.from.name && <bdi dir="ltr" className="truncate">{message.from.address}</bdi>}
        {message.source === "portal" && <span>{t("ticket.viaPortal")}</span>}
        <time className="ms-auto tabular-nums" dateTime={new Date(message.createdAt).toISOString()} title={new Date(message.createdAt).toLocaleString(locale)}>
          {formatTimestamp(message.createdAt, locale)}
        </time>
      </header>

      {translation.text !== null ? (
        <MessageText text={translation.text} />
      ) : original && message.html ? (
        <EmailFrame html={message.html} showImagesLabel={t("ticket.showImages")} />
      ) : (
        <MessageText text={original && message.fullText ? message.fullText : message.text} />
      )}

      {message.attachments.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {message.attachments.map((file) => (
            <AttachmentChip key={file.id} file={file} locale={locale} getUrl={() => client.attachmentUrl({ id: file.id })} />
          ))}
        </div>
      )}

      {(hasMore || failed || foreign || reusable || autopilot || outreach || followUp) && (
        <footer className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
          {followUp && <FollowUpMark sent={followUp} />}
          {autopilot && <AutopilotMark detail={detail} sent={autopilot.sent} flagged={autopilot.flagged} agentName={agentName} />}
          {outreach && <OutreachMark detail={detail} sent={outreach.sent} flagged={outreach.flagged} agentName={agentName} />}
          {reusable && (
            <>
              <button type="button" className="text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setSaving(true)}>
                {t("ai.answers.saveReply")}
              </button>
              <ApprovedAnswerDialog open={saving} onOpenChange={setSaving} from={{ ticketId: detail.ticket.id, text: message.text }} />
            </>
          )}
          {foreign && (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              {translation.text !== null && <span>{t("ai.translatedFrom", { language: languageName(foreign, locale) })}</span>}
              <button type="button" className="underline underline-offset-2 hover:text-foreground disabled:opacity-60" disabled={translation.pending} onClick={translation.toggle}>
                {translation.text !== null ? t("ai.showUntranslated") : t("ai.translate")}
              </button>
              {translation.failed && <span className="text-destructive">{t("ai.failed")}</span>}
            </span>
          )}
          {hasMore && translation.text === null && (
            <button type="button" className="text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setOriginal((v) => !v)}>
              {original ? t("ticket.showReply") : t("ticket.showOriginal")}
            </button>
          )}
          {failed && (
            <span role="alert" className="inline-flex flex-wrap items-center gap-2 text-destructive">
              <AlertCircle className="size-3.5" aria-hidden />
              {t("ticket.notDelivered")}
              {message.deliveryError && <span className="text-muted-foreground">{message.deliveryError}</span>}
              {canRetry && (
                <Button variant="outline" size="sm" className="h-7" disabled={retry.isPending} onClick={() => retry.mutate(undefined)}>
                  {t("actions.retry")}
                </Button>
              )}
            </span>
          )}
        </footer>
      )}
      </div>
    </article>
  );
}

function CustomerSidebar({ detail }: { detail: TicketDetail }) {
  const { t, locale, customerPanel, ticketHref } = useSupport();
  const [linking, setLinking] = useState(false);
  const [changing, setChanging] = useState(false);
  const heading = "text-xs font-medium text-muted-foreground";

  return (
    <aside className="space-y-4 @3xl:sticky @3xl:top-6">
      {customerPanel?.(detail)}
      <div className="divide-y rounded-lg border bg-card">
        <section className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className={heading}>{t("ticket.contact")}</h2>
            <button
              type="button"
              onClick={() => setChanging(true)}
              className="rounded-sm text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {t("ticket.changeContact")}
            </button>
            <ChangeContactDialog detail={detail} open={changing} onOpenChange={setChanging} />
          </div>
          <div className="flex items-center gap-3">
            <AgentAvatar name={contactLabel(detail.contact)} className="size-9 bg-muted text-xs text-foreground/70" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">
                <bdi>{contactLabel(detail.contact)}</bdi>
              </p>
              <ul className="text-xs text-muted-foreground">
                {detail.contact.identities.map((identity) => (
                  <li key={`${identity.kind}:${identity.value}`} dir="ltr" lang="en" className="truncate text-start" title={identity.value}>
                    {identity.value}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {!detail.customer && (
            <div className="space-y-2 rounded-md border border-dashed p-3">
              <UnknownSenderBadge />
              <p className="text-sm text-muted-foreground">{t("ticket.unknownSenderHelp")}</p>
              <Button variant="outline" size="sm" onClick={() => setLinking(true)}>
                {t("ticket.linkCustomer")}
              </Button>
              <LinkCustomerDialog detail={detail} open={linking} onOpenChange={setLinking} />
            </div>
          )}
          {/* A new conversation with the same person: something else to tell them, apart from this ticket. */}
          {detail.contact.identities[0] && (
            <NewTicketButton
              start={{ customer: detail.customer, contact: { id: detail.contact.id, name: detail.contact.name, address: detail.contact.identities[0].value } }}
            />
          )}
        </section>

        <TicketTags detail={detail} />
        <TicketFields detail={detail} />
        <TicketSla detail={detail} />

        {detail.accountFacts && detail.accountFacts.length > 0 && (
          <section className="p-4">
            <h2 className={heading}>{detail.customer?.name ?? t("ticket.account")}</h2>
            <dl className="mt-2.5 space-y-2 text-sm">
              {detail.accountFacts.map((fact) => (
                <div key={fact.label} className="flex justify-between gap-3">
                  <dt className="min-w-0 text-muted-foreground">{fact.label}</dt>
                  {/* The value keeps at least 60% of the row, so a long label wraps instead of squeezing it to a letter a line. */}
                  <dd dir="auto" className="max-w-[60%] shrink-0 text-end break-words tabular-nums">
                    {fact.url ? (
                      <a href={fact.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                        {fact.value}
                      </a>
                    ) : (
                      fact.value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {detail.previousTickets.length > 0 && (
          <section className="p-2">
            <h2 className={cn(heading, "px-2 pt-2 pb-1")}>{t("ticket.previous")}</h2>
            <ul>
              {detail.previousTickets.map((previous) => (
                <li key={previous.id}>
                  <Link
                    href={ticketHref(previous.id)}
                    className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                    title={t(`status.${previous.status}`)}
                  >
                    <StatusIcon status={previous.status} />
                    <span className="sr-only">{t(`status.${previous.status}`)}</span>
                    <span dir="auto" className="min-w-0 flex-1 truncate">
                      {previous.subject || t("inbox.noSubject")}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatWhen(previous.lastMessageAt, locale)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </aside>
  );
}
