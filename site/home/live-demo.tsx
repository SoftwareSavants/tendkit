"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { COLORS, FONTS, RADII } from "../theme-config";
import { ModeSwitch, setThemeWithTransition, useTheme } from "../theme";

/**
 * The real inbox, in a frame, with the theme knobs beside it. The frame loads only when it's
 * close to the screen, so the page stays light until someone scrolls here.
 */
export function LiveDemo() {
  const theme = useTheme();
  const holder = useRef<HTMLDivElement>(null);
  const [load, setLoad] = useState(false);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: "400px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_15rem] lg:gap-6">
      <div ref={holder} className="relative h-[640px] overflow-hidden rounded-xl border bg-muted/40 shadow-[0_24px_60px_-28px_rgb(0_0_0/0.25)] lg:h-[720px]">
        {load ? (
          <iframe src="/demo-frame?ticket=tkt_1" title="Tendkit demo: the real inbox with sample data" className="hl-fade-in block size-full bg-background" />
        ) : (
          <div className="grid size-full place-items-center text-sm text-muted-foreground">Loading the demo…</div>
        )}
      </div>

      <div className="flex flex-col gap-5 text-sm lg:pt-1">
        <div className="space-y-2">
          <p className="font-medium">Color</p>
          <div className="flex flex-wrap gap-1.5">
            {COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={(e) => setThemeWithTransition({ color: c.id }, e)}
                aria-pressed={theme.color === c.id}
                aria-label={c.label}
                title={c.label}
                className={cn(
                  "grid size-8 place-items-center rounded-full border-2 border-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  theme.color === c.id && "border-foreground/70"
                )}
              >
                <span className="size-5 rounded-full" style={{ background: c.swatch }} />
              </button>
            ))}
          </div>
        </div>
        <Knob label="Radius" value={theme.radius} options={RADII.map((r) => ({ id: r, label: r }))} onChange={(radius) => setThemeWithTransition({ radius })} />
        <Knob label="Font" value={theme.font} options={FONTS.map((f) => ({ id: f.id, label: f.label }))} onChange={(font) => setThemeWithTransition({ font })} />
        <div className="space-y-2">
          <p className="font-medium">Mode</p>
          <ModeSwitch />
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          These are your shadcn/ui tokens. The inbox has no theme of its own, so it follows yours, in this page and in your app.
        </p>
        <Link href="/demo" className="inline-flex w-fit items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
          Open the full demo <ArrowUpRight className="size-3.5" />
        </Link>
      </div>
    </div>
  );
}

function Knob<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (id: T) => void }) {
  return (
    <div className="space-y-2" role="group" aria-label={label}>
      <p className="font-medium">{label}</p>
      <div className="flex rounded-lg bg-muted p-0.5">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => onChange(o.id)}
            aria-pressed={value === o.id}
            className={cn(
              "h-7 min-w-0 flex-1 truncate rounded-md px-1.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
              value === o.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
