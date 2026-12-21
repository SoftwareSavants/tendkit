"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock, Loader2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSupport } from "./provider";
import type { Agent, DateLike, ScheduledReply, TicketDetail } from "./client";
import { formatSendAt, formatTimestamp, localTimeZone } from "./format";
import { AgentAvatar, AttachmentChip, MessageText } from "./parts";

/** 9:00 tomorrow, and 9:00 on Monday unless tomorrow is Monday, in the browser's time zone. */
function presets(now = new Date()) {
  const at = (days: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    date.setHours(9, 0, 0, 0);
    return date;
  };
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  return [{ key: "tomorrow" as const, sendAt: at(1) }, ...(toMonday > 1 ? [{ key: "monday" as const, sendAt: at(toMonday) }] : [])];
}

const pad = (n: number) => String(n).padStart(2, "0");
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeValue = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** A date and a time from the inputs, in the browser's time zone. */
const fromInputs = (date: string, time: string) => (date && time ? new Date(`${date}T${time}`) : null);

/**
 * The reply box's "Send later": two times agents pick most, or a date and time of their own, in
 * their browser's time zone. `onSchedule` sends the reply box's contents with that time.
 */
export function SendLaterMenu({
  disabled,
  onSchedule,
  nextOpeningAt,
}: {
  disabled: boolean;
  onSchedule: (sendAt: Date) => void;
  /** When the team's business hours open next, if they're closed now: offered first. */
  nextOpeningAt?: DateLike | null;
}) {
  const { t, locale } = useSupport();
  // Controlled, so a choice closes the menu with Radix and Base UI alike.
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const opening = nextOpeningAt && new Date(nextOpeningAt).getTime() > Date.now() ? new Date(nextOpeningAt) : null;
  const choices: { key: "nextOpening" | "tomorrow" | "monday"; sendAt: Date }[] = [...(opening ? [{ key: "nextOpening" as const, sendAt: opening }] : []), ...presets()];

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger
          className={buttonVariants({ variant: "outline", size: "icon" }) + " size-8"}
          disabled={disabled}
          aria-label={t("sendLater.label")}
          title={t("sendLater.label")}
        >
          <Clock className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-56">
          {choices.map((choice) => (
            <DropdownMenuItem
              key={choice.key}
              onClick={() => {
                setOpen(false);
                onSchedule(choice.sendAt);
              }}
            >
              <span>{t(`sendLater.${choice.key}`)}</span>
              <span className="ms-auto ps-4 text-xs text-muted-foreground tabular-nums">{formatSendAt(choice.sendAt, locale)}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              setOpen(false);
              setPicking(true);
            }}
          >
            {t("sendLater.custom")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <SendAtDialog
        open={picking}
        onOpenChange={setPicking}
        title={t("sendLater.title")}
        submit={t("sendLater.schedule")}
        initial={choices[0]!.sendAt}
        onSubmit={async ({ sendAt }) => {
          setPicking(false);
          onSchedule(sendAt);
        }}
      />
    </>
  );
}

/** A date and time in the browser's time zone, named, and with `text` when editing a reply. `description`: what happens at that time. */
export function SendAtDialog({
  open,
  onOpenChange,
  title,
  description,
  submit,
  initial,
  text: initialText,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  submit: string;
  initial: Date;
  text?: string;
  onSubmit: (value: { sendAt: Date; text?: string }) => Promise<void>;
}) {
  const { t } = useSupport();
  const [date, setDate] = useState(dateValue(initial));
  const [time, setTime] = useState(timeValue(initial));
  const [text, setText] = useState(initialText);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const sendAt = fromInputs(date, time);
  const reset = () => {
    setDate(dateValue(initial));
    setTime(timeValue(initial));
    setText(initialText);
    setError(null);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className={initialText !== undefined ? "sm:max-w-lg" : "sm:max-w-sm"}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description ?? t("sendLater.description")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!sendAt || (text !== undefined && !text.trim())) return;
            setPending(true);
            setError(null);
            try {
              await onSubmit({ sendAt, ...(text !== undefined ? { text } : {}) });
            } catch (failure) {
              setError(failure instanceof Error && failure.message ? failure.message : t("errors.send"));
            } finally {
              setPending(false);
            }
          }}
        >
          {text !== undefined && (
            <Textarea value={text} dir="auto" onChange={(e) => setText(e.target.value)} className="min-h-32" aria-label={t("composer.reply")} />
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1.5 text-sm">
              <span className="text-muted-foreground">{t("sendLater.date")}</span>
              <Input type="date" value={date} min={dateValue(new Date())} onChange={(e) => setDate(e.target.value)} required />
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="text-muted-foreground">{t("sendLater.time")}</span>
              <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">{t("sendLater.zone", { zone: localTimeZone() })}</p>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={!sendAt || pending || (text !== undefined && !text.trim())}>
              {pending && <Loader2 className="size-4 animate-spin" />}
              {submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The ticket's scheduled replies, after its timeline: when each goes, and Edit, Send now and Cancel. */
export function ScheduledReplies({ detail, agents }: { detail: TicketDetail; agents: Agent[] }) {
  const replies = detail.scheduledReplies ?? [];
  if (!replies.length) return null;
  return (
    <ol className="space-y-3">
      {replies.map((reply) => (
        <li key={reply.id}>
          <ScheduledReplyCard ticketId={detail.ticket.id} reply={reply} agents={agents} />
        </li>
      ))}
    </ol>
  );
}

function ScheduledReplyCard({ ticketId, reply, agents }: { ticketId: string; reply: ScheduledReply; agents: Agent[] }) {
  const { client, t, locale, viewerId } = useSupport();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
    queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
    queryClient.invalidateQueries({ queryKey: ["support", "counts"] });
  };
  const sendNow = useMutation({ mutationFn: () => client.sendScheduledReply!({ id: reply.id }), onSettled: refresh });
  const cancel = useMutation({ mutationFn: () => client.cancelScheduledReply!({ id: reply.id }), onSettled: refresh });
  const name = reply.author?.name ?? agents.find((a) => a.id === reply.authorId)?.name ?? t("ticket.formerAgent");
  const sending = reply.state === "sending" || sendNow.isPending;
  const busy = sending || cancel.isPending;
  const error = sendNow.error ?? cancel.error;
  const sendAt = new Date(reply.sendAt);

  return (
    // A queued message: the same card as a sent one, behind a dashed edge, with when it goes out as its banner.
    <article className="overflow-hidden rounded-lg border border-dashed border-primary/40 bg-card">
      <p className="flex items-center gap-1.5 border-b border-dashed border-primary/30 bg-primary/[0.04] px-4 py-1.5 text-xs font-medium text-primary tabular-nums">
        {sending ? <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden /> : <Clock className="size-3.5" aria-hidden />}
        {/* The full date and the time zone on hover: the label is short. */}
        <time dateTime={sendAt.toISOString()} title={`${formatTimestamp(sendAt, locale)} (${localTimeZone()})`}>
          {sending ? t("sendLater.sending") : t("sendLater.scheduledFor", { when: formatSendAt(sendAt, locale) })}
        </time>
      </p>
      <div className="p-4">
      <header className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <AgentAvatar name={name} />
        <bdi className="text-sm font-medium text-foreground">{reply.authorId === viewerId ? t("inbox.you") : name}</bdi>
      </header>
      <MessageText text={reply.text} />
      {reply.attachments.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {reply.attachments.map((file) => (
            <AttachmentChip key={file.id} file={file} locale={locale} getUrl={() => client.attachmentUrl({ id: file.id })} />
          ))}
        </div>
      )}
      {!sending && (client.editScheduledReply || client.sendScheduledReply || client.cancelScheduledReply) && (
        <footer className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          {discarding ? (
            <>
              <span className="me-1">{t("sendLater.cancelConfirm")}</span>
              <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => setDiscarding(false)}>
                {t("sendLater.keep")}
              </Button>
              <Button size="sm" variant="destructive" className="h-7" disabled={busy} onClick={() => cancel.mutate()}>
                {cancel.isPending && <Loader2 className="size-3.5 animate-spin" />}
                {t("sendLater.discard")}
              </Button>
            </>
          ) : (
            <>
              {client.editScheduledReply && (
                <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => setEditing(true)}>
                  {t("sendLater.edit")}
                </Button>
              )}
              {client.sendScheduledReply && (
                <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => sendNow.mutate()}>
                  {t("sendLater.sendNow")}
                </Button>
              )}
              {client.cancelScheduledReply && (
                <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => setDiscarding(true)}>
                  {t("sendLater.cancel")}
                </Button>
              )}
            </>
          )}
          {error && <span className="text-destructive">{error instanceof Error && error.message ? error.message : t("errors.send")}</span>}
        </footer>
      )}
      </div>
      {client.editScheduledReply && (
        <SendAtDialog
          open={editing}
          onOpenChange={setEditing}
          title={t("sendLater.editTitle")}
          submit={t("sendLater.save")}
          initial={sendAt}
          text={reply.text}
          onSubmit={async (value) => {
            await client.editScheduledReply!({ id: reply.id, ...value });
            setEditing(false);
            refresh();
          }}
        />
      )}
    </article>
  );
}
