"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

/** The install command, copied with one click anywhere on it. */
export function InstallCommand({ command, className }: { command: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(command);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }}
      title={command}
      dir="ltr"
      className={cn(
        "group flex h-11 w-full min-w-0 items-center gap-3 rounded-lg border bg-muted/40 ps-4 pe-1.5 text-start font-mono text-[13px] outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
    >
      <span className="text-muted-foreground select-none" aria-hidden>
        $
      </span>
      <span className="min-w-0 flex-1 truncate [mask-image:linear-gradient(to_right,black_85%,transparent)] sm:[mask-image:none]">{command}</span>
      <span className="grid h-8 shrink-0 grid-cols-1 place-items-center rounded-md px-2.5 text-xs text-muted-foreground font-sans group-hover:bg-background group-hover:text-foreground">
        <span aria-hidden={copied} className={cn("col-start-1 row-start-1 flex items-center gap-1.5 transition-opacity duration-200", copied && "opacity-0")}>
          <Copy className="size-3.5" /> Copy
        </span>
        <span aria-hidden={!copied} className={cn("col-start-1 row-start-1 flex items-center gap-1.5 text-foreground transition-opacity duration-200", !copied && "opacity-0")}>
          <Check className="size-3.5" /> Copied
        </span>
      </span>
    </button>
  );
}
