function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function caseReferencePattern(caseId: string): RegExp {
  const number = caseId.replace(/^case\s*-\s*/i, "");
  return new RegExp(`(?:\\[\\s*)?\\bcase\\s*-?\\s*${escapeRegExp(number)}(?![\\w-])(?:\\s*\\])?`, "gi");
}

/** The already-verified linked case owns the outgoing subject. Never use this
 * normalization for inbound case matching, where conflicting tags must reject.
 */
export function canonicalCaseSubject(subject: string, caseId: string): string {
  const remaining = subject
    .replace(caseReferencePattern(caseId), "")
    .replace(/(?:\[\s*)?\bcase\s*-?\s*\d+(?![\w-])(?:\s*\])?/gi, "")
    .replace(/\s+/g, " ").trim();
  const prefix = remaining.match(/^(?:(?:re|fw|fwd)\s*:\s*)+/i)?.[0] ?? "";
  const title = remaining.slice(prefix.length).trim();
  return `${prefix.trim()}${prefix ? " " : ""}[${caseId}]${title ? ` ${title}` : ""}`;
}

export function hasCaseSubject(subject: string, caseId: string): boolean {
  return caseReferencePattern(caseId).test(subject);
}

export function subjectCaseIds(subject: string): string[] {
  return [...new Set([...subject.matchAll(/\bcase\s*-?\s*(\d+)(?![\w-])/gi)].map(match => `CASE-${match[1]}`))];
}
