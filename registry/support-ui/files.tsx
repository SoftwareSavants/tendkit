"use client";

import { useRef, useState } from "react";
import { Loader2, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FileInfo } from "./client";
import { formatBytes } from "./format";
import { usePortal } from "./provider";

type Upload = { key: string; name: string; size: number; saved: FileInfo | null };

/** What a customer can attach to one message. `support.portal` refuses anything over it. */
const MAX_FILES = 5;
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * Files a customer picks for a message they're still writing. Each uploads as soon as it's picked,
 * so sending is quick and one that fails takes nothing else with it. Send `ids` as `attachmentIds`
 * once `isUploading` is false. `problem` says why a file that was picked isn't there.
 */
export function useUploads() {
  const { client, t, locale } = usePortal();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const limits = { count: MAX_FILES, size: formatBytes(MAX_BYTES, locale) };

  const report = (key: "tooMany" | "tooLarge" | "failed", name: string) => setProblem(t(`portal.files.${key}`, { name, ...limits }));
  const drop = (key: string) => setUploads((current) => current.filter((upload) => upload.key !== key));

  return {
    uploads,
    problem,
    /** The limits in words, for a hint. */
    limits,
    ids: uploads.flatMap(({ saved }) => saved?.id ?? []),
    isUploading: uploads.some(({ saved }) => !saved),
    isFull: uploads.length >= MAX_FILES,

    async add(files: File[]) {
      setProblem(null);
      const room = MAX_FILES - uploads.length;
      if (files.length > room) report("tooMany", files[room]!.name);
      const picked = files.slice(0, room).flatMap((file) => {
        if (file.size <= MAX_BYTES) return { key: String(Math.random()), file };
        report("tooLarge", file.name);
        return [];
      });
      setUploads((current) => [...current, ...picked.map(({ key, file: { name, size } }) => ({ key, name, size, saved: null }))]);
      // One at a time, so a server that holds each file in memory never holds them all.
      for (const { key, file } of picked) {
        try {
          const saved = await client.upload!({ file });
          setUploads((current) => current.map((upload) => (upload.key === key ? { ...upload, saved } : upload)));
        } catch {
          drop(key);
          report("failed", file.name);
        }
      }
    },
    remove(key: string) {
      setProblem(null);
      drop(key);
    },
    clear() {
      setProblem(null);
      setUploads([]);
    },
  };
}

type Uploads = ReturnType<typeof useUploads>;

/** The files about to be sent, each with a way to take it out. */
export function UploadList({ files }: { files: Uploads }) {
  const { t, locale } = usePortal();
  if (!files.uploads.length) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {files.uploads.map(({ key, name, size, saved }) => (
        <li key={key} className="inline-flex max-w-full items-center gap-1.5 rounded-md border bg-background py-0.5 ps-2.5 pe-0.5 text-xs">
          {saved ? <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /> : <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />}
          <bdi className="truncate">{name}</bdi>
          <span className="shrink-0 text-muted-foreground tabular-nums">{formatBytes(size, locale)}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground hover:text-foreground"
            aria-label={t("composer.removeFile", { name })}
            onClick={() => files.remove(key)}
          >
            <X className="size-3.5" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Opens the device's own file picker. Pass `disabled` while the message is being sent, so that no
 * file is picked too late to go with it. Renders nothing when your portal client has no `upload`.
 */
export function AttachButton({ files, disabled, ...props }: Omit<React.ComponentProps<typeof Button>, "type" | "onClick"> & { files: Uploads }) {
  const { client } = usePortal();
  const input = useRef<HTMLInputElement>(null);
  if (!client.upload) return null;
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          void files.add(Array.from(event.target.files ?? []));
          // So a file that was taken out can be picked again.
          event.target.value = "";
        }}
      />
      <Button {...props} type="button" disabled={disabled || files.isFull} onClick={() => input.current?.click()} />
    </>
  );
}
