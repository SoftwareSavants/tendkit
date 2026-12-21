"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, Loader2, Plus, Redo2, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ScreenState } from "./parts";
import { useSupport } from "./provider";
import type { FollowUp, FollowUpSettings, FollowUpStep, TicketDetail, TimelineEvent, TimelineMessage } from "./client";
import { formatSendAt, formatTimestamp, localTimeZone } from "./format";
import { SendAtDialog } from "./send-later";

const MAX_STEPS = 3;
type After = "none" | "now" | "later";
const afterOf = (days: number | null): After => (days === null ? "none" : days === 0 ? "now" : "later");

/**
 * The team's follow-ups: whether they go, what each says and when, and what happens after the
 * last. Shown when the client has `getFollowUpSettings` and `updateFollowUpSettings`.
 */
export function SupportFollowUpSettings() {
  const { client, t } = useSupport();
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ["support", "follow-ups"], queryFn: () => client.getFollowUpSettings!(), enabled: Boolean(client.getFollowUpSettings) });
  // With business hours on, follow-ups wait for the next opening instead of the night rule.
  const hours = useQuery({ queryKey: ["support", "business-hours"], queryFn: () => client.getBusinessHours!(), enabled: Boolean(client.getBusinessHours) });
  const [form, setForm] = useState<FollowUpSettings | null>(null);
  const saved = settings.data;
  useEffect(() => {
    if (saved) setForm((current) => current ?? saved);
  }, [saved]);
  const save = useMutation({
    mutationFn: (input: FollowUpSettings) => client.updateFollowUpSettings!(input),
    onSuccess: (next) => {
      setForm(next);
      queryClient.setQueryData(["support", "follow-ups"], next);
      queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
      queryClient.invalidateQueries({ queryKey: ["support", "ticket"] });
    },
  });

  if (!client.getFollowUpSettings || !client.updateFollowUpSettings) return null;
  if (settings.error) {
    return (
      <div className="rounded-lg border bg-card">
        <ScreenState
          icon={AlertCircle}
          tone="error"
          title={t("errors.load")}
          action={
            <Button variant="outline" size="sm" onClick={() => settings.refetch()}>
              {t("actions.retry")}
            </Button>
          }
        />
      </div>
    );
  }
  if (!saved || !form) return <Skeleton className="h-96 max-w-2xl" />;

  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const change = (patch: Partial<FollowUpSettings>) => {
    save.reset();
    setForm({ ...form, ...patch });
  };
  const changeStep = (index: number, patch: Partial<FollowUpStep>) => change({ steps: form.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)) });
  const on = form.enabled || form.started;
  const after = afterOf(form.solveAfterDays);
  const afterLabel = { none: t("followUps.settings.afterNothing"), now: t("followUps.settings.afterSolveNow"), later: t("followUps.settings.afterSolveLater") };

  return (
    <div className="max-w-2xl space-y-8">
      <div className="divide-y overflow-hidden rounded-lg border bg-card">
        <Toggle id="support-follow-ups-replies" label={t("followUps.settings.replies")} help={t("followUps.settings.repliesHelp")} checked={form.enabled} onChange={(enabled) => change({ enabled })} />
        <Toggle id="support-follow-ups-started" label={t("followUps.settings.started")} help={t("followUps.settings.startedHelp")} checked={form.started} onChange={(started) => change({ started })} />
      </div>

      <section className={cn("space-y-4 transition-opacity", !on && "opacity-60")}>
        <div className="space-y-1">
          <h2 className="text-base font-semibold tracking-tight">{t("followUps.settings.steps")}</h2>
          <p className="text-sm text-muted-foreground">{t("followUps.settings.stepsHelp", { name: "{name}", agent: "{agent}", ticket: "{ticket}" })}</p>
        </div>
        {/* A timeline: each step hangs off a rail with its number, so the order and the gaps read at a glance. */}
        <ol className="relative space-y-3 before:absolute before:inset-y-4 before:start-3 before:w-px before:bg-border">
          {form.steps.map((step, index) => (
            <li key={index} className="relative ps-10">
              <span
                aria-hidden
                className="absolute start-0 top-3.5 flex size-6 items-center justify-center rounded-full border bg-background text-xs font-medium tabular-nums text-muted-foreground"
              >
                {index + 1}
              </span>
              <div className="space-y-3 rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{t("followUps.settings.step", { number: index + 1 })}</span>
                <span className="text-muted-foreground">·</span>
                <Input
                  type="number"
                  min={1}
                  max={30}
                  value={Number.isFinite(step.days) ? step.days : ""}
                  onChange={(e) => changeStep(index, { days: e.target.valueAsNumber })}
                  className="h-8 w-16 tabular-nums"
                  aria-label={t("followUps.settings.days")}
                />
                <span className="text-muted-foreground">{index === 0 ? t("followUps.settings.daysAfterReply") : t("followUps.settings.daysAfterStep", { number: index })}</span>
                {form.steps.length > 1 && (
                  <button
                    type="button"
                    className="ms-auto text-muted-foreground hover:text-destructive"
                    onClick={() => change({ steps: form.steps.filter((_, i) => i !== index) })}
                    aria-label={t("followUps.settings.removeStep", { number: index + 1 })}
                    title={t("followUps.settings.removeStep", { number: index + 1 })}
                  >
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
              <Textarea dir="auto" value={step.text} onChange={(e) => changeStep(index, { text: e.target.value })} className="min-h-24" aria-label={t("followUps.settings.message", { number: index + 1 })} />
              <Translations step={step} onChange={(translations) => changeStep(index, { translations })} />
              </div>
            </li>
          ))}
        </ol>
        {form.steps.length < MAX_STEPS && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ms-10"
            onClick={() => change({ steps: [...form.steps, { days: form.steps.at(-1)?.days ?? 3, text: "", translations: [] }] })}
          >
            <Plus className="size-4" />
            {t("followUps.settings.addStep")}
          </Button>
        )}
      </section>

      <section className="space-y-2">
        <label className="text-base font-semibold tracking-tight" htmlFor="support-follow-ups-after">
          {t("followUps.settings.after")}
        </label>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Select
            value={after}
            onValueChange={(value) => {
              const next = String(value) as After;
              change({ solveAfterDays: next === "none" ? null : next === "now" ? 0 : form.solveAfterDays || 3 });
            }}
          >
            <SelectTrigger id="support-follow-ups-after" className="h-9 w-64">
              <SelectValue>{afterLabel[after]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{afterLabel.none}</SelectItem>
              <SelectItem value="now">{afterLabel.now}</SelectItem>
              <SelectItem value="later">{afterLabel.later}</SelectItem>
            </SelectContent>
          </Select>
          {after === "later" && (
            <>
              <Input
                type="number"
                min={1}
                max={30}
                value={Number.isFinite(form.solveAfterDays) ? (form.solveAfterDays ?? "") : ""}
                onChange={(e) => change({ solveAfterDays: e.target.valueAsNumber })}
                className="h-9 w-16 tabular-nums"
                aria-label={t("followUps.settings.days")}
              />
              <span className="text-muted-foreground">{t("followUps.settings.solveDays")}</span>
            </>
          )}
        </div>
      </section>

      {on && <p className="text-sm text-muted-foreground">{t(hours.data?.enabled ? "followUps.settings.opening" : "followUps.settings.night")}</p>}

      <div className="flex items-center gap-3 border-t pt-4">
        <Button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate(form)}>
          {save.isPending && <Loader2 className="size-4 animate-spin" />}
          {t("followUps.settings.save")}
        </Button>
        {save.isSuccess && !dirty && (
          <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
            <Check className="size-4" />
            {t("followUps.settings.saved")}
          </span>
        )}
        {save.error && <span className="text-sm text-destructive">{save.error instanceof Error && save.error.message ? save.error.message : t("errors.send")}</span>}
      </div>
    </div>
  );
}

function Toggle({ id, label, help, checked, onChange }: { id: string; label: string; help: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <section className="flex items-start justify-between gap-4 px-4 py-3.5">
      <div className="space-y-1">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p className="text-sm text-muted-foreground">{help}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={(value) => onChange(Boolean(value))} />
    </section>
  );
}

/** A step's text in other languages, each picked by the customer's locale. */
function Translations({ step, onChange }: { step: FollowUpStep; onChange: (translations: FollowUpStep["translations"]) => void }) {
  const { t } = useSupport();
  const update = (index: number, patch: Partial<FollowUpStep["translations"][number]>) => onChange(step.translations.map((tr, i) => (i === index ? { ...tr, ...patch } : tr)));
  return (
    <div className="space-y-2">
      {step.translations.map((translation, index) => (
        <div key={index} className="flex items-start gap-2">
          <Input
            value={translation.locale}
            maxLength={35}
            onChange={(e) => update(index, { locale: e.target.value })}
            placeholder={t("followUps.settings.localePlaceholder")}
            className="h-9 w-20"
            aria-label={t("followUps.settings.locale")}
          />
          <Textarea dir="auto" value={translation.text} onChange={(e) => update(index, { text: e.target.value })} className="min-h-20 flex-1" aria-label={t("followUps.settings.translation", { locale: translation.locale })} />
          <button
            type="button"
            className="mt-2 text-muted-foreground hover:text-foreground"
            onClick={() => onChange(step.translations.filter((_, i) => i !== index))}
            aria-label={t("followUps.settings.removeTranslation", { locale: translation.locale })}
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        onClick={() => onChange([...step.translations, { locale: "", text: "" }])}
      >
        {t("followUps.settings.addTranslation")}
      </button>
    </div>
  );
}

/** What the ticket's follow-ups do next, under its timeline, with Change and Turn off when the client has `setFollowUp`. */
export function TicketFollowUp({ detail }: { detail: TicketDetail }) {
  const { client, t, locale } = useSupport();
  const queryClient = useQueryClient();
  const [changing, setChanging] = useState(false);
  const followUp = detail.followUp;
  const ticketId = detail.ticket.id;
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
    queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
  };
  const set = useMutation({ mutationFn: (input: { off?: boolean; at?: Date | null }) => client.setFollowUp!({ ticketId, ...input }), onSettled: refresh });
  if (!followUp || detail.ticket.status === "spam") return null;
  const label = followUpLabel(followUp, t, locale);
  if (!label) return null;
  const next = followUp.next;
  const at = next ? new Date(next.at) : null;
  const canSet = Boolean(client.setFollowUp);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-4 py-2.5 text-sm">
      <Redo2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      {at ? (
        <time dateTime={at.toISOString()} title={`${formatTimestamp(at, locale)} (${localTimeZone()})`} className="tabular-nums">
          {label}
        </time>
      ) : (
        <span className="text-muted-foreground">{label}</span>
      )}
      {canSet && (
        <span className="ms-auto flex flex-wrap items-center gap-2">
          {next && (
            <>
              {followUp.changed && (
                <Button size="sm" variant="ghost" className="h-7" disabled={set.isPending} onClick={() => set.mutate({ at: null })}>
                  {t("followUps.reset")}
                </Button>
              )}
              <Button size="sm" variant="outline" className="h-7" disabled={set.isPending} onClick={() => setChanging(true)}>
                {t("followUps.change")}
              </Button>
              <Button size="sm" variant="ghost" className="h-7" disabled={set.isPending} onClick={() => set.mutate({ off: true })}>
                {t("followUps.turnOff")}
              </Button>
            </>
          )}
          {followUp.off && (
            <Button size="sm" variant="outline" className="h-7" disabled={set.isPending} onClick={() => set.mutate({ off: false })}>
              {set.isPending && <Loader2 className="size-3.5 animate-spin" />}
              {t("followUps.turnOn")}
            </Button>
          )}
        </span>
      )}
      {set.error && <p className="w-full text-xs text-destructive">{set.error instanceof Error && set.error.message ? set.error.message : t("errors.send")}</p>}
      {canSet && at && (
        <SendAtDialog
          open={changing}
          onOpenChange={setChanging}
          title={t("followUps.changeTitle")}
          description={t("followUps.changeDescription")}
          submit={t("followUps.save")}
          initial={at}
          onSubmit={async ({ sendAt }) => {
            await client.setFollowUp!({ ticketId, at: sendAt });
            setChanging(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}

/** One line for where a ticket's follow-ups stand, or null when there's nothing to say. */
function followUpLabel(followUp: FollowUp, t: ReturnType<typeof useSupport>["t"], locale: string) {
  const next = followUp.next;
  if (next) {
    const when = formatSendAt(next.at, locale);
    if (next.action === "solve") return t("followUps.solves", { when });
    return t(next.solve ? "followUps.nextThenSolve" : "followUps.next", { step: next.step, of: next.of, when });
  }
  if (followUp.off) return t("followUps.off");
  if (followUp.stopped) return t("followUps.stopped", { reason: t(`followUps.reasons.${followUp.stopped}`) });
  return null;
}

/** The event that says a message was a follow-up sent on its own. */
export function followUpMark(detail: TicketDetail, message: TimelineMessage) {
  if (message.kind !== "outbound" || message.authorId) return null;
  return detail.timeline.find((entry): entry is { type: "event"; at: string | Date; event: TimelineEvent } => entry.type === "event" && entry.event.type === "follow_up_sent" && entry.event.data.messageId === message.id)?.event ?? null;
}

/** Under a follow-up, for agents only: which one it was, and that nobody sent it by hand. */
export function FollowUpMark({ sent }: { sent: TimelineEvent }) {
  const { t } = useSupport();
  return (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
      <Redo2 className="size-3.5" aria-hidden />
      {t("followUps.sent", { step: Number(sent.data.step), of: Number(sent.data.of) })}
    </span>
  );
}

/** The timeline's line for a follow-up event, or null for one shown on its message. */
export function describeFollowUpEvent(event: TimelineEvent, t: ReturnType<typeof useSupport>["t"], locale: string, actor: string) {
  switch (event.type) {
    case "follow_up_skipped":
      return t("followUps.events.skipped", { step: Number(event.data.step), reason: t(`followUps.reasons.${String(event.data.reason)}`) });
    case "follow_ups_changed":
      if (typeof event.data.off === "boolean") return t(event.data.off ? "followUps.events.off" : "followUps.events.on", { actor });
      return typeof event.data.at === "string" ? t("followUps.events.moved", { actor, when: formatSendAt(event.data.at, locale) }) : t("followUps.events.reset", { actor });
    case "follow_up_sent":
      return t("followUps.sent", { step: Number(event.data.step), of: Number(event.data.of) });
    default:
      return null;
  }
}
