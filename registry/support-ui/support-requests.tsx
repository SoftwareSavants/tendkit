"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, Loader2, MessagesSquare, Paperclip } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePortal } from "./provider";
import type { PortalTicket, TicketStatus } from "./client";
import { AttachButton, UploadList, useUploads } from "./files";
import { formatTimestamp, formatWhen, initials } from "./format";
import { AttachmentChip, Kbd, MessageText, ScreenState, StatusIcon, useModKey } from "./parts";
import { SupportAsk } from "./support-ask";

/** A customer's own requests, inside your app. Conversations also continue by email. */
export function SupportRequests({ newRequestOpen, onNewRequestOpenChange }: { newRequestOpen: boolean; onNewRequestOpenChange: (open: boolean) => void }) {
  const { client, t } = usePortal();
  const list = useQuery({ queryKey: ["support-portal", "list"], queryFn: () => client.list(), refetchInterval: 30_000 });

  return (
    <>
      {client.ask && list.data?.ask && (
        <div className="mb-4">
          <SupportAsk />
        </div>
      )}
      {list.error ? (
        <div className="rounded-lg border bg-card">
          <ScreenState
            icon={AlertCircle}
            tone="error"
            title={t("errors.load")}
            action={
              <Button variant="outline" size="sm" onClick={() => list.refetch()}>
                {t("actions.retry")}
              </Button>
            }
          />
        </div>
      ) : list.isPending ? (
        <div className="divide-y rounded-lg border bg-card" aria-busy>
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3.5">
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-48" />
                <Skeleton className="h-3.5 w-3/4" />
              </div>
              <Skeleton className="h-3.5 w-16" />
            </div>
          ))}
        </div>
      ) : list.data.items.length ? (
        <ul className="@container divide-y overflow-hidden rounded-lg border bg-card">
          {list.data.items.map((item) => (
            <RequestRow key={item.id} item={item} />
          ))}
        </ul>
      ) : (
        <div className="rounded-lg border border-dashed">
          <ScreenState
            icon={MessagesSquare}
            title={t("portal.emptyTitle")}
            body={t("portal.emptyBody")}
            action={
              <Button size="sm" onClick={() => onNewRequestOpenChange(true)}>
                {t("portal.newRequest")}
              </Button>
            }
          />
        </div>
      )}
      <NewRequestDialog open={newRequestOpen} onOpenChange={onNewRequestOpenChange} />
    </>
  );
}

/** The customer's view of a status: whose turn it is. */
const portalStatus = (status: TicketStatus) => (status === "waiting" ? "awaitingYou" : status === "solved" ? "solved" : "open");

function PortalStatus({ status }: { status: TicketStatus }) {
  const { t } = usePortal();
  const key = portalStatus(status);
  // Whose turn it is: the customer's own turn is the one worth noticing.
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs", key === "awaitingYou" ? "font-medium text-foreground" : "text-muted-foreground")}>
      <StatusIcon status={status} className={key === "awaitingYou" ? "text-foreground" : undefined} />
      {t(`portal.status.${key}`)}
    </span>
  );
}

function RequestRow({ item }: { item: PortalTicket }) {
  const { t, locale, requestHref } = usePortal();
  return (
    <li>
      <Link
        href={requestHref(item.id)}
        className="grid grid-cols-[0.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 outline-none transition-colors duration-150 hover:bg-muted/50 focus-visible:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset @md:grid-cols-[0.5rem_minmax(0,1fr)_auto_3.5rem]"
      >
        <span className={cn("size-2 rounded-full", item.unread ? "bg-primary" : "bg-transparent")} role={item.unread ? "img" : undefined} aria-label={item.unread ? t("portal.newReply") : undefined} />
        <div className="min-w-0">
          <p dir="auto" className={cn("truncate text-sm", item.unread ? "font-semibold" : "font-medium")}>
            {item.subject || t("inbox.noSubject")}
          </p>
          {item.preview && (
            <p dir="auto" className="truncate text-sm text-muted-foreground">
              {item.previewKind === "outbound" && item.previewAuthor && <bdi className="text-foreground/70">{item.previewAuthor}: </bdi>}
              {item.preview}
            </p>
          )}
        </div>
        <span className="col-start-3 row-start-1 text-end text-xs text-muted-foreground tabular-nums @md:col-start-4">{formatWhen(item.lastMessageAt, locale)}</span>
        <span className="col-start-2 @md:col-start-3 @md:row-start-1">
          <PortalStatus status={item.status} />
        </span>
      </Link>
    </li>
  );
}

function NewRequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { client, t, requestHref } = usePortal();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const files = useUploads();
  const create = useMutation({
    mutationFn: () => client.create({ subject, text, ...(files.ids.length && { attachmentIds: files.ids }) }),
    onSuccess: ({ id }) => {
      queryClient.invalidateQueries({ queryKey: ["support-portal"] });
      onOpenChange(false);
      setSubject("");
      setText("");
      files.clear();
      router.push(requestHref(id));
    },
  });
  const ready = subject.trim() && text.trim() && !files.isUploading && !create.isPending;
  const error = create.error ? t("errors.send") : files.problem;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("portal.newRequest")}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) create.mutate();
          }}
        >
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t("portal.subject")}</span>
            <Input value={subject} dir="auto" maxLength={200} onChange={(e) => setSubject(e.target.value)} autoFocus />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t("portal.message")}</span>
            <Textarea value={text} dir="auto" maxLength={10_000} onChange={(e) => setText(e.target.value)} className="min-h-36" />
          </label>
          <UploadList files={files} />
          <AttachButton files={files} disabled={create.isPending} variant="outline" size="sm">
            <Paperclip className="size-4" />
            {t("composer.attach")}
          </AttachButton>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={!ready}>
              {create.isPending && <Loader2 className="size-4 animate-spin" />}
              {t("portal.send")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function useRequest(id: string) {
  const { client } = usePortal();
  return useQuery({ queryKey: ["support-portal", "request", id], queryFn: () => client.get(id), refetchInterval: 20_000 });
}

/** One request: the conversation and a reply box. */
export function SupportRequest({ id }: { id: string }) {
  const { t, listHref } = usePortal();
  const request = useRequest(id);

  // Once it's open, a refresh that fails changes nothing: a reply may be half written.
  if (request.error && !request.data) {
    return (
      <div className="mx-auto max-w-3xl rounded-lg border bg-card">
        <ScreenState
          icon={AlertCircle}
          title={t("portal.notFound")}
          action={
            <Link href={listHref} className="text-sm font-medium underline-offset-4 hover:underline">
              {t("portal.back")}
            </Link>
          }
        />
      </div>
    );
  }
  if (!request.data) {
    return (
      <div className="mx-auto max-w-3xl space-y-5" aria-busy>
        <div className="space-y-3">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-7 w-2/3" />
        </div>
        <Skeleton className="h-48 rounded-lg" />
        <Skeleton className="h-32 rounded-lg" />
      </div>
    );
  }
  const { ticket } = request.data;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="space-y-2">
        <Link
          href={listHref}
          className="-ms-1 inline-flex h-7 items-center gap-1 rounded-md px-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
          {t("portal.back")}
        </Link>
        <h1 dir="auto" className="text-xl font-semibold tracking-tight text-balance break-words">
          {ticket.subject || t("inbox.noSubject")}
        </h1>
        <PortalStatus status={ticket.status} />
      </div>
      <RequestThread id={id} />
    </div>
  );
}

/** Whose turn it is in a request, for a page of yours that shows `RequestThread` under its own title. */
export function RequestStatus({ id }: { id: string }) {
  const { data } = useRequest(id);
  return data ? <PortalStatus status={data.ticket.status} /> : null;
}

/** What was said in a request, and the box to reply. */
export function RequestThread({ id }: { id: string }) {
  const { client, t, locale } = usePortal();
  const { data, error } = useRequest(id);
  if (!data && error) {
    return (
      <div className="rounded-lg border bg-card">
        <ScreenState icon={AlertCircle} title={t("portal.notFound")} />
      </div>
    );
  }
  if (!data) return <Skeleton className="h-48 rounded-lg" />;

  return (
    <div className="space-y-5">
      <ol className="divide-y overflow-hidden rounded-lg border bg-card">
        {data.messages.map((message) => {
          const author = message.kind === "inbound" ? message.author ?? t("portal.you") : message.author ?? t("portal.team");
          return (
            <li key={message.id}>
              <article className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 px-4 py-4">
                <span
                  aria-hidden
                  className={cn(
                    "inline-flex size-7 items-center justify-center rounded-full text-[10px] font-semibold",
                    message.kind === "outbound" ? "bg-primary/10 text-primary" : "bg-muted text-foreground/70"
                  )}
                >
                  {initials(author)}
                </span>
                <div className="min-w-0">
                  <header className="mb-1.5 flex min-h-7 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <bdi className="text-sm font-medium text-foreground">{author}</bdi>
                    <time className="ms-auto tabular-nums" dateTime={new Date(message.createdAt).toISOString()}>
                      {formatTimestamp(message.createdAt, locale)}
                    </time>
                  </header>
                  <MessageText text={message.text} />
                  {message.attachments.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {message.attachments.map((file) => (
                        <AttachmentChip key={file.id} file={file} locale={locale} getUrl={() => client.attachmentUrl({ id: file.id })} />
                      ))}
                    </div>
                  )}
                </div>
              </article>
            </li>
          );
        })}
      </ol>
      <ReplyBox ticketId={id} />
    </div>
  );
}

function ReplyBox({ ticketId }: { ticketId: string }) {
  const { client, t } = usePortal();
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const files = useUploads();
  const mod = useModKey();
  const reply = useMutation({
    mutationFn: () => client.reply({ ticketId, text, ...(files.ids.length && { attachmentIds: files.ids }) }),
    onSuccess: () => {
      setText("");
      files.clear();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["support-portal"] }),
  });
  const ready = Boolean(text.trim()) && !files.isUploading && !reply.isPending;
  const send = () => {
    if (ready) reply.mutate();
  };
  const error = reply.error ? t("errors.send") : files.problem;

  return (
    <form
      className="rounded-lg border bg-card shadow-xs transition-[border-color,box-shadow] duration-200 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <Textarea
        value={text}
        // Empty, it follows the page, so the placeholder starts where the language does.
        dir={text ? "auto" : undefined}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
        }}
        placeholder={t("portal.replyPlaceholder")}
        aria-label={t("portal.replyPlaceholder")}
        className="min-h-28 resize-y rounded-none border-0 bg-transparent px-4 py-3 leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
      {files.uploads.length > 0 && (
        <div className="px-4 pb-2">
          <UploadList files={files} />
        </div>
      )}
      <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-2">
        <div className="flex min-w-0 items-center gap-1">
          <AttachButton files={files} disabled={reply.isPending} variant="ghost" size="icon" className="size-8 text-muted-foreground hover:text-foreground" aria-label={t("composer.attach")} title={t("composer.attach")}>
            <Paperclip className="size-4" />
          </AttachButton>
          <p role={error ? "alert" : undefined} className={cn("text-xs", error ? "text-destructive" : "text-muted-foreground", !client.upload && "ps-2")}>
            {error ?? t("portal.emailNote")}
          </p>
        </div>
        <Button type="submit" size="sm" disabled={!ready} className="gap-2">
          {reply.isPending && <Loader2 className="size-4 animate-spin" />}
          {t("portal.send")}
          <span aria-hidden dir="ltr" className="-me-1 hidden items-center gap-0.5 sm:inline-flex">
            <Kbd className="h-4 min-w-4 border-primary-foreground/20 bg-primary-foreground/10 px-0.5 text-[10px] text-primary-foreground/80">{mod}</Kbd>
            <Kbd className="h-4 min-w-4 border-primary-foreground/20 bg-primary-foreground/10 px-0.5 text-[10px] text-primary-foreground/80">{"\u21b5"}</Kbd>
          </span>
        </Button>
      </div>
    </form>
  );
}
