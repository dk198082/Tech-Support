/**
 * Shared browser email rendering policy. Keep presentation in the consuming UI;
 * remote images and active content must never be admitted here.
 */
const ALLOWED_ELEMENTS = new Set([
  "A", "B", "BLOCKQUOTE", "BR", "CODE", "DD", "DIV", "DL", "DT", "EM",
  "H1", "H2", "H3", "H4", "H5", "H6", "HR", "I", "LI", "OL", "P", "PRE",
  "S", "SPAN", "STRONG", "TABLE", "TBODY", "TD", "TH", "THEAD", "TR",
  "U", "UL",
]);
const BLOCKED_ELEMENTS = new Set([
  "APPLET", "AUDIO", "BASE", "EMBED", "FORM", "IFRAME", "LINK", "META",
  "OBJECT", "SCRIPT", "STYLE", "SVG", "VIDEO",
]);

/**
 * Deterministic budgets, not a timeout: parsing itself is synchronous. Check the
 * source before DOMParser, then the actual tree before any recursive DOM work.
 * These comfortably admit the 100-reply Outlook fixture without clipping history.
 */
export const EMAIL_CONTENT_LIMITS = Object.freeze({
  sourceCharacters: 1_000_000,
  sourceTokens: 12_000,
  nodes: 20_000,
  depth: 128,
  outputCharacters: 2_000_000,
});
export const OVERSIZED_EMAIL_HTML = '<p role="status">This email is too large or too deeply nested to display safely. Open the original message in Outlook to read the full conversation. Remote content remains blocked here.</p>';
const VOID_ELEMENTS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

function sourceWithinBudget(value: string): boolean {
  if (value.length > EMAIL_CONTENT_LIMITS.sourceCharacters) return false;
  // Also bound plain-text line/link expansion and markup/comment-heavy input.
  let tokens = 0;
  for (const _ of value.matchAll(/<|\n|https?:\/\/|mailto:/gi)) {
    if (++tokens > EMAIL_CONTENT_LIMITS.sourceTokens) return false;
  }
  if (!isEmailHtml(value)) return true;
  // Conservative lexical depth check. This is not an HTML sanitizer/parser:
  // malformed/implicitly closed markup is checked again against the parsed tree.
  // Scan linearly, including quoted attributes, before invoking the browser parser.
  const stack: string[] = [];
  const tagStart = /<\/?([a-z][a-z\d:-]*)\b/iy;
  for (let position = 0; position < value.length; position++) {
    if (value[position] !== "<") continue;
    if (value.startsWith("<!--", position)) {
      const end = value.indexOf("-->", position + 4);
      position = end < 0 ? value.length : end + 2;
      continue;
    }
    tagStart.lastIndex = position;
    const match = tagStart.exec(value);
    if (!match) continue;
    const closing = value[position + 1] === "/";
    let quote = "";
    let end = tagStart.lastIndex;
    for (; end < value.length; end++) {
      const character = value[end];
      if (quote) {
        if (character === quote) quote = "";
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === ">") {
        break;
      }
    }
    position = end;
    const tag = match[1].toLowerCase();
    if (VOID_ELEMENTS.has(tag)) continue;
    if (closing) {
      const index = stack.lastIndexOf(tag);
      if (index !== -1) stack.length = index;
    } else {
      stack.push(tag);
      if (stack.length > EMAIL_CONTENT_LIMITS.depth) return false;
    }
  }
  return true;
}

function treeWithinBudget(body: HTMLElement): boolean {
  const walker = body.ownerDocument.createTreeWalker(body, 0xFFFFFFFF);
  let count = 0;
  let depth = 1;
  if (!walker.firstChild()) return true;
  do {
    if (++count > EMAIL_CONTENT_LIMITS.nodes || depth > EMAIL_CONTENT_LIMITS.depth) return false;
    if (walker.firstChild()) {
      depth++;
      continue;
    }
    while (!walker.nextSibling()) {
      if (!walker.parentNode() || walker.currentNode === body) return true;
      depth--;
    }
  } while (true);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function linkifyPlainText(value: string): string {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  return escapeHtml(value)
    .replace(/(https?:\/\/[^\s<]+|mailto:[^\s<]+)/gi, match => {
      const trailing = match.match(/[),.!?;:]+$/)?.[0] ?? "";
      const url = trailing ? match.slice(0, -trailing.length) : match;
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${trailing}`;
    })
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line, index) => {
      const text = lines[index]?.trim().replace(/^(?:>\s*)+/, "") ?? "";
      const quoteStart = /^On .{1,300}wrote:\s*$/i.test(text)
        || /^-{2,}\s*(?:Original Message|Forwarded message|Previous conversation)\s*-{2,}$/i.test(text)
        || (/^From\s*:/i.test(text) && lines.slice(index + 1, index + 7).some(next => /^\s*(?:>\s*)*(?:Sent|Date|To|Subject)\s*:/i.test(next)));
      return quoteStart ? `<div class="email-quote-header">${line}</div>` : line;
    })
    .join("<br />");
}

/** Recognize native mail headers before source IDs/classes are stripped; retain only our fixed display classes. */
function isQuoteHeader(element: Element): boolean {
  if (/^(?:x_)*divRplyFwdMsg$/i.test(element.id)
    || element.classList.contains("gmail_attr")
    || element.classList.contains("moz-cite-prefix")) return true;
  if (!["P", "DIV"].includes(element.tagName) || element.querySelector("p, div, blockquote, table")) return false;
  const text = element.textContent?.trim() ?? "";
  if (/^On .{1,300}wrote:\s*$/i.test(text)) return true;
  if (!/^From\s*:/i.test(text) || text.length > 1500) return false;
  if (/(?:Sent|Date|To)\s*:/i.test(text) && /Subject\s*:/i.test(text)) return true;
  let sibling = element.nextElementSibling;
  for (let i = 0; sibling && i < 5; i++, sibling = sibling.nextElementSibling) {
    const line = sibling.textContent?.trim() ?? "";
    if (/^Subject\s*:/i.test(line)) return true;
    if (line && !/^(?:Sent|Date|To|Cc)\s*:/i.test(line)) break;
  }
  return false;
}

function isSafeHref(value: string): boolean {
  return /^(https?:|mailto:)/i.test(value.trim());
}

function safePresentationStyles(element: Element): string {
  const style = (element as HTMLElement).style;
  if (!style) return "";
  const rules: Record<string, RegExp> = {
    "font-family": /^[a-z\d\s,'"_-]{1,120}$/i,
    "font-weight": /^(normal|bold|bolder|lighter|[1-9]00)$/,
    "font-style": /^(normal|italic|oblique)$/,
    "text-align": /^(left|right|center|justify|start|end)$/,
    "text-decoration": /^(none|underline|line-through|overline)( (underline|line-through|overline))*$/,
    "white-space": /^(normal|pre|pre-wrap|pre-line)$/,
    color: /^(#[a-f\d]{3,8}|(?:rgb|hsl)a?\([\d.,%\s]+\)|black|white|red|green|blue|navy|gray|grey|purple|orange|teal|maroon|silver)$/i,
    "background-color": /^(#[a-f\d]{3,8}|(?:rgb|hsl)a?\([\d.,%\s]+\)|transparent|black|white|red|green|blue|navy|gray|grey|purple|orange|teal|maroon|silver)$/i,
  };
  const result: string[] = [];
  for (const [property, rule] of Object.entries(rules)) {
    const value = style.getPropertyValue(property).trim();
    if (rule.test(value)) result.push(`${property}:${value}`);
  }
  const size = style.getPropertyValue("font-size").match(/^([\d.]+)(px|pt|em|rem|%)$/);
  if (size) {
    const ranges: Record<string, [number, number]> = { px: [10, 36], pt: [8, 27], em: [0.75, 2.5], rem: [0.75, 2.5], "%": [75, 250] };
    const range = ranges[size[2]];
    if (range && Number(size[1]) >= range[0] && Number(size[1]) <= range[1]) result.push(`font-size:${size[0]}`);
  }
  const lineHeight = style.getPropertyValue("line-height").trim();
  if (/^(1(?:\.\d+)?|2(?:\.[0-5])?)$/.test(lineHeight)) result.push(`line-height:${lineHeight}`);
  for (const property of ["margin", "margin-top", "margin-bottom", "margin-left", "margin-right", "padding", "padding-top", "padding-bottom", "padding-left", "padding-right"]) {
    const value = style.getPropertyValue(property).trim();
    const parts = value.split(/\s+/);
    if (parts.length <= 4 && parts.every(part => part === "0" || (/^\d+(?:\.\d+)?(px|pt)$/.test(part) && parseFloat(part) <= 32))) {
      result.push(`${property}:${value}`);
    }
  }
  return result.join(";");
}

/**
 * Sanitize untrusted Graph HTML while preserving email formatting and links.
 * Images and active/embedded content are intentionally removed.
 * Without a DOM parser, return escaped, linkified text rather than raw markup.
 */
export function sanitizeEmailHtml(value: string | null | undefined): string {
  if (!value) return "";
  if (!sourceWithinBudget(value)) return OVERSIZED_EMAIL_HTML;
  if (!isEmailHtml(value) || typeof DOMParser === "undefined") {
    const result = linkifyPlainText(value);
    return result.length <= EMAIL_CONTENT_LIMITS.outputCharacters ? result : OVERSIZED_EMAIL_HTML;
  }

  const document = new DOMParser().parseFromString(value, "text/html");
  if (!treeWithinBudget(document.body)) return OVERSIZED_EMAIL_HTML;
  function cleanWithCapturedHrefs(parent: Element): void {
    for (const child of Array.from(parent.children)) {
      const tag = child.tagName.toUpperCase();
      if (BLOCKED_ELEMENTS.has(tag)) {
        child.remove();
        continue;
      }
      if (!ALLOWED_ELEMENTS.has(tag)) {
        cleanWithCapturedHrefs(child);
        const fragment = document.createDocumentFragment();
        while (child.firstChild) fragment.appendChild(child.firstChild);
        child.replaceWith(fragment);
        continue;
      }
      const href = tag === "A" ? child.getAttribute("href") : null;
      const quoteHeader = isQuoteHeader(child);
      const quotedMessage = tag === "BLOCKQUOTE" || child.classList.contains("gmail_quote");
      const presentation = safePresentationStyles(child);
      const colspan = child.getAttribute("colspan");
      const rowspan = child.getAttribute("rowspan");
      for (const attribute of Array.from(child.attributes)) child.removeAttribute(attribute.name);
      if (presentation) child.setAttribute("style", presentation);
      if (quoteHeader || quotedMessage) child.setAttribute("class", [
        quoteHeader ? "email-quote-header" : "",
        quotedMessage ? "email-quoted-message" : "",
      ].filter(Boolean).join(" "));
      if (tag === "TD" || tag === "TH") {
        for (const [attribute, value] of [["colspan", colspan], ["rowspan", rowspan]]) {
          if (value && /^\d{1,2}$/.test(value) && Number(value) > 0) child.setAttribute(attribute!, value);
        }
      }
      if (tag === "A") {
        if (!href || !isSafeHref(href)) {
          // Unwrapping must not let descendants bypass the sanitizer.
          cleanWithCapturedHrefs(child);
          const fragment = document.createDocumentFragment();
          while (child.firstChild) fragment.appendChild(child.firstChild);
          child.replaceWith(fragment);
          continue;
        }
        child.setAttribute("href", href);
        child.setAttribute("target", "_blank");
        child.setAttribute("rel", "noopener noreferrer");
      }
      cleanWithCapturedHrefs(child);
    }
  }
  cleanWithCapturedHrefs(document.body);
  const result = document.body.innerHTML;
  return result.length <= EMAIL_CONTENT_LIMITS.outputCharacters ? result : OVERSIZED_EMAIL_HTML;
}

/** Plain-text address headers such as <name@example.com> are not HTML tags. */
export function isEmailHtml(body: string): boolean {
  return /<(?:html|body|head|div|p|span|br|table|thead|tbody|tr|td|th|ul|ol|li|pre|blockquote|h[1-6]|font|a|b|i|u|strong|em|hr|img|script|style|svg|iframe)(?=[\s/>])/i.test(body);
}
