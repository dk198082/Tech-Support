/**
 * Convert email content into safe, readable text for preview and message views.
 * Email bodies can be Graph HTML, already-plain text, or a plain-text string
 * containing encoded entities. These text helpers are for previews and compose
 * quotes; full message views use the separate, sanitized HTML renderer.
 */
import type { EmailMessage } from "./types";
import { isEmailHtml } from "@workspace/email-content";
export { isEmailHtml } from "@workspace/email-content";

/** The API supplies chronological messages; never quote emails later than the selected one. */
export function emailHistoryThrough(messages: EmailMessage[], messageId: string): EmailMessage[] {
  const index = messages.findIndex(message => message.id === messageId);
  return index < 0 ? [] : messages.slice(0, index + 1);
}

export function emailBodyAlreadyQuoted(currentBody: string, priorBody: string): boolean {
  const normalize = (body: string) => formatEmailContent(body).replace(/(^|\n)\s*>+\s*/g, "$1").replace(/\s+/g, " ").trim();
  const prior = normalize(priorBody);
  return prior.length >= 32 && normalize(currentBody).includes(prior);
}

export function formatEmailContent(value: string | null | undefined): string {
  if (!value) return "";

  const withLineBreaks = value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\/\s*(?:p|div|li|tr|h[1-6]|blockquote)\s*>/gi, "\n");

  // DOMParser decodes named and numeric entities while textContent removes all
  // presentation markup without allowing it to execute or style the UI.
  const decoded = typeof DOMParser !== "undefined"
    ? new DOMParser().parseFromString(
      isEmailHtml(value) ? withLineBreaks : withLineBreaks.replace(/</g, "&lt;").replace(/>/g, "&gt;"),
      "text/html",
    ).body.textContent ?? ""
    : withLineBreaks.replace(/<[^>]*>/g, "");

  return decoded
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function emailPreview(value: string | null | undefined, maxLength = 140): string {
  const singleLine = formatEmailContent(value).replace(/\s*\n+\s*/g, " ").trim();
  if (singleLine.length <= maxLength) return singleLine;
  return `${singleLine.slice(0, maxLength).trimEnd()}…`;
}

/** Format previous messages as plain-text email history for an in-body quote. */
export function formatEmailHistory(messages: EmailMessage[]): string {
  return messages.map(message => {
    const sender = message.fromEmail
      ? `${message.from} <${message.fromEmail}>`
      : message.from;
    const content = formatEmailContent(message.body) || "No message content available.";
    const quotedContent = content.split("\n").map(line => `> ${line}`).join("\n");
    return [
      `On ${message.timestamp}, ${sender} wrote:`,
      `Subject: ${message.subject || "(no subject)"}`,
      quotedContent,
    ].join("\n");
  }).join("\n\n");
}