import type { Metadata } from "next";
import Link from "next/link";
import { Code } from "@/site/code";
import { Callout, DocsShell, H2, H3, Props } from "@/site/docs/shell";

export const metadata: Metadata = {
  title: "Storage",
  description: "Where attachments live: S3 and compatible stores, Supabase Storage, a folder on disk, or your own.",
  alternates: { canonical: "/docs/storage" },
};

const S3 = `import { s3Storage } from "@/lib/support/storage/s3";

export const storage = s3Storage({
  bucket: "acme-support",
  region: "eu-west-1",
  accessKeyId: process.env.S3_ACCESS_KEY_ID!,
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
});`;

const R2 = `export const storage = s3Storage({
  bucket: "acme-support",
  region: "auto",
  endpoint: \`https://\${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com\`,
  accessKeyId: process.env.R2_ACCESS_KEY_ID!,
  secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
});`;

const MINIO = `export const storage = s3Storage({
  bucket: "acme-support",
  region: "us-east-1",
  endpoint: "http://localhost:9000",
  pathStyle: true,
  accessKeyId: process.env.MINIO_ACCESS_KEY!,
  secretAccessKey: process.env.MINIO_SECRET_KEY!,
});`;

const SUPABASE = `import { supabaseStorage } from "@/lib/support/storage/supabase";

export const storage = supabaseStorage({
  url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
  // The secret key (sb_secret_…) or the legacy service_role key. Server-only.
  serviceRoleKey: process.env.SUPABASE_SECRET_KEY!,
  bucket: "support-files",
});`;

const CUSTOM = `import type { AttachmentStorage } from "@/lib/support/service";

export const storage: AttachmentStorage = {
  // Keep the bytes under key. Every file gets a new key.
  async put(key, body, contentType) {
    await bucket.write(key, body, { contentType });
  },
  // The bytes. Throw when there's no such file.
  async get(key) {
    return new Uint8Array(await bucket.read(key));
  },
  // A link that downloads the file as filename (Content-Disposition: attachment)
  // and stops working after expiresInSeconds.
  async url(key, { filename, expiresInSeconds }) {
    return bucket.signedUrl(key, { expiresIn: expiresInSeconds, downloadAs: filename });
  },
};`;

const PROVIDERS: { store: string; endpoint: string; region: string; pathStyle: string }[] = [
  { store: "AWS S3", endpoint: "Leave out", region: "The bucket's region, such as eu-west-1", pathStyle: "false" },
  { store: "Cloudflare R2", endpoint: "https://<account-id>.r2.cloudflarestorage.com", region: "auto", pathStyle: "false" },
  { store: "MinIO", endpoint: "http://localhost:9000", region: "us-east-1", pathStyle: "true" },
  { store: "Backblaze B2", endpoint: "https://s3.<region>.backblazeb2.com", region: "The region in the endpoint, such as us-west-004", pathStyle: "false" },
  { store: "Tigris", endpoint: "https://t3.storage.dev", region: "auto", pathStyle: "false" },
  { store: "DigitalOcean Spaces", endpoint: "https://<region>.digitaloceanspaces.com", region: "us-east-1", pathStyle: "false" },
  { store: "Supabase (S3)", endpoint: "https://<project-ref>.storage.supabase.co/storage/v1/s3", region: "Your project's region, from Storage settings", pathStyle: "true" },
];

export default function Storage() {
  return (
    <DocsShell
      href="/docs/storage"
      toc={[
        { id: "how-files-are-kept", title: "How files are kept" },
        { id: "s3", title: "S3 and compatible stores" },
        { id: "supabase", title: "Supabase Storage" },
        { id: "disk", title: "A folder on disk" },
        { id: "your-own", title: "Write your own" },
      ]}
    >
      <p>
        Customer attachments and agent uploads are kept in storage you own. Pick an adapter, pass it to{" "}
        <Link href="/docs/service">createSupport</Link> as <code>storage</code>, and keep the bucket private: files are
        only reachable through links Tendkit signs.
      </p>

      <H2 id="how-files-are-kept">How files are kept</H2>
      <ul>
        <li>
          Inbound attachments are copied into storage as they arrive, and agent uploads as they&apos;re added. The key is{" "}
          <code>&lt;ticket id&gt;/&lt;random id&gt;/&lt;name&gt;</code> (<code>new/…</code> for a file added before its
          ticket exists), where the name keeps the original&apos;s ASCII letters, digits, <code>_</code>, <code>.</code>{" "}
          and <code>-</code> and turns anything else into <code>_</code>. The original name is kept in the database.
        </li>
        <li>
          When someone opens a file in the inbox or the portal, the service&apos;s <code>attachmentUrl</code> checks they
          may see it and returns a link that lasts five minutes. The link downloads the file under its original name.
        </li>
        <li>
          When a reply carries files, they&apos;re read back from storage and sent with it.
        </li>
      </ul>
      <p>No CORS rules are needed: uploads go through your server, and downloads are plain links.</p>

      <H2 id="s3">S3 and compatible stores</H2>
      <p>
        <code>s3Storage</code> works with AWS S3 and any store that speaks its API. It signs requests itself (AWS
        Signature Version 4, with WebCrypto), so there&apos;s no SDK to install and it runs on Node, Cloudflare Workers,
        Bun and Deno.
      </p>
      <Code title="Terminal" lang="bash" code="npx shadcn@latest add @tendkit/storage-s3" />
      <Code title="lib/support/storage.ts" lang="ts" code={S3} className="mt-4" />
      <Props
        rows={[
          { name: "bucket", type: "string", required: true, description: "The bucket's name." },
          { name: "region", type: "string", required: true, description: <>The bucket&apos;s region. <code>auto</code> for Cloudflare R2 and Tigris.</> },
          { name: "accessKeyId", type: "string", required: true, description: "A key that can read and write objects in the bucket." },
          { name: "secretAccessKey", type: "string", required: true, description: "Its secret. Errors never include it." },
          { name: "endpoint", type: "string", default: "https://s3.<region>.amazonaws.com", description: "The store's S3 endpoint, for anything but AWS. A path in it is kept, as in Supabase's." },
          { name: "pathStyle", type: "boolean", default: "false", description: "Put the bucket in the path (endpoint/bucket/key) instead of the host (bucket.endpoint/key). MinIO and Supabase need it." },
          { name: "prefix", type: "string", description: <>A folder in the bucket for these files, such as <code>&quot;support&quot;</code>.</> },
          { name: "fetch", type: "typeof fetch", description: "For tests." },
        ]}
      />

      <H3 id="settings">Settings by store</H3>
      <div className="my-6 overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">Store</th>
              <th className="px-3 py-2 text-start font-medium">endpoint</th>
              <th className="px-3 py-2 text-start font-medium">region</th>
              <th className="px-3 py-2 text-start font-medium">pathStyle</th>
            </tr>
          </thead>
          <tbody className="divide-y align-top">
            {PROVIDERS.map((p) => (
              <tr key={p.store}>
                <td className="px-3 py-2.5 font-medium whitespace-nowrap text-foreground">{p.store}</td>
                <td className="px-3 py-2.5">
                  <code className="font-mono text-[0.8em] break-all text-muted-foreground">{p.endpoint}</code>
                </td>
                <td className="px-3 py-2.5 text-muted-foreground">{p.region}</td>
                <td className="px-3 py-2.5">
                  <code className="font-mono text-[0.8em] text-muted-foreground">{p.pathStyle}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Code title="Cloudflare R2" lang="ts" code={R2} />
      <Code title="MinIO, for development" lang="ts" code={MINIO} className="mt-4" />

      <H3 id="permissions">Permissions</H3>
      <p>
        The key needs to write and read objects, nothing more. On AWS, give an IAM user or role{" "}
        <code>s3:PutObject</code> and <code>s3:GetObject</code> on <code>arn:aws:s3:::acme-support/*</code> (or{" "}
        <code>…/support/*</code> with a prefix). On Cloudflare R2, create an API token with Object Read &amp; Write,
        limited to the bucket.
      </p>

      <H3 id="downloads">Downloads</H3>
      <p>
        Files are stored with <code>Content-Disposition: attachment</code>, and each link is a presigned GET that also
        asks for the original name (<code>response-content-disposition</code>, with a UTF-8 <code>filename*</code> when
        the name isn&apos;t plain ASCII). A browser saves the file instead of opening it. Links last as long as{" "}
        <code>attachmentUrl</code> asks, at most 7 days, the limit S3 sets.
      </p>
      <p>
        Errors are <code>S3Error</code>, with the HTTP <code>status</code> and S3&apos;s <code>code</code>, such as{" "}
        <code>NoSuchKey</code> or <code>AccessDenied</code>. The file also exports <code>signRequest</code> and{" "}
        <code>presignUrl</code>, checked against AWS&apos;s published examples, for any other S3 call you need.
      </p>

      <H2 id="supabase">Supabase Storage</H2>
      <p>
        <code>supabaseStorage</code> uses Storage&apos;s REST API with <code>fetch</code>, so there&apos;s no
        supabase-js to install.
      </p>
      <ol>
        <li>
          In your Supabase project, open Storage and create a bucket, such as <code>support-files</code>, with Public
          bucket left off. A public bucket would serve any file to anyone who has its URL.
        </li>
        <li>Add the item and create the storage with your project&apos;s URL and secret key.</li>
      </ol>
      <Code title="Terminal" lang="bash" code="npx shadcn@latest add @tendkit/storage-supabase" />
      <Code title="lib/support/storage.ts" lang="ts" code={SUPABASE} className="mt-4" />
      <Props
        rows={[
          { name: "url", type: "string", required: true, description: "Your project's URL, such as https://<project-ref>.supabase.co." },
          { name: "serviceRoleKey", type: "string", required: true, description: <>The project&apos;s secret key (<code>sb_secret_…</code>, sent as <code>apikey</code>) or its legacy <code>service_role</code> key (also sent as a bearer token). It bypasses Row Level Security, so no storage policies are needed, and it must never reach the browser.</> },
          { name: "bucket", type: "string", required: true, description: "A private bucket." },
          { name: "fetch", type: "typeof fetch", description: "For tests." },
        ]}
      />
      <p>
        Links are Storage signed URLs on your project&apos;s domain. They carry <code>download</code> with the original
        name, so Storage answers with <code>Content-Disposition: attachment</code>. Errors are{" "}
        <code>SupabaseStorageError</code>, with the <code>status</code> Storage reports (its REST API answers most errors
        with HTTP 400 and puts the real status in the body) and its <code>code</code>, such as <code>NoSuchKey</code>.
      </p>
      <Callout title="File size">
        Supabase caps uploads at 50 MB per file on the Free plan, and buckets can set a lower limit. Tendkit refuses files
        over 25 MB by default (<code>maxAttachmentBytes</code>), so keep the bucket&apos;s limit at or above yours.
      </Callout>
      <p>
        Supabase also speaks S3. With S3 access keys from Storage settings, <code>s3Storage</code> works too: see the
        settings above.
      </p>

      <H2 id="disk">A folder on disk</H2>
      <p>
        <code>diskStorage</code> keeps files in a folder on your server, and the <Link href="/docs/api">API route</Link>{" "}
        serves their links: for development, and for a single server whose disk lasts. It needs Node. Serverless hosts
        and Cloudflare Workers don&apos;t keep files between requests, so use S3 or Supabase there. See{" "}
        <Link href="/docs/api#files-on-disk">Files on disk</Link> for its options.
      </p>
      <Code title="Terminal" lang="bash" code="npx shadcn@latest add @tendkit/storage-disk" />

      <H2 id="your-own">Write your own</H2>
      <p>
        Any store works: implement three methods. Keys are plain ASCII paths (see above), and each file gets a new one.
      </p>
      <Code title="lib/support/storage.ts" lang="ts" code={CUSTOM} />
      <ul>
        <li>
          If <code>put</code> fails for an inbound attachment, the error is logged and the attachment skipped: the
          message is still saved. If it fails for an upload, the error reaches your API.
        </li>
        <li>
          If <code>get</code> fails while a reply is sent, the reply is marked failed with your error&apos;s message, and
          the agent can retry it. Keep secrets out of error messages: agents see them.
        </li>
        <li>
          <code>url</code> must return a link that downloads rather than displays, ideally from another origin than your
          app, so an HTML or SVG attachment can never run as a page on your domain.
        </li>
      </ul>
    </DocsShell>
  );
}
