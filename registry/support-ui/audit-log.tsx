"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, Download, Loader2, ScrollText } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSupport, type Translate } from "./provider";
import type { AuditEntry, AuditFilters, AuditSettings } from "./client";
import { formatTimestamp } from "./format";
import { ScreenState } from "./parts";

/** The action filter: each option is an action, or a group of them (ending in "."). */
const GROUPS = [
  ["ticket", "ticket."],
  ["ticket_viewed", "ticket.viewed"],
  ["reply", "reply."],
  ["settings", "settings."],
  ["autopilot", "autopilot."],
  ["outreach", "outreach."],
  ["action", "action."],
  ["answer", "answer."],
  ["macro", "macro."],
  ["saved_reply", "saved_reply."],
  ["field", "field."],
  ["customer", "customer."],
  ["access", "access."],
  ["audit", "audit."],
] as const;
const ACTORS = ["system", "autopilot", "follow-ups"] as const;
const ALL = "all";

/**
 * Who did what, newest first: filters, pages of 50, a CSV export (which is itself recorded) and
 * how long entries are kept. For admins: shown when the client has `listAudit`.
 */
export function SupportAuditLog() {
  const { client, t, locale } = useSupport();
  const [actor, setActor] = useState<string>(ALL);
  const [action, setAction] = useState<string>(ALL);
  const [target, setTarget] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // The cursors of the pages before this one, so Newer goes back.
  const [pages, setPages] = useState<(string | null)[]>([null]);
  const cursor = pages.at(-1) ?? null;

  const filters: AuditFilters = {
    ...(actor !== ALL ? { actor } : {}),
    ...(action !== ALL ? { action } : {}),
    ...(target.trim() ? { target: target.trim() } : {}),
    ...(from ? { from: new Date(`${from}T00:00:00`) } : {}),
    ...(to ? { to: new Date(`${to}T23:59:59.999`) } : {}),
  };
  const key = JSON.stringify(filters);
  useEffect(() => setPages([null]), [key]);

  const agents = useQuery({ queryKey: ["support", "agents"], queryFn: () => client.listAgents(), staleTime: 5 * 60_000 });
  const entries = useQuery({
    queryKey: ["support", "audit", key, cursor],
    queryFn: () => client.listAudit!({ ...filters, cursor }),
    enabled: Boolean(client.listAudit),
  });
  const exported = useMutation({
    mutationFn: () => client.exportAudit!(filters),
    onSuccess: (file) => {
      const url = URL.createObjectURL(new Blob([file.csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = file.filename;
      link.click();
      URL.revokeObjectURL(url);
    },
  });

  if (!client.listAudit) return null;
  const actorLabel = (value: string) =>
    value === ALL ? t("audit.everyone") : (ACTORS as readonly string[]).includes(value) ? t(`audit.actors.${value}`) : agents.data?.find((a) => a.id === value)?.name ?? value;
  const actionLabel = (value: string) => (value === ALL ? t("audit.everything") : t(`audit.groups.${GROUPS.find(([, v]) => v === value)?.[0] ?? "ticket"}`));
  const items = entries.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-3 rounded-lg border bg-card p-3">
        <Field label={t("audit.who")} htmlFor="support-audit-who">
          <Select value={actor} onValueChange={(value) => setActor(String(value))}>
            <SelectTrigger id="support-audit-who" className="h-8 w-44 data-[size=default]:h-8">
              <SelectValue>{actorLabel(actor)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("audit.everyone")}</SelectItem>
              {(agents.data ?? []).map((agent) => (
                <SelectItem key={agent.id} value={agent.id}>
                  {agent.name}
                </SelectItem>
              ))}
              {ACTORS.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`audit.actors.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("audit.what")} htmlFor="support-audit-what">
          <Select value={action} onValueChange={(value) => setAction(String(value))}>
            <SelectTrigger id="support-audit-what" className="h-8 w-48 data-[size=default]:h-8">
              <SelectValue>{actionLabel(action)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("audit.everything")}</SelectItem>
              {GROUPS.map(([name, value]) => (
                <SelectItem key={value} value={value}>
                  {t(`audit.groups.${name}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("audit.target")} htmlFor="support-audit-target">
          <Input id="support-audit-target" value={target} onChange={(e) => setTarget(e.target.value)} className="h-8 w-64 font-mono text-xs" spellCheck={false} />
        </Field>
        <Field label={t("audit.from")} htmlFor="support-audit-from">
          <Input id="support-audit-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36" />
        </Field>
        <Field label={t("audit.to")} htmlFor="support-audit-to">
          <Input id="support-audit-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-8 w-36" />
        </Field>
        {client.exportAudit && (
          <Button type="button" variant="outline" size="sm" className="ms-auto" disabled={exported.isPending} onClick={() => exported.mutate()}>
            {exported.isPending ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            {t("audit.export")}
          </Button>
        )}
      </div>
      {exported.error && <p className="text-sm text-destructive">{message(exported.error, t("errors.load"))}</p>}
      {exported.data?.truncated && <p className="text-sm text-muted-foreground">{t("audit.exportTruncated", { rows: exported.data.rows })}</p>}

      {entries.error ? (
        <div className="rounded-lg border bg-card">
          <ScreenState
            icon={AlertCircle}
            tone="error"
            title={message(entries.error, t("errors.load"))}
            action={
              <Button variant="outline" size="sm" onClick={() => entries.refetch()}>
                {t("actions.retry")}
              </Button>
            }
          />
        </div>
      ) : !entries.data ? (
        <div className="divide-y overflow-hidden rounded-lg border bg-card" aria-busy>
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="flex items-center gap-6 px-4 py-3">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3.5 w-48" />
            </div>
          ))}
        </div>
      ) : items.length ? (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b bg-card text-start text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 text-start font-medium">{t("audit.when")}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t("audit.who")}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t("audit.what")}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t("audit.details")}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t("audit.source")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((entry) => (
                <tr key={entry.id} className="align-top transition-colors hover:bg-muted/40">
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-muted-foreground">{formatTimestamp(entry.at, locale)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    <bdi className={cn(entry.actor === "agent" || entry.actor === "email" ? "font-medium" : "text-muted-foreground")}>{who(entry, t)}</bdi>
                  </td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{t(`audit.actions.${entry.action}`)}</p>
                    {entry.targetId && (
                      <p className="font-mono text-xs text-muted-foreground" title={entry.targetType ?? undefined}>
                        {entry.targetId}
                      </p>
                    )}
                  </td>
                  <td className="max-w-md px-4 py-2.5 text-xs text-muted-foreground">
                    <span className="line-clamp-3 break-words" title={JSON.stringify(entry.data)}>
                      {describe(entry.data, t)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-muted-foreground" title={entry.userAgent ?? undefined}>
                    {entry.ip ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed">
          <ScreenState icon={ScrollText} title={t("audit.empty")} />
        </div>
      )}

      {(pages.length > 1 || entries.data?.next) && (
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" disabled={pages.length < 2 || entries.isFetching} onClick={() => setPages(pages.slice(0, -1))}>
            {t("audit.newer")}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={!entries.data?.next || entries.isFetching} onClick={() => setPages([...pages, entries.data!.next])}>
            {t("audit.older")}
          </Button>
        </div>
      )}

      {client.getAuditSettings && client.updateAuditSettings && <Settings />}
    </div>
  );
}

function Settings() {
  const { client, t } = useSupport();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ["support", "audit-settings"], queryFn: () => client.getAuditSettings!() });
  const [form, setForm] = useState<{ retentionDays: string; views: boolean } | null>(null);
  const saved = settings.data;
  useEffect(() => {
    if (saved) setForm((current) => current ?? { retentionDays: String(saved.retentionDays), views: saved.views });
  }, [saved]);
  const save = useMutation({
    mutationFn: (input: AuditSettings) => client.updateAuditSettings!(input),
    onSuccess: (next) => {
      queryClient.setQueryData(["support", "audit-settings"], next);
      setForm({ retentionDays: String(next.retentionDays), views: next.views });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["support", "audit"] }),
  });
  if (!saved || !form) return settings.error ? null : <Skeleton className="h-40 max-w-2xl" />;

  const days = Number(form.retentionDays);
  const valid = Number.isInteger(days) && days >= 30 && days <= 3650;
  const dirty = days !== saved.retentionDays || form.views !== saved.views;
  const change = (patch: Partial<typeof form>) => {
    save.reset();
    setForm({ ...form, ...patch });
  };

  return (
    <section className="max-w-2xl space-y-5 border-t pt-8">
      <h2 className="text-base font-semibold tracking-tight">{t("audit.settings.heading")}</h2>
      <div className="space-y-1">
        <label htmlFor="support-audit-retention" className="text-sm font-medium">
          {t("audit.settings.retention")}
        </label>
        <p className="text-sm text-muted-foreground">{t("audit.settings.retentionHelp")}</p>
        <div className="flex items-center gap-2 pt-1 text-sm">
          <Input
            id="support-audit-retention"
            type="number"
            min={30}
            max={3650}
            value={form.retentionDays}
            onChange={(e) => change({ retentionDays: e.target.value })}
            className="h-9 w-24 tabular-nums"
            aria-invalid={!valid}
          />
          <span className="text-muted-foreground">{t("audit.settings.days")}</span>
        </div>
      </div>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <label htmlFor="support-audit-views" className="text-sm font-medium">
            {t("audit.settings.views")}
          </label>
          <p className="text-sm text-muted-foreground">{t("audit.settings.viewsHelp")}</p>
        </div>
        <Switch id="support-audit-views" checked={form.views} onCheckedChange={(views) => change({ views: Boolean(views) })} />
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" disabled={!dirty || !valid || save.isPending} onClick={() => save.mutate({ retentionDays: days, views: form.views })}>
          {save.isPending && <Loader2 className="size-4 animate-spin" />}
          {t("audit.settings.save")}
        </Button>
        {save.isSuccess && !dirty && (
          <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
            <Check className="size-4" />
            {t("audit.settings.saved")}
          </span>
        )}
        {save.error && <span className="text-sm text-destructive">{message(save.error, t("errors.send"))}</span>}
      </div>
    </section>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

function who(entry: AuditEntry, t: Translate) {
  if (entry.actor === "system" || entry.actor === "autopilot" || entry.actor === "follow-ups") return t(`audit.actors.${entry.actor}`);
  const name = entry.agent?.name ?? (entry.agentId ? t("audit.unknownAgent", { id: entry.agentId }) : "");
  return entry.actor === "email" ? t("audit.byEmail", { name }) : name;
}

/** `{ status: { from: "open", to: "solved" } }` reads "status: open → solved"; anything else "key: value". */
function describe(data: Record<string, unknown>, t: Translate): string {
  const value = (v: unknown): string => {
    if (v === null || v === undefined || v === "") return t("audit.none");
    if (typeof v === "object" && !Array.isArray(v) && "characters" in v) return t("audit.characters", { count: Number((v as { characters: unknown }).characters) });
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  };
  return Object.entries(data)
    .map(([key, v]) =>
      v && typeof v === "object" && !Array.isArray(v) && "from" in v && "to" in v
        ? `${key}: ${value((v as { from: unknown }).from)} → ${value((v as { to: unknown }).to)}`
        : `${key}: ${value(v)}`
    )
    .join(" · ");
}

const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
