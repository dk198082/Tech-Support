const LEGACY_SUPPORT_MAILBOX = "cases@tiniusolsen.com";
const DEFAULT_SUPPORT_MAILBOX = "technicalsupport@tiniusolsen.com";

/**
 * Resolve the shared Tech Support mailbox.
 *
 * The previous GRAPH_MAILBOX_USER secret may still contain the retired
 * cases@ address. Treat that value as legacy so existing environments move to
 * the new mailbox without exposing or requiring a secret rotation.
 */
export function getSupportMailboxEmail(): string {
  const configured = process.env["GRAPH_MAILBOX_USER"]?.trim();
  if (configured && configured.toLowerCase() !== LEGACY_SUPPORT_MAILBOX) return configured;
  return DEFAULT_SUPPORT_MAILBOX;
}

export { DEFAULT_SUPPORT_MAILBOX, LEGACY_SUPPORT_MAILBOX };