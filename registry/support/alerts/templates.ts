import type { AlertMessages } from "./messages";

/*
 * The alert emails' HTML and plain text, with no dependencies. An alert is a list of blocks
 * (a label, a paragraph, a quote, a button…) that renders twice: as HTML with a table layout
 * and inline styles, which Gmail, Outlook and Apple Mail show alike, light or dark, 600px wide
 * at most; and as the plain-text part. Every value is escaped: customers write the names,
 * subjects, messages and filenames an alert shows.
 */

export type Dir = "ltr" | "rtl";

/** A run of text in a paragraph. Names and addresses carry their own direction. */
export type Inline = string | { text: string; strong?: boolean; muted?: boolean; dir?: Dir };

export type Block =
  /** A small label: what happened, or what follows. */
  | { type: "eyebrow"; text: string }
  | { type: "heading"; text: string }
  /** `tight`: a second line under the paragraph above, such as an address under a name. */
  | { type: "paragraph"; content: Inline[]; muted?: boolean; tight?: boolean }
  /** Small print under something: what it does, or what else works. */
  | { type: "hint"; content: Inline[] }
  /** What someone wrote, set off by a rule on the side it starts from. */
  | { type: "quote"; text: string }
  /** Text to read as it will be sent: a suggested reply. */
  | { type: "panel"; text: string }
  | { type: "list"; items: string[] }
  | { type: "button"; label: string; href: string; secondary?: boolean }
  /** A plain link under a rule, when the email itself holds what to do. */
  | { type: "link"; label: string; href: string };

export type AlertContent = {
  messages: AlertMessages;
  /** The `lang` of the document: "en", "fr", "ar". */
  lang: string;
  subject: string;
  /** What inbox lists show next to the subject. */
  preview: string;
  blocks: Block[];
  /** Small print under the card, one sentence per entry. */
  footer: string[];
};

/** The direction of text someone wrote, from its first letter. Set it explicitly: Outlook ignores dir="auto". */
export function textDirection(text: string): Dir {
  const letter = /\p{L}/u.exec(text)?.[0];
  return letter && /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(letter) ? "rtl" : "ltr";
}

/** `template` with each {key} replaced. Values may carry markup (bold, a direction); the text around them is plain. */
export function fill(template: string, values: Record<string, Inline>): Inline[] {
  return template.split(/\{(\w+)\}/).flatMap((part, i) => (i % 2 ? [values[part] ?? ""] : part ? [part] : []));
}

/** The plain text of inline runs. */
export const plain = (content: Inline[]) => content.map((run) => (typeof run === "string" ? run : run.text)).join("");

export function renderAlert(alert: AlertContent): { html: string; text: string } {
  return { html: toHtml(alert), text: toText(alert) };
}

// ---------------------------------------------------------------- escaping

/** Markup built in this file. Anything else interpolated into `html` is escaped. */
class Markup {
  constructor(readonly value: string) {}
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ENTITIES[c]!);

function html(strings: TemplateStringsArray, ...values: unknown[]): Markup {
  return new Markup(strings.reduce((out, part, i) => out + part + (i < values.length ? markup(values[i]) : ""), ""));
}

function markup(value: unknown): string {
  if (value instanceof Markup) return value.value;
  if (Array.isArray(value)) return value.map(markup).join("");
  return value === null || value === undefined || value === false ? "" : escapeHtml(String(value));
}

/** Text with its line breaks, escaped. `white-space: pre-wrap` is lost on Outlook. */
const lines = (text: string) => text.split(/\r\n?|\n/).map((line, i) => (i ? html`<br>${line}` : html`${line}`));

// ---------------------------------------------------------------- HTML

/** shadcn's neutral palette. Dark mode swaps the classes in STYLE where mail apps allow it. */
const color = {
  canvas: "#f5f5f5",
  card: "#ffffff",
  border: "#e5e5e5",
  text: "#0a0a0a",
  body: "#404040",
  muted: "#737373",
  footer: "#6b6b6b",
  panel: "#fafafa",
  primary: "#171717",
  primaryText: "#fafafa",
};

/** Static CSS, inserted as is. */
const FONT = new Markup("font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,Tahoma,sans-serif;");

const STYLE = `:root{color-scheme:light dark;supported-color-schemes:light dark}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important;font:inherit!important}
@media (max-width:620px){.tk-pad{padding:24px 20px!important}.tk-foot{padding:16px 21px 0!important}}
@media (prefers-color-scheme:dark){
.tk-canvas{background-color:#0a0a0a!important}
.tk-card{background-color:#171717!important;border-color:#262626!important}
.tk-text,.tk-link{color:#fafafa!important}
.tk-body{color:#d4d4d4!important}
.tk-muted,.tk-footer{color:#a3a3a3!important}
.tk-panel{background-color:#0a0a0a!important;border-color:#262626!important}
.tk-rule{border-color:#333333!important}
.tk-primary{background-color:#fafafa!important}
.tk-primary a{color:#171717!important}
.tk-secondary{background-color:#171717!important;border-color:#404040!important}
.tk-secondary a{color:#fafafa!important}
}`;

/** Keeps mail apps from filling the inbox preview with the start of the email after `preview`. */
const PREVIEW_FILLER = "&#847;&zwnj;&nbsp;".repeat(60);

function toHtml(alert: AlertContent): string {
  const dir = alert.messages.dir;
  const start = dir === "rtl" ? "right" : "left";
  const rows = alert.blocks.map((block, i) => row(block, alert.blocks[i - 1], start));
  const footer = alert.footer.length
    ? html`<tr><td class="tk-footer tk-foot" align="${start}" style="padding:16px 33px 0;${FONT}font-size:12px;line-height:18px;color:${color.footer};text-align:${start};">${alert.footer.map((line, i) => (i ? html`<br>${line}` : line))}</td></tr>`
    : "";
  return `<!DOCTYPE html>${html`<html lang="${alert.lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${alert.subject}</title>
<style>${new Markup(STYLE)}</style>
</head>
<body class="tk-canvas" dir="${dir}" style="margin:0;padding:0;background-color:${color.canvas};">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${color.canvas};">${alert.preview}${new Markup(PREVIEW_FILLER)}</div>
<table role="presentation" class="tk-canvas" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${color.canvas}" style="background-color:${color.canvas};">
<tr><td align="center" style="padding:32px 12px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" dir="${dir}" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;border-collapse:separate;">
<tr><td class="tk-card tk-pad" align="${start}" bgcolor="${color.card}" style="background-color:${color.card};border:1px solid ${color.border};border-radius:12px;padding:32px;text-align:${start};${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${rows}
</table>
</td></tr>
${footer}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`.value}`;
}

/** Space above a block, in pixels: sections breathe, a label sits close to what it labels. */
function spaceAbove(block: Block, previous: Block | undefined) {
  if (!previous) return 0;
  if (block.type === "paragraph" && block.tight) return 2;
  if (previous.type === "eyebrow") return 10;
  return { eyebrow: 32, heading: 8, paragraph: 12, hint: 10, quote: 16, panel: 12, list: 12, button: 20, link: 0 }[block.type];
}

function row(block: Block, previous: Block | undefined, start: string): Markup {
  const cell = (content: Markup) =>
    html`<tr><td align="${start}" style="padding:${spaceAbove(block, previous)}px 0 0;text-align:${start};${FONT}">${content}</td></tr>`;
  switch (block.type) {
    case "eyebrow":
      return cell(html`<div class="tk-muted" style="${FONT}font-size:13px;line-height:20px;font-weight:600;color:${color.muted};">${block.text}</div>`);
    case "heading": {
      const dir = textDirection(block.text);
      return cell(html`<div class="tk-text" dir="${dir}" style="${FONT}font-size:16px;line-height:24px;font-weight:600;color:${color.text};">${block.text}</div>`);
    }
    case "paragraph":
      return cell(html`<div class="${block.muted ? "tk-muted" : "tk-body"}" style="${FONT}font-size:14px;line-height:22px;color:${block.muted ? color.muted : color.body};">${inline(block.content)}</div>`);
    case "hint":
      return cell(html`<div class="tk-muted" style="${FONT}font-size:13px;line-height:20px;color:${color.muted};">${inline(block.content)}</div>`);
    case "quote": {
      const dir = textDirection(block.text);
      const side = dir === "rtl" ? "right" : "left";
      return cell(html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="tk-rule tk-text" dir="${dir}" align="${side}" style="border-${side}:3px solid ${color.border};padding-${side}:14px;${FONT}font-size:15px;line-height:24px;color:${color.text};text-align:${side};word-break:break-word;overflow-wrap:anywhere;">${lines(block.text)}</td></tr></table>`);
    }
    case "panel": {
      const dir = textDirection(block.text);
      const side = dir === "rtl" ? "right" : "left";
      return cell(html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td class="tk-panel tk-text" dir="${dir}" align="${side}" bgcolor="${color.panel}" style="background-color:${color.panel};border:1px solid ${color.border};border-radius:8px;padding:16px 18px;${FONT}font-size:15px;line-height:24px;color:${color.text};text-align:${side};word-break:break-word;overflow-wrap:anywhere;">${lines(block.text)}</td></tr></table>`);
    }
    case "list":
      return cell(html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${block.items.map((item, i) => {
        const dir = textDirection(item);
        const side = dir === "rtl" ? "right" : "left";
        return html`<tr><td class="tk-text" dir="${dir}" align="${side}" style="padding:${i ? 8 : 0}px 0 0;${FONT}font-size:15px;line-height:24px;color:${color.text};text-align:${side};">${i + 1}. ${item}</td></tr>`;
      })}</table>`);
    case "button": {
      const primary = !block.secondary;
      const look = new Markup(primary ? `background-color:${color.primary};` : `background-color:${color.card};border:1px solid ${color.border};`);
      return cell(html`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td class="${primary ? "tk-primary" : "tk-secondary"}" bgcolor="${primary ? color.primary : color.card}" style="${look}border-radius:8px;mso-padding-alt:10px 18px;"><a href="${block.href}" style="display:inline-block;padding:10px 18px;${FONT}font-size:14px;line-height:20px;font-weight:600;color:${primary ? color.primaryText : color.text};text-decoration:none;border-radius:8px;">${block.label}</a></td></tr></table>`);
    }
    case "link":
      return html`<tr><td class="tk-rule" style="height:32px;border-bottom:1px solid ${color.border};font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td align="${start}" style="padding:20px 0 0;text-align:${start};${FONT}font-size:14px;line-height:20px;"><a class="tk-link" href="${block.href}" style="color:${color.text};font-weight:600;text-decoration:underline;">${block.label}</a></td></tr>`;
  }
}

function inline(content: Inline[]): Markup[] {
  return content.map((run) => {
    if (typeof run === "string") return html`${run}`;
    const dir = run.dir ? html` dir="${run.dir}"` : "";
    if (run.strong) return html`<strong class="tk-text"${dir} style="font-weight:600;color:${color.text};">${run.text}</strong>`;
    if (run.muted) return html`<span class="tk-muted"${dir} style="color:${color.muted};">${run.text}</span>`;
    return run.dir ? html`<span${dir}>${run.text}</span>` : html`${run.text}`;
  });
}

// ---------------------------------------------------------------- plain text

function toText(alert: AlertContent): string {
  let text = "";
  alert.blocks.forEach((block, i) => {
    if (i) text += block.type === "paragraph" && block.tight ? "\n" : "\n\n";
    text += blockText(block, alert.messages.colon);
  });
  return `${[text, ...(alert.footer.length ? ["", alert.footer.join("\n")] : [])].join("\n")}\n`;
}

function blockText(block: Block, colon: string): string {
  switch (block.type) {
    case "eyebrow":
    case "heading":
      return block.text;
    case "paragraph":
    case "hint":
      return plain(block.content);
    case "quote":
      return block.text
        .split(/\r\n?|\n/)
        .map((line) => `> ${line}`.trimEnd())
        .join("\n");
    case "panel":
      return block.text;
    case "list":
      return block.items.map((item, i) => `${i + 1}. ${item}`).join("\n");
    case "button":
    case "link":
      return `${block.label}${colon}${block.href}`;
  }
}
