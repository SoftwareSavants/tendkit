import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { S3Error, presignUrl, s3Storage, signRequest } from "../registry/support/storage/s3";
import { SupabaseStorageError, supabaseStorage } from "../registry/support/storage/supabase";
import { json, mockFetch } from "./channels/fetch";
import { setup } from "./helpers";

/** AWS's published example credentials and request time, from its Signature Version 4 examples for S3. */
const aws = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" };
const exampleDate = new Date("2013-05-24T00:00:00Z");
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const scope = "20130524/us-east-1/s3/aws4_request";

const lines = (...parts: string[]) => parts.join("\n");

// https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
// https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
describe("Signature Version 4, against AWS's examples", () => {
  it("presigns the GET from the query string authentication example", async () => {
    const signed = await presignUrl({
      ...aws,
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/test.txt",
      expiresInSeconds: 86400,
      date: exampleDate,
    });
    expect(signed.canonicalRequest).toBe(
      lines(
        "GET",
        "/test.txt",
        "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host",
        "host:examplebucket.s3.amazonaws.com",
        "",
        "host",
        "UNSIGNED-PAYLOAD"
      )
    );
    expect(signed.stringToSign).toBe(
      lines("AWS4-HMAC-SHA256", "20130524T000000Z", scope, "3bfa292879f6447bbcda7001decf97f4a54dc650c8942174ae0a9121cf58ad04")
    );
    expect(signed.signature).toBe("aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
    expect(signed.url).toBe(
      "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
    );
  });

  it("signs the GET Object example in an Authorization header", async () => {
    const signed = await signRequest({
      ...aws,
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/test.txt",
      headers: { Range: "bytes=0-9" },
      date: exampleDate,
    });
    expect(signed.canonicalRequest).toBe(
      lines(
        "GET",
        "/test.txt",
        "",
        "host:examplebucket.s3.amazonaws.com",
        "range:bytes=0-9",
        `x-amz-content-sha256:${EMPTY_SHA256}`,
        "x-amz-date:20130524T000000Z",
        "",
        "host;range;x-amz-content-sha256;x-amz-date",
        EMPTY_SHA256
      )
    );
    expect(signed.stringToSign).toBe(
      lines("AWS4-HMAC-SHA256", "20130524T000000Z", scope, "7344ae5b7ee6c3e7e6b0fe0640412a37625d1fbfff95c48bbb2dc43964946972")
    );
    expect(signed.signature).toBe("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
    expect(signed.headers).toEqual({
      range: "bytes=0-9",
      "x-amz-content-sha256": EMPTY_SHA256,
      "x-amz-date": "20130524T000000Z",
      authorization:
        "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    });
  });

  it("signs the PUT Object example: an encoded key and a hashed body", async () => {
    const signed = await signRequest({
      ...aws,
      method: "PUT",
      url: "https://examplebucket.s3.amazonaws.com/test%24file.text",
      headers: { Date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" },
      body: new TextEncoder().encode("Welcome to Amazon S3."),
      date: exampleDate,
    });
    const bodyHash = "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072";
    expect(signed.canonicalRequest).toBe(
      lines(
        "PUT",
        "/test%24file.text",
        "",
        "date:Fri, 24 May 2013 00:00:00 GMT",
        "host:examplebucket.s3.amazonaws.com",
        `x-amz-content-sha256:${bodyHash}`,
        "x-amz-date:20130524T000000Z",
        "x-amz-storage-class:REDUCED_REDUNDANCY",
        "",
        "date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class",
        bodyHash
      )
    );
    expect(signed.stringToSign).toBe(
      lines("AWS4-HMAC-SHA256", "20130524T000000Z", scope, "9e0e90d9c76de8fa5b200d8c849cd5b8dc7a3be3951ddb7f6a76b4158342019d")
    );
    expect(signed.headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class,Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd"
    );
  });

  it("signs a subresource and sorts query parameters (GET Bucket Lifecycle, List Objects)", async () => {
    const lifecycle = await signRequest({ ...aws, method: "GET", url: "https://examplebucket.s3.amazonaws.com/?lifecycle", date: exampleDate });
    expect(lifecycle.canonicalRequest.split("\n").slice(0, 3)).toEqual(["GET", "/", "lifecycle="]);
    expect(lifecycle.signature).toBe("fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543");

    const list = await signRequest({ ...aws, method: "GET", url: "https://examplebucket.s3.amazonaws.com/?prefix=J&max-keys=2", date: exampleDate });
    expect(list.canonicalRequest.split("\n").slice(0, 3)).toEqual(["GET", "/", "max-keys=2&prefix=J"]);
    expect(list.stringToSign.split("\n")[3]).toBe("df57d21db20da04d7fa30298dd4488ba3a2b47ca3a489c74750e0f1e7df1b9b7");
    expect(list.signature).toBe("34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
  });
});

describe("s3Storage", () => {
  const now = new Date("2026-12-17T10:00:00Z");
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const ok = () => new Response(null, { status: 200 });
  const pdf = new Uint8Array([37, 80, 68, 70]);

  it("puts the bucket in the host on AWS, and in the path with pathStyle", async () => {
    const { fetch, calls } = mockFetch(ok);
    const configs = [
      { region: "eu-west-1" },
      { region: "us-east-1", endpoint: "http://localhost:9000", pathStyle: true },
      { region: "auto", endpoint: "https://0123456789abcdef.r2.cloudflarestorage.com/", prefix: "support/" },
      { region: "us-east-1", endpoint: "https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3", pathStyle: true },
    ];
    for (const config of configs) {
      await s3Storage({ ...aws, bucket: "acme-support", ...config, fetch }).put("t1/f1/invoice.pdf", pdf, "application/pdf");
    }
    expect(calls.map((c) => c.url)).toEqual([
      "https://acme-support.s3.eu-west-1.amazonaws.com/t1/f1/invoice.pdf",
      "http://localhost:9000/acme-support/t1/f1/invoice.pdf",
      "https://acme-support.0123456789abcdef.r2.cloudflarestorage.com/support/t1/f1/invoice.pdf",
      "https://abcdefghijklmnopqrst.storage.supabase.co/storage/v1/s3/acme-support/t1/f1/invoice.pdf",
    ]);
  });

  it("stores files as attachments, signing exactly the URL, headers and body it sends", async () => {
    const { fetch, calls } = mockFetch(ok);
    const body = new TextEncoder().encode("Welcome to Amazon S3.");
    await s3Storage({ ...aws, region: "eu-west-1", bucket: "acme-support", fetch }).put("t1/f1/welcome.txt", body, "text/plain");
    const { url, init } = calls[0]!;
    expect(init.method).toBe("PUT");
    expect(init.body).toBe(body);
    const headers = init.headers as Record<string, string>;
    expect(headers).toMatchObject({
      "content-type": "text/plain",
      "content-disposition": "attachment",
      "x-amz-content-sha256": "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072",
      "x-amz-date": "20261217T100000Z",
    });
    // signRequest is checked against AWS's examples above, so it can vouch for the request.
    const expected = await signRequest({
      ...aws,
      region: "eu-west-1",
      method: "PUT",
      url,
      headers: { "content-type": "text/plain", "content-disposition": "attachment" },
      body,
      date: now,
    });
    expect(headers.authorization).toBe(expected.headers.authorization);
    expect(headers.authorization).toContain("SignedHeaders=content-disposition;content-type;host;x-amz-content-sha256;x-amz-date,");
  });

  it("encodes keys: spaces and non-ASCII characters escaped, slashes kept", async () => {
    const { fetch, calls } = mockFetch(() => new Response(new Uint8Array([7, 8])));
    const storage = s3Storage({ ...aws, bucket: "acme-support", fetch });
    expect(await storage.get("t1/f1/Relevé de compte (mai)+1.pdf")).toEqual(new Uint8Array([7, 8]));
    const { url, init } = calls[0]!;
    expect(url).toBe("https://acme-support.s3.us-east-1.amazonaws.com/t1/f1/Relev%C3%A9%20de%20compte%20%28mai%29%2B1.pdf");
    const expected = await signRequest({ ...aws, method: "GET", url, date: now });
    expect(expected.canonicalRequest.split("\n")[1]).toBe("/t1/f1/Relev%C3%A9%20de%20compte%20%28mai%29%2B1.pdf");
    expect((init.headers as Record<string, string>).authorization).toBe(expected.headers.authorization);
  });

  it("refuses keys with . or .. segments, which URLs would resolve to another object", async () => {
    const { fetch, calls } = mockFetch(ok);
    const storage = s3Storage({ ...aws, bucket: "acme-support", fetch });
    await expect(storage.get("t1/../t2/f1/invoice.pdf")).rejects.toThrow('"." or ".."');
    await expect(storage.put("t1/f1/.", pdf, "application/pdf")).rejects.toThrow('"." or ".."');
    expect(calls).toEqual([]);
  });

  it("presigns downloads that save the file under its name, in UTF-8 when it isn't plain ASCII", async () => {
    const storage = s3Storage({ ...aws, region: "eu-west-1", bucket: "acme-support" });
    const link = new URL(await storage.url("t1/f1/Relev_de_compte.pdf", { filename: "Relevé “mai” 2026.pdf", expiresInSeconds: 300 }));
    expect(`${link.origin}${link.pathname}`).toBe("https://acme-support.s3.eu-west-1.amazonaws.com/t1/f1/Relev_de_compte.pdf");
    expect(link.searchParams.get("response-content-disposition")).toBe(
      `attachment; filename="Relev_ _mai_ 2026.pdf"; filename*=UTF-8''Relev%C3%A9%20%E2%80%9Cmai%E2%80%9D%202026.pdf`
    );
    // Encoded the way S3 signs it: spaces as %20, never "+".
    expect(link.search).toContain("response-content-disposition=attachment%3B%20filename%3D%22Relev_%20_mai_%202026.pdf%22%3B%20filename%2A%3DUTF-8%27%27Relev%25C3%25A9");
    expect(link.search).not.toContain("+");
    expect(Object.fromEntries([...link.searchParams].filter(([name]) => name.startsWith("X-Amz-") && name !== "X-Amz-Signature"))).toEqual({
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": "AKIAIOSFODNN7EXAMPLE/20261217/eu-west-1/s3/aws4_request",
      "X-Amz-Date": "20261217T100000Z",
      "X-Amz-Expires": "300",
      "X-Amz-SignedHeaders": "host",
    });
    expect(link.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);

    const ascii = new URL(await storage.url("t1/f1/invoice.pdf", { filename: "invoice.pdf", expiresInSeconds: 300 }));
    expect(ascii.searchParams.get("response-content-disposition")).toBe('attachment; filename="invoice.pdf"');
  });

  it("caps a link's life at 7 days", async () => {
    const storage = s3Storage({ ...aws, bucket: "acme-support" });
    const link = new URL(await storage.url("t1/f1/invoice.pdf", { filename: "invoice.pdf", expiresInSeconds: 30 * 86_400 }));
    expect(link.searchParams.get("X-Amz-Expires")).toBe("604800");
  });

  it("errors carry the HTTP status and S3's code, never the secret", async () => {
    const { fetch } = mockFetch((_, init) =>
      init.method === "PUT"
        ? new Response(
            '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>AccessDenied</Code><Message>Access Denied</Message><RequestId>4442587FB7D0A2F9</RequestId></Error>',
            { status: 403, headers: { "content-type": "application/xml" } }
          )
        : new Response("<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message><Key>t1/f1/gone.pdf</Key></Error>", {
            status: 404,
          })
    );
    const storage = s3Storage({ ...aws, bucket: "acme-support", fetch });
    const put = await storage.put("t1/f1/invoice.pdf", pdf, "application/pdf").catch((error: unknown) => error);
    expect(put).toBeInstanceOf(S3Error);
    expect(put).toMatchObject({ status: 403, code: "AccessDenied", message: 'S3 couldn\'t store "t1/f1/invoice.pdf" (AccessDenied, HTTP 403): Access Denied' });
    const get = await storage.get("t1/f1/gone.pdf").catch((error: unknown) => error);
    expect(get).toMatchObject({ status: 404, code: "NoSuchKey", message: 'S3 couldn\'t read "t1/f1/gone.pdf" (NoSuchKey, HTTP 404): The specified key does not exist.' });
    for (const error of [put, get]) {
      expect(`${(error as Error).message} ${JSON.stringify(error)}`).not.toContain(aws.secretAccessKey);
    }
  });

  it("reports a reply without S3's XML by its status", async () => {
    const { fetch } = mockFetch(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    const error = await s3Storage({ ...aws, bucket: "acme-support", fetch }).get("t1/f1/invoice.pdf").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 502, code: null, message: 'S3 couldn\'t read "t1/f1/invoice.pdf" (HTTP 502).' });
  });
});

describe("supabaseStorage", () => {
  const project = "https://abcdefghijklmnopqrst.supabase.co";
  const token = "eyJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJzdXBwb3J0LWZpbGVzL3QxL2YxL2ludm9pY2UucGRmIn0.c2lnbmF0dXJl";

  it("uploads, downloads and signs links through Storage's REST API", async () => {
    const { fetch, calls } = mockFetch((url, init) => {
      if (url.includes("/object/sign/")) return json({ signedURL: `/object/sign/support-files/t1/f1/Relev_de_compte.pdf?token=${token}` });
      if (init.method === "GET") return new Response(new Uint8Array([9, 9]));
      return json({ Id: "c2f1d4e0-8f3a-4c55-9d8e-2b7a1c0e5f42", Key: "support-files/t1/f1/Relev_de_compte.pdf" });
    });
    const storage = supabaseStorage({ url: `${project}/`, serviceRoleKey: "sb_secret_N7wXkq2v9LmT4pR8", bucket: "support-files", fetch });
    const body = new Uint8Array([1, 2, 3]);
    await storage.put("t1/f1/Relev_de_compte.pdf", body, "application/pdf");
    expect(await storage.get("t1/f1/Relev_de_compte.pdf")).toEqual(new Uint8Array([9, 9]));
    const link = await storage.url("t1/f1/Relev_de_compte.pdf", { filename: "Relevé de compte.pdf", expiresInSeconds: 300 });

    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      `POST ${project}/storage/v1/object/support-files/t1/f1/Relev_de_compte.pdf`,
      `GET ${project}/storage/v1/object/support-files/t1/f1/Relev_de_compte.pdf`,
      `POST ${project}/storage/v1/object/sign/support-files/t1/f1/Relev_de_compte.pdf`,
    ]);
    // A secret key isn't a JWT: it goes in apikey only.
    expect(calls[0]!.init.headers).toEqual({ apikey: "sb_secret_N7wXkq2v9LmT4pR8", "Content-Type": "application/pdf", "x-upsert": "true" });
    expect(calls[0]!.init.body).toBe(body);
    expect(calls[1]!.init.headers).toEqual({ apikey: "sb_secret_N7wXkq2v9LmT4pR8" });
    expect(JSON.parse(String(calls[2]!.init.body))).toEqual({ expiresIn: 300 });
    expect(link).toBe(
      `${project}/storage/v1/object/sign/support-files/t1/f1/Relev_de_compte.pdf?token=${token}&download=Relev%C3%A9%20de%20compte.pdf`
    );
  });

  it("sends a legacy service_role key as a bearer token too, and encodes keys", async () => {
    const legacyKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl";
    const { fetch, calls } = mockFetch(() => new Response(new Uint8Array([1])));
    const storage = supabaseStorage({ url: project, serviceRoleKey: legacyKey, bucket: "support-files", fetch });
    await storage.get("t1/f1/Q3 report (final) é.pdf");
    expect(calls[0]!.url).toBe(`${project}/storage/v1/object/support-files/t1/f1/Q3%20report%20%28final%29%20%C3%A9.pdf`);
    expect(calls[0]!.init.headers).toEqual({ apikey: legacyKey, Authorization: `Bearer ${legacyKey}` });
  });

  it("errors carry Storage's status and code, never the key", async () => {
    const secret = "sb_secret_N7wXkq2v9LmT4pR8";
    const { fetch } = mockFetch((url) =>
      url.endsWith("/missing.pdf")
        ? json({ statusCode: "404", code: "NoSuchKey", error: "not_found", message: "Object not found" }, 400)
        : json({ message: "Invalid API key", hint: "Double check the provided API key." }, 401)
    );
    const storage = supabaseStorage({ url: project, serviceRoleKey: secret, bucket: "support-files", fetch });
    const missing = await storage.get("t1/f1/missing.pdf").catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(SupabaseStorageError);
    expect(missing).toMatchObject({
      status: 404,
      code: "NoSuchKey",
      message: 'Supabase Storage couldn\'t read "t1/f1/missing.pdf" (NoSuchKey, 404): Object not found',
    });
    const refused = await storage.put("t1/f1/invoice.pdf", new Uint8Array([1]), "application/pdf").catch((error: unknown) => error);
    expect(refused).toMatchObject({ status: 401, code: null, message: 'Supabase Storage couldn\'t store "t1/f1/invoice.pdf" (401): Invalid API key' });
    for (const error of [missing, refused]) {
      expect(`${(error as Error).message} ${JSON.stringify(error)}`).not.toContain(secret);
    }
  });
});

describe("storage keys from the service", () => {
  it("never end in a . or .. segment, which URLs and file systems would resolve", async () => {
    const t = await setup();
    for (const filename of ["..", "."]) {
      const upload = await t.support.uploadAttachment({
        ticketId: null,
        filename,
        contentType: "text/plain",
        bytes: new Uint8Array([1]),
        uploadedBy: "agent_a",
      });
      expect(upload.filename).toBe(filename);
      expect(upload.storageKey).toMatch(/^new\/[0-9a-f-]{36}\/file$/);
    }
    expect([...t.storage.files.keys()].every((key) => key.endsWith("/file"))).toBe(true);
  });
});
