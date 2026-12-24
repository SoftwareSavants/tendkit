"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, Bold, Copy, Link as LinkIcon, Loader2, Monitor, Plus, Smartphone, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { blankBlock, directionOf, EMAIL_BLOCK_TYPES, EMAIL_LIMITS, EMAIL_STYLES, type EmailBlock, type EmailContent, type EmailVariable } from "@/lib/email-templates/blocks";
import { renderEmail } from "@/lib/email-templates/render";
import type { TemplateRow } from "./client";
import { EmailPreview } from "./email-preview";
import { useEmailTemplates, useEmailTemplatesConfig } from "./provider";

/*
 * One template: its blocks on one side, the email as it will arrive on the other. The preview is
 * the email itself, drawn by the same function your server sends with.
 */

/** A block with a key of its own, so moving it keeps the focus and the text where they are. */
type Row = { key: number; block: EmailBlock };

let nextKey = 0;
const rowOf = (block: EmailBlock): Row => ({ key: nextKey++, block });

/** Only the email's own fields: a template also has an id, a name and dates. */
export const contentOf = ({ subject, preview, lang, style, blocks }: EmailContent): EmailContent => ({ subject, preview, lang, style, blocks });

export const blankContent = (lang: string): EmailContent => ({ subject: "", preview: "", lang, style: "card", blocks: [blankBlock("heading"), blankBlock("text")] });

export const samplesOf = (variables: readonly EmailVariable[]) => Object.fromEntries(variables.map((v) => [v.key, v.sample]));

/** `initial` is read once: give the component a `key` to open another template in its place. */
export function EmailTemplateEditor({
  id: givenId = null,
  initial,
  onClose,
  onSaved,
}: {
  id?: string | null;
  initial: { name: string; content: EmailContent };
  onClose: () => void;
  onSaved?: (template: TemplateRow) => void;
}) {
  const { client, t, languages } = useEmailTemplates();
  const queryClient = useQueryClient();
  const config = useEmailTemplatesConfig();
  const [id, setId] = useState(givenId);
  const [name, setName] = useState(initial.name);
  const [meta, setMeta] = useState(() => ({ subject: initial.content.subject, preview: initial.content.preview, lang: initial.content.lang, style: initial.content.style }));
  const [rows, setRows] = useState<Row[]>(() => initial.content.blocks.map(rowOf));
  const [saved, setSaved] = useState(() => JSON.stringify([initial.name, contentOf(initial.content)]));
  const [leaving, setLeaving] = useState(false);
  const [phone, setPhone] = useState(false);
  const [pane, setPane] = useState<"edit" | "preview">("edit");

  const content = useMemo<EmailContent>(() => ({ ...meta, blocks: rows.map((row) => row.block) }), [meta, rows]);
  const current = JSON.stringify([name, contentOf(content)]);
  const dirty = current !== saved;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = useMutation({
    // `snapshot`: what was sent, so typing while it saves still counts as unsaved.
    mutationFn: ({ snapshot: _, ...input }: { id: string | null; name: string; content: EmailContent; snapshot: string }) => client.save(input),
    onSuccess: (template, { snapshot }) => {
      setId(template.id);
      setSaved(snapshot);
      queryClient.invalidateQueries({ queryKey: ["email-templates", "list"] });
      onSaved?.(template);
    },
  });

  if (config.error) return <p className="text-sm text-destructive">{config.error.message}</p>;
  if (!config.data) return <Skeleton className="h-96" />;
  const { brand, variables } = config.data;
  const canEdit = config.data.canEdit !== false;
  const email = renderEmail(content, { brand, values: samplesOf(variables) });
  const dir = directionOf(meta.lang);

  const change = (at: number, block: EmailBlock) => setRows((all) => all.map((row, i) => (i === at ? { ...row, block } : row)));
  const move = (at: number, by: -1 | 1) =>
    setRows((all) => {
      const next = [...all];
      [next[at], next[at + by]] = [next[at + by]!, next[at]!];
      return next;
    });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {leaving ? (
          <>
            <p className="me-1 text-sm">{t("editor.discard")}</p>
            <Button type="button" size="sm" variant="destructive" onClick={onClose}>
              {t("editor.discardYes")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setLeaving(false)}>
              {t("editor.discardNo")}
            </Button>
          </>
        ) : (
          <Button type="button" size="sm" variant="ghost" onClick={() => (dirty && canEdit ? setLeaving(true) : onClose())}>
            <ArrowLeft className="size-4 rtl:rotate-180" />
            {t("editor.back")}
          </Button>
        )}
        <span className="flex-1" />
        <span className="text-sm text-muted-foreground" aria-live="polite">
          {!canEdit ? t("editor.readOnly") : save.isPending ? null : dirty ? t("editor.unsaved") : id ? t("editor.saved") : null}
        </span>
        {canEdit && (
          <Button type="button" size="sm" disabled={save.isPending || (!dirty && id !== null)} onClick={() => save.mutate({ id, name, content, snapshot: current })}>
            {save.isPending && <Loader2 className="size-4 animate-spin" />}
            {t("editor.save")}
          </Button>
        )}
      </div>
      {save.error && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      )}

      <div className="lg:hidden">
        <Choice label={t("editor.view")} value={pane} onChange={setPane} options={[{ value: "edit", label: t("editor.edit") }, { value: "preview", label: t("editor.preview") }]} />
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <fieldset disabled={!canEdit} className={`min-w-0 space-y-6 ${pane === "edit" ? "" : "max-lg:hidden"}`}>
          <div className="grid gap-4">
            <Field label={t("editor.name")} help={t("editor.nameHelp")}>
              {(field) => <Input {...field} dir="auto" value={name} maxLength={EMAIL_LIMITS.name} onChange={(e) => setName(e.target.value)} />}
            </Field>
            <Field label={t("editor.subject")}>
              {(field) => <Input {...field} dir={dir} value={meta.subject} maxLength={EMAIL_LIMITS.subject} onChange={(e) => setMeta({ ...meta, subject: e.target.value })} />}
            </Field>
            <Field label={t("editor.previewText")} help={t("editor.previewTextHelp")}>
              {(field) => <Input {...field} dir={dir} value={meta.preview} maxLength={EMAIL_LIMITS.preview} onChange={(e) => setMeta({ ...meta, preview: e.target.value })} />}
            </Field>
            <div className="flex flex-wrap items-start gap-4">
              <div className="grid gap-1.5">
                <span className="text-sm font-medium">{t("editor.style")}</span>
                <Choice label={t("editor.style")} value={meta.style} onChange={(style) => setMeta({ ...meta, style })} options={EMAIL_STYLES.map((style) => ({ value: style, label: t(`styles.${style}`) }))} />
              </div>
              <div className="grid gap-1.5">
                <span className="text-sm font-medium">{t("editor.language")}</span>
                <Select value={meta.lang} onValueChange={(lang) => lang && setMeta({ ...meta, lang: String(lang) })} disabled={!canEdit}>
                  <SelectTrigger className="w-40" aria-label={t("editor.language")}>
                    <SelectValue>{languageName(meta.lang)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {[...new Set([...languages, meta.lang])].map((lang) => (
                      <SelectItem key={lang} value={lang}>
                        {languageName(lang)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-sm font-medium">{t("editor.blocks")}</h2>
            <ol className="space-y-3">
              {rows.map(({ key, block }, i) => (
                <li key={key} className="rounded-lg border bg-card">
                  <div className="flex items-center gap-0.5 py-1 ps-3 pe-1">
                    <span className="flex-1 text-xs font-medium text-muted-foreground">{t(`blocks.${block.type}`)}</span>
                    <IconButton label={t("editor.moveUp")} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp className="size-4" />
                    </IconButton>
                    <IconButton label={t("editor.moveDown")} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown className="size-4" />
                    </IconButton>
                    <IconButton label={t("editor.duplicate")} disabled={rows.length >= EMAIL_LIMITS.blocks} onClick={() => setRows((all) => all.toSpliced(i + 1, 0, rowOf(block)))}>
                      <Copy className="size-4" />
                    </IconButton>
                    <IconButton label={t("editor.remove")} onClick={() => setRows((all) => all.filter((row) => row.key !== key))}>
                      <Trash2 className="size-4" />
                    </IconButton>
                  </div>
                  {block.type !== "divider" && (
                    <div className="grid gap-3 px-3 pb-3">
                      <BlockFields block={block} dir={dir} variables={variables} onChange={(next) => change(i, next)} />
                    </div>
                  )}
                </li>
              ))}
            </ol>
            {rows.length === 0 && <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{t("editor.noBlocks")}</p>}
            {canEdit && rows.length < EMAIL_LIMITS.blocks && <AddBlock onAdd={(block) => setRows((all) => [...all, rowOf(block)])} />}
          </div>
        </fieldset>

        <div className={`min-w-0 ${pane === "preview" ? "" : "max-lg:hidden"}`}>
          <div className="space-y-3 lg:sticky lg:top-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-medium">{t("editor.preview")}</h2>
              <Choice
                label={t("editor.size")}
                value={phone ? "phone" : "computer"}
                onChange={(size) => setPhone(size === "phone")}
                options={[
                  { value: "computer", label: t("editor.computer"), icon: <Monitor className="size-4" /> },
                  { value: "phone", label: t("editor.phone"), icon: <Smartphone className="size-4" /> },
                ]}
              />
            </div>
            <div className="overflow-hidden rounded-lg border">
              {/* As an inbox lists it: who it's from, the subject, then the preview text. */}
              <div className="border-b bg-card px-4 py-3 text-sm">
                <p className="truncate font-medium">{brand.name}</p>
                <p dir={dir} className="truncate">
                  {email.subject || <span className="text-muted-foreground">{t("editor.noSubject")}</span>}
                </p>
                {meta.preview && (
                  <p dir={dir} className="truncate text-muted-foreground">
                    {renderEmail({ ...content, subject: meta.preview, blocks: [] }, { brand, values: samplesOf(variables) }).subject}
                  </p>
                )}
              </div>
              <div className="overflow-y-auto bg-muted/40 lg:max-h-[calc(100svh-14rem)]">
                <EmailPreview html={email.html} title={t("editor.preview")} width={phone ? 375 : 640} />
              </div>
            </div>
            {variables.length > 0 && <p className="text-xs text-muted-foreground">{t("editor.sampleHelp")}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

function languageName(code: string) {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    return code;
  }
}

// ------------------------------------------------------------------ blocks

function AddBlock({ onAdd }: { onAdd: (block: EmailBlock) => void }) {
  const { t } = useEmailTemplates();
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
        <Plus className="size-4" aria-hidden />
        {t("editor.addBlock")}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-48">
        {EMAIL_BLOCK_TYPES.map((type) => (
          <DropdownMenuItem
            key={type}
            onClick={() => {
              setOpen(false);
              onAdd(blankBlock(type));
            }}
          >
            {t(`blocks.${type}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function BlockFields({ block, dir, variables, onChange }: { block: EmailBlock; dir: "ltr" | "rtl"; variables: EmailVariable[]; onChange: (block: EmailBlock) => void }) {
  const { t } = useEmailTemplates();
  switch (block.type) {
    case "heading":
      return <RichText label={t("blocks.heading")} value={block.text} dir={dir} variables={variables} single onChange={(text) => onChange({ ...block, text })} />;
    case "text":
    case "callout":
      return <RichText label={t(`blocks.${block.type}`)} value={block.text} dir={dir} variables={variables} onChange={(text) => onChange({ ...block, text })} />;
    case "list":
      return (
        <>
          <RichText label={t("blocks.list")} value={block.items.join("\n")} dir={dir} variables={variables} help={t("fields.listHelp")} onChange={(text) => onChange({ ...block, items: text.split("\n") })} />
          <Toggle label={t("fields.ordered")} checked={block.ordered} onChange={(ordered) => onChange({ ...block, ordered })} />
        </>
      );
    case "button":
      return (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("fields.buttonLabel")}>{(field) => <Input {...field} dir={dir} value={block.label} maxLength={EMAIL_LIMITS.label} onChange={(e) => onChange({ ...block, label: e.target.value })} />}</Field>
            <LinkField label={t("fields.link")} value={block.href} onChange={(href) => onChange({ ...block, href })} />
          </div>
          <Toggle label={t("fields.secondary")} checked={block.secondary} onChange={(secondary) => onChange({ ...block, secondary })} />
        </>
      );
    case "image":
      return (
        <>
          <LinkField label={t("fields.imageSrc")} help={t("fields.imageSrcHelp")} value={block.src} onChange={(src) => onChange({ ...block, src })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("fields.alt")} help={t("fields.altHelp")}>
              {(field) => <Input {...field} dir={dir} value={block.alt} maxLength={EMAIL_LIMITS.alt} onChange={(e) => onChange({ ...block, alt: e.target.value })} />}
            </Field>
            <LinkField label={t("fields.imageLink")} value={block.href ?? ""} onChange={(href) => onChange({ ...block, href: href || null })} />
          </div>
        </>
      );
    case "divider":
      return null;
  }
}

/** A text box with bold, link and the variables, each written where the caret is. */
function RichText({
  label,
  value,
  dir,
  variables,
  single = false,
  help,
  onChange,
}: {
  label: string;
  value: string;
  dir: "ltr" | "rtl";
  variables: EmailVariable[];
  /** One line, without bold or links. */
  single?: boolean;
  help?: string;
  onChange: (value: string) => void;
}) {
  const { t } = useEmailTemplates();
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  /** Puts `before` and `after` around the selection, or around `empty` when there's none, and selects `pick` of it. */
  const wrap = (before: string, after: string, empty: string, pick?: (from: number, words: string) => [number, number]) => {
    const el = box.current;
    if (!el) return;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? start;
    const words = value.slice(start, end) || empty;
    onChange(`${value.slice(0, start)}${before}${words}${after}${value.slice(end)}`);
    const from = start + before.length;
    const [a, b] = pick?.(from, words) ?? [from, from + words.length];
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a, b);
    });
  };
  const insert = (token: string) => {
    const el = box.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? start;
    onChange(`${value.slice(0, start)}${token}${value.slice(end)}`);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const common = { ref: box as RefObject<never>, dir, value, "aria-label": label };
  return (
    <div className="grid gap-1.5">
      {single ? (
        <Input {...common} maxLength={EMAIL_LIMITS.heading} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Textarea {...common} maxLength={EMAIL_LIMITS.text} className="min-h-24" onChange={(e) => onChange(e.target.value)} />
      )}
      <div className="flex flex-wrap items-center gap-1">
        {!single && (
          <>
            <IconButton label={t("fields.bold")} onClick={() => wrap("**", "**", t("fields.boldSample"))}>
              <Bold className="size-4" />
            </IconButton>
            <IconButton label={t("fields.addLink")} onClick={() => wrap("[", "](https://)", t("fields.linkSample"), (from, words) => [from + words.length + 2, from + words.length + 10])}>
              <LinkIcon className="size-4" />
            </IconButton>
          </>
        )}
        {variables.map((variable) => (
          <button
            key={variable.key}
            type="button"
            title={`{${variable.key}}`}
            onClick={() => insert(`{${variable.key}}`)}
            className="rounded-md border bg-background px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {variable.label}
          </button>
        ))}
      </div>
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}

// ------------------------------------------------------------------- parts

function Field({ label, help, children }: { label: string; help?: string; children: (field: { id: string }) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children({ id })}
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}

function LinkField({ label, help, value, onChange }: { label: string; help?: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field label={label} help={help}>
      {(field) => <Input {...field} dir="ltr" inputMode="url" placeholder="https://" value={value} maxLength={EMAIL_LIMITS.url} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex w-fit items-center gap-2 text-sm">
      <Switch checked={checked} onCheckedChange={(value) => onChange(Boolean(value))} />
      {label}
    </label>
  );
}

function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button type="button" size="icon" variant="ghost" className="size-8" disabled={disabled} onClick={onClick} aria-label={label} title={label}>
      {children}
    </Button>
  );
}

function Choice<V extends string>({ label, value, onChange, options }: { label: string; value: V; onChange: (value: V) => void; options: { value: V; label: string; icon?: ReactNode }[] }) {
  return (
    <div role="group" aria-label={label} className="inline-flex w-fit rounded-md border p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          aria-label={option.icon ? option.label : undefined}
          title={option.icon ? option.label : undefined}
          onClick={() => onChange(option.value)}
          className="inline-flex h-7 items-center rounded-sm px-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none aria-pressed:bg-accent aria-pressed:font-medium aria-pressed:text-foreground"
        >
          {option.icon ?? option.label}
        </button>
      ))}
    </div>
  );
}
