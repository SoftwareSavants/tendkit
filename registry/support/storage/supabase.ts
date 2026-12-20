import type { AttachmentStorage } from "../service";

export type SupabaseStorageConfig = {
  /** Your project's URL, such as "https://abcdefghijklmnopqrst.supabase.co". */
  url: string;
  /**
   * The project's secret key (sb_secret_…) or its legacy service_role key. Keep it on the server:
   * it bypasses Row Level Security.
   */
  serviceRoleKey: string;
  /** A private bucket, so that files are only reachable through signed links. */
  bucket: string;
  fetch?: typeof fetch;
};

/**
 * A call Supabase Storage refused. `status` is the status Storage reports in its error body (it
 * answers most errors with HTTP 400), else the HTTP status. `code` is Storage's error code
 * ("NoSuchKey", "InvalidKey"), or null when the reply had none.
 */
export class SupabaseStorageError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null
  ) {
    super(message);
    this.name = "SupabaseStorageError";
  }
}

/**
 * Attachments in a private Supabase Storage bucket, through Storage's REST API. Download links are
 * signed URLs that save the file under its name (Content-Disposition: attachment).
 */
export function supabaseStorage(config: SupabaseStorageConfig): AttachmentStorage {
  const fetchFn = config.fetch ?? ((input, init) => fetch(input, init));
  const base = `${config.url.replace(/\/+$/, "")}/storage/v1`;
  // Secret keys (sb_secret_…) aren't JWTs and go in apikey only. The legacy service_role key is a
  // JWT, which Storage reads from Authorization.
  const auth: Record<string, string> = config.serviceRoleKey.startsWith("sb_")
    ? { apikey: config.serviceRoleKey }
    : { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}` };

  function objectPath(key: string) {
    // URLs resolve "." and ".." segments, so such a key would reach another object.
    if (key.split("/").some((segment) => segment === "." || segment === "..")) {
      throw new Error(`Storage keys can't have "." or ".." segments: ${key}`);
    }
    return `${encode(config.bucket)}/${encode(key, true)}`;
  }

  async function call(action: string, key: string, path: string, init: { method: string; headers?: Record<string, string>; body?: string | ArrayBuffer }) {
    const res = await fetchFn(`${base}${path}`, { ...init, headers: { ...auth, ...init.headers } });
    if (!res.ok) throw await storageError(res, action, key);
    return res;
  }

  return {
    async put(key, body, contentType) {
      const res = await call("store", key, `/object/${objectPath(key)}`, {
        method: "POST",
        headers: { "Content-Type": contentType, "x-upsert": "true" },
        body: body as unknown as ArrayBuffer,
      });
      await res.body?.cancel();
    },

    async get(key) {
      const res = await call("read", key, `/object/${objectPath(key)}`, { method: "GET" });
      return new Uint8Array(await res.arrayBuffer());
    },

    async url(key, { filename, expiresInSeconds }) {
      const res = await call("sign a link to", key, `/object/sign/${objectPath(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: Math.max(Math.floor(expiresInSeconds), 1) }),
      });
      const { signedURL } = (await res.json()) as { signedURL?: string };
      if (!signedURL) throw new SupabaseStorageError(`Supabase Storage returned no signed URL for "${key}".`, res.status, null);
      // "/object/sign/<bucket>/<key>?token=…", relative to /storage/v1. With `download`, Storage
      // answers Content-Disposition: attachment with this filename.
      return `${new URL(`${base}${signedURL}`).href}&download=${encode(filename)}`;
    },
  };
}

const encoder = new TextEncoder();

/** Every UTF-8 byte except A-Z a-z 0-9 - . _ ~ becomes %XX, "/" included unless `keepSlash`. */
function encode(value: string, keepSlash = false) {
  let out = "";
  for (const byte of encoder.encode(value)) {
    const char = String.fromCharCode(byte);
    out += /[A-Za-z0-9\-._~]/.test(char) || (keepSlash && char === "/") ? char : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

async function storageError(res: Response, action: string, key: string) {
  let body: { statusCode?: string | number; code?: string; error?: string; message?: string } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    // Not JSON: the HTTP status says enough.
  }
  const status = Number(body.statusCode) || res.status;
  const code = body.code ?? body.error ?? null;
  const detail = code ? `${code}, ${status}` : `${status}`;
  const message = body.message?.trim();
  return new SupabaseStorageError(`Supabase Storage couldn't ${action} "${key}" (${detail})${message ? `: ${message}` : "."}`, status, code);
}
