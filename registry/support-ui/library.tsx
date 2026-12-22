"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSupport, useCan } from "./provider";
import type { FieldDefinition, FieldScope, FieldType, Macro, MacroAction, SavedReply } from "./client";
import { describeMacro } from "./macros";

/*
 * The team's library: saved replies, macros, custom fields and the tag list. Each section shows
 * when the client has its methods. Changing the team's needs "library"; anyone keeps personal
 * saved replies.
 */

type T = ReturnType<typeof useSupport>["t"];

/** The variables a saved reply or a macro's text can hold, for the editors' buttons. */
const VARIABLES = ["customer.firstName", "customer.name", "customer.company", "agent.firstName", "ticket.number", "ticket.subject"];
const TYPES: FieldType[] = ["text", "choice", "number", "date"];
const ACTIONS: MacroAction["type"][] = ["reply", "note", "addTags", "removeTags", "setField", "assign", "status"];
const ONCE: MacroAction["type"][] = ["reply", "note", "assign", "status"];

const errorText = (error: unknown, t: T) => (error instanceof Error && error.message ? error.message : t("errors.send"));

/** Saved replies, macros, fields and tags on one page. */
export function SupportLibrary() {
  return (
    <div className="max-w-3xl space-y-12">
      <SupportSavedReplies />
      <SupportMacros />
      <SupportFields />
      <SupportTags />
    </div>
  );
}

function Heading({ title, help, action }: { title: string; help: string; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{help}</p>
      </div>
      {action}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

/** Edit and delete for a row, with delete asking once more in place. */
function RowActions({ label, onEdit, onDelete, deleting }: { label: string; onEdit?: () => void; onDelete?: () => void; deleting: boolean }) {
  const { t } = useSupport();
  const [confirming, setConfirming] = useState(false);
  if (confirming && onDelete) {
    return (
      <span className="flex shrink-0 items-center gap-1">
        <Button type="button" size="sm" variant="destructive" disabled={deleting} onClick={onDelete}>
          {deleting && <Loader2 className="size-4 animate-spin" />}
          {t("library.delete")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
          {t("actions.cancel")}
        </Button>
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center">
      {onEdit && (
        <Button type="button" size="icon" variant="ghost" className="size-8" onClick={onEdit} aria-label={t("library.edit", { name: label })} title={t("library.edit", { name: label })}>
          <Pencil className="size-4" />
        </Button>
      )}
      {onDelete && (
        <Button type="button" size="icon" variant="ghost" className="size-8 hover:text-destructive" onClick={() => setConfirming(true)} aria-label={t("library.deleteNamed", { name: label })} title={t("library.deleteNamed", { name: label })}>
          <Trash2 className="size-4" />
        </Button>
      )}
    </span>
  );
}

/** Buttons that put a variable where the caret is in a text box. */
function VariableButtons({ target, onInsert, fields }: { target: RefObject<HTMLTextAreaElement | null>; onInsert: (text: string) => void; fields: FieldDefinition[] }) {
  const { t } = useSupport();
  const all = [...VARIABLES, ...fields.map((f) => `field.${f.key}`)];
  const insert = (name: string) => {
    const el = target.current;
    const token = `{${name}}`;
    if (!el) return onInsert(token);
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    onInsert(`${el.value.slice(0, start)}${token}${el.value.slice(end)}`);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">{t("library.variables")}</p>
      <div className="flex flex-wrap gap-1">
        {all.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => insert(name)}
            dir="ltr"
            className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {`{${name}}`}
          </button>
        ))}
      </div>
    </div>
  );
}

const useFields = () => {
  const { client } = useSupport();
  return useQuery({ queryKey: ["support", "fields"], queryFn: () => client.listFields!(), enabled: Boolean(client.listFields), staleTime: 60_000 });
};

// ------------------------------------------------------------- saved replies

/** The team's saved replies and the agent's own. Anyone adds personal ones; the team's need "library". */
export function SupportSavedReplies() {
  const { client, t, viewerId } = useSupport();
  const can = useCan();
  const queryClient = useQueryClient();
  const replies = useQuery({ queryKey: ["support", "saved-replies"], queryFn: () => client.listSavedReplies!(), enabled: Boolean(client.listSavedReplies) });
  const [editing, setEditing] = useState<SavedReply | "new" | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => client.deleteSavedReply!({ id }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["support", "saved-replies"] }),
  });
  if (!client.listSavedReplies) return null;
  const writable = Boolean(client.saveSavedReply);
  const mayChange = (reply: SavedReply) => writable && (reply.ownerId === viewerId || can("library"));

  return (
    <section className="space-y-4">
      <Heading
        title={t("library.replies.heading")}
        help={t("library.replies.help")}
        action={
          writable && (
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-4" />
              {t("library.replies.new")}
            </Button>
          )
        }
      />
      {replies.data?.length ? (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {replies.data.map((reply) => (
            <li key={reply.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <bdi className="truncate">{reply.title}</bdi>
                  {reply.shortcut && (
                    <span dir="ltr" className="shrink-0 font-mono text-xs font-normal text-muted-foreground">
                      /{reply.shortcut}
                    </span>
                  )}
                  {reply.ownerId && <span className="shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">{t("library.replies.personal")}</span>}
                </p>
                <p dir="auto" className="truncate text-sm text-muted-foreground">
                  {reply.body.replace(/\s+/g, " ")}
                </p>
              </div>
              {mayChange(reply) && (
                <RowActions
                  label={reply.title}
                  onEdit={() => setEditing(reply)}
                  onDelete={client.deleteSavedReply ? () => remove.mutate(reply.id) : undefined}
                  deleting={remove.isPending && remove.variables === reply.id}
                />
              )}
            </li>
          ))}
        </ul>
      ) : replies.data ? (
        <Empty>{t("library.replies.empty")}</Empty>
      ) : (
        <Skeleton className="h-16" />
      )}
      {remove.error && <p className="text-sm text-destructive">{errorText(remove.error, t)}</p>}
      <SavedReplyDialog reply={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function SavedReplyDialog({ reply, onClose }: { reply: SavedReply | "new" | null; onClose: () => void }) {
  const { client, t } = useSupport();
  const can = useCan();
  const queryClient = useQueryClient();
  const fields = useFields().data ?? [];
  const existing = reply && reply !== "new" ? reply : null;
  // Without "library", a reply is the agent's own.
  const shared = can("library");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [shortcut, setShortcut] = useState("");
  const [personal, setPersonal] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!reply) return;
    setTitle(existing?.title ?? "");
    setBody(existing?.body ?? "");
    setShortcut(existing?.shortcut ?? "");
    setPersonal(existing ? Boolean(existing.ownerId) : !shared);
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply]);
  const save = useMutation({
    mutationFn: () => client.saveSavedReply!({ id: existing?.id ?? null, title, body, shortcut: shortcut.trim() || null, personal }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["support", "saved-replies"] });
      onClose();
    },
  });

  return (
    <Dialog open={reply !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(existing ? "library.replies.editTitle" : "library.replies.new")}</DialogTitle>
          <DialogDescription>{t("library.replies.dialogHelp")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
            <div className="grid gap-1.5">
              <label htmlFor="support-reply-title" className="text-sm font-medium">
                {t("library.replies.title")}
              </label>
              <Input id="support-reply-title" dir="auto" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={t("library.replies.titlePlaceholder")} />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="support-reply-shortcut" className="text-sm font-medium">
                {t("library.replies.shortcut")}
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 font-mono text-sm text-muted-foreground" aria-hidden>
                  /
                </span>
                <Input id="support-reply-shortcut" dir="ltr" value={shortcut} maxLength={40} onChange={(e) => setShortcut(e.target.value.replace(/\s/g, ""))} placeholder={t("library.optional")} className="ps-6 font-mono" />
              </div>
            </div>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="support-reply-body" className="text-sm font-medium">
              {t("library.replies.body")}
            </label>
            <Textarea id="support-reply-body" ref={box} dir="auto" value={body} onChange={(e) => setBody(e.target.value)} className="min-h-40" placeholder={t("library.replies.bodyPlaceholder")} />
            <VariableButtons target={box} onInsert={setBody} fields={fields} />
          </div>
          {shared ? (
            <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-2.5">
              <div className="space-y-0.5">
                <label htmlFor="support-reply-personal" className="text-sm font-medium">
                  {t("library.replies.personalLabel")}
                </label>
                <p className="text-xs text-muted-foreground">{t("library.replies.personalHelp")}</p>
              </div>
              <Switch id="support-reply-personal" checked={personal} onCheckedChange={(value) => setPersonal(Boolean(value))} />
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t("library.replies.onlyYou")}</p>
          )}
          {save.error && <p className="text-sm text-destructive">{errorText(save.error, t)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={!title.trim() || !body.trim() || save.isPending}>
              {save.isPending && <Loader2 className="size-4 animate-spin" />}
              {t("library.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------- macros

/** The team's macros. Everyone sees them; changing them needs "library". */
export function SupportMacros() {
  const { client, t } = useSupport();
  const queryClient = useQueryClient();
  const macros = useQuery({ queryKey: ["support", "macros"], queryFn: () => client.listMacros!(), enabled: Boolean(client.listMacros) });
  const agents = useQuery({ queryKey: ["support", "agents"], queryFn: () => client.listAgents(), staleTime: 5 * 60_000 });
  const fields = useFields().data ?? [];
  const [editing, setEditing] = useState<Macro | "new" | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => client.deleteMacro!({ id }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["support", "macros"] }),
  });
  if (!client.listMacros) return null;
  const writable = Boolean(client.saveMacro);
  const names = { agents: agents.data ?? [], fields };

  return (
    <section className="space-y-4">
      <Heading
        title={t("library.macros.heading")}
        help={t("library.macros.help")}
        action={
          writable && (
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-4" />
              {t("library.macros.new")}
            </Button>
          )
        }
      />
      {macros.data?.length ? (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {macros.data.map((macro) => (
            <li key={macro.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p dir="auto" className="truncate text-sm font-medium">
                  {macro.name}
                </p>
                <p dir="auto" className="truncate text-sm text-muted-foreground">
                  {describeMacro(macro, t, names)}
                </p>
              </div>
              {writable && (
                <RowActions
                  label={macro.name}
                  onEdit={() => setEditing(macro)}
                  onDelete={client.deleteMacro ? () => remove.mutate(macro.id) : undefined}
                  deleting={remove.isPending && remove.variables === macro.id}
                />
              )}
            </li>
          ))}
        </ul>
      ) : macros.data ? (
        <Empty>{t("library.macros.empty")}</Empty>
      ) : (
        <Skeleton className="h-16" />
      )}
      {remove.error && <p className="text-sm text-destructive">{errorText(remove.error, t)}</p>}
      <MacroDialog macro={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

const blankAction = (type: MacroAction["type"], fields: FieldDefinition[]): MacroAction => {
  switch (type) {
    case "reply":
    case "note":
      return { type, text: "" };
    case "addTags":
    case "removeTags":
      return { type, tags: [] };
    case "setField":
      return { type, key: fields[0]?.key ?? "", value: null };
    case "assign":
      return { type, assignee: "me" };
    case "status":
      return { type, status: "solved" };
  }
};

function MacroDialog({ macro, onClose }: { macro: Macro | "new" | null; onClose: () => void }) {
  const { client, t } = useSupport();
  const queryClient = useQueryClient();
  const fields = useFields().data ?? [];
  const existing = macro && macro !== "new" ? macro : null;
  const [name, setName] = useState("");
  const [actions, setActions] = useState<MacroAction[]>([]);
  // Tags are edited as text ("refund, vip") and split when saved.
  const [tagText, setTagText] = useState<Record<number, string>>({});
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!macro) return;
    setName(existing?.name ?? "");
    setActions(existing?.actions ?? [{ type: "reply", text: "" }]);
    setTagText(Object.fromEntries((existing?.actions ?? []).map((a, i) => [i, a.type === "addTags" || a.type === "removeTags" ? a.tags.join(", ") : ""])));
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [macro]);
  const save = useMutation({
    mutationFn: () =>
      client.saveMacro!({
        id: existing?.id ?? null,
        name,
        actions: actions.map((action, i) =>
          action.type === "addTags" || action.type === "removeTags"
            ? { type: action.type, tags: (tagText[i] ?? "").split(",").map((tag) => tag.trim()).filter(Boolean) }
            : action
        ),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["support", "macros"] });
      onClose();
    },
  });
  const set = (index: number, action: MacroAction) => setActions(actions.map((a, i) => (i === index ? action : a)));
  const remove = (index: number) => {
    setActions(actions.filter((_, i) => i !== index));
    setTagText(Object.fromEntries(Object.entries(tagText).filter(([i]) => Number(i) !== index).map(([i, v]) => [Number(i) > index ? Number(i) - 1 : Number(i), v])));
  };
  const available = ACTIONS.filter((type) => !(ONCE.includes(type) && actions.some((a) => a.type === type)) && (type !== "setField" || fields.length > 0));

  return (
    <Dialog open={macro !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t(existing ? "library.macros.editTitle" : "library.macros.new")}</DialogTitle>
          <DialogDescription>{t("library.macros.dialogHelp")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid gap-1.5">
            <label htmlFor="support-macro-name" className="text-sm font-medium">
              {t("library.macros.name")}
            </label>
            <Input id="support-macro-name" dir="auto" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={t("library.macros.namePlaceholder")} />
          </div>
          <ol className="grid gap-3">
            {actions.map((action, index) => (
              <li key={index} className="space-y-2 rounded-lg border bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{t(`library.macros.actions.${action.type}`)}</span>
                  <Button type="button" variant="ghost" size="icon" className="size-7 text-muted-foreground hover:text-destructive" onClick={() => remove(index)} aria-label={t("library.macros.removeAction", { action: t(`library.macros.actions.${action.type}`) })}>
                    <X className="size-4" />
                  </Button>
                </div>
                <ActionEditor action={action} onChange={(next) => set(index, next)} tags={tagText[index] ?? ""} onTags={(value) => setTagText({ ...tagText, [index]: value })} fields={fields} />
              </li>
            ))}
          </ol>
          {available.length > 0 && actions.length < 20 && (
            <DropdownMenu open={menu} onOpenChange={setMenu}>
              <DropdownMenuTrigger className="inline-flex h-8 w-fit items-center gap-1.5 rounded-md border border-dashed px-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
                <Plus className="size-4" aria-hidden />
                {t("library.macros.addAction")}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-auto min-w-48">
                {available.map((type) => (
                  <DropdownMenuItem
                    key={type}
                    onClick={() => {
                      setMenu(false);
                      setActions([...actions, blankAction(type, fields)]);
                    }}
                  >
                    {t(`library.macros.actions.${type}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <p className="text-xs text-muted-foreground">{t("library.macros.order")}</p>
          {save.error && <p className="text-sm text-destructive">{errorText(save.error, t)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim() || !actions.length || save.isPending}>
              {save.isPending && <Loader2 className="size-4 animate-spin" />}
              {t("library.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const ME = "__me__";
const NOBODY = "__nobody__";
const NONE = "__none__";

function ActionEditor({ action, onChange, tags, onTags, fields }: { action: MacroAction; onChange: (action: MacroAction) => void; tags: string; onTags: (value: string) => void; fields: FieldDefinition[] }) {
  const { client, t } = useSupport();
  const box = useRef<HTMLTextAreaElement>(null);
  const agents = useQuery({ queryKey: ["support", "agents"], queryFn: () => client.listAgents(), staleTime: 5 * 60_000, enabled: action.type === "assign" });
  switch (action.type) {
    case "reply":
    case "note":
      return (
        <div className="space-y-2">
          <Textarea
            ref={box}
            dir="auto"
            value={action.text}
            onChange={(e) => onChange({ ...action, text: e.target.value })}
            className="min-h-24"
            aria-label={t(`library.macros.actions.${action.type}`)}
            placeholder={t(action.type === "reply" ? "library.macros.replyPlaceholder" : "library.macros.notePlaceholder")}
          />
          <VariableButtons target={box} onInsert={(text) => onChange({ ...action, text })} fields={fields} />
        </div>
      );
    case "addTags":
    case "removeTags":
      return <Input dir="auto" value={tags} onChange={(e) => onTags(e.target.value)} placeholder={t("library.macros.tagsPlaceholder")} aria-label={t(`library.macros.actions.${action.type}`)} />;
    case "setField": {
      const field = fields.find((f) => f.key === action.key);
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <Select value={action.key} onValueChange={(key) => key && onChange({ type: "setField", key: String(key), value: null })}>
            <SelectTrigger className="w-full" aria-label={t("library.macros.field")}>
              <SelectValue>{field?.label ?? action.key}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {fields.map((f) => (
                <SelectItem key={f.key} value={f.key}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {field?.type === "choice" ? (
            <Select value={action.value ?? NONE} onValueChange={(value) => onChange({ ...action, value: !value || value === NONE ? null : String(value) })}>
              <SelectTrigger className="w-full" aria-label={t("library.macros.value")}>
                <SelectValue>{action.value ?? t("library.macros.clear")}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t("library.macros.clear")}</SelectItem>
                {field.choices.map((choice) => (
                  <SelectItem key={choice} value={choice}>
                    {choice}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              type={field?.type === "date" ? "date" : field?.type === "number" ? "number" : "text"}
              dir={field?.type === "text" ? "auto" : "ltr"}
              value={action.value ?? ""}
              onChange={(e) => onChange({ ...action, value: e.target.value || null })}
              placeholder={t("library.macros.clear")}
              aria-label={t("library.macros.value")}
            />
          )}
        </div>
      );
    }
    case "assign": {
      const value = action.assignee === "me" ? ME : action.assignee === null ? NOBODY : action.assignee;
      const label = action.assignee === "me" ? t("library.macros.assignMe") : action.assignee === null ? t("library.macros.unassign") : (agents.data?.find((a) => a.id === action.assignee)?.name ?? action.assignee);
      return (
        <Select value={value} onValueChange={(next) => next && onChange({ type: "assign", assignee: next === ME ? "me" : next === NOBODY ? null : String(next) })}>
          <SelectTrigger className="w-full sm:w-64" aria-label={t("library.macros.actions.assign")}>
            <SelectValue>{label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ME}>{t("library.macros.assignMe")}</SelectItem>
            {agents.data?.map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {agent.name}
              </SelectItem>
            ))}
            <SelectItem value={NOBODY}>{t("library.macros.unassign")}</SelectItem>
          </SelectContent>
        </Select>
      );
    }
    case "status":
      return (
        <div className="space-y-1.5">
          <Select value={action.status} onValueChange={(status) => status && onChange({ type: "status", status: status as "open" | "waiting" | "solved" })}>
            <SelectTrigger className="w-full sm:w-64" aria-label={t("library.macros.actions.status")}>
              <SelectValue>{t(`status.${action.status}`)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(["open", "waiting", "solved"] as const).map((status) => (
                <SelectItem key={status} value={status}>
                  {t(`status.${status}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">{t("library.macros.statusHelp")}</p>
        </div>
      );
  }
}

// ------------------------------------------------------------------- fields

/** The team's custom fields. Changing them needs "library". */
export function SupportFields() {
  const { client, t } = useSupport();
  const queryClient = useQueryClient();
  const fields = useFields();
  const [editing, setEditing] = useState<FieldDefinition | "new" | null>(null);
  const remove = useMutation({
    mutationFn: (key: string) => client.deleteField!({ key }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["support", "fields"] });
      queryClient.invalidateQueries({ queryKey: ["support", "ticket"] });
    },
  });
  if (!client.listFields) return null;
  const writable = Boolean(client.saveField);

  return (
    <section className="space-y-4">
      <Heading
        title={t("library.fields.settingsHeading")}
        help={t("library.fields.help")}
        action={
          writable && (
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")}>
              <Plus className="size-4" />
              {t("library.fields.new")}
            </Button>
          )
        }
      />
      {fields.data?.length ? (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {fields.data.map((field) => (
            <li key={field.key} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <bdi className="truncate">{field.label}</bdi>
                  <span dir="ltr" className="shrink-0 font-mono text-xs font-normal text-muted-foreground">
                    {`{field.${field.key}}`}
                  </span>
                </p>
                <p dir="auto" className="truncate text-sm text-muted-foreground">
                  {[t(`library.fields.types.${field.type}`), t(`library.fields.scopes.${field.appliesTo}`), field.choices.join(", ")].filter(Boolean).join(" · ")}
                </p>
              </div>
              {writable && (
                <RowActions
                  label={field.label}
                  onEdit={() => setEditing(field)}
                  onDelete={client.deleteField ? () => remove.mutate(field.key) : undefined}
                  deleting={remove.isPending && remove.variables === field.key}
                />
              )}
            </li>
          ))}
        </ul>
      ) : fields.data ? (
        <Empty>{t("library.fields.emptyList")}</Empty>
      ) : (
        <Skeleton className="h-16" />
      )}
      {remove.error && <p className="text-sm text-destructive">{errorText(remove.error, t)}</p>}
      <FieldDialog field={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function FieldDialog({ field, onClose }: { field: FieldDefinition | "new" | null; onClose: () => void }) {
  const { client, t } = useSupport();
  const queryClient = useQueryClient();
  const existing = field && field !== "new" ? field : null;
  const [label, setLabel] = useState("");
  const [type, setType] = useState<FieldType>("text");
  const [appliesTo, setAppliesTo] = useState<FieldScope>("ticket");
  const [choices, setChoices] = useState("");
  useEffect(() => {
    if (!field) return;
    setLabel(existing?.label ?? "");
    setType(existing?.type ?? "text");
    setAppliesTo(existing?.appliesTo ?? "ticket");
    setChoices(existing?.choices.join("\n") ?? "");
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field]);
  const save = useMutation({
    mutationFn: () =>
      client.saveField!({
        key: existing?.key ?? null,
        label,
        type,
        appliesTo,
        choices: type === "choice" ? choices.split("\n").map((c) => c.trim()).filter(Boolean) : [],
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["support", "fields"] });
      queryClient.invalidateQueries({ queryKey: ["support", "ticket"] });
      onClose();
    },
  });

  return (
    <Dialog open={field !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(existing ? "library.fields.editTitle" : "library.fields.new")}</DialogTitle>
          <DialogDescription>{t(existing ? "library.fields.fixed" : "library.fields.dialogHelp")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid gap-1.5">
            <label htmlFor="support-field-label" className="text-sm font-medium">
              {t("library.fields.label")}
            </label>
            <Input id="support-field-label" dir="auto" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder={t("library.fields.labelPlaceholder")} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">{t("library.fields.type")}</span>
              <Select value={type} onValueChange={(value) => value && setType(value as FieldType)} disabled={Boolean(existing)}>
                <SelectTrigger className="w-full" aria-label={t("library.fields.type")}>
                  <SelectValue>{t(`library.fields.types.${type}`)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {TYPES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(`library.fields.types.${value}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">{t("library.fields.appliesTo")}</span>
              <Select value={appliesTo} onValueChange={(value) => value && setAppliesTo(value as FieldScope)} disabled={Boolean(existing)}>
                <SelectTrigger className="w-full" aria-label={t("library.fields.appliesTo")}>
                  <SelectValue>{t(`library.fields.scopes.${appliesTo}`)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(["ticket", "customer"] as const).map((value) => (
                    <SelectItem key={value} value={value}>
                      {t(`library.fields.scopes.${value}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {appliesTo === "customer" && <p className="-mt-2 text-xs text-muted-foreground">{t("library.fields.customerHelp")}</p>}
          {type === "choice" && (
            <div className="grid gap-1.5">
              <label htmlFor="support-field-choices" className="text-sm font-medium">
                {t("library.fields.choices")}
              </label>
              <Textarea id="support-field-choices" dir="auto" value={choices} onChange={(e) => setChoices(e.target.value)} className="min-h-28" placeholder={t("library.fields.choicesPlaceholder")} />
              <p className="text-xs text-muted-foreground">{t("library.fields.choicesHelp")}</p>
            </div>
          )}
          {save.error && <p className="text-sm text-destructive">{errorText(save.error, t)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={!label.trim() || (type === "choice" && !choices.trim()) || save.isPending}>
              {save.isPending && <Loader2 className="size-4 animate-spin" />}
              {t("library.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --------------------------------------------------------------------- tags

/** The team's tag list, which the tag picker suggests, with how many tickets carry each tag. Any tag can still be added to a ticket. */
export function SupportTags() {
  const { client, t, locale } = useSupport();
  const queryClient = useQueryClient();
  const tags = useQuery({ queryKey: ["support", "tags"], queryFn: () => client.listTags!(), enabled: Boolean(client.listTags) });
  const [draft, setDraft] = useState("");
  const save = useMutation({
    mutationFn: (next: string[]) => client.updateTags!({ tags: next }),
    onSuccess: () => setDraft(""),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["support", "tags"] }),
  });
  if (!client.listTags) return null;
  const writable = Boolean(client.updateTags);
  const team = (tags.data ?? []).filter((tag) => tag.team);
  const others = (tags.data ?? []).filter((tag) => !tag.team);
  const list = team.map((tag) => tag.tag);
  const count = (n: number) => new Intl.NumberFormat(locale).format(n);

  return (
    <section className="space-y-4">
      <Heading title={t("library.tags.settingsHeading")} help={t("library.tags.help")} />
      {!tags.data ? (
        <Skeleton className="h-16" />
      ) : (
        <div className="space-y-4 rounded-lg border bg-card p-4">
          {team.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {team.map((tag) => (
                <li key={tag.tag} className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-sm">
                  <bdi>{tag.tag}</bdi>
                  <span className="text-xs text-muted-foreground tabular-nums" title={t("library.tags.tickets", { count: tag.tickets })}>
                    {count(tag.tickets)}
                  </span>
                  {writable && (
                    <button
                      type="button"
                      onClick={() => save.mutate(list.filter((other) => other !== tag.tag))}
                      disabled={save.isPending}
                      className="text-muted-foreground hover:text-foreground"
                      aria-label={t("library.tags.removeFromList", { tag: tag.tag })}
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("library.tags.emptyList")}</p>
          )}
          {writable && (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const added = draft.split(",").map((v) => v.trim()).filter(Boolean);
                if (added.length) save.mutate([...list, ...added]);
              }}
            >
              <Input dir="auto" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t("library.tags.placeholder")} className="h-9 max-w-xs" aria-label={t("library.tags.addToList")} />
              <Button type="submit" variant="outline" size="sm" disabled={!draft.trim() || save.isPending}>
                {save.isPending && <Loader2 className="size-4 animate-spin" />}
                {t("library.tags.addToList")}
              </Button>
            </form>
          )}
          {others.length > 0 && (
            <div className="space-y-2 border-t pt-4">
              <p className="text-xs text-muted-foreground">{t("library.tags.inUse")}</p>
              <ul className="flex flex-wrap gap-1.5">
                {others.slice(0, 40).map((tag) => (
                  <li key={tag.tag}>
                    {writable ? (
                      <button
                        type="button"
                        onClick={() => save.mutate([...list, tag.tag])}
                        disabled={save.isPending}
                        className="inline-flex items-center gap-1.5 rounded-md border border-dashed px-2 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                        title={t("library.tags.addNamed", { tag: tag.tag })}
                      >
                        <Plus className="size-3.5" aria-hidden />
                        <bdi>{tag.tag}</bdi>
                        <span className="text-xs tabular-nums">{count(tag.tickets)}</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm text-muted-foreground">
                        <bdi>{tag.tag}</bdi>
                        <span className="text-xs tabular-nums">{count(tag.tickets)}</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {save.error && <p className="text-sm text-destructive">{errorText(save.error, t)}</p>}
        </div>
      )}
    </section>
  );
}
