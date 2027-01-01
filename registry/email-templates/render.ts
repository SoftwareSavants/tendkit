import { directionOf, fillHref, fillText, parseRuns, textsOf, variablesIn, type EmailBlock, type EmailContent } from "./blocks";

/*
 * An email's HTML and plain text, with no dependencies. It runs on your server and in the
 * browser, where it draws the editor's preview: what you see is what's sent.
 *
 * Tables and inline styles, which Gmail, Outlook and Apple Mail show alike, 600px wide at most,
 * light or dark. Every value is escaped, and variables are filled in after the text's markup is
 * read, so a name can't add a link or a bold.
 */

export type EmailBrand = {
  /** Shown when there's no logo, and as the logo's description. */
  name: string;
  /** An https address. PNG or JPEG: Gmail and Outlook don't show SVG. */
  logoUrl?: string | null;
  /** The logo's width in pixels. Default 120. */
  logoWidth?: number;
  /** "#rrggbb": buttons, the banner and the rule beside a callout. Default near-black. */
  color?: string;
  /** Small print under every email: your company, your address, why they got it. */
  footer?: string[];
};

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
  /** Variables with neither a value nor a fallback. Anything here left a gap: don't send it. */
  missing: string[];
};

export function renderEmail(content: EmailContent, options: { brand: EmailBrand; values?: Record<string, string> }): RenderedEmail {
  const values = options.values ?? {};
  const missing = new Set<string>();
  for (const { key, fallback } of textsOf(content).flatMap(variablesIn)) {
    if (!fallback && !(Object.hasOwn(values, key) && values[key])) missing.add(key);
  }
  // A line break in a value would start a new header in some senders.
  const subject = fillText(content.subject, values).replace(/\s+/g, " ").trim();
  return { subject, html: toHtml(content, subject, options.brand, values), text: toText(content, options.brand, values), missing: [...missing] };
}

// ---------------------------------------------------------------- escaping

/** Markup built in this file. Anything else interpolated into `html` is escaped. */
class Markup {
  constructor(readonly value: string) {}
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function html(strings: TemplateStringsArray, ...values: unknown[]): Markup {
  return new Markup(strings.reduce((out, part, i) => out + part + (i < values.length ? markup(values[i]) : ""), ""));
}

function markup(value: unknown): string {
  if (value instanceof Markup) return value.value;
  if (Array.isArray(value)) return value.map(markup).join("");
  return value === null || value === undefined || value === false ? "" : String(value).replace(/[&<>"']/g, (c) => ENTITIES[c]!);
}

const withBreaks = (text: string) => text.split("\n").map((part, i) => (i ? html`<br>${part}` : html`${part}`));

// ------------------------------------------------------------------ colors

/** shadcn's neutral palette. Dark mode swaps the classes in `styles` where mail apps allow it. */
const color = { canvas: "#f5f5f5", card: "#ffffff", border: "#e5e5e5", text: "#0a0a0a", body: "#404040", footer: "#6b6b6b", panel: "#fafafa" };

const HEX = /^#[0-9a-f]{6}$/i;

function brandColor(brand: EmailBrand) {
  if (!brand.color) return "#171717";
  // It goes into CSS as it is.
  if (!HEX.test(brand.color)) throw new Error(`The brand's color must be written like "#1d4ed8", not "${brand.color}".`);
  return brand.color.toLowerCase();
}

/** Whichever of white and near-black reads better on a color (WCAG contrast). */
export function readableOn(background: string) {
  const channel = (at: number) => {
    const c = parseInt(background.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.05303 ? "#ffffff" : "#0a0a0a";
}

// -------------------------------------------------------------------- HTML

/** Static CSS, inserted as is. */
const FONT = new Markup("font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,Tahoma,sans-serif;");

/** The default near-black button turns light in dark mode. A color of your own stays. */
const styles = (ownColor: boolean) => `:root{color-scheme:light dark;supported-color-schemes:light dark}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important;font:inherit!important}
@media (max-width:620px){.tk-pad{padding:24px 20px!important}.tk-foot{padding:16px 21px 0!important}}
@media (prefers-color-scheme:dark){
.tk-canvas{background-color:#0a0a0a!important}
.tk-card{background-color:#171717!important;border-color:#262626!important}
.tk-text,.tk-link{color:#fafafa!important}
.tk-body{color:#d4d4d4!important}
.tk-footer{color:#a3a3a3!important}
.tk-panel{background-color:#0a0a0a!important}
.tk-rule{border-color:#333333!important}
.tk-secondary{border-color:#404040!important}
.tk-secondary a{color:#fafafa!important}
${ownColor ? "" : ".tk-primary{background-color:#fafafa!important}\n.tk-primary a{color:#171717!important}\n"}}`;

/** Keeps mail apps from filling the inbox preview with the start of the email after `preview`. */
const PREVIEW_FILLER = "&#847;&zwnj;&nbsp;".repeat(60);

type Look = { primary: string; onPrimary: string; dir: "ltr" | "rtl"; start: string; values: Record<string, string> };

function toHtml(content: EmailContent, subject: string, brand: EmailBrand, values: Record<string, string>): string {
  const dir = directionOf(content.lang);
  const start = dir === "rtl" ? "right" : "left";
  const primary = brandColor(brand);
  const look: Look = { primary, onPrimary: readableOn(primary), dir, start, values };
  const framed = content.style !== "plain";
  const canvas = framed ? color.canvas : color.card;
  const canvasClass = "tk-canvas";
  const banner = content.style === "banner";
  const rows = content.blocks.map((block, i) => row(block, content.blocks[i - 1], look));
  const body = html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${rows}
</table>`;
  const radius = banner ? "0 0 12px 12px" : "12px";
  const main = framed
    ? html`<tr><td class="tk-card tk-pad" align="${start}" bgcolor="${color.card}" style="background-color:${color.card};border:1px solid ${color.border};${banner && new Markup("border-top:0;")}border-radius:${radius};padding:32px;text-align:${start};${FONT}">${body}</td></tr>`
    : html`<tr><td align="${start}" style="text-align:${start};${FONT}">${body}</td></tr>`;
  const footer = (brand.footer ?? []).filter(Boolean);
  const preview = fillText(content.preview, values).trim();
  return `<!DOCTYPE html>${html`<html lang="${content.lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${subject}</title>
<style>${new Markup(styles(Boolean(brand.color)))}</style>
</head>
<body class="${canvasClass}" dir="${dir}" style="margin:0;padding:0;background-color:${canvas};">
${preview && html`<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${canvas};">${preview}${new Markup(PREVIEW_FILLER)}</div>`}
<table role="presentation" class="${canvasClass}" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${canvas}" style="background-color:${canvas};">
<tr><td align="${framed ? "center" : start}" style="padding:${framed ? "32px 12px" : "24px 20px"};">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" dir="${dir}" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;border-collapse:separate;">
${framed && brandRow(brand, look, banner)}
${main}
${footer.length > 0 && html`<tr><td class="tk-footer ${framed && "tk-foot"}" align="${start}" style="padding:${framed ? "16px 33px 0" : "32px 0 0"};${FONT}font-size:12px;line-height:18px;color:${color.footer};text-align:${start};">${footer.map((line, i) => (i ? html`<br>${line}` : line))}</td></tr>`}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`.value}`;
}

/** Your logo, or your name: above the card, or in the banner. */
function brandRow(brand: EmailBrand, look: Look, banner: boolean): Markup {
  const width = Math.round(brand.logoWidth ?? 120);
  const ink = banner ? look.onPrimary : color.text;
  const type = html`${FONT}font-size:${banner ? 18 : 16}px;line-height:24px;font-weight:600;color:${ink};`;
  const mark = brand.logoUrl
    ? html`<img src="${brand.logoUrl}" alt="${brand.name}" width="${width}" style="display:block;width:${width}px;max-width:100%;height:auto;border:0;${type}">`
    : html`<span ${!banner && new Markup('class="tk-text" ')}style="${type}">${brand.name}</span>`;
  return banner
    ? html`<tr><td class="tk-pad" align="${look.start}" bgcolor="${look.primary}" style="background-color:${look.primary};border-radius:12px 12px 0 0;padding:28px 33px;text-align:${look.start};">${mark}</td></tr>`
    : html`<tr><td class="tk-foot" align="${look.start}" style="padding:0 33px 20px;text-align:${look.start};">${mark}</td></tr>`;
}

/** Space above a block, in pixels. */
function spaceAbove(block: EmailBlock, previous: EmailBlock | undefined) {
  if (!previous) return 0;
  if (previous.type === "heading") return block.type === "heading" ? 8 : 10;
  return { heading: 28, text: 16, list: 12, button: 24, image: 20, callout: 20, divider: 28 }[block.type];
}

function row(block: EmailBlock, previous: EmailBlock | undefined, look: Look): Markup {
  const { start, dir, values } = look;
  const cell = (content: Markup) => html`<tr><td align="${start}" style="padding:${spaceAbove(block, previous)}px 0 0;text-align:${start};${FONT}">${content}</td></tr>
`;
  const body = html`${FONT}font-size:15px;line-height:24px;color:${color.body};`;
  switch (block.type) {
    case "heading":
      return cell(html`<h1 class="tk-text" style="margin:0;${FONT}font-size:${previous ? 17 : 22}px;line-height:${previous ? 24 : 30}px;font-weight:600;color:${color.text};">${fillText(block.text, values)}</h1>`);
    case "text":
      return cell(html`<div class="tk-body" style="${body}word-break:break-word;overflow-wrap:anywhere;">${inline(block.text, look)}</div>`);
    case "list":
      return cell(
        html`<table role="presentation" dir="${dir}" width="100%" cellpadding="0" cellspacing="0" border="0">${block.items.map(
          (item, i) =>
            html`<tr><td class="tk-body" width="24" valign="top" align="${start}" style="padding:${i ? 6 : 0}px 0 0;width:24px;${body}text-align:${start};">${block.ordered ? `${i + 1}.` : "•"}</td><td class="tk-body" valign="top" align="${start}" style="padding:${i ? 6 : 0}px 0 0;${body}text-align:${start};word-break:break-word;overflow-wrap:anywhere;">${inline(item, look)}</td></tr>`
        )}</table>`
      );
    case "button": {
      const href = fillHref(block.href, values);
      const paint = block.secondary ? html`border:1px solid ${color.border};` : html`background-color:${look.primary};`;
      return cell(
        html`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td class="${block.secondary ? "tk-secondary" : "tk-primary"}" ${!block.secondary && html`bgcolor="${look.primary}" `}style="${paint}border-radius:8px;mso-padding-alt:12px 20px;"><a ${href && html`href="${href}" `}style="display:inline-block;padding:12px 20px;${FONT}font-size:15px;line-height:20px;font-weight:600;color:${block.secondary ? color.text : look.onPrimary};text-decoration:none;border-radius:8px;">${fillText(block.label, values)}</a></td></tr></table>`
      );
    }
    case "image": {
      const src = fillHref(block.src, values);
      const alt = fillText(block.alt, values);
      const href = block.href ? fillHref(block.href, values) : null;
      if (!src) return html``;
      const image = html`<img src="${src}" alt="${alt}" width="534" style="display:block;width:100%;max-width:100%;height:auto;border:0;border-radius:8px;${body}">`;
      return cell(href ? html`<a href="${href}" style="text-decoration:none;">${image}</a>` : image);
    }
    case "callout":
      return cell(
        html`<table role="presentation" dir="${dir}" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="tk-panel tk-text" align="${start}" bgcolor="${color.panel}" style="background-color:${color.panel};border-${start}:4px solid ${look.primary};padding:14px 18px;${FONT}font-size:15px;line-height:24px;color:${color.text};text-align:${start};word-break:break-word;overflow-wrap:anywhere;">${inline(block.text, look)}</td></tr></table>`
      );
    case "divider":
      return cell(html`<div class="tk-rule" style="border-top:1px solid ${color.border};font-size:0;line-height:0;">&nbsp;</div>`);
  }
}

/** Bold, links and line breaks. Read before the variables are filled in: a value is only ever text. */
function inline(text: string, { values }: Look): Markup[] {
  return parseRuns(text).map((run) => {
    const words = withBreaks(fillText(run.text, values));
    const strong = run.bold ? html`<strong class="tk-text" style="font-weight:600;color:${color.text};">${words}</strong>` : html`${words}`;
    const href = run.href ? fillHref(run.href, values) : null;
    return href ? html`<a class="tk-link" href="${href}" style="color:${color.text};text-decoration:underline;">${strong}</a>` : strong;
  });
}

// -------------------------------------------------------------- plain text

function toText(content: EmailContent, brand: EmailBrand, values: Record<string, string>): string {
  const prose = (text: string) =>
    parseRuns(text)
      .map((run) => {
        const words = fillText(run.text, values);
        const href = run.href ? fillHref(run.href, values) : null;
        return href && href !== words ? `${words} (${href})` : words;
      })
      .join("");
  const blocks = content.blocks.map((block) => {
    switch (block.type) {
      case "heading":
        return fillText(block.text, values);
      case "text":
      case "callout":
        return prose(block.text);
      case "list":
        return block.items.map((item, i) => `${block.ordered ? `${i + 1}.` : "-"} ${prose(item)}`).join("\n");
      case "button": {
        const href = fillHref(block.href, values);
        return `${fillText(block.label, values)}${href ? `: ${href}` : ""}`;
      }
      case "image": {
        const href = block.href ? fillHref(block.href, values) : null;
        return [fillText(block.alt, values), href].filter(Boolean).join(": ");
      }
      case "divider":
        return "---";
    }
  });
  const footer = (brand.footer ?? []).filter(Boolean);
  if (footer.length) blocks.push(footer.join("\n"));
  return `${blocks.filter(Boolean).join("\n\n")}\n`;
}
