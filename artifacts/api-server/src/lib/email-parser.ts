/**
 * email-parser.ts
 *
 * Parses inbound emails to extract:
 *   - Whether the email is a forward, and if so the original sender
 *   - Customer / contact name and email from the signature block
 *   - Serial numbers from the email body
 *   - The "originating" subject (stripped of FW:/Fwd: prefixes)
 *   - A concise extractive summary of the body (for case description)
 */

import { extractMachineSerials } from "./email-serials.js";
import { selectContactMessage } from "./email-contact-identity.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ParsedEmail {
  /** Best candidate for the customer's display name (from signature or From header). */
  senderName: string | null;
  /** Best candidate for the customer's email address. */
  senderEmail: string | null;
  /** Phone number found in the sender's signature block, if any. */
  phone: string | null;
  /** First serial candidate found in the subject or body, if any. */
  serialNumber: string | null;
  /** True when the email contains forwarded-message markers. */
  isForward: boolean;
  /**
   * Subject of the originating email.
   * For forwards, FW:/Fwd: prefixes are stripped.
   * Cockpit case-tag prefixes (RE: [CASE-XXXX]) are also stripped.
   */
  originatingSubject: string;
  /** Extractive summary of the cleaned email body (≤ 600 chars). */
  summary: string;
  /** Full cleaned plain-text body with HTML stripped and forward/sig blocks removed. */
  cleanBody: string;
  /**
   * Full plain-text body with only HTML stripped — forward headers (From:/Sent:/To:)
   * and signatures are intentionally preserved so that email-address extraction can
   * scan the entire quoted chain for a customer address.
   */
  fullPlainBody: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Regex patterns that indicate the start of a forwarded message block. */
const FORWARD_MARKERS = [
  /^-{3,}\s*original\s+message\s*-{3,}/im,
  /^-{3,}\s*forwarded\s+message\s*-{3,}/im,
  /^begin forwarded message[:\s]/im,
  /^>{0,2}\s*on .+ wrote:/im,
];

/** Regex patterns for signature separators. */
const SIGNATURE_SEPARATORS = [
  /^--\s*$/m,                                      // bare "--" line (email standard)
  /^\s*(?:best regards?|best|thanks?|sincerely|regards?|cheers?|kind regards?|br)[,.]?\s*$/im,
  /^\s*(?:thank you|many thanks)[,.]?\s*$/im,
];

/** Words that indicate a line is a valediction / sign-off, not a person's name. */
const VALEDICTION_RE = /^(?:best regards?|best|thanks?|sincerely|regards?|cheers?|kind regards?|br|thank you|many thanks|yours?|warm regards?|with regards?)[,.]?\s*$/i;

/** Prefixes to strip from subjects. */
const SUBJECT_STRIP_RE = /^(?:(?:RE|FW|FWD|AW|WG|TR|VS)\s*:\s*|\[CASE-\d+\]\s*)*/i;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Strip HTML tags and decode common entities. */
function stripHtml(html: string): string {
  return html
    // Plain-text From headers use literal angle brackets too.
    .replace(/<([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})>/gi, "&lt;$1&gt;")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<p[^>]*>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/(?:div|tr|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
}

/** Find the character index of the first forward marker in text, or -1. */
function findForwardStart(text: string): number {
  let earliest = -1;
  for (const re of FORWARD_MARKERS) {
    const m = re.exec(text);
    if (m && (earliest === -1 || m.index < earliest)) {
      earliest = m.index;
    }
  }
  return earliest;
}

/** Find the character index of the first signature separator, or -1. */
function findSignatureStart(text: string): number {
  let earliest = -1;
  for (const re of SIGNATURE_SEPARATORS) {
    const m = re.exec(text);
    if (m && (earliest === -1 || m.index < earliest)) {
      earliest = m.index;
    }
  }
  return earliest;
}

/**
 * Extract the first line of the signature block that looks like a person's name.
 * The sigBlock starts with the separator line itself — skip it and scan what follows.
 * Returns null if nothing plausible is found.
 */
function extractNameFromSignature(sigBlock: string): string | null {
  const lines = sigBlock.split("\n").map(l => l.trim()).filter(Boolean);

  // The first line is the separator ("Best regards," / "--" / etc.) — always skip it.
  // Then scan subsequent lines for a plausible name.
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;

    // Skip another valediction in case there are two ("Best regards, \n Thanks,")
    if (VALEDICTION_RE.test(line)) continue;
    // Skip bare separator lines, email addresses, phone numbers, URLs, decorative
    if (line.match(/^[^@\s]+@[^@\s]+\.[^@\s]+$/)) continue; // email-only
    if (line.match(/^[+\d\s().\-]{6,}$/)) continue;          // phone-only
    if (line.match(/^https?:\/\//i)) continue;                // URL
    if (line.match(/^(?:--|\*|={3,}|-{3,})/)) continue;      // decorative
    if (line.length > 60) continue;                           // too long for a name
    if (line.length < 2) continue;                            // too short

    // Heuristic: looks like "Firstname Lastname" — has a space, or starts title-case
    if (/\s/.test(line) || /^[A-Z][a-z]/.test(line)) {
      return line;
    }
  }
  return null;
}

/** Extract a plausible phone number from the sender's signature block. */
function extractPhoneFromSignature(sigBlock: string): string | null {
  for (const line of sigBlock.split("\n")) {
    const phoneLabel = /\b(?:phone|tel(?:ephone)?|mobile|cell|fax)\b/i.test(line);
    if (!phoneLabel && /\b(?:serial|order|ticket|invoice|account|part|model|date|postal|zip)\b/i.test(line)) continue;
    const candidates = line.match(/\+?\d[\d\s().-]{5,}\d/g) ?? [];
    for (const candidate of candidates) {
      const value = candidate.trim();
      if (!phoneLabel && (/^\d{4}-\d{2}-\d{2}$/.test(value) || /^\d{5}-\d{4}$/.test(value))) continue;
      const digitCount = value.replace(/\D/g, "").length;
      if (digitCount >= 7 && digitCount <= 15) return value;
    }
  }
  return null;
}

/**
 * Without a separator, a nearby email address is not enough to authorize
 * scanning the message for a phone. Start at a standalone author name/email
 * and accept only contiguous identity/phone lines after it.
 */
function trailingSignature(body: string, name: string | null, email: string | null): string {
  if (!email) return "";
  const lines = body.split("\n").slice(-8).map(line => line.trim());
  const isIdentity = (line: string) => line.toLowerCase() === email.toLowerCase()
    || Boolean(name && line.toLowerCase() === name.trim().toLowerCase());
  const anchor = lines.findIndex(line => isIdentity(line));
  if (anchor < 0) return "";
  const signature: string[] = [];
  for (const line of lines.slice(anchor)) {
    if (!line || isIdentity(line)
      || /^(?:(?:phone|tel(?:ephone)?|mobile|cell|fax)\s*:?\s*)?\+?\d[\d\s().-]{5,}\d$/i.test(line)) {
      signature.push(line);
    } else {
      // Narrative or another person's name ends the defensible signature.
      break;
    }
  }
  return signature.join("\n");
}

/**
 * Try to extract a serial number from free-form text.
 * Returns the first match, or null.
 */
function extractSerial(text: string): string | null {
  return extractMachineSerials(text)[0] ?? null;
}

/** Build a ≤ 600-char extractive summary from clean body text. */
function extractiveSummary(cleanText: string): string {
  // Split on sentence boundaries or double newlines
  const parts = cleanText
    .split(/(?<=[.!?])\s+|\n{2,}/)
    .map(s => s.trim())
    .filter(s => s.length > 25 && !s.match(/^https?:\/\//)); // skip URLs and short fragments

  const chosen: string[] = [];
  let total = 0;

  for (const part of parts) {
    if (chosen.length >= 5) break;
    if (total + part.length > 600) {
      // Include a truncated version if we have nothing yet
      if (chosen.length === 0) chosen.push(part.slice(0, 600) + "…");
      break;
    }
    chosen.push(part);
    total += part.length + 1;
  }

  return chosen.join(" ").trim() || cleanText.slice(0, 600);
}

// ---------------------------------------------------------------------------
// Main parse function
// ---------------------------------------------------------------------------

/**
 * Parse an inbound email message (plain text or HTML body).
 *
 * @param subject  Raw email subject line
 * @param body     Raw email body (may contain HTML)
 * @param fromName Display name from the From/Sender header
 * @param fromEmail Email address from the From/Sender header
 */
export function parseEmail(
  subject: string,
  body: string,
  fromName: string,
  fromEmail: string,
): ParsedEmail {
  // Step 1 — strip HTML
  const plainBody = stripHtml(body);
  const contactMessage = selectContactMessage(subject, plainBody.replace(/^[ \t]*>+[ \t]?/gm, ""), fromName, fromEmail);

  // Step 2 — detect forward and split
  const forwardIdx = findForwardStart(plainBody);
  const isForward = forwardIdx !== -1;

  const messageBody = isForward ? plainBody.slice(0, forwardIdx).trim() : plainBody;
  const forwardBlock = isForward ? plainBody.slice(forwardIdx) : "";

  // Step 3 — strip signature from message body
  const sigIdx = findSignatureStart(messageBody);
  const bodyWithoutSig = sigIdx !== -1 ? messageBody.slice(0, sigIdx).trim() : messageBody;
  // Step 4 — use one authored section for all contact fields.
  const senderEmail = contactMessage.email;
  let senderName = contactMessage.name;
  const contactSigIdx = findSignatureStart(contactMessage.body);
  const contactSig = contactSigIdx < 0 ? "" : contactMessage.body.slice(contactSigIdx);
  const phoneSource = contactSig || trailingSignature(contactMessage.body, senderName, senderEmail);
  const signatureName = contactSig ? extractNameFromSignature(contactSig) : null;
  const signatureEmails = phoneSource
    .match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? [];
  const conflictingEmail = signatureEmails.some(email => email.toLowerCase() !== senderEmail);
  const normalizeName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
  const conflictingName = Boolean(senderName && signatureName && normalizeName(senderName) !== normalizeName(signatureName));
  const signatureAgrees = Boolean(senderEmail && !conflictingEmail && !conflictingName
    && (signatureEmails.some(email => email.toLowerCase() === senderEmail)
      || (senderName && signatureName && normalizeName(senderName) === normalizeName(signatureName))));
  if (!senderName && signatureAgrees) senderName = signatureName;
  const phone = signatureAgrees ? extractPhoneFromSignature(phoneSource) : null;

  // Step 5 — extract serial number from the full plain body
  const serialNumber = extractSerial(`${subject}\n${plainBody}`);

  // Step 6 — clean subject
  const originatingSubject = subject.replace(SUBJECT_STRIP_RE, "").trim() || subject;

  // Step 7 — determine body to summarize
  // For forwards: summarize the original message body (in the forward block), not the cover note
  const bodyToSummarize = isForward
    ? (() => {
        // Try to isolate the original email body from the forward block
        // by removing the header lines (From:/Sent:/To:/Subject:) at the top
        const bodyStart = forwardBlock.replace(
          /^.*?(?:from|sent|date|to|subject)\s*:.*\n/gim,
          "",
        ).trim();
        return bodyStart || bodyWithoutSig;
      })()
    : bodyWithoutSig;

  const summary = extractiveSummary(bodyToSummarize);
  const cleanBody = bodyToSummarize;

  return {
    senderName,
    senderEmail,
    phone,
    serialNumber,
    isForward,
    originatingSubject,
    summary,
    cleanBody,
    // Full plain text (HTML stripped only) so the intake layer can scan the
    // entire quoted chain for email addresses — forward/sig header lines are
    // intentionally kept here even though they're removed from cleanBody.
    fullPlainBody: plainBody,
  };
}
