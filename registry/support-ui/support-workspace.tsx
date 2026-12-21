"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Inbox } from "lucide-react";
import { SupportScope, useSupport } from "./provider";
import { Kbd, ScreenState, WorkspaceContext, useModKey, withParams } from "./parts";
import { SupportInbox } from "./support-inbox";
import { SupportTicket } from "./support-ticket";
import { SupportCommandMenu } from "./support-command";

/** What the list is showing. Carried onto ticket links so the list stays put while tickets change. */
const LIST_PARAMS = ["status", "assignee", "q", "page", "topic", "channel", "customer", "from", "to"];

/**
 * The inbox and the open ticket side by side when there's room (J and K open the next and previous
 * ticket without leaving the list), and one at a time, as `SupportInbox` and `SupportTicket` are,
 * when there isn't. Mount it on your inbox route and on your ticket route with that ticket's id:
 * links keep using the provider's `ticketHref` and `inboxHref`, so ticket URLs, and links to them
 * from alert emails, work as before.
 */
export function SupportWorkspace({
  ticketId = null,
  minSplitWidth = 960,
  stickyTop = 0,
  listHeight,
}: {
  /** The ticket to show, from your route. None shows the list alone (or with an empty pane). */
  ticketId?: string | null;
  /** The narrowest width, in pixels, of this component's container that shows both side by side. */
  minSplitWidth?: number;
  /** How far from the top of the viewport the list sticks while the ticket scrolls: the height of your app's header. */
  stickyTop?: number;
  /** The list column's height (CSS). Defaults to the viewport below `stickyTop`; set it when your app's header sits outside the scrolling area. */
  listHeight?: string;
}) {
  const { ticketHref, inboxHref } = useSupport();
  const params = useSearchParams();
  const mod = useModKey();
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const split = width !== null && width >= minSplitWidth;

  const list = useMemo(() => Object.fromEntries(LIST_PARAMS.map((key) => [key, params.get(key)])), [params]);
  const scoped = useMemo(
    () => ({ ticketHref: (id: string) => withParams(ticketHref(id), list), inboxHref: withParams(inboxHref, list) }),
    [ticketHref, inboxHref, list]
  );
  const state = useMemo(() => ({ split, ticketId }), [split, ticketId]);

  return (
    <SupportScope {...scoped}>
      <WorkspaceContext.Provider value={state}>
        <div ref={root} className="min-w-0">
          {split ? (
            <div className="grid grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)] items-start gap-6">
              <div
                className="sticky -me-2 overflow-y-auto pe-2 [scrollbar-gutter:stable] [scrollbar-width:thin]"
                style={{ top: stickyTop, maxHeight: listHeight ?? `calc(100svh - ${stickyTop}px)` }}
              >
                <SupportInbox />
              </div>
              <div className="min-w-0">
                {ticketId ? (
                  <SupportTicket key={ticketId} ticketId={ticketId} />
                ) : (
                  <EmptyPane mod={mod} />
                )}
              </div>
            </div>
          ) : ticketId ? (
            <SupportTicket key={ticketId} ticketId={ticketId} />
          ) : (
            <SupportInbox />
          )}
          <SupportCommandMenu ticketId={ticketId} />
        </div>
      </WorkspaceContext.Provider>
    </SupportScope>
  );
}

function EmptyPane({ mod }: { mod: string }) {
  const { t } = useSupport();
  return (
    <div className="grid min-h-96 place-items-center rounded-lg border border-dashed">
      <ScreenState
        icon={Inbox}
        title={t("workspace.emptyTitle")}
        body={t("workspace.emptyBody")}
        action={
          <dl className="grid grid-cols-[auto_auto] items-center gap-x-3 gap-y-2 text-start text-xs text-muted-foreground">
            <dt className="flex justify-end gap-1">
              <Kbd>J</Kbd>
            </dt>
            <dd>{t("shortcuts.moveOpen")}</dd>
            <dt className="flex justify-end gap-1">
              <Kbd>{mod}</Kbd>
              <Kbd>K</Kbd>
            </dt>
            <dd>{t("command.open")}</dd>
            <dt className="flex justify-end gap-1">
              <Kbd>?</Kbd>
            </dt>
            <dd>{t("shortcuts.title")}</dd>
          </dl>
        }
      />
    </div>
  );
}
