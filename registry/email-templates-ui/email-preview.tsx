"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * An email's HTML in a frame of its own, so your app's styles and the email's don't meet. The
 * sandbox runs no scripts, and links in it don't open.
 *
 * `width`: the width the email is drawn at, scaled down when there's less room.
 * `maxHeight`: cuts it off there, for thumbnails; otherwise the frame is as tall as the email.
 */
export function EmailPreview({ html, title, width = 640, maxHeight }: { html: string; title: string; width?: number; maxHeight?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [room, setRoom] = useState(0);
  const [height, setHeight] = useState(maxHeight ?? 400);

  // Written into the open document, so typing doesn't reload the frame and lose the scroll.
  const draw = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc?.documentElement) return;
    const next = new DOMParser().parseFromString(html, "text/html").documentElement;
    doc.documentElement.dir = next.dir;
    doc.documentElement.lang = next.lang;
    doc.documentElement.innerHTML = next.innerHTML;
    doc.onclick = (event) => event.preventDefault();
    const measure = () => setHeight(doc.body?.firstElementChild ? Math.ceil(doc.body.getBoundingClientRect().height) : 400);
    measure();
    for (const image of doc.images) image.onload = image.onerror = measure;
  }, [html]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setRoom(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Again once there's room: an email in a hidden tab has no height to measure.
  const visible = room > 0;
  useEffect(draw, [draw, width, visible]);

  const scale = room ? Math.min(1, room / width) : 1;
  const shown = Math.min(height * scale, maxHeight ?? Infinity);
  return (
    <div ref={box} dir="ltr" className="relative w-full overflow-hidden" style={{ height: shown }}>
      <iframe
        ref={frame}
        title={title}
        srcDoc="<!DOCTYPE html>"
        sandbox="allow-same-origin"
        onLoad={draw}
        tabIndex={-1}
        className="absolute top-0 border-0"
        style={{ width, height, left: Math.max(0, (room - width * scale) / 2), transform: `scale(${scale})`, transformOrigin: "0 0", visibility: visible ? undefined : "hidden" }}
      />
    </div>
  );
}
