"use client";

import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Loader2, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import type { EmailContent } from "@/lib/email-templates/blocks";
import { renderEmail, type EmailBrand } from "@/lib/email-templates/render";
import type { TemplateRow } from "./client";
import { EmailPreview } from "./email-preview";
import { blankContent, contentOf, EmailTemplateEditor, samplesOf } from "./email-template-editor";
import { useEmailTemplates, useEmailTemplatesConfig } from "./provider";

/** What the editor opens on: a saved template, or an unsaved start. */
type Opened = { id: string } | { name: string; content: EmailContent };

/**
 * The templates, and the editor when one is open. With a router, mount `EmailTemplateList` and
 * `EmailTemplateEditor` on pages of their own instead.
 */
export function EmailTemplates() {
  const [open, setOpen] = useState<Opened | null>(null);
  if (!open) return <EmailTemplateList onOpen={setOpen} />;
  if ("id" in open) return <SavedTemplate id={open.id} onClose={() => setOpen(null)} />;
  return <EmailTemplateEditor initial={open} onClose={() => setOpen(null)} />;
}

function SavedTemplate({ id, onClose }: { id: string; onClose: () => void }) {
  const { client, t } = useEmailTemplates();
  // Read again each time it's opened, so nobody edits an old copy.
  const template = useQuery({ queryKey: ["email-templates", "one", id], queryFn: () => client.get(id), staleTime: Infinity, gcTime: 0 });
  if (template.error) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-destructive">{template.error.message}</p>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          {t("editor.back")}
        </Button>
      </div>
    );
  }
  if (!template.data) return <Skeleton className="h-96" />;
  return <EmailTemplateEditor id={id} initial={{ name: template.data.name, content: contentOf(template.data) }} onClose={onClose} />;
}

export function EmailTemplateList({ onOpen }: { onOpen: (template: Opened) => void }) {
  const { client, t, locale, languages } = useEmailTemplates();
  const queryClient = useQueryClient();
  const config = useEmailTemplatesConfig();
  const templates = useQuery({ queryKey: ["email-templates", "list"], queryFn: () => client.list() });
  const [choosing, setChoosing] = useState(false);
  const [deleting, setDeleting] = useState<TemplateRow | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["email-templates", "list"] });
  const duplicate = useMutation({
    mutationFn: (row: TemplateRow) => client.save({ name: t("list.copyName", { name: row.name }).slice(0, 120), content: contentOf(row) }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (row: TemplateRow) => client.delete(row.id),
    onSuccess: () => setDeleting(null),
    onSettled: refresh,
  });
  const error = config.error ?? templates.error;
  if (error) return <p className="text-sm text-destructive">{error.message}</p>;

  const canEdit = config.data?.canEdit !== false;
  const samples = samplesOf(config.data?.variables ?? []);
  const lang = languages.find((l) => l.split("-")[0] === locale.split("-")[0]) ?? languages[0] ?? "en";
  const startNew = () => (config.data?.starters.length ? setChoosing(true) : onOpen({ name: "", content: blankContent(lang) }));

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <p className="max-w-prose text-sm text-muted-foreground">{t("list.help")}</p>
        {config.data && canEdit && (
          <Button type="button" size="sm" onClick={startNew}>
            <Plus className="size-4" />
            {t("list.new")}
          </Button>
        )}
      </div>
      {duplicate.error && <p className="text-sm text-destructive">{duplicate.error.message}</p>}
      {!templates.data || !config.data ? (
        <Grid>
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </Grid>
      ) : templates.data.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">{t("list.empty")}</p>
      ) : (
        <Grid>
          {templates.data.map((row) => (
            <li key={row.id} className="relative">
              <Tile name={row.name} detail={row.subject} content={row} brand={config.data.brand} samples={samples} onClick={() => onOpen({ id: row.id })} />
              {canEdit && (
                <RowMenu
                  label={t("list.actions", { name: row.name })}
                  busy={duplicate.isPending && duplicate.variables.id === row.id}
                  onDuplicate={() => duplicate.mutate(row)}
                  onDelete={() => {
                    remove.reset();
                    setDeleting(row);
                  }}
                />
              )}
            </li>
          ))}
        </Grid>
      )}

      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t("list.new")}</DialogTitle>
            <DialogDescription>{t("list.startHelp")}</DialogDescription>
          </DialogHeader>
          {config.data && (
            <Grid>
              <li>
                <button
                  type="button"
                  onClick={() => onOpen({ name: "", content: blankContent(lang) })}
                  className="flex h-full min-h-40 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed text-sm text-muted-foreground transition-colors hover:border-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <Plus className="size-5" aria-hidden />
                  {t("list.blank")}
                </button>
              </li>
              {config.data.starters.map((starter) => (
                <li key={starter.id}>
                  <Tile
                    name={starter.name}
                    detail={starter.subject}
                    content={starter}
                    brand={config.data.brand}
                    samples={samples}
                    onClick={() => onOpen({ name: starter.name, content: contentOf(starter) })}
                  />
                </li>
              ))}
            </Grid>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("list.deleteTitle", { name: deleting?.name ?? "" })}</DialogTitle>
            <DialogDescription>{t("list.deleteHelp")}</DialogDescription>
          </DialogHeader>
          {remove.error && <p className="text-sm text-destructive">{remove.error.message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleting(null)}>
              {t("cancel")}
            </Button>
            <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>
              {remove.isPending && <Loader2 className="size-4 animate-spin" />}
              {t("list.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

const Grid = ({ children }: { children: ReactNode }) => <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</ul>;

/** A small picture of the email over its name. The whole tile opens it. */
function Tile({ name, detail, content, brand, samples, onClick }: { name: string; detail: string; content: EmailContent; brand: EmailBrand; samples: Record<string, string>; onClick: () => void }) {
  return (
    <div className="relative flex h-full flex-col overflow-hidden rounded-lg border bg-card transition-colors focus-within:ring-2 focus-within:ring-ring/50 hover:border-ring">
      <div className="h-44 overflow-hidden border-b bg-muted/40" aria-hidden>
        <EmailPreview html={renderEmail(content, { brand, values: samples }).html} title={name} maxHeight={176} />
      </div>
      <div className="min-w-0 py-3 ps-4 pe-12">
        <button type="button" onClick={onClick} className="block w-full truncate text-start text-sm font-medium outline-none after:absolute after:inset-0">
          <bdi>{name}</bdi>
        </button>
        <p className="truncate text-sm text-muted-foreground">
          <bdi>{detail}</bdi>
        </p>
      </div>
    </div>
  );
}

function RowMenu({ label, busy, onDuplicate, onDelete }: { label: string; busy: boolean; onDuplicate: () => void; onDelete: () => void }) {
  const { t } = useEmailTemplates();
  const [open, setOpen] = useState(false);
  const choose = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  return (
    <span className="absolute end-2 bottom-4">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger
          aria-label={label}
          disabled={busy}
          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-40">
          <DropdownMenuItem onClick={choose(onDuplicate)}>
            <Copy className="size-4" />
            {t("list.duplicate")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={choose(onDelete)}>
            <Trash2 className="size-4" />
            {t("list.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
