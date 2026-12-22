"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CornerDownLeft, Inbox, ListChecks, Lock, MessageSquare, RotateCw, Search, Settings2, Sparkles, User, UserMinus, Users } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator, CommandShortcut } from "@/components/ui/command";
import { useSupport, useCan } from "./provider";
import type { TicketDetail, TicketStatus } from "./client";
import { contactLabel } from "./format";
import { AgentAvatar, COMMAND_EVENT, COMPOSE_EVENT, StatusIcon, withParams } from "./parts";
import { MACRO_EVENT, useMacros } from "./macros";

/**
 * Cmd/Ctrl+K: every action the signed-in agent's role allows, from anywhere on the inbox or a
 * ticket. Views, ticket search, and, with a ticket open, reply, note, assign, status and spam.
 * `SupportInbox`, `SupportTicket` and `SupportWorkspace` mount it themselves; render it yourself
 * only on a screen of your own.
 */
export function SupportCommandMenu({ ticketId = null }: { ticketId?: string | null }) {
  const { client, t, viewerId, inboxHref, ticketHref, aiSettingsHref } = useSupport();
  const can = useCan();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<"root" | "assign" | "macro">("root");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onOpen = () => setOpen(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener(COMMAND_EVENT, onOpen);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(COMMAND_EVENT, onOpen);
    };
  }, []);
  // Each opening starts fresh.
  useEffect(() => {
    if (open) return;
    setPage("root");
    setQuery("");
    setSearch("");
  }, [open]);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);

  const detail = useQuery({
    queryKey: ["support", "ticket", ticketId],
    queryFn: () => client.getTicket(ticketId!),
    enabled: Boolean(ticketId),
  }).data as TicketDetail | undefined;
  const agents = useQuery({ queryKey: ["support", "agents"], queryFn: () => client.listAgents(), staleTime: 5 * 60_000, enabled: open });
  const macros = useMacros(open && Boolean(ticketId)).data;
  const results = useQuery({
    queryKey: ["support", "command", "search", search],
    queryFn: () => client.listTickets({ search, page: 1, pageSize: 6 }),
    enabled: open && page === "root" && search.length >= 2,
    staleTime: 30_000,
  });

  const settle = () => {
    queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
    queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
    queryClient.invalidateQueries({ queryKey: ["support", "counts"] });
  };
  const setStatus = useMutation({ mutationFn: (status: TicketStatus) => client.setStatus({ ticketId: ticketId!, status }), onSettled: settle });
  const assign = useMutation({ mutationFn: (assigneeId: string | null) => client.assign({ ticketId: ticketId!, assigneeId }), onSettled: settle });

  const run = (action: () => void) => {
    setOpen(false);
    action();
  };
  const go = (params: Record<string, string | null>) => run(() => router.push(withParams(inboxHref, { status: null, assignee: null, q: null, customer: null, page: null, ...params })));
  const compose = (mode: "reply" | "note") => run(() => requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(COMPOSE_EVENT, { detail: mode }))));
  // The reply box applies it, so reply text lands there for the agent to read and send.
  const applyMacro = (id: string) => run(() => requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(MACRO_EVENT, { detail: id }))));

  const status = detail?.ticket.status;
  const replyable = detail && status !== "spam" && !detail.replyBlockedReason && can("reply");
  const views: { label: string; params: Record<string, string | null>; status?: TicketStatus; icon?: typeof Inbox }[] = [
    { label: t("status.open"), params: {}, status: "open" },
    { label: t("status.waiting"), params: { status: "waiting" }, status: "waiting" },
    { label: t("status.solved"), params: { status: "solved" }, status: "solved" },
    { label: t("inbox.me"), params: { assignee: "me" }, icon: User },
    { label: t("inbox.unassigned"), params: { assignee: "none" }, icon: UserMinus },
    ...(client.ai?.listOutreach ? [{ label: t("status.outreach"), params: { status: "outreach" }, icon: Sparkles }] : []),
    { label: t("status.spam"), params: { status: "spam" }, status: "spam" as const },
  ];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="top-[20%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>{t("command.title")}</DialogTitle>
          <DialogDescription>{t("command.description")}</DialogDescription>
        </DialogHeader>
        <Command
          className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
          onKeyDown={(e) => {
            if (page !== "root" && (e.key === "Escape" || (e.key === "Backspace" && !query))) {
              e.preventDefault();
              setPage("root");
            }
          }}
        >
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={page === "assign" ? t("command.assignPlaceholder") : page === "macro" ? t("command.macroPlaceholder") : detail ? t("command.placeholderTicket", { number: String(detail.ticket.number) }) : t("command.placeholder")}
          />
          <CommandList className="max-h-[min(24rem,60svh)]">
            <CommandEmpty>{t("command.empty")}</CommandEmpty>
            {page === "macro" ? (
              <CommandGroup heading={t("command.macros")}>
                {macros?.map((macro) => (
                  <CommandItem key={macro.id} value={`${macro.name} ${macro.id}`} onSelect={() => applyMacro(macro.id)}>
                    <ListChecks />
                    <span className="truncate">{macro.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : page === "assign" ? (
              <CommandGroup heading={t("command.assignTo")}>
                <CommandItem value={`me ${t("ticket.assignToMe")}`} onSelect={() => run(() => assign.mutate(viewerId))}>
                  <User />
                  {t("ticket.assignToMe")}
                </CommandItem>
                {agents.data
                  ?.filter((agent) => agent.id !== viewerId)
                  .map((agent) => (
                    <CommandItem key={agent.id} value={agent.name} onSelect={() => run(() => assign.mutate(agent.id))}>
                      <AgentAvatar name={agent.name} className="size-4 text-[8px]" />
                      {agent.name}
                    </CommandItem>
                  ))}
                {detail?.ticket.assigneeId && (
                  <CommandItem value={t("inbox.unassigned")} onSelect={() => run(() => assign.mutate(null))}>
                    <UserMinus />
                    {t("command.unassign")}
                  </CommandItem>
                )}
              </CommandGroup>
            ) : (
              <>
                {detail && (
                  <CommandGroup heading={t("command.thisTicket", { number: String(detail.ticket.number) })}>
                    {replyable && (
                      <CommandItem value={t("shortcuts.writeReply")} onSelect={() => compose("reply")}>
                        <MessageSquare />
                        {t("shortcuts.writeReply")}
                        <CommandShortcut>R</CommandShortcut>
                      </CommandItem>
                    )}
                    {can("note") && (
                      <CommandItem value={t("shortcuts.writeNote")} onSelect={() => compose("note")}>
                        <Lock />
                        {t("shortcuts.writeNote")}
                        <CommandShortcut>N</CommandShortcut>
                      </CommandItem>
                    )}
                    {can("status") && status !== "spam" &&
                      (["solved", "waiting", "open"] as const)
                        .filter((value) => value !== status)
                        .map((value) => (
                          <CommandItem key={value} value={t(`command.status.${value}`)} onSelect={() => run(() => setStatus.mutate(value))}>
                            <StatusIcon status={value} />
                            {t(`command.status.${value}`)}
                            {value === "solved" && <CommandShortcut>E</CommandShortcut>}
                          </CommandItem>
                        ))}
                    {can("assign") && detail.ticket.assigneeId !== viewerId && (
                      <CommandItem value={t("command.assignMe")} onSelect={() => run(() => assign.mutate(viewerId))}>
                        <User />
                        {t("command.assignMe")}
                      </CommandItem>
                    )}
                    {can("assign") && (
                      <CommandItem
                        value={t("command.assignOther")}
                        onSelect={() => {
                          setPage("assign");
                          setQuery("");
                        }}
                      >
                        <Users />
                        {t("command.assignOther")}
                      </CommandItem>
                    )}
                    {status !== "spam" && Boolean(macros?.length) && (
                      <CommandItem
                        value={t("command.applyMacro")}
                        onSelect={() => {
                          setPage("macro");
                          setQuery("");
                        }}
                      >
                        <ListChecks />
                        {t("command.applyMacro")}
                      </CommandItem>
                    )}
                    {detail.customer && (
                      <CommandItem value={t("command.customerTickets", { name: detail.customer.name })} onSelect={() => go({ status: "all", customer: detail.customer!.id })}>
                        <Inbox />
                        {t("command.customerTickets", { name: detail.customer.name })}
                      </CommandItem>
                    )}
                    {can("spam") &&
                      (status === "spam" ? (
                        <CommandItem value={t("ticket.notSpam")} onSelect={() => run(() => setStatus.mutate("open"))}>
                          <RotateCw />
                          {t("ticket.notSpam")}
                        </CommandItem>
                      ) : (
                        <CommandItem value={t("ticket.markSpam")} onSelect={() => run(() => setStatus.mutate("spam"))}>
                          <Ban />
                          {t("ticket.markSpam")}
                        </CommandItem>
                      ))}
                  </CommandGroup>
                )}
                {search.length >= 2 && (
                  <CommandGroup heading={t("command.tickets")}>
                    {results.data?.items.map((item) => (
                      // The server already matched these, so cmdk's own filter is told they match too.
                      <CommandItem key={item.id} value={`${item.id} ${item.subject ?? ""}`} keywords={[query]} onSelect={() => run(() => router.push(ticketHref(item.id)))}>
                        <StatusIcon status={item.status} />
                        <span className="min-w-0 flex-1 truncate" dir="auto">
                          {item.subject || t("inbox.noSubject")}
                        </span>
                        <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">
                          <bdi>{item.customer?.name ?? contactLabel(item.contact)}</bdi>
                        </span>
                      </CommandItem>
                    ))}
                    <CommandItem value={`search ${query}`} keywords={[query]} onSelect={() => go({ status: "all", q: search })}>
                      <Search />
                      {t("command.searchAll", { query: search })}
                      <CommandShortcut>
                        <CornerDownLeft className="size-3" />
                      </CommandShortcut>
                    </CommandItem>
                  </CommandGroup>
                )}
                {detail && <CommandSeparator />}
                <CommandGroup heading={t("command.goTo")}>
                  {views.map((view) => {
                    const Icon = view.icon;
                    return (
                      <CommandItem key={view.label} value={`${t("command.go")} ${view.label}`} onSelect={() => go(view.params)}>
                        {view.status ? <StatusIcon status={view.status} /> : Icon ? <Icon /> : null}
                        {view.label}
                      </CommandItem>
                    );
                  })}
                  {aiSettingsHref && client.ai && (
                    <CommandItem value={`${t("command.go")} ${t("command.aiSettings")}`} onSelect={() => run(() => router.push(aiSettingsHref))}>
                      <Settings2 />
                      {t("command.aiSettings")}
                    </CommandItem>
                  )}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
