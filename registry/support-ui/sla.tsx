"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowUp, Check, Loader2, Plus, Timer, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ScreenState } from "./parts";
import { useSupport } from "./provider";
import type { BusinessHours, DateLike, OpeningRange, SlaClock, SlaSettings, SlaTarget, SlaTargets, TicketDetail, TimelineEvent, Urgency } from "./client";
import { formatSendAt, formatSpan } from "./format";

const TARGETS: SlaTarget[] = ["firstReply", "nextReply", "resolution"];
const URGENCIES: Urgency[] = ["low", "normal", "high", "urgent"];
/** Monday first on screen; the data is Sunday first, as `Date.getDay()`. */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WARN_CHOICES = [50, 75, 80, 90];
const MINUTE = 60_000;

type T = ReturnType<typeof useSupport>["t"];

const ms = (value: DateLike) => new Date(value).getTime();
const span = (minutes: number, locale: string) => formatSpan(Math.abs(minutes) * MINUTE, locale);

// ------------------------------------------------------------------ the list and the ticket

/**
 * The SLA mark on a ticket's row: the target due soonest and the time left, or that one was
 * missed. Destructive when missed, muted otherwise.
 */
export function SlaBadge({ sla }: { sla: SlaClock | null | undefined }) {
  const { t, locale } = useSupport();
  if (!sla?.dueAt) return null;
  const target = t(`sla.targets.${sla.target}`);
  const missed = sla.state === "breached";
  const left = ms(sla.dueAt) - Date.now();
  const title = missed ? t("sla.badgeMissed", { target }) : t("sla.badge", { target, when: formatSendAt(sla.dueAt, locale) });
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-px text-[11px] tabular-nums",
        missed ? "border-destructive/40 text-destructive" : "text-muted-foreground"
      )}
      title={title}
    >
      <Timer className="size-3" aria-hidden />
      <span>{missed ? t("sla.missed") : formatSpan(Math.max(MINUTE, left), locale)}</span>
      <span className="sr-only">{title}</span>
    </span>
  );
}

/** The ticket sidebar's SLA section: each target and where it stands. Nothing while SLAs are off. */
export function TicketSla({ detail }: { detail: TicketDetail }) {
  const { t, locale } = useSupport();
  const sla = detail.sla;
  if (!sla?.clocks.length) return null;
  return (
    <section className="space-y-2.5 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-xs font-medium text-muted-foreground">{t("sla.heading")}</h2>
        {sla.rule && (
          <span dir="auto" className="truncate text-xs text-muted-foreground">
            {t("sla.rule", { name: sla.rule })}
          </span>
        )}
      </div>
      <dl className="space-y-2 text-sm">
        {sla.clocks.map((clock) => (
          <div key={clock.target} className="flex items-start justify-between gap-3">
            <dt className="min-w-0">
              <span className="block">{t(`sla.targets.${clock.target}`)}</span>
              {clock.minutes !== null && <span className="block text-xs text-muted-foreground">{t("sla.target", { time: span(clock.minutes, locale) })}</span>}
            </dt>
            <dd className="shrink-0 text-end tabular-nums">
              <ClockState clock={clock} t={t} locale={locale} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ClockState({ clock, t, locale }: { clock: SlaClock; t: T; locale: string }) {
  if (clock.state === "breached") {
    return (
      <span className="block text-destructive" title={clock.breachedAt ? t("sla.missedAt", { when: formatSendAt(clock.breachedAt, locale) }) : undefined}>
        {t("sla.missed")}
      </span>
    );
  }
  if (clock.state === "met") return <span className="inline-flex items-center gap-1 text-muted-foreground"><Check className="size-3.5" aria-hidden />{t("sla.met")}</span>;
  if (clock.state === "paused") return <span className="text-muted-foreground" title={t("sla.pausedHelp")}>{t("sla.paused")}</span>;
  return (
    <>
      <span className="block">{t("sla.left", { time: span(clock.leftMinutes ?? 0, locale) })}</span>
      {clock.dueAt && <span className="block text-xs text-muted-foreground">{t("sla.due", { when: formatSendAt(clock.dueAt, locale) })}</span>}
    </>
  );
}

/** The timeline's line for a missed target, and for an urgency raised because of it. Null for other events. */
export function describeSlaEvent(event: TimelineEvent, t: T) {
  if (event.type === "sla_breached") return t("ticket.events.slaBreached", { target: t(`sla.targets.${String(event.data.target)}`) });
  const raised = event.type === "insight_changed" && event.data.by === "sla" ? (event.data.urgency as { to?: string } | undefined)?.to : null;
  return raised ? t("ticket.events.urgencyRaised", { urgency: t(`ai.urgency.${raised}`) }) : null;
}

// ------------------------------------------------------------------ settings

/**
 * Business hours and SLA targets: when your team is open, and how fast each ticket should be
 * answered and solved. Shown when the client has the four methods; saving needs "settings".
 */
export function SupportSlaSettings() {
  const { client } = useSupport();
  if (!client.getBusinessHours || !client.getSlaSettings) return null;
  return (
    <div className="max-w-3xl space-y-12">
      <BusinessHoursForm />
      <SlaTargetsForm />
    </div>
  );
}

/** A form over one saved value: loaded once, edited locally, saved with its own button. */
function useSettingsForm<V>(key: string, load: (() => Promise<V>) | undefined, update: ((value: V) => Promise<V>) | undefined) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["support", key], queryFn: () => load!(), enabled: Boolean(load) });
  const [form, setForm] = useState<V | null>(null);
  const saved = query.data;
  useEffect(() => {
    if (saved) setForm((current) => current ?? saved);
  }, [saved]);
  const save = useMutation({
    mutationFn: (value: V) => update!(value),
    onSuccess: (next) => {
      setForm(next);
      queryClient.setQueryData(["support", key], next);
      queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
      queryClient.invalidateQueries({ queryKey: ["support", "ticket"] });
    },
  });
  return { query, form, setForm, saved, save, dirty: Boolean(form && saved && JSON.stringify(form) !== JSON.stringify(saved)) };
}

function LoadError({ retry }: { retry: () => void }) {
  const { t } = useSupport();
  return (
    <div className="rounded-lg border bg-card">
      <ScreenState
        icon={AlertCircle}
        tone="error"
        title={t("errors.load")}
        action={
          <Button variant="outline" size="sm" onClick={retry}>
            {t("actions.retry")}
          </Button>
        }
      />
    </div>
  );
}

function SaveBar({ label, dirty, save }: { label: string; dirty: boolean; save: { isPending: boolean; isSuccess: boolean; error: unknown; run: () => void } }) {
  const { t } = useSupport();
  return (
    <div className="flex flex-wrap items-center gap-3 border-t pt-4">
      <Button type="button" disabled={!dirty || save.isPending} onClick={save.run}>
        {save.isPending && <Loader2 className="size-4 animate-spin" />}
        {label}
      </Button>
      {save.isSuccess && !dirty && (
        <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
          <Check className="size-4" />
          {t("sla.settings.saved")}
        </span>
      )}
      {Boolean(save.error) && <span className="text-sm text-destructive">{save.error instanceof Error && save.error.message ? save.error.message : t("errors.send")}</span>}
    </div>
  );
}

function Toggle({ id, label, help, checked, onChange, disabled }: { id: string; label: string; help: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3.5">
      <div className="space-y-1">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p className="text-sm text-muted-foreground">{help}</p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={(value) => onChange(Boolean(value))} />
    </div>
  );
}

function SectionHeading({ title, help }: { title: string; help?: string }) {
  return (
    <div className="space-y-1">
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      {help && <p className="text-sm text-muted-foreground">{help}</p>}
    </div>
  );
}

function BusinessHoursForm() {
  const { client, t, locale } = useSupport();
  const { query, form, setForm, saved, save, dirty } = useSettingsForm<BusinessHours>("business-hours", client.getBusinessHours, client.updateBusinessHours);
  const [holiday, setHoliday] = useState("");
  if (query.error) return <LoadError retry={() => query.refetch()} />;
  if (!saved || !form) return <Skeleton className="h-96" />;
  const readOnly = !client.updateBusinessHours;
  const change = (patch: Partial<BusinessHours>) => {
    save.reset();
    setForm({ ...form, ...patch });
  };
  const setDay = (day: number, ranges: OpeningRange[]) => change({ week: form.week.map((r, i) => (i === day ? ranges : r)) });
  // 1 November 2026 is a Sunday: the day names in the reader's language.
  const dayName = (day: number) => new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 10, 1 + day)));

  return (
    <section className="space-y-5">
      <SectionHeading title={t("sla.hours.heading")} />
      <div className="overflow-hidden rounded-lg border bg-card">
        <Toggle id="support-hours-enabled" label={t("sla.hours.enabled")} help={t("sla.hours.enabledHelp")} checked={form.enabled} disabled={readOnly} onChange={(enabled) => change({ enabled })} />
      </div>
      <fieldset disabled={readOnly} className={cn("space-y-5 transition-opacity", !form.enabled && "opacity-60")}>
        <div className="space-y-1.5">
          <label htmlFor="support-hours-zone" className="text-sm font-medium">
            {t("sla.hours.timeZone")}
          </label>
          <Input
            id="support-hours-zone"
            dir="ltr"
            value={form.timeZone ?? ""}
            onChange={(e) => change({ timeZone: e.target.value.trim() ? e.target.value : null })}
            placeholder={t("sla.hours.timeZonePlaceholder")}
            className="h-9 max-w-xs"
          />
          <p className="text-xs text-muted-foreground">{t("sla.hours.timeZoneHelp")}</p>
        </div>

        <ul className="divide-y rounded-lg border bg-card">
          {DAY_ORDER.map((day) => {
            const ranges = form.week[day] ?? [];
            const name = dayName(day);
            return (
              <li key={day} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3">
                <div className="flex w-40 shrink-0 items-center gap-3 pt-1.5">
                  <Switch
                    checked={ranges.length > 0}
                    onCheckedChange={(open) => setDay(day, open ? [{ from: "09:00", to: "17:00" }] : [])}
                    aria-label={t("sla.hours.open", { day: name })}
                  />
                  <span className="text-sm font-medium">{name}</span>
                </div>
                {ranges.length === 0 ? (
                  <span className="pt-2 text-sm text-muted-foreground">{t("sla.hours.closed")}</span>
                ) : (
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    {ranges.map((range, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Input
                          type="time"
                          dir="ltr"
                          value={range.from}
                          onChange={(e) => setDay(day, ranges.map((r, j) => (j === i ? { ...r, from: e.target.value } : r)))}
                          className="h-9 w-32 tabular-nums"
                          aria-label={t("sla.hours.from", { day: name })}
                        />
                        <span className="text-muted-foreground" aria-hidden>
                          –
                        </span>
                        <Input
                          type="time"
                          dir="ltr"
                          value={range.to === "24:00" ? "00:00" : range.to}
                          onChange={(e) => setDay(day, ranges.map((r, j) => (j === i ? { ...r, to: e.target.value } : r)))}
                          className="h-9 w-32 tabular-nums"
                          aria-label={t("sla.hours.to", { day: name })}
                        />
                        {i === ranges.length - 1 && ranges.length < 4 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8 text-muted-foreground"
                            onClick={() => setDay(day, [...ranges, { from: "13:00", to: "17:00" }])}
                            aria-label={t("sla.hours.addRange", { day: name })}
                            title={t("sla.hours.addRange", { day: name })}
                          >
                            <Plus className="size-4" />
                          </Button>
                        ) : null}
                        {ranges.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8 text-muted-foreground hover:text-destructive"
                            onClick={() => setDay(day, ranges.filter((_, j) => j !== i))}
                            aria-label={t("sla.hours.removeRange", { day: name })}
                            title={t("sla.hours.removeRange", { day: name })}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">{t("sla.hours.overnight")}</p>

        <div className="space-y-2">
          <SectionHeading title={t("sla.hours.holidays")} help={t("sla.hours.holidaysHelp")} />
          {form.holidays.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {form.holidays.map((date) => (
                <li key={date} className="inline-flex items-center gap-1 rounded-md border bg-card px-2 py-1 text-sm tabular-nums">
                  <span dir="ltr">{date}</span>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() => change({ holidays: form.holidays.filter((d) => d !== date) })}
                    aria-label={t("sla.hours.removeHoliday", { date })}
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!holiday || form.holidays.includes(holiday)) return;
              change({ holidays: [...form.holidays, holiday].sort() });
              setHoliday("");
            }}
          >
            <Input type="date" dir="ltr" value={holiday} onChange={(e) => setHoliday(e.target.value)} className="h-9 w-44" aria-label={t("sla.hours.holiday")} />
            <Button type="submit" variant="outline" size="sm" disabled={!holiday}>
              {t("sla.hours.addHoliday")}
            </Button>
          </form>
        </div>
      </fieldset>
      {!readOnly && (
        <SaveBar
          label={t("sla.hours.save")}
          dirty={dirty}
          save={{ isPending: save.isPending, isSuccess: save.isSuccess, error: save.error, run: () => save.mutate({ ...form, week: form.week.map((ranges) => ranges.map((r) => ({ ...r, to: r.to === "00:00" ? "24:00" : r.to }))) }) }}
        />
      )}
    </section>
  );
}

function SlaTargetsForm() {
  const { client, t } = useSupport();
  const { query, form, setForm, saved, save, dirty } = useSettingsForm<SlaSettings>("sla", client.getSlaSettings, client.updateSlaSettings);
  const agents = useQuery({ queryKey: ["support", "agents"], queryFn: () => client.listAgents(), staleTime: 5 * 60_000 });
  if (query.error) return <LoadError retry={() => query.refetch()} />;
  if (!saved || !form) return <Skeleton className="h-96" />;
  const readOnly = !client.updateSlaSettings;
  const change = (patch: Partial<SlaSettings>) => {
    save.reset();
    setForm({ ...form, ...patch });
  };
  const rules = form.rules;
  const setRule = (index: number, rule: SlaSettings["rules"][number]) => change({ rules: rules.map((r, i) => (i === index ? rule : r)) });
  const warnLabel = (value: number | null) => (value === null ? t("sla.settings.warnOff") : t("sla.settings.warnAt", { percent: value }));
  const assignee = agents.data?.find((a) => a.id === form.escalate.assignTo);

  return (
    <section className="space-y-5">
      <SectionHeading title={t("sla.settings.heading")} />
      <div className="overflow-hidden rounded-lg border bg-card">
        <Toggle id="support-sla-enabled" label={t("sla.settings.enabled")} help={t("sla.settings.enabledHelp")} checked={form.enabled} disabled={readOnly} onChange={(enabled) => change({ enabled })} />
      </div>

      <fieldset disabled={readOnly} className={cn("space-y-8 transition-opacity", !form.enabled && "opacity-60")}>
        <div className="space-y-3">
          <SectionHeading title={t("sla.settings.defaults")} help={t("sla.settings.defaultsHelp")} />
          <div className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-3">
            {TARGETS.map((target) => (
              <Duration
                key={target}
                id={`support-sla-default-${target}`}
                label={t(`sla.targets.${target}`)}
                value={form.targets[target]}
                placeholder={t("sla.settings.none")}
                onChange={(value) => change({ targets: { ...form.targets, [target]: value } })}
              />
            ))}
          </div>
        </div>

        <div className="space-y-3">
          <SectionHeading title={t("sla.settings.rules")} help={t("sla.settings.rulesHelp")} />
          {rules.length > 0 && (
            <ol className="space-y-3">
              {rules.map((rule, index) => (
                <li key={index} className="space-y-3 rounded-lg border bg-card p-4">
                  <div className="flex items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums text-muted-foreground" aria-hidden>
                      {index + 1}
                    </span>
                    <Input dir="auto" value={rule.name} maxLength={80} onChange={(e) => setRule(index, { ...rule, name: e.target.value })} className="h-9 max-w-xs" aria-label={t("sla.settings.ruleName")} />
                    <div className="ms-auto flex items-center">
                      {index > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 text-muted-foreground"
                          onClick={() => change({ rules: [...rules.slice(0, index - 1), rule, rules[index - 1]!, ...rules.slice(index + 1)] })}
                          aria-label={t("sla.settings.moveUp", { name: rule.name })}
                          title={t("sla.settings.moveUp", { name: rule.name })}
                        >
                          <ArrowUp className="size-4" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 text-muted-foreground hover:text-destructive"
                        onClick={() => change({ rules: rules.filter((_, i) => i !== index) })}
                        aria-label={t("sla.settings.removeRule", { name: rule.name })}
                        title={t("sla.settings.removeRule", { name: rule.name })}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {client.ai && (
                      <div className="space-y-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("sla.settings.urgency")}</span>
                        <Select
                          value={rule.when.urgency ?? "any"}
                          onValueChange={(value) => {
                            const { urgency: _urgency, ...rest } = rule.when;
                            setRule(index, { ...rule, when: value === "any" ? rest : { ...rest, urgency: String(value) as Urgency } });
                          }}
                        >
                          <SelectTrigger className="h-9 w-full" aria-label={t("sla.settings.urgency")}>
                            <SelectValue>{rule.when.urgency ? t(`ai.urgency.${rule.when.urgency}`) : t("sla.settings.anyUrgency")}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="any">{t("sla.settings.anyUrgency")}</SelectItem>
                            {URGENCIES.map((u) => (
                              <SelectItem key={u} value={u}>
                                {t(`ai.urgency.${u}`)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <Condition label={t("sla.settings.channel")} placeholder={t("sla.settings.channelPlaceholder")} value={rule.when.channel} onChange={(channel) => setRule(index, { ...rule, when: { ...rule.when, channel } })} />
                    <Condition label={t("sla.settings.tier")} placeholder={t("sla.settings.tierPlaceholder")} value={rule.when.tier} onChange={(tier) => setRule(index, { ...rule, when: { ...rule.when, tier } })} />
                  </div>
                  <div className="grid gap-3 border-t pt-3 sm:grid-cols-3">
                    {TARGETS.map((target) => (
                      <Duration
                        key={target}
                        id={`support-sla-rule-${index}-${target}`}
                        label={t(`sla.targets.${target}`)}
                        value={rule.targets[target] ?? null}
                        placeholder={t("sla.settings.inherit")}
                        onChange={(value) => {
                          const targets: Partial<SlaTargets> = { ...rule.targets };
                          if (value === null) delete targets[target];
                          else targets[target] = value;
                          setRule(index, { ...rule, targets });
                        }}
                      />
                    ))}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => change({ rules: [...rules, { name: t("sla.settings.newRule", { number: rules.length + 1 }), when: {}, targets: {} }] })} disabled={rules.length >= 20}>
            <Plus className="size-4" />
            {t("sla.settings.addRule")}
          </Button>
        </div>

        <div className="space-y-2">
          <label htmlFor="support-sla-warn" className="text-base font-semibold tracking-tight">
            {t("sla.settings.warn")}
          </label>
          <Select value={form.warnAt === null ? "off" : String(form.warnAt)} onValueChange={(value) => change({ warnAt: value === "off" ? null : Number(value) })}>
            <SelectTrigger id="support-sla-warn" className="h-9 w-64">
              <SelectValue>{warnLabel(form.warnAt)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">{warnLabel(null)}</SelectItem>
              {[...new Set([...WARN_CHOICES, ...(form.warnAt ? [form.warnAt] : [])])].sort((a, b) => a - b).map((value) => (
                <SelectItem key={value} value={String(value)}>
                  {warnLabel(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-3">
          <SectionHeading title={t("sla.settings.escalate")} help={t("sla.settings.escalateHelp")} />
          <div className="divide-y rounded-lg border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <label htmlFor="support-sla-assign" className="text-sm font-medium">
                {t("sla.settings.assignTo")}
              </label>
              <Select
                value={form.escalate.assignTo ?? "none"}
                onValueChange={(value) => change({ escalate: { ...form.escalate, assignTo: value === "none" ? null : String(value) } })}
              >
                <SelectTrigger id="support-sla-assign" className="h-9 w-56">
                  <SelectValue>{assignee?.name ?? (form.escalate.assignTo ? form.escalate.assignTo : t("sla.settings.nobody"))}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("sla.settings.nobody")}</SelectItem>
                  {(agents.data ?? []).map((agent) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      {agent.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {client.ai && (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <label htmlFor="support-sla-raise" className="text-sm font-medium">
                  {t("sla.settings.raiseUrgency")}
                </label>
                <Switch id="support-sla-raise" checked={form.escalate.raiseUrgency} onCheckedChange={(value) => change({ escalate: { ...form.escalate, raiseUrgency: Boolean(value) } })} />
              </div>
            )}
          </div>
        </div>
      </fieldset>
      {!readOnly && (
        <SaveBar
          label={t("sla.settings.save")}
          dirty={dirty}
          save={{
            isPending: save.isPending,
            isSuccess: save.isSuccess,
            error: save.error,
            run: () => {
              const { since: _since, ...rest } = form;
              save.mutate(rest);
            },
          }}
        />
      )}
    </section>
  );
}

function Condition({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string | undefined; onChange: (value: string | undefined) => void }) {
  return (
    <label className="space-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <Input dir="auto" value={value ?? ""} maxLength={200} placeholder={placeholder} onChange={(e) => onChange(e.target.value || undefined)} className="h-9" />
    </label>
  );
}

/** Business minutes, typed in hours or minutes. Empty is null. */
function Duration({ id, label, value, placeholder, onChange }: { id: string; label: string; value: number | null; placeholder: string; onChange: (value: number | null) => void }) {
  const { t } = useSupport();
  const [unit, setUnit] = useState<"minutes" | "hours">(value !== null && value % 60 !== 0 ? "minutes" : "hours");
  const factor = unit === "hours" ? 60 : 1;
  const shown = value === null ? "" : String(Math.round((value / factor) * 100) / 100);
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="number"
          min={unit === "hours" ? 0.25 : 1}
          step={unit === "hours" ? 0.25 : 1}
          inputMode="decimal"
          value={shown}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value === "" || !Number.isFinite(e.target.valueAsNumber) ? null : Math.round(e.target.valueAsNumber * factor))}
          className="h-9 min-w-0 flex-1 tabular-nums"
        />
        <Select value={unit} onValueChange={(next) => setUnit(String(next) as "minutes" | "hours")}>
          <SelectTrigger className="h-9 w-28" aria-label={t("sla.settings.unit", { target: label })}>
            <SelectValue>{t(`sla.settings.${unit}`)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="minutes">{t("sla.settings.minutes")}</SelectItem>
            <SelectItem value="hours">{t("sla.settings.hours")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
