/**
 * Produce a short, safe summary for inbox rows. Graph bodies may be HTML or
 * plain text, and forwarded mail often begins with routing metadata rather
 * than the sender's actual message.
 */

const HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  quot: "\"",
  lt: "<",
  gt: ">",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

const PREVIEW_LIMIT = 320;

function isValidCodePoint(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 0x10FFFF;
}

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, key: string) => {
    const normalized = key.toLowerCase();
    if (normalized.startsWith("#x")) {
      const codePoint = Number.parseInt(normalized.slice(2), 16);
      return isValidCodePoint(codePoint) ? String.fromCodePoint(codePoint) : entity;
    }
    if (normalized.startsWith("#")) {
      const codePoint = Number.parseInt(normalized.slice(1), 10);
      return isValidCodePoint(codePoint) ? String.fromCodePoint(codePoint) : entity;
    }
    return HTML_ENTITIES[normalized] ?? entity;
  });
}

function htmlToReadableLines(value: string): string[] {
  const text = decodeHtmlEntities(
    value
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<\s*br\s*\/?\s*>/gi, "\n")
      .replace(/<\/?\s*(?:p|div|li|tr|h[1-6]|blockquote|table|ul|ol|pre)\b[^>]*>/gi, "\n")
      .replace(/<[^>]*>/g, ""),
  );

  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map(line => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);
}

const ROUTING_HEADER_RE = /^(?:make\s+case\s+to|from|to|cc|bcc|sent|date|subject)\s*:/i;
const QUOTED_MESSAGE_RE =
  /^(?:-{2,}\s*(?:original|forwarded)\s+message\s*-*|begin\s+forwarded\s+message|on\s.+\swrote:)$/i;

function removeRoutingMetadata(lines: string[]): string[] {
  const messageLines: string[] = [];

  for (const line of lines) {
    if (QUOTED_MESSAGE_RE.test(line)) {
      // The newest message is before Outlook's quoted-reply block. If the
      // delimiter occurs first, skip it and keep looking for the live body.
      if (messageLines.length > 0) break;
      continue;
    }

    if (ROUTING_HEADER_RE.test(line)) {
      // Headers at the beginning are routing metadata. Once a message has
      // started, a header marks the start of an older forwarded message.
      if (messageLines.length > 0) break;
      continue;
    }

    messageLines.push(line);
  }

  return messageLines;
}

function firstSentences(value: string, maximum = 2): string {
  let sentenceCount = 0;
  let end = value.length;

  for (let index = 0; index < value.length; index += 1) {
    if (!/[.!?]/.test(value[index])) continue;
    const next = value[index + 1];
    if (next && !/\s/.test(next)) continue;
    sentenceCount += 1;
    if (sentenceCount === maximum) {
      end = index + 1;
      break;
    }
  }

  const summary = value.slice(0, end).trim();
  if (summary.length <= PREVIEW_LIMIT) return summary;

  const clipped = summary.slice(0, PREVIEW_LIMIT);
  const lastWord = clipped.lastIndexOf(" ");
  return `${clipped.slice(0, lastWord > 0 ? lastWord : PREVIEW_LIMIT).trimEnd()}…`;
}

/**
 * Return the first one or two meaningful message sentences. This result is
 * persisted with inbox records, not recomputed from browser-rendered HTML.
 */
export function buildEmailPreview(value: string | null | undefined): string {
  if (!value) return "";

  const message = removeRoutingMetadata(htmlToReadableLines(value))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  return firstSentences(message);
}