"use client";

import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Hash, Loader2, Sparkles, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSupport, useCan } from "./provider";
import type { RefineInstruction, Suggestion, SuggestionSource, TicketDetail, Urgency } from "./client";

/*
 * The AI parts of the screens. Each one renders only when the client has `ai`, so apps without
 * it never see them.
 */

const URGENCIES: Urgency[] = ["urgent", "high", "normal", "low"];

/** Signal bars for how urgent a ticket is, drawn in the current text color; "urgent" is a filled square with "!". */
export function UrgencyIcon({ urgency, className }: { urgency: Urgency; className?: string }) {
  if (urgency === "urgent") {
    return (
      <svg viewBox="0 0 14 14" aria-hidden className={cn("size-3.5 shrink-0 text-destructive", className)}>
        <rect x="1" y="1" width="12" height="12" rx="3" fill="currentColor" />
        <path d="M7 4v3.5" className="stroke-background" strokeWidth="1.75" strokeLinecap="round" />
        <circle cx="7" cy="10" r="1" className="fill-background" />
      </svg>
    );
  }
  const bars = urgency === "high" ? 3 : urgency === "normal" ? 2 : 1;
  return (
    <svg viewBox="0 0 14 14" aria-hidden className={cn("size-3.5 shrink-0 text-foreground", className)}>
      {[0, 1, 2].map((i) => (
        <rect key={i} x={1.5 + i * 4} y={9 - i * 3} width="3" height={4 + i * 3} rx="1" fill="currentColor" opacity={i < bars ? 1 : 0.25} />
      ))}
    </svg>
  );
}

/** "Urgent" or "High" on an inbox row, as signal bars. Ordinary tickets carry no mark. */
export function UrgencyMark({ urgency }: { urgency: Urgency | null | undefined }) {
  const { t } = useSupport();
  if (urgency !== "urgent" && urgency !== "high") return null;
  const label = t(`ai.urgency.${urgency}`);
  return (
    <span className="inline-flex shrink-0" role="img" aria-label={label} title={label}>
      <UrgencyIcon urgency={urgency} />
    </span>
  );
}

/** "es" → "Spanish", in the agent's language. */
export function languageName(code: string, locale: string) {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const baseLanguage = (code: string) => code.toLowerCase().split("-")[0];

/** The customer's language when it isn't the agent's: what "Translate" works from and to. */
export function foreignLanguage(detail: TicketDetail, locale: string) {
  const language = detail.insight?.language ?? null;
  return language && baseLanguage(language) !== baseLanguage(locale) ? language : null;
}

/** Under the ticket's subject: what the customer needs, with the urgency and topic an agent can correct. */
export function TicketInsightBar({ detail }: { detail: TicketDetail }) {
  const { client, t } = useSupport();
  const correct = useCan()("copilot");
  const queryClient = useQueryClient();
  const ai = client.ai;
  const insight = detail.insight ?? null;
  const ticketId = detail.ticket.id;
  const [open, setOpen] = useState<"urgency" | "topic" | null>(null);
  const settings = useQuery({
    queryKey: ["support", "ai", "settings"],
    queryFn: () => ai!.getSettings(),
    enabled: Boolean(ai && insight),
    staleTime: 5 * 60_000,
  });
  const change = useMutation({
    mutationFn: (input: { topic?: string; urgency?: Urgency }) => ai!.setInsight({ ticketId, ...input }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
      queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
    },
  });
  if (!ai || !insight) return null;

  const urgency = insight.urgency ?? "normal";
  const topic = insight.topic ?? "other";
  const topicLabel = (value: string) => (value === "other" ? t("ai.otherTopic") : value);
  const topics = [...new Set([...(settings.data?.topics ?? []), topic, "other"])];
  const chip =
    "inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2 text-xs transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60 data-[popup-open]:bg-muted data-[state=open]:bg-muted";

  return (
    <div className="mt-2 space-y-2">
      {insight.summary && (
        <p dir="auto" className="text-sm text-muted-foreground">
          {insight.summary}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu open={open === "urgency"} onOpenChange={(next) => setOpen(next ? "urgency" : null)}>
          <DropdownMenuTrigger className={chip} disabled={change.isPending || !correct} title={insight.urgencyReason ?? undefined}>
            <UrgencyIcon urgency={urgency} />
            <span className="sr-only">{t("ai.urgencyLabel")}</span>
            <span className="font-medium">{t(`ai.urgency.${urgency}`)}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto min-w-36">
            <DropdownMenuRadioGroup
              value={urgency}
              onValueChange={(value) => {
                setOpen(null);
                if (value !== urgency) change.mutate({ urgency: value as Urgency });
              }}
            >
              {URGENCIES.map((value) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  <UrgencyIcon urgency={value} />
                  {t(`ai.urgency.${value}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu open={open === "topic"} onOpenChange={(next) => setOpen(next ? "topic" : null)}>
          <DropdownMenuTrigger className={chip} disabled={change.isPending || !correct}>
            <span className="sr-only">{t("ai.topicLabel")}</span>
            <Hash className="size-3.5 text-muted-foreground" aria-hidden />
            <span className="font-medium">{topicLabel(topic)}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 w-auto min-w-36 overflow-y-auto">
            <DropdownMenuRadioGroup
              value={topic}
              onValueChange={(value) => {
                setOpen(null);
                if (value !== topic) change.mutate({ topic: String(value) });
              }}
            >
              {topics.map((value) => (
                <DropdownMenuRadioItem key={value} value={value}>
                  {topicLabel(value)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        {insight.mood && insight.mood !== "calm" && <span className="text-xs text-muted-foreground">{t(`ai.mood.${insight.mood}`)}</span>}
      </div>
    </div>
  );
}

/** Above the reply box: marks the text as a suggestion, shows what it's based on, and lets the agent drop it. */
export function DraftBar({
  suggestion,
  applied,
  onUse,
  onDiscard,
}: {
  suggestion: Suggestion;
  /** The suggestion is what's in the reply box. Otherwise it waits to be used. */
  applied: boolean;
  onUse: () => void;
  onDiscard: () => void;
}) {
  const { t } = useSupport();
  const link = "text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline";
  return (
    <div className="space-y-1.5 px-4 pt-3 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <Sparkles className="size-3.5 text-primary" />
          {t(applied ? "ai.draft" : "ai.draftWaiting")}
        </span>
        <span className="ms-auto flex items-center gap-3">
          {!applied && (
            <button type="button" onClick={onUse} className="text-xs font-medium text-primary underline-offset-2 hover:underline">
              {t("ai.useDraft")}
            </button>
          )}
          <button type="button" onClick={onDiscard} className={link}>
            {t("ai.discard")}
          </button>
        </span>
      </div>
      {applied && <SuggestionSources suggestion={suggestion} />}
    </div>
  );
}

/**
 * Above the reply box, before the draft: what the sources didn't hold, asked of the agent. Their
 * answers write the reply, and the ones left ticked are kept for the next customer who asks.
 */
export function DraftQuestions({
  ticketId,
  suggestion,
  onSkip,
}: {
  ticketId: string;
  suggestion: Suggestion;
  /** The agent goes on without answering: to the partial draft when there is one. */
  onSkip: () => void;
}) {
  const { client, t } = useSupport();
  const queryClient = useQueryClient();
  const id = useId();
  const questions = suggestion.questions ?? [];
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [forget, setForget] = useState<Record<number, boolean>>({});
  const write = useMutation({
    mutationFn: () =>
      client.ai!.answerQuestions!({
        ticketId,
        suggestionId: suggestion.id,
        answers: questions.map((question, i) => ({ question, answer: (answers[i] ?? "").trim(), remember: !forget[i] })).filter((a) => a.answer),
      }),
    // The new draft arrives with the ticket and fills the reply box like any fresh suggestion.
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ["support", "ai", "answers"] });
      queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
      await queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
    },
  });
  const answered = questions.some((_, i) => (answers[i] ?? "").trim());

  return (
    <form
      className="mx-4 mt-3 space-y-3 rounded-md border bg-muted/30 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (answered && !write.isPending) write.mutate();
      }}
    >
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Sparkles className="size-3.5 text-primary" />
        {t("ai.questions.title")}
      </p>
      {questions.map((question, i) => (
        <div key={question} className="space-y-1.5">
          <label htmlFor={`${id}-${i}`} dir="auto" className="block text-sm font-medium">
            {question}
          </label>
          <Textarea
            id={`${id}-${i}`}
            rows={1}
            dir="auto"
            value={answers[i] ?? ""}
            readOnly={write.isPending}
            onChange={(e) => {
              setAnswers((all) => ({ ...all, [i]: e.target.value }));
              e.target.style.height = "auto";
              e.target.style.height = `${e.target.scrollHeight + 2}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
            }}
            className="max-h-40 min-h-8 resize-none bg-background py-1.5 text-sm"
          />
          <label className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              className="accent-primary"
              checked={!forget[i]}
              disabled={write.isPending}
              onChange={(e) => setForget((all) => ({ ...all, [i]: !e.target.checked }))}
            />
            {t("ai.questions.remember")}
          </label>
        </div>
      ))}
      {write.isError && <p className="text-xs text-destructive">{write.error instanceof Error && write.error.message ? write.error.message : t("ai.failed")}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={!answered || write.isPending}>
          {write.isPending && <Loader2 className="size-3.5 animate-spin" />}
          {t("ai.questions.write")}
        </Button>
        <button
          type="button"
          onClick={onSkip}
          disabled={write.isPending}
          className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
        >
          {t(suggestion.kind === "draft" ? "ai.questions.skip" : "ai.questions.dismiss")}
        </button>
      </div>
    </form>
  );
}

/** What a suggested reply is based on, each with its link when it has one. */
export function SuggestionSources({ suggestion }: { suggestion: Suggestion }) {
  return <Sources sources={suggestion.sources} />;
}

/** What a drafted reply or message is based on. */
export function Sources({ sources }: { sources: SuggestionSource[] }) {
  const { t } = useSupport();
  if (!sources.length) return null;
  return (
    <ul className="flex flex-wrap items-center gap-1.5 text-xs">
      <li className="text-muted-foreground">{t("ai.sources")}</li>
      {sources.map((source) => {
        const label = source.type === "guidance" ? t("ai.guidance") : source.type === "agent" ? t("ai.yourAnswers") : source.title;
        const chip = "inline-flex max-w-56 items-center rounded-md border bg-background px-1.5 py-0.5 text-foreground";
        return (
          <li key={source.id}>
            {source.url ? (
              <a href={source.url} target="_blank" rel="noopener noreferrer" className={cn(chip, "underline-offset-2 hover:underline")}>
                <bdi className="truncate">{label}</bdi>
              </a>
            ) : (
              <span className={chip} title={source.detail ?? undefined}>
                <bdi className="truncate">{label}</bdi>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export type RefineAction = "writeUp" | RefineInstruction;

const actionKey = (action: RefineAction) => (typeof action === "string" ? action : "custom");

/** Under the reply box whenever it holds text: quick rewrites, a free instruction, and Undo. */
export function RefineRow({
  busy,
  onRun,
  onUndo,
  translateTo,
  showWriteUp,
}: {
  /** The action in flight, if any. */
  busy: string | null;
  onRun: (action: RefineAction) => void;
  /** Present after a rewrite. */
  onUndo: (() => void) | null;
  /** The customer's language, when it isn't the agent's. */
  translateTo: string | null;
  /** The text is the agent's own notes, not a suggestion or a rewrite. */
  showWriteUp: boolean;
}) {
  const { t, locale } = useSupport();
  const [instruction, setInstruction] = useState("");
  const actions: { action: RefineAction; label: string }[] = [
    ...(showWriteUp ? [{ action: "writeUp" as const, label: t("ai.writeUp") }] : []),
    { action: "shorter", label: t("ai.shorter") },
    { action: "friendlier", label: t("ai.friendlier") },
    { action: "formal", label: t("ai.formal") },
    ...(translateTo ? [{ action: "translate" as const, label: t("ai.translateTo", { language: languageName(translateTo, locale) }) }] : []),
  ];
  const submit = () => {
    const custom = instruction.trim();
    if (!custom || busy) return;
    onRun({ custom });
    setInstruction("");
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t px-3 py-2">
      <Sparkles className="ms-1 size-3.5 shrink-0 text-primary" aria-hidden />
      {actions.map(({ action, label }) => (
        <Button key={actionKey(action)} type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={busy !== null} onClick={() => onRun(action)}>
          {busy === actionKey(action) && <Loader2 className="size-3 animate-spin" />}
          {label}
        </Button>
      ))}
      <div className="relative min-w-40 flex-1">
        <input
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          disabled={busy !== null}
          placeholder={t("ai.instruction")}
          aria-label={t("ai.instruction")}
          dir="auto"
          className="h-7 w-full rounded-md border bg-background ps-2 pe-8 text-xs outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
        />
        {(instruction.trim() || busy === "custom") && (
          <button
            type="button"
            onClick={submit}
            disabled={busy !== null}
            aria-label={t("ai.apply")}
            className="absolute end-1 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded bg-primary text-primary-foreground disabled:opacity-60"
          >
            {busy === "custom" ? <Loader2 className="size-3 animate-spin" /> : <ArrowUp className="size-3" />}
          </button>
        )}
      </div>
      {onUndo && (
        <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={busy !== null} onClick={onUndo}>
          <Undo2 className="size-3" />
          {t("ai.undo")}
        </Button>
      )}
    </div>
  );
}

/** A customer's message in the agent's language, fetched once on request. */
export function useMessageTranslation(messageId: string) {
  const { client, locale } = useSupport();
  const [shown, setShown] = useState(false);
  const translation = useMutation({ mutationFn: () => client.ai!.translate({ messageId, to: locale }) });
  return {
    text: shown ? translation.data?.text ?? null : null,
    pending: translation.isPending,
    failed: translation.isError,
    toggle() {
      if (shown) return setShown(false);
      setShown(true);
      if (!translation.data) translation.mutate();
    },
  };
}
