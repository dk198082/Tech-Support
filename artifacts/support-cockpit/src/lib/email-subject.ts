function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Keep replies and forwards associated with their case even when the source
 * email arrived without the standard case reference.
 */
export function ensureCaseSubjectPrefix(subject: string, caseId: string): string {
  const trimmedSubject = subject.trim();
  const trimmedCaseId = caseId.trim();
  const caseNumber = trimmedCaseId.replace(/^case\s*-\s*/i, "").replace(/^case-/i, "").trim();
  if (!trimmedCaseId || !caseNumber) return trimmedSubject;

  const reference = new RegExp(
    `(?:\\[\\s*)?\\bcase\\s*-?\\s*${escapeRegExp(caseNumber)}(?![\\w-])(?:\\s*\\])?`,
    "gi",
  );
  let hasCaseReference = false;
  const cleanedSubject = trimmedSubject.replace(reference, match => {
    if (hasCaseReference) return "";
    hasCaseReference = true;
    return match;
  }).replace(/\s{2,}/g, " ").trim();

  if (hasCaseReference) return cleanedSubject;
  return `Case - ${caseNumber}${trimmedSubject ? ` ${trimmedSubject}` : ""}`;
}