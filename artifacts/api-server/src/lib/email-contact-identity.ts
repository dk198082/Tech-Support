/** Contact clues must come from one authored message, never from the whole chain. */
export const isInternalEmail = (email: string | null | undefined): boolean =>
  /@tiniusolsen\.(?:com|co\.uk)$/i.test(email ?? "");

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const QUOTE_START = /^\s*(?:-{3,}\s*(?:original|forwarded)\s+message|begin forwarded message|on .+wrote:|from\s*:)/im;

function headerIdentity(value: string): { name: string | null; email: string | null } {
  const email = value.match(EMAIL)?.[0]?.toLowerCase() ?? null;
  const name = value.split(/<|\[mailto:|[a-z0-9._%+-]+@/i)[0]!
    .replace(/^["'\s]+|["'\s]+$/g, "").trim();
  return { name: name && name !== "Unknown" ? name : null, email };
}

export function selectContactMessage(
  subject: string, plainBody: string, fromName: string, fromEmail: string,
): { name: string | null; email: string | null; body: string } {
  // Replies from an external author use that author, not an earlier correspondent.
  // Only the outermost prefix describes the current message. "Re: FW:" is a
  // reply to a forward, not a new forward of the earlier correspondent.
  const forwarded = /^\s*(?:fw|fwd|wg|tr|vs)\s*:/i.test(subject);
  const direct = {
    name: fromName && fromName !== "Unknown" && !fromName.includes("@") ? fromName : null,
    email: fromEmail.match(EMAIL)?.[0]?.toLowerCase() ?? null,
    body: plainBody.split(QUOTE_START)[0] ?? "",
  };
  if (!forwarded && !isInternalEmail(fromEmail)) return direct;

  const headers = [...plainBody.matchAll(/^\s*from\s*:\s*(.+)$/gim)];
  for (let i = 0; i < headers.length; i++) {
    const header = headers[i]!;
    const identity = headerIdentity(header[1]!);
    if (!identity.email || isInternalEmail(identity.email)) continue;
    // Stop at the next quoted message before looking for this person's signature.
    const section = plainBody.slice(header.index! + header[0].length, headers[i + 1]?.index);
    const body = section.replace(/^\s*(?:sent|date|to|cc|subject)\s*:.*$/gim, "")
      .split(QUOTE_START)[0]!.trim();
    return { ...identity, body };
  }
  // Bare addresses (recipients, disclaimers, "contact X") do not identify an author.
  return { name: null, email: null, body: "" };
}
