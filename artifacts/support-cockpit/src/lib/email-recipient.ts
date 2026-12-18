export type EmailRecipientKind = "external" | "internal";

const INTERNAL_EMAIL_DOMAIN = "tiniusolsen.com";

export function isInternalEmailAddress(address: string): boolean {
  return address.trim().toLowerCase().endsWith(`@${INTERNAL_EMAIL_DOMAIN}`);
}

export function resolveEmailRecipientKind(
  address: string,
  fallback: EmailRecipientKind = "external",
): EmailRecipientKind {
  return isInternalEmailAddress(address) ? "internal" : fallback;
}

export function sentEmailLogDescription(
  recipient: { address: string; kind: EmailRecipientKind },
  subject: string,
  priorSentCount: number,
): string {
  if (isInternalEmailAddress(recipient.address) || recipient.kind === "internal") {
    return `Internal email sent to ${recipient.address.trim().toLowerCase()}.`;
  }
  return priorSentCount === 0
    ? "First response sent to customer via email."
    : `Customer follow-up sent via email. Subject: "${subject}"`;
}