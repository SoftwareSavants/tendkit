"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ListChecks, Loader2, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSupport, useCan } from "./provider";
import type { ApprovedAnswer, FieldView, Macro, MacroAction, SavedReply, TicketDetail } from "./client";

/*
 * Saved replies, macros, tags and fields on a ticket: the "/" list in the reply box, the reply
 * box's Macros menu, and the sidebar's tags and fields. The team's library is edited in `library.tsx`.
 */

/** Asks the reply box to apply a macro (the command menu sends it): `detail` is the macro's id. */
export const MACRO_EVENT = "tendkit:macro";

/**
 * Fills a saved reply's variables from `TicketDetail.variables`, as the server's `renderTemplate`
 * does: an empty value is written around, an unknown variable stays for the agent to see.
 */
export function fillVariables(text: string, values: Record<string, string> | undefined) {
  if (!values) return text;
  return text.replace(/([ \t]*)\{([a-zA-Z][\w]*(?:\.[\w]+)?)\}/g, (match, space: string, key: string) => {
    if (!Object.hasOwn(values, key)) return match;
    return values[key] ? `${space}${values[key]}` : "";
  });
}

/** The saved replies that fit what an agent typed after "/": a shortcut it starts, then every word in the title or text. */
export function matchSavedReplies(replies: SavedReply[], query: string) {
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  return replies
    .map((reply) => {
      const title = reply.title.toLowerCase();
      const body = reply.body.toLowerCase();
      const shortcut = reply.shortcut && q && reply.shortcut.startsWith(q) ? (reply.shortcut === q ? 10 : 5) : 0;
      if (!shortcut && !words.every((word) => title.includes(word) || body.includes(word))) return null;
      return { reply, score: shortcut + words.filter((word) => title.includes(word)).length * 2 };
    })
    .filter((match): match is { reply: SavedReply; score: number } => match !== null)
    .sort((a, b) => b.score - a.score || a.reply.title.localeCompare(b.reply.title))
    .map((match) => match.reply);
}

/** One row of the "/" list: a saved reply or an approved answer. */
export type PickerOption = { kind: "saved"; reply: SavedReply } | { kind: "answer"; answer: ApprovedAnswer };

export const pickerOptionId = (option: PickerOption) => `support-pick-${option.kind}-${option.kind === "saved" ? option.reply.id : option.answer.id}`;

/**
 * The list above the reply box while an agent types "/": saved replies first, then Copilot's
 * approved answers, each under its heading when there are both. The reply box keeps the focus and the keys.
 */
export function ReplyPicker({
  options,
  active,
  onActive,
  onChoose,
}: {
  options: PickerOption[];
  active: number;
  onActive: (index: number) => void;
  onChoose: (option: PickerOption) => void;
}) {
  const { t, viewerId } = useSupport();
  useEffect(() => {
    const option = options[active];
    if (option) document.getElementById(pickerOptionId(option))?.scrollIntoView({ block: "nearest" });
  }, [active, options]);
  const both = options.some((o) => o.kind === "saved") && options.some((o) => o.kind === "answer");
  return (
    <div className="absolute inset-x-3 bottom-full z-20 mb-1 max-w-lg overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-md">
      {options.length ? (
        <ul role="listbox" id="support-picker" aria-label={t("library.picker.label")} className="max-h-72 overflow-y-auto p-1">
          {options.map((option, index) => {
            const heading = both && (index === 0 || options[index - 1]!.kind !== option.kind);
            const title = option.kind === "saved" ? option.reply.title : option.answer.title;
            const text = option.kind === "saved" ? option.reply.body : option.answer.text;
            return (
              <li key={pickerOptionId(option)} role="presentation">
                {heading && (
                  <p className="px-2.5 pt-2 pb-1 text-xs font-medium text-muted-foreground" aria-hidden>
                    {t(option.kind === "saved" ? "library.picker.saved" : "library.picker.answers")}
                  </p>
                )}
                <div
                  id={pickerOptionId(option)}
                  role="option"
                  aria-selected={index === active}
                  onMouseEnter={() => onActive(index)}
                  // The reply box must not lose focus to the click.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onChoose(option)}
                  className={cn("cursor-pointer rounded-md px-2.5 py-1.5", index === active && "bg-accent text-accent-foreground")}
                >
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <bdi className="truncate">{title}</bdi>
                    {option.kind === "saved" && option.reply.shortcut && (
                      <span dir="ltr" className="shrink-0 font-mono text-[11px] font-normal text-muted-foreground">
                        /{option.reply.shortcut}
                      </span>
                    )}
                    {option.kind === "saved" && option.reply.ownerId === viewerId && (
                      <span className="shrink-0 text-[11px] font-normal text-muted-foreground">{t("library.replies.personal")}</span>
                    )}
                  </p>
                  <p dir="auto" className="truncate text-xs text-muted-foreground">
                    {text.replace(/\s+/g, " ")}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-3 py-2.5 text-sm text-muted-foreground">{t("library.picker.noMatch")}</p>
      )}
    </div>
  );
}

/** The team's macros, when the client has them. */
export function useMacros(enabled = true) {
  const { client } = useSupport();
  return useQuery({ queryKey: ["support", "macros"], queryFn: () => client.listMacros!(), enabled: enabled && Boolean(client.listMacros && client.applyMacro), staleTime: 60_000 });
}

/** Whether a macro does more than fill the reply box: what bulk actions can apply. */
export const hasTicketActions = (macro: Macro) => macro.actions.some((action) => action.type !== "reply");

/** The reply box's Macros menu. Applying one is the reply box's job: it gets the reply text and the status. */
export function MacroMenu({ disabled, busy, onApply }: { disabled?: boolean; busy: boolean; onApply: (macro: Macro) => void }) {
  const { t } = useSupport();
  const macros = useMacros().data;
  // Controlled, so a choice closes the menu with Radix and Base UI alike.
  const [open, setOpen] = useState(false);
  if (!macros?.length) return null;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50 data-[popup-open]:bg-accent data-[state=open]:bg-accent"
        disabled={disabled || busy}
        aria-label={t("library.macros.apply")}
        title={t("library.macros.apply")}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <ListChecks className="size-4" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="max-h-72 w-auto min-w-52 max-w-80 overflow-y-auto">
        {macros.map((macro) => (
          <DropdownMenuItem
            key={macro.id}
            onClick={() => {
              setOpen(false);
              onApply(macro);
            }}
          >
            <span className="truncate">{macro.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A macro's actions in a line, for lists and menus: "Reply · Add refund · Solved". */
export function describeMacro(macro: Pick<Macro, "actions">, t: ReturnType<typeof useSupport>["t"], names: { agents: { id: string; name: string }[]; fields: { key: string; label: string }[] }) {
  return macro.actions.map((action) => describeAction(action, t, names)).join(" · ");
}

function describeAction(action: MacroAction, t: ReturnType<typeof useSupport>["t"], names: { agents: { id: string; name: string }[]; fields: { key: string; label: string }[] }) {
  switch (action.type) {
    case "reply":
      return t("library.macros.summary.reply");
    case "note":
      return t("library.macros.summary.note");
    case "addTags":
      return t("library.macros.summary.addTags", { tags: action.tags.join(", ") });
    case "removeTags":
      return t("library.macros.summary.removeTags", { tags: action.tags.join(", ") });
    case "setField": {
      const label = names.fields.find((f) => f.key === action.key)?.label ?? action.key;
      return action.value === null ? t("library.macros.summary.clearField", { field: label }) : t("library.macros.summary.setField", { field: label, value: action.value });
    }
    case "assign":
      return action.assignee === "me"
        ? t("library.macros.summary.assignMe")
        : action.assignee === null
          ? t("library.macros.summary.unassign")
          : t("library.macros.summary.assign", { name: names.agents.find((a) => a.id === action.assignee)?.name ?? action.assignee });
    case "status":
      return t(`status.${action.status}`);
  }
}

/** Up to `max` of a ticket's tags, then "+N". Quiet: tags help scan a list, they don't lead it. */
export function TagChips({ tags, max = 2, className }: { tags: string[] | undefined; max?: number; className?: string }) {
  const { t } = useSupport();
  if (!tags?.length) return null;
  const shown = tags.slice(0, max);
  const more = tags.length - shown.length;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)} title={tags.join(", ")}>
      <span className="sr-only">{t("library.tags.label", { tags: tags.join(", ") })}</span>
      {shown.map((tag) => (
        <span key={tag} aria-hidden dir="auto" className="max-w-24 truncate rounded-md bg-muted px-1.5 py-px text-[11px] text-muted-foreground">
          {tag}
        </span>
      ))}
      {more > 0 && (
        <span aria-hidden className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
          +{more}
        </span>
      )}
    </span>
  );
}

function useTicketRefresh(ticketId: string) {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
    queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
    queryClient.invalidateQueries({ queryKey: ["support", "tags"] });
  };
}

const errorText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/** The sidebar's tags: remove one with its ×, add any tag (the team's list is suggested). Read-only without `setTags`. */
export function TicketTags({ detail }: { detail: TicketDetail }) {
  const { client, t } = useSupport();
  const can = useCan();
  const ticketId = detail.ticket.id;
  const editable = Boolean(client.setTags) && can("tag") && detail.ticket.status !== "spam";
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const refresh = useTicketRefresh(ticketId);
  const known = useQuery({ queryKey: ["support", "tags"], queryFn: () => client.listTags!(), enabled: editable && adding && Boolean(client.listTags), staleTime: 60_000 });
  const change = useMutation({
    mutationFn: (input: { add?: string[]; remove?: string[] }) => client.setTags!({ ticketId, ...input }),
    onSuccess: () => {
      setDraft("");
    },
    onSettled: refresh,
  });
  const tags = detail.tags ?? [];
  if (!editable && !tags.length) return null;
  const add = () => {
    const values = draft.split(",").map((v) => v.trim()).filter(Boolean);
    if (values.length) change.mutate({ add: values });
    else setAdding(false);
  };
  const suggestions = (known.data ?? []).filter((s) => !tags.includes(s.tag)).sort((a, b) => Number(b.team) - Number(a.team) || b.tickets - a.tickets);

  return (
    <section className="space-y-2.5 p-4">
      <h2 className="text-xs font-medium text-muted-foreground">{t("library.tags.heading")}</h2>
      <ul className="flex flex-wrap items-center gap-1.5">
        {tags.map((tag) => (
          <li key={tag} className="inline-flex max-w-full items-center gap-1 rounded-md border bg-background px-1.5 py-0.5 text-xs">
            <bdi className="truncate">{tag}</bdi>
            {editable && (
              <button
                type="button"
                onClick={() => change.mutate({ remove: [tag] })}
                disabled={change.isPending}
                className="text-muted-foreground hover:text-foreground"
                aria-label={t("library.tags.remove", { tag })}
              >
                <X className="size-3" />
              </button>
            )}
          </li>
        ))}
        {editable && !adding && (
          <li>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-dashed px-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <Plus className="size-3" aria-hidden />
              {t("library.tags.add")}
            </button>
          </li>
        )}
      </ul>
      {editable && adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Input
            autoFocus
            dir="auto"
            value={draft}
            list={`support-tags-${ticketId}`}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => !draft.trim() && setAdding(false)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setDraft("");
                setAdding(false);
              }
            }}
            disabled={change.isPending}
            placeholder={t("library.tags.placeholder")}
            aria-label={t("library.tags.add")}
            className="h-8 text-sm"
          />
          <datalist id={`support-tags-${ticketId}`}>
            {suggestions.slice(0, 50).map((s) => (
              <option key={s.tag} value={s.tag} />
            ))}
          </datalist>
        </form>
      )}
      {change.error && <p className="text-xs text-destructive">{errorText(change.error, t("errors.send"))}</p>}
    </section>
  );
}

/**
 * The sidebar's custom fields: each with its value, editable in place with `setField`. Customer
 * fields show under the customer's name, and only once the ticket has a customer.
 */
export function TicketFields({ detail }: { detail: TicketDetail }) {
  const { t } = useSupport();
  const fields = detail.fields ?? [];
  const own = fields.filter((f) => f.appliesTo === "ticket");
  const customer = detail.customer ? fields.filter((f) => f.appliesTo === "customer") : [];
  if (!own.length && !customer.length) return null;
  return (
    <section className="space-y-3 p-4">
      {own.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-xs font-medium text-muted-foreground">{t("library.fields.heading")}</h2>
          <FieldRows detail={detail} fields={own} />
        </div>
      )}
      {customer.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="truncate text-xs font-medium text-muted-foreground">
            <bdi>{detail.customer!.name}</bdi>
          </h2>
          <FieldRows detail={detail} fields={customer} />
        </div>
      )}
    </section>
  );
}

function FieldRows({ detail, fields }: { detail: TicketDetail; fields: FieldView[] }) {
  return (
    <dl className="space-y-2">
      {fields.map((field) => (
        <div key={field.key} className="grid grid-cols-2 items-center gap-2">
          <dt className="truncate text-sm text-muted-foreground" title={field.label}>
            {field.label}
          </dt>
          <dd className="min-w-0">
            <FieldControl detail={detail} field={field} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

const NONE = "__none__";

function FieldControl({ detail, field }: { detail: TicketDetail; field: FieldView }) {
  const { client, t } = useSupport();
  const can = useCan();
  const ticketId = detail.ticket.id;
  const editable = Boolean(client.setField) && can("tag") && detail.ticket.status !== "spam";
  const refresh = useTicketRefresh(ticketId);
  const [draft, setDraft] = useState(field.value ?? "");
  useEffect(() => setDraft(field.value ?? ""), [field.value]);
  const save = useMutation({
    mutationFn: (value: string | null) => client.setField!({ ticketId, key: field.key, value }),
    onError: () => setDraft(field.value ?? ""),
    onSettled: refresh,
  });
  const label = t("library.fields.edit", { field: field.label });
  const error = save.error ? <p className="mt-1 text-xs text-destructive">{errorText(save.error, t("errors.send"))}</p> : null;

  if (!editable) {
    return (
      <span dir="auto" className={cn("block truncate text-end text-sm", !field.value && "text-muted-foreground")}>
        {field.value ?? t("library.fields.empty")}
      </span>
    );
  }
  if (field.type === "choice") {
    const value = field.value ?? NONE;
    return (
      <>
        <Select value={value} onValueChange={(next) => save.mutate(!next || next === NONE ? null : String(next))}>
          <SelectTrigger size="sm" className="h-8 w-full min-w-0" aria-label={label} disabled={save.isPending}>
            <SelectValue>
              <span className={cn("truncate", !field.value && "text-muted-foreground")}>{field.value ?? t("library.fields.empty")}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t("library.fields.empty")}</SelectItem>
            {/* A value no longer among the options still shows, so it can be seen and changed. */}
            {[...field.choices, ...(field.value && !field.choices.includes(field.value) ? [field.value] : [])].map((choice) => (
              <SelectItem key={choice} value={choice}>
                {choice}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {error}
      </>
    );
  }
  const commit = () => {
    if (draft.trim() === (field.value ?? "")) return;
    save.mutate(draft.trim() || null);
  };
  return (
    <>
      <Input
        type={field.type === "date" ? "date" : field.type === "number" ? "number" : "text"}
        dir={field.type === "text" ? "auto" : "ltr"}
        inputMode={field.type === "number" ? "decimal" : undefined}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          // A date picker has no "done": a full date is a choice.
          if (field.type === "date" && (e.target.value === "" || /^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) && e.target.value !== (field.value ?? "")) save.mutate(e.target.value || null);
        }}
        onBlur={field.type === "date" ? undefined : commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setDraft(field.value ?? "");
          }
        }}
        placeholder={t("library.fields.empty")}
        aria-label={label}
        className="h-8 min-w-0 text-sm"
      />
      {error}
    </>
  );
}
