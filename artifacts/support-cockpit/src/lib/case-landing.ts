/** Resolve an add-in deep link only against cases available to this session. */
export function getCaseLanding(search: string, cases: readonly { id: string }[]) {
  const requested = new URLSearchParams(search).get("caseId");
  const linkedCase = requested ? cases.find(c => c.id === requested) : undefined;
  return {
    selectedCaseId: linkedCase?.id ?? cases[0]?.id ?? null,
    view: linkedCase ? "cockpit" as const : "home" as const,
  };
}
