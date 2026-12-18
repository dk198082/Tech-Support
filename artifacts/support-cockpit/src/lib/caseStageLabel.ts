/** Keep persisted lifecycle identifiers separate from their displayed titles. */
export function caseStageLabel(status: string): string {
  return status === "New/Unassigned" ? "New" : status;
}
