"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import DOMPurify from "dompurify";
import { Paperclip } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { FileInfo, TicketStatus } from "./client";
import { formatBytes, initials } from "./format";
import { useSupport } from "./provider";

export function AgentAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary",
        className
      )}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

/**
 * A ticket's status as a 14px glyph, drawn in the current text color: an empty ring while it's
 * open, a half-filled one while it waits on the customer, a filled check once solved.
 */
export function StatusIcon({ status, className }: { status: TicketStatus; className?: string }) {
  return (
    <svg viewBox="0 0 14 14" fill="none" aria-hidden className={cn("size-3.5 shrink-0", statusTone[status], className)}>
      {status === "solved" ? (
        <>
          <circle cx="7" cy="7" r="6.25" fill="currentColor" />
          <path d="M4.4 7.2 6.2 9l3.4-3.6" className="stroke-background" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <circle cx="7" cy="7" r="5.75" stroke="currentColor" strokeWidth="1.5" strokeDasharray={status === "spam" ? "2 2" : undefined} />
          {status === "waiting" && <path d="M7 3.5a3.5 3.5 0 0 1 0 7Z" fill="currentColor" />}
          {status === "spam" && <path d="m4.5 4.5 5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />}
        </>
      )}
    </svg>
  );
}

const statusTone: Record<TicketStatus, string> = {
  open: "text-foreground",
  waiting: "text-muted-foreground",
  solved: "text-primary",
  spam: "text-muted-foreground",
};

export function StatusBadge({ status, label }: { status: TicketStatus; label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <StatusIcon status={status} />
      {label}
    </span>
  );
}

export function UnknownSenderBadge() {
  const { t } = useSupport();
  return (
    <span className="inline-flex shrink-0 items-center rounded-md border border-dashed px-1.5 py-px text-[11px] font-medium text-muted-foreground">
      {t("inbox.unknownSender")}
    </span>
  );
}

/** Set by `SupportWorkspace` around the list and the open ticket. */
export type WorkspaceState = {
  /** The list and the ticket are side by side. */
  split: boolean;
  /** The ticket open next to the list, if any. */
  ticketId: string | null;
};

export const WorkspaceContext = createContext<WorkspaceState | null>(null);

/** The workspace around this screen, or null when it stands on its own. */
export function useWorkspace() {
  return useContext(WorkspaceContext);
}

/** `href` with some query parameters set (a value) or removed (null). Works with relative URLs. */
export function withParams(href: string, params: Record<string, string | null | undefined>) {
  const url = new URL(href, "http://x");
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Asks the ticket's reply box to open in a mode, from a command or a button elsewhere on the page. */
export const COMPOSE_EVENT = "tendkit:compose";
/** Opens the command menu from a button. */
export const COMMAND_EVENT = "tendkit:command";

/** A key, as shown next to what it does. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "pointer-events-none inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded border bg-muted px-1 font-sans text-[11px] leading-none font-medium text-muted-foreground select-none",
        className
      )}
    >
      {children}
    </kbd>
  );
}

/** "⌘" on Apple devices, "Ctrl" elsewhere. Known after the first render, so server and client agree. */
export function useModKey() {
  const [mod, setMod] = useState("Ctrl");
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) setMod("\u2318");
  }, []);
  return mod;
}

/**
 * Single-key shortcuts for a screen, such as "j" or "?". They stay out of the way: nothing fires
 * while a text field, menu, listbox or dialog has focus, or with Ctrl, Cmd or Alt held.
 */
export function useShortcuts(keys: Record<string, ((event: KeyboardEvent) => void) | null | undefined | false>) {
  const latest = useRef(keys);
  useLayoutEffect(() => {
    latest.current = keys;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      const run = latest.current[event.key];
      if (!run) return;
      event.preventDefault();
      run(event);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

export type Shortcut = { keys: string[]; label: string };

/** The "?" sheet: every shortcut the current screen answers to. */
export function ShortcutsDialog({ open, onOpenChange, groups }: { open: boolean; onOpenChange: (open: boolean) => void; groups: { title: string; shortcuts: Shortcut[] }[] }) {
  const { t } = useSupport();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("shortcuts.title")}</DialogTitle>
          <DialogDescription>{t("shortcuts.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          {groups
            .filter((group) => group.shortcuts.length)
            .map((group) => (
              <section key={group.title}>
                <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{group.title}</h3>
                <dl className="divide-y">
                  {group.shortcuts.map((shortcut) => (
                    <div key={shortcut.label} className="flex items-center justify-between gap-4 py-1.5 text-sm">
                      <dt>{shortcut.label}</dt>
                      <dd className="flex shrink-0 items-center gap-1">
                        {shortcut.keys.map((key, i) => (
                          <Kbd key={i}>{key}</Kbd>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** What the ticket screen answers to, listed in the inbox's "?" sheet too. */
export const TICKET_SHORTCUTS = (t: (key: string) => string): Shortcut[] => [
  { keys: ["R"], label: t("shortcuts.writeReply") },
  { keys: ["N"], label: t("shortcuts.writeNote") },
  { keys: ["E"], label: t("shortcuts.solve") },
  { keys: ["J"], label: t("shortcuts.next") },
  { keys: ["K"], label: t("shortcuts.previous") },
  { keys: ["U"], label: t("shortcuts.back") },
];

/** The command menu's own line in the "?" sheet. */
export const commandShortcut = (t: (key: string) => string, mod: string): Shortcut => ({ keys: [mod, "K"], label: t("command.open") });

/** "? Shortcuts" under a screen, for people who don't know to press it. */
export function ShortcutsHint({ onClick }: { onClick: () => void }) {
  const { t } = useSupport();
  return (
    <button
      type="button"
      onClick={onClick}
      className="hidden items-center gap-1.5 rounded-md text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none md:inline-flex"
    >
      <Kbd>?</Kbd>
      {t("shortcuts.title")}
    </button>
  );
}

/** A calm, centered state for an empty, failed or not-found screen. */
export function ScreenState({
  icon: Icon,
  title,
  body,
  action,
  tone = "default",
  className,
}: {
  icon?: ComponentType<{ className?: string }>;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  tone?: "default" | "error";
  className?: string;
}) {
  return (
    <div role={tone === "error" ? "alert" : undefined} className={cn("flex flex-col items-center px-6 py-14 text-center", className)}>
      {Icon && (
        <span className={cn("mb-4 grid size-10 place-items-center rounded-lg border bg-background shadow-xs", tone === "error" ? "text-destructive" : "text-muted-foreground")}>
          <Icon className="size-5" />
        </span>
      )}
      <p className="text-sm font-medium text-balance">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-balance text-muted-foreground">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** A file on a message. Downloads through a short-lived signed URL fetched on click. */
export function AttachmentChip({ file, getUrl, locale }: { file: FileInfo; getUrl: () => Promise<string>; locale: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          window.open(await getUrl(), "_blank", "noopener,noreferrer");
        } finally {
          setBusy(false);
        }
      }}
      className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60"
    >
      <Paperclip className="size-3.5 shrink-0" />
      <bdi className="truncate">{file.filename}</bdi>
      <span className="shrink-0 tabular-nums">{formatBytes(file.size, locale)}</span>
    </button>
  );
}

/** Plain text with links made clickable, paragraph by paragraph so mixed Arabic and Latin text lines up. */
export function MessageText({ text, className }: { text: string; className?: string }) {
  const paragraphs = text.split(/\n{2,}/);
  return (
    <div className={cn("space-y-3 text-sm leading-relaxed break-words", className)}>
      {paragraphs.map((paragraph, i) => (
        <p key={i} dir="auto" className="whitespace-pre-wrap">
          {linkify(paragraph)}
        </p>
      ))}
    </div>
  );
}

function linkify(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[^\s<>"]+)/g).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2">
        {part}
      </a>
    ) : (
      part
    )
  );
}

/**
 * The original email exactly as sent, isolated: sanitized with DOMPurify, rendered in a sandboxed
 * iframe that can't run scripts, with remote images blocked until the agent asks for them
 * (they are often tracking pixels).
 */
export function EmailFrame({ html, showImagesLabel }: { html: string; showImagesLabel: string }) {
  const [images, setImages] = useState(false);
  const [height, setHeight] = useState(200);
  const ref = useRef<HTMLIFrameElement>(null);
  const hasRemoteImages = /<img[^>]+src=["']?https?:/i.test(html);

  const srcDoc = useMemo(() => {
    const clean = DOMPurify.sanitize(html, {
      WHOLE_DOCUMENT: false,
      FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "iframe", "object", "embed"],
      FORBID_ATTR: ["style"],
    });
    const csp = `default-src 'none'; img-src data: cid:${images ? " https: http:" : ""}; style-src 'unsafe-inline'; font-src data:`;
    return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{margin:0;font:14px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111;word-break:break-word}img{max-width:100%;height:auto}blockquote{margin:0 0 0 .5em;padding-inline-start:.75em;border-inline-start:2px solid #ddd;color:#555}</style></head><body dir="auto">${clean}</body></html>`;
  }, [html, images]);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    // allow-same-origin is required to read the height; scripts stay disabled, so the content can't use it.
    const measure = () => setHeight(Math.min(1600, (frame.contentDocument?.body?.scrollHeight ?? 200) + 8));
    frame.addEventListener("load", measure);
    return () => frame.removeEventListener("load", measure);
  }, [srcDoc]);

  return (
    <div className="space-y-2">
      {hasRemoteImages && !images && (
        <button type="button" onClick={() => setImages(true)} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
          {showImagesLabel}
        </button>
      )}
      <iframe
        ref={ref}
        title="email"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={srcDoc}
        style={{ height }}
        className="w-full rounded-md border bg-white"
      />
    </div>
  );
}
