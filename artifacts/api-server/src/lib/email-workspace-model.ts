import sanitizeHtml from "sanitize-html";

export type MailMode = "personal" | "support";
export class EmailWorkspaceError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export interface EmailPreferences {
  format: "html" | "text";
  fontFamily: "Aptos" | "Calibri" | "Arial";
  fontSize: number;
  plainFontFamily: "Calibri" | "Arial";
  plainFontSize: number;
  autosave: boolean;
  markReadOnSelectionChange: boolean;
  defaultNewSignatureId: string | null;
  defaultReplySignatureId: string | null;
}
export const DEFAULT_EMAIL_PREFERENCES: EmailPreferences = {
  format: "html", fontFamily: "Aptos", fontSize: 12, plainFontFamily: "Calibri", plainFontSize: 11,
  autosave: true, markReadOnSelectionChange: true, defaultNewSignatureId: null, defaultReplySignatureId: null,
};
export function sanitizeEmailHtml(value: unknown, signature = false): string {
  if (typeof value !== "string" || value.length > 512_000) throw new EmailWorkspaceError(400, "Email HTML is invalid or too large.");
  return sanitizeHtml(value, {
    allowedTags: ["p", "div", "span", "section", "br", "b", "strong", "i", "em", "u", "s", "a", "ul", "ol", "li", "blockquote", "hr", "table", "thead", "tbody", "tr", "td", "th", "img", "pre", "h1", "h2", "h3", "h4"],
    allowedAttributes: {
      "*": ["style", "data-techdesk-signature", "data-techdesk-quote"],
      a: ["href", "title"], img: ["src", "alt", "width", "height"],
      td: ["colspan", "rowspan"], th: ["colspan", "rowspan"],
    },
    allowedSchemes: ["https", "http", "mailto", ...(signature ? [] : ["cid"])],
    allowedSchemesByTag: { img: signature ? ["https"] : ["https", "cid"] },
    allowProtocolRelative: false,
    allowedStyles: { "*": {
      "font-family": [/^[a-zA-Z0-9 ,'"_-]+$/], "font-size": [/^\d{1,2}(\.\d{1,2})?(pt|px|em|rem|%)$/],
      color: [/^#[0-9a-f]{3,8}$/i, /^[a-z]+$/i, /^rgba?\([\d\s.,%]+\)$/],
      "background-color": [/^#[0-9a-f]{3,8}$/i, /^[a-z]+$/i],
      "font-weight": [/^(bold|normal|[1-9]00)$/], "font-style": [/^(italic|normal)$/],
      "text-decoration": [/^(underline|line-through|none)$/], "text-align": [/^(left|right|center|justify)$/],
      "white-space": [/^(pre|pre-wrap|normal)$/], "border-top": [/^[\d.]+px solid #[a-f0-9]{3,8}$/i],
      margin: [/^[\d.]+(px|pt)( [\d.]+(px|pt)){0,3}$/], padding: [/^[\d.]+(px|pt)( [\d.]+(px|pt)){0,3}$/],
    } },
    transformTags: {
      a: (_tag, attrs) => ({ tagName: "a", attribs: { ...attrs, rel: "noopener noreferrer" } }),
      img: (_tag, attrs) => {
        if (attrs.src?.startsWith("/") && !/^\/api\/email-workspace\/signature-images\/[a-f0-9-]{36}\?mode=(support|personal)$/.test(attrs.src)) {
          throw new EmailWorkspaceError(400, "Invalid signature image reference.");
        }
        if (/^(?:file|data|javascript|blob):/i.test(attrs.src ?? "")) throw new EmailWorkspaceError(400, "Use a hosted HTTPS image URL; local or pasted image files are not supported in email signatures.");
        if (/^https:/i.test(attrs.src ?? "")) {
          try {
            const imageUrl = new URL(attrs.src);
            if (imageUrl.username || imageUrl.password) throw new Error("Credentials in image URL");
          } catch { throw new EmailWorkspaceError(400, "Use a valid public HTTPS image URL without credentials."); }
        }
        return { tagName: "img", attribs: attrs };
      },
    },
  });
}
export function emailHtmlText(html: string): string {
  return sanitizeHtml(html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(?:p|div|section|li|tr|blockquote)>/gi, "\n"), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, "\n\n").trim();
}
export function validatePreferences(value: unknown): Partial<EmailPreferences> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new EmailWorkspaceError(400, "Invalid email preferences.");
  const result: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (!(key in DEFAULT_EMAIL_PREFERENCES)) throw new EmailWorkspaceError(400, `Unknown email preference: ${key}`);
    const valid = key === "format" ? ["html", "text"].includes(String(field))
      : key === "fontFamily" ? ["Aptos", "Calibri", "Arial"].includes(String(field))
      : key === "plainFontFamily" ? ["Calibri", "Arial"].includes(String(field))
      : key.endsWith("Size") ? typeof field === "number" && Number.isInteger(field) && field >= 8 && field <= 28
      : key.endsWith("SignatureId") ? field === null || typeof field === "string" && /^[a-f0-9-]{36}$/i.test(field)
      : typeof field === "boolean";
    if (!valid) throw new EmailWorkspaceError(400, `Invalid email preference: ${key}`);
    result[key] = field;
  }
  return result;
}
export interface DraftContent {
  contextKey: string; caseId?: string; sourceMessageId?: string;
  action: "new" | "reply" | "replyAll" | "forward";
  subject: string; to: string[]; cc: string[]; bcc: string[]; html: string; text: string;
  signatureId: string | null; attachmentRefs: unknown[];
}
export function validateDraft(value: unknown): DraftContent {
  const v = value as Record<string, unknown>;
  if (!v || typeof v !== "object" || typeof v.contextKey !== "string" || !v.contextKey.trim() || v.contextKey.length > 2300
    || typeof v.subject !== "string" || v.subject.length > 998 || !["new", "reply", "replyAll", "forward"].includes(String(v.action))) throw new EmailWorkspaceError(400, "Invalid draft.");
  const addresses = (key: string): string[] => {
    const list = v[key] ?? [];
    if (!Array.isArray(list) || list.length > 100 || list.some(x => typeof x !== "string" || !/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(x))) throw new EmailWorkspaceError(400, "Invalid draft recipients.");
    return list.map(x => x.trim());
  };
  for (const key of ["caseId", "sourceMessageId", "signatureId"]) if (v[key] != null && (typeof v[key] !== "string" || (v[key] as string).length > 2048)) throw new EmailWorkspaceError(400, "Invalid draft source.");
  const refs = v.attachmentRefs ?? [];
  if (!Array.isArray(refs) || refs.length > 100 || JSON.stringify(refs).length > 24_000
    || /"(?:contentBytes|content|body|html|token|url|base64)"\s*:/i.test(JSON.stringify(refs))) throw new EmailWorkspaceError(400, "Draft attachments must be file references, not file contents or URLs.");
  const html = sanitizeEmailHtml(v.html ?? "");
  return {
    contextKey: v.contextKey, ...(v.caseId ? { caseId: String(v.caseId) } : {}), ...(v.sourceMessageId ? { sourceMessageId: String(v.sourceMessageId) } : {}),
    action: v.action as DraftContent["action"], subject: v.subject, to: addresses("to"), cc: addresses("cc"), bcc: addresses("bcc"),
    html, text: emailHtmlText(html), signatureId: v.signatureId ? String(v.signatureId) : null, attachmentRefs: refs,
  };
}
