/**
 * Rich composer HTML helpers: allowlist sanitizer for authored/pasted content,
 * managed signature block, safe quote HTML, plain-text conversion and the
 * forgotten-attachment heuristic. Incoming message rendering is NOT handled here.
 */
import type { EmailMessage } from "./types";
import { emailBodyAlreadyQuoted, isEmailHtml } from "./email-content";

export const SIGNATURE_ATTR = "data-techdesk-signature";
export const QUOTE_ATTR = "data-techdesk-quote";

const ALLOWED = new Set([
  "A", "B", "BLOCKQUOTE", "BR", "CODE", "DIV", "EM", "H1", "H2", "H3", "H4", "H5", "H6", "HR", "I", "IMG",
  "LI", "OL", "P", "PRE", "S", "SPAN", "STRONG", "TABLE", "TBODY", "TD", "TH", "THEAD", "TR", "U", "UL",
]);
const BLOCKED = new Set([
  "APPLET", "AUDIO", "BASE", "EMBED", "FORM", "IFRAME", "LINK", "META", "NOSCRIPT", "OBJECT", "SCRIPT",
  "STYLE", "SVG", "TEMPLATE", "VIDEO", "TEXTAREA", "INPUT", "BUTTON", "SELECT",
]);
const BLOCK_TEXT = new Set([
  "ADDRESS", "BLOCKQUOTE", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "HR", "LI", "OL", "P", "PRE", "TABLE", "TR", "UL",
]);
const STYLE_PROPS = new Set([
  "color", "background-color", "font-weight", "font-style", "text-decoration", "font-family", "font-size", "text-align",
]);

export type ImageMode = "none" | "https" | "quote";

export interface SanitizeOptions {
  images?: ImageMode;
  keepMarkers?: boolean;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

export function isSafeLinkUrl(value: string): boolean {
  return /^(?:https?:\/\/|mailto:)[^\s]+$/i.test(value.trim());
}

/** Signature and quote images: explicit HTTPS only (cid allowed for quoted mail). */
export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function filterStyle(style: string): string {
  return style.split(";").map(part => part.trim()).filter(Boolean).filter(part => {
    const index = part.indexOf(":");
    if (index < 0) return false;
    const prop = part.slice(0, index).trim().toLowerCase();
    const value = part.slice(index + 1).toLowerCase();
    return STYLE_PROPS.has(prop) && !/url\(|expression|javascript|[<>\\]/.test(value);
  }).join("; ");
}

function parseBody(html: string): HTMLElement {
  return new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
}

function cleanNode(node: Node, doc: Document, opts: Required<SanitizeOptions>): Node | DocumentFragment | null {
  if (node.nodeType === Node.TEXT_NODE) return doc.createTextNode(node.textContent ?? "");
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (BLOCKED.has(tag)) return null;
  const childrenInto = (target: Node) => {
    el.childNodes.forEach(child => {
      const cleaned = cleanNode(child, doc, opts);
      if (cleaned) target.appendChild(cleaned);
    });
  };
  if (!ALLOWED.has(tag)) {
    const fragment = doc.createDocumentFragment();
    childrenInto(fragment);
    return fragment;
  }
  if (tag === "IMG") {
    const src = el.getAttribute("src")?.trim() ?? "";
    const uploaded = /^\/api\/email-workspace\/signature-images\/[a-f0-9-]{36}\?mode=(support|personal)$/.test(src);
    const ok = opts.images === "https" ? isHttpsUrl(src) || uploaded
      : opts.images === "quote" ? isHttpsUrl(src) || uploaded || /^cid:[^\s]+$/i.test(src)
        : false;
    if (!ok) return null;
    const img = doc.createElement("img");
    img.setAttribute("src", src);
    img.setAttribute("alt", el.getAttribute("alt") ?? "");
    for (const dim of ["width", "height"]) {
      const value = el.getAttribute(dim);
      if (value && /^\d{1,4}$/.test(value)) img.setAttribute(dim, value);
    }
    return img;
  }
  const out = doc.createElement(tag.toLowerCase());
  if (tag === "A") {
    const href = el.getAttribute("href")?.trim() ?? "";
    if (isSafeLinkUrl(href)) {
      out.setAttribute("href", href);
      out.setAttribute("target", "_blank");
      out.setAttribute("rel", "noopener noreferrer");
    }
  }
  if ((tag === "TD" || tag === "TH")) {
    for (const attr of ["colspan", "rowspan"]) {
      const value = el.getAttribute(attr);
      if (value && /^\d{1,2}$/.test(value)) out.setAttribute(attr, value);
    }
  }
  const style = el.getAttribute("style");
  if (style) {
    const filtered = filterStyle(style);
    if (filtered) out.setAttribute("style", filtered);
  }
  if (opts.keepMarkers && tag === "DIV") {
    for (const attr of [SIGNATURE_ATTR, QUOTE_ATTR]) {
      if (el.hasAttribute(attr)) out.setAttribute(attr, el.getAttribute(attr) ?? "1");
    }
  }
  childrenInto(out);
  return out;
}

export function sanitizeComposeHtml(html: string, options: SanitizeOptions = {}): string {
  if (!html) return "";
  if (typeof DOMParser === "undefined") return escapeHtml(html);
  const opts: Required<SanitizeOptions> = { images: options.images ?? "none", keepMarkers: options.keepMarkers ?? false };
  const doc = document.implementation.createHTMLDocument("");
  const source = parseBody(html);
  const container = doc.createElement("div");
  source.childNodes.forEach(child => {
    const cleaned = cleanNode(child, doc, opts);
    if (cleaned) container.appendChild(cleaned);
  });
  return container.innerHTML;
}

/** Plain text to HTML; every character (including legitimate ">") is preserved. */
export function plainToHtml(text: string): string {
  return text.replace(/\r\n?/g, "\n").split("\n")
    .map(line => `<div>${line ? escapeHtml(line) : "<br>"}</div>`).join("");
}

function walkText(node: Node, out: string[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push((node.textContent ?? "").replace(/[\t\r\n ]+/g, " ").replace(/\u00a0/g, " "));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (BLOCKED.has(tag)) return;
  if (tag === "BR") { out.push("\n"); return; }
  const block = BLOCK_TEXT.has(tag);
  if (block && out.length && !out.join("").endsWith("\n")) out.push("\n");
  if (tag === "LI") out.push("- ");
  el.childNodes.forEach(child => walkText(child, out));
  if (tag === "TD" || tag === "TH") out.push("\t");
  if (block && !out.join("").endsWith("\n")) out.push("\n");
}

export function htmlToText(html: string): string {
  if (!html) return "";
  if (typeof DOMParser === "undefined") return html.replace(/<[^>]*>/g, "");
  const out: string[] = [];
  parseBody(html).childNodes.forEach(child => walkText(child, out));
  return out.join("")
    .replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n").trim();
}

/** The new text the agent wrote: no managed signature, no quoted history. */
export function authoredText(html: string): string {
  if (!html || typeof DOMParser === "undefined") return htmlToText(html);
  const body = parseBody(html);
  body.querySelectorAll(`[${QUOTE_ATTR}], [${SIGNATURE_ATTR}]`).forEach(el => el.remove());
  return htmlToText(body.innerHTML);
}

/** Replace only the managed signature block; null removes it. Authored text is untouched. */
export function applySignature(html: string, signatureHtml: string | null, signatureId?: string): string {
  const body = parseBody(html || "");
  body.querySelectorAll(`[${SIGNATURE_ATTR}]`).forEach(el => el.remove());
  if (signatureHtml && signatureHtml.trim()) {
    const block = body.ownerDocument.createElement("div");
    block.setAttribute(SIGNATURE_ATTR, signatureId ?? "managed");
    block.innerHTML = sanitizeComposeHtml(signatureHtml, { images: "https" });
    const quote = body.querySelector(`[${QUOTE_ATTR}]`);
    if (quote) body.insertBefore(block, quote);
    else body.appendChild(block);
  }
  return body.innerHTML;
}

function quoteBlock(header: Array<[string, string]>, contentHtml: string): string {
  const lines = header.filter(([, value]) => value).map(([label, value]) => `<b>${label}:</b> ${escapeHtml(value)}`).join("<br>");
  return `<hr style="border:0;border-top:1px solid #b5b5b5"><div>${lines}</div><div><br></div><div>${contentHtml}</div>`;
}

function recipientList(list?: Array<{ address: string; name?: string }>): string {
  return (list ?? []).map(r => (r.name && r.name !== r.address ? `${r.name} <${r.address}>` : r.address)).join("; ");
}

export function messageBodyToQuoteHtml(body: string): string {
  const trimmed = (body ?? "").trim();
  if (!trimmed) return "<div>No message content available.</div>";
  return isEmailHtml(trimmed) ? sanitizeComposeHtml(trimmed, { images: "quote" }) : plainToHtml(trimmed);
}

/** Quote a single message with an Outlook-style From/Sent/To/Subject header. */
export function buildQuoteHtml(entry: {
  from: string; fromEmail?: string; sent: string;
  to?: Array<{ address: string; name?: string }>; cc?: Array<{ address: string; name?: string }>;
  subject: string; body: string;
}): string {
  const from = entry.fromEmail && entry.fromEmail !== entry.from ? `${entry.from} <${entry.fromEmail}>` : entry.from;
  return quoteBlock([
    ["From", from], ["Sent", entry.sent], ["To", recipientList(entry.to)],
    ["Cc", recipientList(entry.cc)], ["Subject", entry.subject || "(no subject)"],
  ], messageBodyToQuoteHtml(entry.body));
}

/** Quote a case thread newest-first, skipping messages whose text is already nested in a later one. */
export function buildThreadQuoteHtml(thread: EmailMessage[]): string {
  if (thread.length === 0) return "";
  const kept: EmailMessage[] = [];
  const newestFirst = [...thread].reverse();
  for (const message of newestFirst) {
    const newer = kept[kept.length - 1];
    if (newer && emailBodyAlreadyQuoted(newer.body, message.body)) continue;
    kept.push(message);
  }
  const blocks = kept.map(message => buildQuoteBlockInner(message)).join("");
  return `<div ${QUOTE_ATTR}="1">${blocks}</div>`;
}

function buildQuoteBlockInner(message: EmailMessage): string {
  return buildQuoteHtml({
    from: message.from, fromEmail: message.fromEmail, sent: message.timestamp,
    to: message.toRecipients, cc: message.ccRecipients, subject: message.subject, body: message.body,
  });
}

export function wrapQuoteHtml(innerBlockHtml: string): string {
  return innerBlockHtml ? `<div ${QUOTE_ATTR}="1">${innerBlockHtml}</div>` : "";
}

export function initialEditorHtml(quoteHtml: string): string {
  return `<div><br></div>${quoteHtml}`;
}

export function mentionsAttachment(text: string): boolean {
  return /\b(attach(?:ed|ment|ments|ing)?|enclosed|enclosing)\b/i.test(text);
}

export const FONT_STACKS: Record<string, string> = {
  Aptos: "Aptos, 'Aptos Display', Calibri, Carlito, 'Segoe UI', Arial, sans-serif",
  Calibri: "Calibri, Carlito, 'Segoe UI', Arial, sans-serif",
  Arial: "Arial, 'Liberation Sans', Helvetica, sans-serif",
};

export function fontStyle(family: string, sizePt: number): string {
  return `font-family:${FONT_STACKS[family] ?? FONT_STACKS.Calibri};font-size:${sizePt}pt`;
}

/** Wrap authored HTML with the configured font for recipients; applies only to new content. */
export function wrapForSend(html: string, family: string, sizePt: number): string {
  return `<div style="${fontStyle(family, sizePt)}">${html}</div>`;
}
