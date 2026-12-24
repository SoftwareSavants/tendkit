import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { drizzle as drizzleProxy } from "drizzle-orm/sqlite-proxy";
import { describe, expect, it } from "vitest";
import { checkEmailContent, fillHref, fillText, parseRuns, type EmailContent } from "../registry/email-templates/blocks";
import { createD1EmailTemplateStore } from "../registry/email-templates/d1/store";
import { createEmailTemplatesHandler } from "../registry/email-templates/handler";
import { createPostgresEmailTemplateStore } from "../registry/email-templates/postgres/store";
import { readableOn, renderEmail } from "../registry/email-templates/render";
import { createEmailTemplates } from "../registry/email-templates/service";
import { emailStarters } from "../registry/email-templates/starters";
import { createEmailTemplatesClient } from "../registry/email-templates-ui/client";
import ar from "../registry/email-templates-ui/messages/ar.json";
import en from "../registry/email-templates-ui/messages/en.json";
import fr from "../registry/email-templates-ui/messages/fr.json";
import { storeKind } from "./helpers";

/* Email templates: blocks, rendering, the service and its route, on both stores (TENDKIT_STORE=d1 for SQLite). */

const brand = { name: "Acme", color: "#1d4ed8", footer: ["Acme, 1 Main Street"] };
const variables = [
  { key: "firstName", label: "First name", sample: "Emma" },
  { key: "link", label: "Personal link", sample: "https://acme.test/p/abc" },
];
const content = (partial: Partial<EmailContent> = {}): EmailContent => ({ subject: "Hello", preview: "", lang: "en", style: "card", blocks: [{ type: "text", text: "Hi" }], ...partial });
const text = (value: string) => content({ blocks: [{ type: "text", text: value }] });

async function createStore() {
  const migration = readFileSync(new URL(`../registry/email-templates/${storeKind}/migrations/0000_email_templates.sql`, import.meta.url), "utf8");
  if (storeKind === "postgres") {
    const client = new PGlite();
    await client.exec(migration);
    return createPostgresEmailTemplateStore(drizzle(client));
  }
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  return createD1EmailTemplateStore(
    drizzleProxy(async (query, params, method) => {
      const statement = sqlite.prepare(query);
      statement.setReturnArrays(true);
      const args = params as (string | number | null)[];
      if (method === "get") return { rows: (statement.get(...args) as unknown as unknown[] | undefined) ?? [] };
      return { rows: statement.all(...args) as unknown as unknown[][] };
    })
  );
}

async function setup() {
  let time = Date.UTC(2026, 0, 5, 9);
  return createEmailTemplates({ store: await createStore(), brand, variables, starters: emailStarters, now: () => new Date((time += 60_000)) });
}

describe("text", () => {
  it("fills variables, uses the fallback, and closes the gap when there's neither", () => {
    expect(fillText("Hi {firstName|there}, from {company}.", { firstName: "Emma", company: "Acme" })).toBe("Hi Emma, from Acme.");
    expect(fillText("Hi {firstName|there},", {})).toBe("Hi there,");
    expect(fillText("Hi {firstName},", { firstName: "" })).toBe("Hi,");
    // Not a value that every object has.
    expect(fillText("Hi {constructor},", {})).toBe("Hi,");
  });

  it("fills links: a whole address at the start, one encoded part anywhere else", () => {
    expect(fillHref("{link}", { link: "https://acme.test/p/abc" })).toBe("https://acme.test/p/abc");
    expect(fillHref("{link}/plans", { link: "https://acme.test" })).toBe("https://acme.test/plans");
    expect(fillHref("https://acme.test/?q={q}", { q: "a&b=c d" })).toBe("https://acme.test/?q=a%26b%3Dc%20d");
    expect(fillHref("{link}", { link: "javascript:alert(1)" })).toBeNull();
    expect(fillHref("{link}", {})).toBeNull();
  });

  it("reads bold and links, one inside the other, and leaves the rest as typed", () => {
    expect(parseRuns("See **the [plans](https://acme.test)** now, 2 * 3 [x]")).toEqual([
      { text: "See ", bold: false, href: null },
      { text: "the ", bold: true, href: null },
      { text: "plans", bold: true, href: "https://acme.test" },
      { text: " now, 2 * 3 [x]", bold: false, href: null },
    ]);
  });
});

describe("what can be saved", () => {
  const error = (input: unknown) => {
    const checked = checkEmailContent(input, variables);
    return "error" in checked ? checked.error : null;
  };

  it("keeps only the fields it knows, trimmed", () => {
    const checked = checkEmailContent({ ...content(), subject: " Hello\nthere ", extra: 1, blocks: [{ type: "list", items: ["a", " ", "b"], onclick: "x" }] });
    expect(checked).toEqual({ content: content({ subject: "Hello there", blocks: [{ type: "list", items: ["a", "b"], ordered: false }] }) });
  });

  it("refuses what would arrive broken, and says which block", () => {
    expect(error(content({ subject: " " }))).toBe("Write a subject first.");
    expect(error(content({ blocks: [] }))).toBe("Add at least one block.");
    expect(error(content({ blocks: [{ type: "heading", text: "Hi" }, { type: "button", label: "Go", href: "acme.test", secondary: false }] }))).toMatch(/^Block 2: the button needs a full link/);
    expect(error(text("[x](javascript:alert)"))).toMatch(/isn't a full link/);
    expect(error(content({ blocks: [{ type: "image", src: "http://acme.test/a.png", alt: "", href: null }] }))).toMatch(/https/);
    expect(error(content({ blocks: [{ type: "html", html: "<b>" } as never] }))).toMatch(/^Block 1: a block is one of/);
    expect(error(text("Hi {fristName}"))).toBe("{fristName} isn't something that can be filled in. Use {firstName}, {link}.");
    expect(error(null)).toBe("The template isn't valid.");
    expect(error(content({ blocks: [{ type: "button", label: "Go", href: "{link}", secondary: false }] }))).toBeNull();
  });
});

describe("rendering", () => {
  it("escapes what people write and what's filled in, which can't add markup", () => {
    const { html, text: plain } = renderEmail(text("Hi {firstName}, <b>1 < 2</b>"), { brand, values: { firstName: '**<img src=x>** [win](https://evil.test) "' } });
    expect(html).toContain("&lt;b&gt;1 &lt; 2&lt;/b&gt;");
    expect(html).toContain("**&lt;img src=x&gt;** [win](https://evil.test) &quot;");
    expect(html).not.toContain('href="https://evil.test');
    expect(html).not.toContain("<strong");
    expect(plain).toContain("Hi **<img src=x>**");
  });

  it("writes every block in HTML and plain text", () => {
    const email = renderEmail(
      content({
        preview: "Soon",
        blocks: [
          { type: "heading", text: "Hello {firstName}" },
          { type: "text", text: "One\n**two** [three](https://acme.test/3)" },
          { type: "list", ordered: true, items: ["a", "b"] },
          { type: "callout", text: "By Friday" },
          { type: "image", src: "https://acme.test/a.png", alt: "A chart", href: "https://acme.test/chart" },
          { type: "divider" },
          { type: "button", label: "Open", href: "{link}", secondary: false },
        ],
      }),
      { brand, values: { firstName: "Emma", link: "https://acme.test/p/abc" } }
    );
    expect(email.missing).toEqual([]);
    expect(email.text).toBe(
      "Hello Emma\n\nOne\ntwo three (https://acme.test/3)\n\n1. a\n2. b\n\nBy Friday\n\nA chart: https://acme.test/chart\n\n---\n\nOpen: https://acme.test/p/abc\n\nAcme, 1 Main Street\n"
    );
    for (const part of ['One<br><strong class="tk-text"', 'href="https://acme.test/3"', 'alt="A chart"', 'href="https://acme.test/p/abc"', "#1d4ed8", "Soon"]) expect(email.html).toContain(part);
  });

  it("says what had no value, so a gap isn't sent", () => {
    expect(renderEmail(text("Hi {firstName|there} {company}"), { brand }).missing).toEqual(["company"]);
    expect(renderEmail(content({ blocks: [{ type: "button", label: "Go", href: "{link}", secondary: false }] }), { brand }).missing).toEqual(["link"]);
  });

  it("runs right to left in Arabic, and keeps a subject on one line", () => {
    const email = renderEmail(content({ lang: "ar", subject: "Hi {firstName}" }), { brand, values: { firstName: "Emma\r\nBcc: x@acme.test" } });
    expect(email.html).toContain('<html lang="ar" dir="rtl">');
    expect(email.html).toContain("text-align:right");
    expect(email.subject).toBe("Hi Emma Bcc: x@acme.test");
  });

  it("picks a readable color on the brand's, and refuses one it can't write into CSS", () => {
    expect(readableOn("#1d4ed8")).toBe("#ffffff");
    expect(readableOn("#facc15")).toBe("#0a0a0a");
    expect(() => renderEmail(content(), { brand: { name: "Acme", color: "red;}" } })).toThrow(/color/);
  });
});

describe("templates", () => {
  it("creates, changes, lists the last changed first, and deletes", async () => {
    const templates = await setup();
    const first = await templates.save({ name: " Welcome ", content: text("Hi {firstName}"), userId: "u1" });
    const second = await templates.save({ name: "Update", content: content(), userId: "u1" });
    expect(first).toMatchObject({ name: "Welcome", blocks: [{ type: "text", text: "Hi {firstName}" }], createdBy: "u1" });
    expect((await templates.list()).map((t) => t.name)).toEqual(["Update", "Welcome"]);

    const changed = await templates.save({ id: first.id, name: "Welcome", content: text("Hello {firstName}"), userId: "u2" });
    expect(changed).toMatchObject({ id: first.id, createdBy: "u1", updatedBy: "u2", createdAt: first.createdAt });
    expect((await templates.list()).map((t) => t.name)).toEqual(["Welcome", "Update"]);
    expect((await templates.render(first.id, { firstName: "Emma" })).text).toContain("Hello Emma");

    await templates.delete(second.id);
    expect(await templates.list()).toHaveLength(1);
    await expect(templates.delete(second.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(templates.save({ id: second.id, name: "x", content: content() })).rejects.toMatchObject({ code: "not_found" });
    await expect(templates.get("nope")).rejects.toMatchObject({ code: "not_found" });
    await expect(templates.save({ name: "", content: content() })).rejects.toMatchObject({ code: "invalid" });
  });

  it("finds a mistake in the setup at once", async () => {
    const store = await createStore();
    expect(() => createEmailTemplates({ store, brand: { name: "Acme", color: "blue" } })).toThrow(/color/);
    expect(() => createEmailTemplates({ store, brand, variables: [{ key: "first name", label: "", sample: "" }] })).toThrow(/first name/);
    expect(() => createEmailTemplates({ store, brand, variables: [], starters: emailStarters })).toThrow(/announcement/);
  });
});

describe("the route", () => {
  async function route(who: { id: string; canEdit?: boolean } | null) {
    const templates = await setup();
    const handle = createEmailTemplatesHandler({ templates, user: async () => who });
    const client = createEmailTemplatesClient({ baseUrl: "https://acme.test/api/email-templates", fetch: async (url, init) => handle(new Request(url as string, init)) });
    return { templates, handle, client };
  }

  it("serves the screens' client", async () => {
    const { client } = await route({ id: "u1" });
    expect(await client.config()).toMatchObject({ canEdit: true, brand: { name: "Acme" }, variables });
    const saved = await client.save({ name: "Welcome", content: content() });
    expect(saved.createdBy).toBe("u1");
    expect((await client.get(saved.id)).name).toBe("Welcome");
    expect(await client.list()).toHaveLength(1);
    await expect(client.save({ name: "Bad", content: content({ subject: "" }) })).rejects.toThrow("Write a subject first.");
    await client.delete(saved.id);
    await expect(client.get(saved.id)).rejects.toThrow("doesn't exist anymore");
  });

  it("refuses who isn't signed in, who may only read, and other sites", async () => {
    await expect((await route(null)).client.list()).rejects.toThrow("Sign in");
    const reader = await route({ id: "u1", canEdit: false });
    expect(await reader.client.config()).toMatchObject({ canEdit: false });
    await expect(reader.client.save({ name: "x", content: content() })).rejects.toThrow("can't change");
    await expect(reader.client.delete("x")).rejects.toThrow("can't change");
    const url = "https://acme.test/api/email-templates/list";
    expect((await reader.handle(new Request(url, { method: "POST", body: "{}" }))).status).toBe(403);
    expect((await reader.handle(new Request(url, { method: "POST", body: "{}", headers: { "x-tendkit": "1", "sec-fetch-site": "cross-site" } }))).status).toBe(403);
    expect((await reader.handle(new Request(url))).status).toBe(405);
    expect((await reader.handle(new Request(url, { method: "POST", body: "[", headers: { "x-tendkit": "1" } }))).status).toBe(400);
  });
});

it("has every message in each language, with the same placeholders", () => {
  const flat = (node: object, path = ""): [string, string[]][] =>
    Object.entries(node).flatMap(([key, value]) => (typeof value === "string" ? [[`${path}${key}`, (value.match(/\{\w+\}/g) ?? []).sort()] as [string, string[]]] : flat(value as object, `${path}${key}.`)));
  expect(flat(fr)).toEqual(flat(en));
  expect(flat(ar)).toEqual(flat(en));
});
