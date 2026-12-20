import type { AttachmentStorage } from "../service";

export type S3StorageConfig = {
  bucket: string;
  /** The bucket's region, such as "eu-west-1". Cloudflare R2 and Tigris: "auto". */
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /**
   * The store's S3 endpoint, for anything but AWS: "https://<account>.r2.cloudflarestorage.com",
   * "http://localhost:9000". Defaults to https://s3.<region>.amazonaws.com.
   */
  endpoint?: string;
  /**
   * Put the bucket in the path (endpoint/bucket/key) instead of the host (bucket.endpoint/key).
   * MinIO and Supabase need it. Defaults to false.
   */
  pathStyle?: boolean;
  /** A folder in the bucket for these files, such as "support". */
  prefix?: string;
  fetch?: typeof fetch;
};

/** A call S3 refused. `code` is S3's error code ("NoSuchKey", "AccessDenied"), or null when the reply had none. */
export class S3Error extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null
  ) {
    super(message);
    this.name = "S3Error";
  }
}

/** The longest a presigned URL can last: 7 days. */
const MAX_EXPIRY_SECONDS = 604_800;

/**
 * Attachments in any S3-compatible store: AWS S3, Cloudflare R2, MinIO, Backblaze B2, Tigris,
 * DigitalOcean Spaces, Supabase Storage's S3 endpoint. Requests are signed with AWS Signature
 * Version 4 through WebCrypto, so there's no SDK and it runs on Workers, Node, Bun and Deno.
 *
 * Files are stored with Content-Disposition: attachment, and download links are presigned GETs
 * that also name the file, so a browser saves an attachment instead of opening it.
 */
export function s3Storage(config: S3StorageConfig): AttachmentStorage {
  const fetchFn = config.fetch ?? ((input, init) => fetch(input, init));
  const credentials = { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, region: config.region };
  const endpoint = new URL(config.endpoint ?? `https://s3.${config.region}.amazonaws.com`);
  const endpointPath = endpoint.pathname.replace(/\/+$/, "");
  const base = config.pathStyle
    ? `${endpoint.origin}${endpointPath}/${encode(config.bucket)}`
    : `${endpoint.protocol}//${config.bucket}.${endpoint.host}${endpointPath}`;
  const prefix = config.prefix?.replace(/^\/+|\/+$/g, "");

  function objectUrl(key: string) {
    const name = prefix ? `${prefix}/${key}` : key;
    // URLs resolve "." and ".." segments, so such a key would reach another object.
    if (name.split("/").some((segment) => segment === "." || segment === "..")) {
      throw new Error(`S3 keys can't have "." or ".." segments: ${key}`);
    }
    return `${base}/${encode(name, true)}`;
  }

  async function send(action: string, key: string, method: "GET" | "PUT", headers?: Record<string, string>, body?: Uint8Array) {
    const url = objectUrl(key);
    const signed = await signRequest({ ...credentials, method, url, headers, body, date: new Date() });
    const res = await fetchFn(url, { method, headers: signed.headers, body: body as unknown as ArrayBuffer | undefined });
    if (!res.ok) throw await s3Error(res, action, key);
    return res;
  }

  return {
    async put(key, body, contentType) {
      const res = await send("store", key, "PUT", { "content-type": contentType, "content-disposition": "attachment" }, body);
      await res.body?.cancel();
    },

    async get(key) {
      const res = await send("read", key, "GET");
      return new Uint8Array(await res.arrayBuffer());
    },

    async url(key, { filename, expiresInSeconds }) {
      const url = `${objectUrl(key)}?response-content-disposition=${encode(contentDisposition(filename))}`;
      const expires = Math.min(Math.max(Math.floor(expiresInSeconds), 1), MAX_EXPIRY_SECONDS);
      return (await presignUrl({ ...credentials, method: "GET", url, expiresInSeconds: expires, date: new Date() })).url;
    },
  };
}

// ------------------------------------------------------------ Signature Version 4

type Credentials = { accessKeyId: string; secretAccessKey: string; region: string };

/** What a signature was computed from: what AWS's examples print, and what a SignatureDoesNotMatch error echoes. */
export type Signed = { canonicalRequest: string; stringToSign: string; signature: string };

const ALGORITHM = "AWS4-HMAC-SHA256";

/**
 * Signs an S3 request in its Authorization header. `url` is the URL you'll fetch, its key encoded.
 * Returns the headers to send: yours, plus x-amz-content-sha256 (the body's SHA-256), x-amz-date
 * and authorization. Host is signed from the URL; fetch sends it.
 */
export async function signRequest(
  input: Credentials & { method: string; url: string; headers?: Record<string, string>; body?: Uint8Array; date: Date }
): Promise<Signed & { headers: Record<string, string> }> {
  const url = new URL(input.url);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(input.headers ?? {})) headers[name.toLowerCase()] = value;
  const payloadHash = hex(await sha256(input.body ?? new Uint8Array()));
  headers["x-amz-content-sha256"] = payloadHash;
  headers["x-amz-date"] = amzDate(input.date);
  const signed = await sign(input, url, canonicalQuery(queryParams(url)), { ...headers, host: url.host }, payloadHash);
  headers.authorization = `${ALGORITHM} Credential=${input.accessKeyId}/${scope(input)},SignedHeaders=${signed.signedHeaders},Signature=${signed.signature}`;
  return { canonicalRequest: signed.canonicalRequest, stringToSign: signed.stringToSign, signature: signed.signature, headers };
}

/**
 * A presigned URL: the signature travels in the query string, so anyone with the link can make
 * this one request until it expires. Query parameters already on `url` (response-content-disposition)
 * are signed too. S3 caps `expiresInSeconds` at 7 days.
 */
export async function presignUrl(
  input: Credentials & { method: string; url: string; expiresInSeconds: number; date: Date }
): Promise<Signed & { url: string }> {
  const url = new URL(input.url);
  const query = canonicalQuery([
    ...queryParams(url),
    ["X-Amz-Algorithm", ALGORITHM],
    ["X-Amz-Credential", `${input.accessKeyId}/${scope(input)}`],
    ["X-Amz-Date", amzDate(input.date)],
    ["X-Amz-Expires", String(input.expiresInSeconds)],
    ["X-Amz-SignedHeaders", "host"],
  ]);
  const signed = await sign(input, url, query, { host: url.host }, "UNSIGNED-PAYLOAD");
  return {
    canonicalRequest: signed.canonicalRequest,
    stringToSign: signed.stringToSign,
    signature: signed.signature,
    url: `${url.origin}${canonicalPath(url)}?${query}&X-Amz-Signature=${signed.signature}`,
  };
}

async function sign(
  input: Credentials & { method: string; date: Date },
  url: URL,
  query: string,
  headers: Record<string, string>,
  payloadHash: string
) {
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((name) => `${name}:${headers[name]!.trim().replace(/\s+/g, " ")}\n`).join("");
  const signedHeaders = names.join(";");
  const canonicalRequest = [input.method, canonicalPath(url), query, canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const stringToSign = [ALGORITHM, amzDate(input.date), scope(input), hex(await sha256(canonicalRequest))].join("\n");
  let key: Uint8Array = utf8(`AWS4${input.secretAccessKey}`);
  for (const part of [amzDate(input.date).slice(0, 8), input.region, "s3", "aws4_request"]) key = await hmac(key, part);
  const signature = hex(await hmac(key, stringToSign));
  return { canonicalRequest, stringToSign, signature, signedHeaders };
}

/** The path as S3 signs it: each segment decoded, then encoded with AWS's rules. Slashes stay. */
function canonicalPath(url: URL) {
  return url.pathname
    .split("/")
    .map((segment) => encode(decode(segment)))
    .join("/");
}

function queryParams(url: URL): [string, string][] {
  return url.search
    .slice(1)
    .split("&")
    .filter(Boolean)
    .map((pair) => {
      const at = pair.indexOf("=");
      return at === -1 ? [decode(pair), ""] : [decode(pair.slice(0, at)), decode(pair.slice(at + 1))];
    });
}

/** Names and values encoded, sorted by name then value, "acl" as "acl=". */
function canonicalQuery(params: [string, string][]) {
  return params
    .map(([name, value]) => [encode(name), encode(value)] as const)
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
}

/** 2013-05-24T00:00:00.000Z → 20130524T000000Z */
const amzDate = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, "");

const scope = (input: Credentials & { date: Date }) => `${amzDate(input.date).slice(0, 8)}/${input.region}/s3/aws4_request`;

// ------------------------------------------------------------ helpers

const encoder = new TextEncoder();
const utf8 = (value: string) => encoder.encode(value);

/**
 * AWS's UriEncode: every UTF-8 byte except A-Z a-z 0-9 - . _ ~ becomes %XX (uppercase hex),
 * "/" included unless `keepSlash`. Spaces are %20, never "+".
 */
function encode(value: string, keepSlash = false) {
  let out = "";
  for (const byte of utf8(value)) {
    const char = String.fromCharCode(byte);
    out += /[A-Za-z0-9\-._~]/.test(char) || (keepSlash && char === "/") ? char : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

function decode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * `attachment` with the file's name (RFC 6266): a quoted ASCII `filename` that every browser reads,
 * and, when the name needs more than that, its exact UTF-8 form as `filename*` (RFC 5987).
 */
function contentDisposition(filename: string) {
  const fallback = filename.replace(/[^\x20-\x7e]|["\\%]/g, "_");
  const header = `attachment; filename="${fallback}"`;
  return fallback === filename ? header : `${header}; filename*=UTF-8''${encode(filename)}`;
}

async function sha256(data: Uint8Array | string) {
  const bytes = typeof data === "string" ? utf8(data) : data;
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer));
}

async function hmac(key: Uint8Array, data: string) {
  const cryptoKey = await crypto.subtle.importKey("raw", key as unknown as ArrayBuffer, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, utf8(data) as unknown as ArrayBuffer));
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

async function s3Error(res: Response, action: string, key: string) {
  const xml = await res.text().catch(() => "");
  const code = xmlText(xml, "Code");
  const message = xmlText(xml, "Message");
  const detail = code ? `${code}, HTTP ${res.status}` : `HTTP ${res.status}`;
  return new S3Error(`S3 couldn't ${action} "${key}" (${detail})${message ? `: ${message}` : "."}`, res.status, code);
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };

/** The text of one element in S3's XML error: <Error><Code>NoSuchKey</Code><Message>…</Message></Error>. */
function xmlText(xml: string, tag: string) {
  const match = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml);
  const text = match?.[1]?.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ENTITIES[name]!).trim();
  return text || null;
}
