/**
 * Attachments in a folder on your server's disk: for development, and for a single server whose
 * disk lasts. Node only (node:fs/promises). Serverless hosts lose their disk between requests:
 * use object storage there.
 *
 *   const storage = diskStorage({ directory: ".data/support", secret: process.env.SUPPORT_FILES_SECRET! });
 *   createSupport({ storage, … });
 *   createSupportHandler({ support, files: storage, … });
 *
 * Files download through the support route's /files, from links signed with HMAC-SHA256 that
 * expire. Each part of a key is percent-encoded into a file name, dots included, so no key can
 * point outside the folder.
 */

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import type { AttachmentStorage } from "../service";

export type DiskStorageOptions = {
  /** The folder files go in. Created when missing. */
  directory: string;
  /** Signs download links: 32 characters or more, such as the output of `openssl rand -hex 32`. */
  secret: string;
  /** Where the support route serves files: its base path and /files. Default "/api/support/files". */
  url?: string;
};

export type DiskFile = { body: Uint8Array; contentType: string; filename: string };

export function diskStorage(options: DiskStorageOptions): AttachmentStorage & { open(url: URL): Promise<DiskFile | null> } {
  if (typeof options.secret !== "string" || options.secret.length < 32) {
    throw new Error("diskStorage needs a secret of at least 32 characters.");
  }
  const root = resolve(options.directory);
  const inside = root.endsWith(sep) ? root : root + sep;
  const base = (options.url ?? "/api/support/files").replace(/\/+$/, "");
  const encoder = new TextEncoder();
  const importKey = () => crypto.subtle.importKey("raw", encoder.encode(options.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  let key: ReturnType<typeof importKey> | undefined;
  const hmacKey = () => (key ??= importKey());

  function pathFor(storageKey: string) {
    const parts = storageKey.split("/");
    if (parts.some((part) => !part)) throw new Error(`Invalid storage key: ${storageKey}`);
    const file = resolve(root, ...parts.map(fileName));
    if (!file.startsWith(inside)) throw new Error(`Invalid storage key: ${storageKey}`);
    return file;
  }

  /** What a link signs: the key, the name it downloads as and when it expires. */
  const signed = (storageKey: string, filename: string, expires: number) => encoder.encode(JSON.stringify([storageKey, filename, expires]));

  return {
    async put(storageKey, body, contentType) {
      const file = pathFor(storageKey);
      await mkdir(dirname(file), { recursive: true });
      await writeAtomic(`${file}#type`, contentType);
      await writeAtomic(file, body);
    },

    async get(storageKey) {
      const data = await readFile(pathFor(storageKey));
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    },

    async url(storageKey, { filename, expiresInSeconds }) {
      const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
      const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), signed(storageKey, filename, expires)));
      const signature = Array.from(mac, (byte) => byte.toString(16).padStart(2, "0")).join("");
      return `${base}?${new URLSearchParams({ key: storageKey, filename, expires: String(expires), signature })}`;
    },

    /** The file a link points to, for the support route's /files. Null when the link was changed or has expired. */
    async open(url) {
      const storageKey = url.searchParams.get("key");
      const filename = url.searchParams.get("filename");
      const expires = Number(url.searchParams.get("expires"));
      const signature = url.searchParams.get("signature") ?? "";
      if (storageKey === null || filename === null || !Number.isSafeInteger(expires) || expires * 1000 < Date.now()) return null;
      if (!/^[0-9a-f]{64}$/.test(signature)) return null;
      const mac = Uint8Array.from(signature.match(/../g) ?? [], (pair) => parseInt(pair, 16));
      // verify compares in constant time.
      if (!(await crypto.subtle.verify("HMAC", await hmacKey(), mac, signed(storageKey, filename, expires)))) return null;
      let file: string;
      try {
        file = pathFor(storageKey);
      } catch {
        return null;
      }
      let data: Uint8Array;
      try {
        data = await readFile(file);
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
      const contentType = await readFile(`${file}#type`, "utf8").catch(() => "application/octet-stream");
      return { body: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), contentType, filename };
    },
  };
}

/** One part of a key as a file name: percent-encoded, and "." or ".." spelled out so they stay names. */
function fileName(part: string) {
  if (/^\.+$/.test(part)) return part.replaceAll(".", "%2E");
  return encodeURIComponent(part).replaceAll("*", "%2A");
}

/** Writes to a temporary file, then renames it: a reader sees the old file or the new one, never half of one. */
async function writeAtomic(path: string, data: Uint8Array | string) {
  // `#` never appears in an encoded key, so the temporary name can't be another file's.
  const temp = `${path}#${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temp, data, { flag: "wx" });
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

function missing(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR";
}
