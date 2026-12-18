import type { Case } from "./types";

/**
 * CRM owner values can be stored as a display name, an email address, or an
 * email local-part. Compare the stable alphanumeric identity so all of those
 * representations refer to the same agent.
 */
export function normalizePersonIdentity(value: string | null | undefined): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .split("@", 1)[0]
    .replace(/[^a-z0-9]/g, "");
}

function identityAliases(value: string | null | undefined): Set<string> {
  const raw = (value ?? "").trim().toLowerCase().split("@", 1)[0];
  const tokens = raw.split(/[^a-z0-9]+/).filter(Boolean);
  const normalized = normalizePersonIdentity(value);
  const aliases = new Set([normalized]);

  // Support common short directory usernames such as "btait" for
  // "Bobby Tait", while retaining the exact normalized comparison above.
  if (tokens.length >= 2) {
    aliases.add(`${tokens[0][0]}${tokens[tokens.length - 1]}`);
  }
  return aliases;
}

function matchesAgent(value: string | null | undefined, agentName: string): boolean {
  const caseAliases = identityAliases(value);
  return [...identityAliases(agentName)].some(alias => caseAliases.has(alias));
}

/** Returns whether the authenticated agent is the case owner. */
export function isCaseOwnedByAgent(
  caseData: Pick<Case, "owner">,
  agentName: string,
): boolean {
  return matchesAgent(caseData.owner, agentName);
}

/** Returns whether the authenticated agent is the workflow assignee. */
export function isCaseAssignedToAgent(
  caseData: Pick<Case, "assignedTo">,
  agentName: string,
): boolean {
  return matchesAgent(caseData.assignedTo, agentName);
}

/**
 * Backwards-compatible alias for the ownership queue. New UI should use the
 * explicit isCaseOwnedByAgent name so owner and assignment scopes stay clear.
 */
export function isCaseInMyCases(caseData: Pick<Case, "owner">, agentName: string): boolean {
  return isCaseOwnedByAgent(caseData, agentName);
}