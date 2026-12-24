/**
 * What an email template is made of, and the checks it passes before it's saved. No framework,
 * database or DOM code: the server, the editor and its live preview all use this file.
 *
 * - A template is a list of blocks (a heading, text, a button…) in one of three styles, not free
 *   HTML: whatever someone writes still looks right in Gmail, Outlook and Apple Mail.
 * - Text blocks hold **bold**, [links](https://…) and line breaks. Nothing else is markup.
 * - `{name}` anywhere in the text, or in a link, is filled in for each person the email goes to,
 *   and `{name|there}` says what to write when there's no value.
 */

export type EmailBlock =
  | { type: "heading"; text: string }
  /** One or more lines, with **bold** and [links](https://…). */
  | { type: "text"; text: string }
  | { type: "list"; items: string[]; ordered: boolean }
  /** `secondary`: outlined instead of filled with your brand's color. */
  | { type: "button"; label: string; href: string; secondary: boolean }
  /** `alt` is read out, and shown while images are off. `href`: where a click on the image goes. */
  | { type: "image"; src: string; alt: string; href: string | null }
  /** Text set apart from the rest: a deadline, a warning. */
  | { type: "callout"; text: string }
  | { type: "divider" };

export type EmailBlockType = EmailBlock["type"];
export const EMAIL_BLOCK_TYPES: readonly EmailBlockType[] = ["heading", "text", "list", "button", "image", "callout", "divider"];

/**
 * "plain": reads like an email a person typed, with no logo or frame. "card": your logo over a
 * framed card. "banner": a card under a band in your brand's color.
 */
export type EmailStyle = "plain" | "card" | "banner";
export const EMAIL_STYLES: readonly EmailStyle[] = ["plain", "card", "banner"];

/** What an email says and how it looks: everything about a template but its name. */
export type EmailContent = {
  subject: string;
  /** What inbox lists show after the subject. Empty: they show the start of the email. */
  preview: string;
  /** The email's language, such as "en" or "ar". It sets the direction. */
  lang: string;
  style: EmailStyle;
  blocks: EmailBlock[];
};

export type EmailTemplate = EmailContent & {
  id: string;
  /** What your team calls it. Never part of the email. */
  name: string;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Something filled in for each person: `{key}` in the text. */
export type EmailVariable = {
  /** Letters, digits and underscores, with one dot at most: "firstName", "customer.name". */
  key: string;
  /** What the editor's button says. */
  label: string;
  /** What the preview shows in its place. */
  sample: string;
};

export const EMAIL_LIMITS = {
  templates: 200,
  name: 120,
  subject: 200,
  preview: 200,
  blocks: 50,
  text: 5_000,
  heading: 300,
  items: 30,
  item: 1_000,
  label: 80,
  alt: 300,
  url: 2_000,
} as const;

// -------------------------------------------------------------- variables

export const VARIABLE_KEY = /^[a-zA-Z]\w*(?:\.\w+)?$/;

/** The space before a variable, its key, and what to write when there's no value. */
const VARIABLE = /([ \t]*)\{([a-zA-Z]\w*(?:\.\w+)?)(?:\|([^{}|]*))?\}/g;

/** Each variable in a text, with whether it says what to write without a value. */
export function variablesIn(text: string): { key: string; fallback: boolean }[] {
  return [...text.matchAll(VARIABLE)].map((match) => ({ key: match[2]!, fallback: match[3] !== undefined }));
}

/**
 * A text with its variables filled in. One with neither a value nor a fallback goes, with the
 * space before it: "Hi {name}," becomes "Hi,".
 */
export function fillText(text: string, values: Record<string, string>) {
  return text.replace(VARIABLE, (_, space: string, key: string, fallback: string | undefined) => {
    const value = valueOf(values, key) || fallback;
    return value ? `${space}${value}` : "";
  });
}

/**
 * A link with its variables filled in, or null when the result isn't one an email may open. A
 * variable at the start may be a whole address ("{inviteLink}"); anywhere else it's one part of
 * it, and encoded as such.
 */
export function fillHref(href: string, values: Record<string, string>): string | null {
  const filled = href.trim().replace(VARIABLE, (_, _space: string, key: string, fallback: string | undefined, at: number) => {
    const value = valueOf(values, key) || fallback || "";
    return at === 0 ? value : encodeURIComponent(value);
  });
  return isSafeHref(filled) ? filled : null;
}

const valueOf = (values: Record<string, string>, key: string) => (Object.hasOwn(values, key) ? values[key]! : "");

/** A web address, an email address or a phone number. Never `javascript:` or `data:`. */
function isSafeHref(href: string) {
  if (/[\s\p{Cc}]/u.test(href)) return false;
  if (/^(?:mailto|tel):./i.test(href)) return true;
  return /^https?:\/\//i.test(href) && URL.canParse(href);
}

// ----------------------------------------------------------- text markup

/** A run of text: `bold`, and `href` when it's a link. Variables aren't filled in yet. */
export type EmailRun = { text: string; bold: boolean; href: string | null };

const MARKUP = /\*\*(.+?)\*\*|\[([^[\]\n]+)\]\(([^()\s]+)\)/g;

/** The runs of one text: **bold** and [links](https://…). Anything else is shown as typed. */
export function parseRuns(text: string, bold = false, href: string | null = null): EmailRun[] {
  const runs: EmailRun[] = [];
  let end = 0;
  for (const match of text.matchAll(MARKUP)) {
    const [whole, strong, label, link] = match;
    if (match.index > end) runs.push({ text: text.slice(end, match.index), bold, href });
    if (strong !== undefined) runs.push(...parseRuns(strong, true, href));
    else if (href) runs.push({ text: whole, bold, href });
    else runs.push(...parseRuns(label!, bold, link!));
    end = match.index + whole.length;
  }
  if (end < text.length) runs.push({ text: text.slice(end), bold, href });
  return runs;
}

// ----------------------------------------------------------------- checks

const RTL = new Set(["ar", "ckb", "dv", "fa", "he", "ps", "sd", "ug", "ur", "yi"]);

export const directionOf = (lang: string): "ltr" | "rtl" => (RTL.has(lang.toLowerCase().split("-")[0]!) ? "rtl" : "ltr");

/** An empty block of a type, as the editor adds it. */
export function blankBlock(type: EmailBlockType): EmailBlock {
  switch (type) {
    case "heading":
    case "text":
    case "callout":
      return { type, text: "" };
    case "list":
      return { type, items: [""], ordered: false };
    case "button":
      return { type, label: "", href: "", secondary: false };
    case "image":
      return { type, src: "", alt: "", href: null };
    case "divider":
      return { type };
  }
}

/** Every text of an email that can hold variables, links included. */
export function textsOf(content: EmailContent): string[] {
  return [
    content.subject,
    content.preview,
    ...content.blocks.flatMap((block) => {
      switch (block.type) {
        case "heading":
        case "text":
        case "callout":
          return [block.text];
        case "list":
          return block.items;
        case "button":
          return [block.label, block.href];
        case "image":
          return [block.src, block.alt, block.href ?? ""];
        case "divider":
          return [];
      }
    }),
  ];
}

/** Why a template can't be saved, written for the person editing it. */
class Refused extends Error {}

/**
 * An email as saved, from whatever the request carried: rebuilt field by field, trimmed, with only
 * what each block takes. `variables`: the ones your app fills in, when it gave a list; a template
 * using any other is refused, because the people it goes to would see a gap.
 */
export function checkEmailContent(input: unknown, variables?: readonly EmailVariable[]): { content: EmailContent } | { error: string } {
  try {
    const raw = object(input, "The template");
    const subject = line(raw.subject, "the subject", EMAIL_LIMITS.subject);
    if (!subject) throw new Refused("Write a subject first.");
    const preview = line(raw.preview ?? "", "the preview text", EMAIL_LIMITS.preview);
    const lang = line(raw.lang, "the language", 20);
    if (!/^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(lang)) throw new Refused('A language is written like "en" or "pt-BR".');
    if (!EMAIL_STYLES.includes(raw.style as EmailStyle)) throw new Refused(`A style is one of ${EMAIL_STYLES.join(", ")}.`);
    if (!Array.isArray(raw.blocks) || !raw.blocks.length) throw new Refused("Add at least one block.");
    if (raw.blocks.length > EMAIL_LIMITS.blocks) throw new Refused(`An email can have up to ${EMAIL_LIMITS.blocks} blocks.`);
    const content: EmailContent = { subject, preview, lang, style: raw.style as EmailStyle, blocks: raw.blocks.map(checkBlock) };
    if (variables) {
      const unknown = textsOf(content).flatMap(variablesIn).find((used) => !variables.some((v) => v.key === used.key));
      if (unknown) {
        const known = variables.length ? ` Use ${variables.map((v) => `{${v.key}}`).join(", ")}.` : "";
        throw new Refused(`{${unknown.key}} isn't something that can be filled in.${known}`);
      }
    }
    return { content };
  } catch (error) {
    if (error instanceof Refused) return { error: error.message };
    throw error;
  }
}

function checkBlock(input: unknown, i: number): EmailBlock {
  const at = `Block ${i + 1}`;
  const raw = object(input, at);
  switch (raw.type) {
    case "heading": {
      const text = line(raw.text, `the heading in block ${i + 1}`, EMAIL_LIMITS.heading);
      if (!text) throw new Refused(`${at}: write the heading, or remove the block.`);
      return { type: "heading", text };
    }
    case "text":
    case "callout": {
      const text = string(raw.text, `the text in block ${i + 1}`, EMAIL_LIMITS.text).replace(/\r\n?/g, "\n").trim();
      if (!text) throw new Refused(`${at}: write some text, or remove the block.`);
      checkLinks(text, at);
      return { type: raw.type, text };
    }
    case "list": {
      if (!Array.isArray(raw.items)) throw new Refused(`${at}: a list needs items.`);
      if (raw.items.length > EMAIL_LIMITS.items) throw new Refused(`${at}: a list can have up to ${EMAIL_LIMITS.items} items.`);
      const items = raw.items.map((item) => line(item, `an item in block ${i + 1}`, EMAIL_LIMITS.item)).filter(Boolean);
      if (!items.length) throw new Refused(`${at}: write an item, or remove the block.`);
      for (const item of items) checkLinks(item, at);
      return { type: "list", items, ordered: raw.ordered === true };
    }
    case "button": {
      const label = line(raw.label, `the button in block ${i + 1}`, EMAIL_LIMITS.label);
      if (!label) throw new Refused(`${at}: write what the button says.`);
      const href = line(raw.href, `the link in block ${i + 1}`, EMAIL_LIMITS.url);
      if (!isLink(href)) throw new Refused(`${at}: the button needs a full link, starting with https://.`);
      return { type: "button", label, href, secondary: raw.secondary === true };
    }
    case "image": {
      const src = line(raw.src, `the image in block ${i + 1}`, EMAIL_LIMITS.url);
      // Mail apps load images over https only, and block ones written into the email.
      if (!startsWithVariable(src) && !(/^https:/i.test(src) && isLink(src))) throw new Refused(`${at}: the image needs a full address, starting with https://.`);
      const alt = line(raw.alt ?? "", `the image's description in block ${i + 1}`, EMAIL_LIMITS.alt);
      const href = line(raw.href ?? "", `the link in block ${i + 1}`, EMAIL_LIMITS.url);
      if (href && !isLink(href)) throw new Refused(`${at}: the image's link must be a full one, starting with https://.`);
      return { type: "image", src, alt, href: href || null };
    }
    case "divider":
      return { type: "divider" };
    default:
      throw new Refused(`${at}: a block is one of ${EMAIL_BLOCK_TYPES.join(", ")}.`);
  }
}

function checkLinks(text: string, at: string) {
  for (const run of parseRuns(text)) {
    if (run.href && !isLink(run.href)) throw new Refused(`${at}: "${run.href.slice(0, 80)}" isn't a full link. Start it with https://.`);
  }
}

const startsWithVariable = (href: string) => /^\{[a-zA-Z]\w*(?:\.\w+)?(?:\|[^{}|]*)?\}/.test(href);

/** A link as typed: safe with its variables filled in, or starting with one, checked again when it's filled in. */
const isLink = (href: string) => (startsWithVariable(href) ? !/\s/.test(href) : isSafeHref(href.replace(VARIABLE, "x")));

function object(value: unknown, what: string) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Refused(`${what} isn't valid.`);
  return value as Record<string, unknown>;
}

function string(value: unknown, what: string, max: number) {
  if (typeof value !== "string") throw new Refused(`Missing ${what}.`);
  if (value.length > max) throw new Refused(`Keep ${what} to ${max.toLocaleString("en")} characters.`);
  return value;
}

/** One line of text, trimmed. */
const line = (value: unknown, what: string, max: number) => string(value, what, max).replace(/\s*[\r\n]+\s*/g, " ").trim();
