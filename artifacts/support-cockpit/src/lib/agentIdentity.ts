export interface AgentIdentityProfile {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}

function compact(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function titleCase(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

const KNOWN_DIRECTORY_NAMES: Record<string, string> = {
  "michael.millane@tiniusolsen.com": "Michael Millane",
  "michaelmillane@tiniusolsen.com": "Michael Millane",
  "btait@tiniusolsen.com": "Bobby Tait",
  "bbushey@tiniusolsen.com": "Brian Bushey",
  "spathak@tiniusolsen.com": "Sanjay Pathak",
  "technicalsupport@tiniusolsen.com": "Technical Support",
};

/**
 * Entra can omit one of the name claims for migrated users. When that
 * happens, recover the missing side from the user's directory email where
 * the known name is an unambiguous part of the local-part.
 */
export function resolveAgentDisplayName(user: AgentIdentityProfile): string {
  const knownDirectoryName = user.email
    ? KNOWN_DIRECTORY_NAMES[user.email.trim().toLowerCase()]
    : undefined;
  if (knownDirectoryName) return knownDirectoryName;

  const first = user.firstName?.trim() ?? "";
  const last = user.lastName?.trim() ?? "";
  if (first && last) return `${first} ${last}`;

  const localPart = user.email?.trim().split("@", 1)[0] ?? "";
  const local = compact(localPart);
  const knownName = compact(first || last);

  if (knownName && local.length > knownName.length) {
    if (!first && last && local.endsWith(knownName)) {
      const inferredFirst = local.slice(0, -knownName.length);
      if (inferredFirst) return `${titleCase(inferredFirst)} ${last}`;
    }
    if (first && !last && local.endsWith(knownName)) {
      const inferredFirst = local.slice(0, -knownName.length);
      if (inferredFirst) return `${titleCase(inferredFirst)} ${first}`;
    }
    if (first && !last && local.startsWith(knownName)) {
      const inferredLast = local.slice(knownName.length);
      if (inferredLast) return `${first} ${titleCase(inferredLast)}`;
    }
    if (!first && last && local.startsWith(knownName)) {
      const inferredLast = local.slice(knownName.length);
      if (inferredLast) return `${last} ${titleCase(inferredLast)}`;
    }
  }

  if (first || last) return [first, last].filter(Boolean).join(" ");
  if (localPart) return titleCase(localPart);
  return "Agent";
}

export function resolveAgentFirstName(user: AgentIdentityProfile): string {
  return resolveAgentDisplayName(user).split(/\s+/)[0] || "Agent";
}

/**
 * Convert stored CRM employee identifiers to friendly UI text. The database
 * keeps directory emails as the stable identifier; the UI should never expose
 * those implementation values when a known directory name is available.
 */
export function formatPersonDisplayName(value: string | null | undefined): string {
  const raw = value?.trim() ?? "";
  if (!raw) return "";

  const knownName = KNOWN_DIRECTORY_NAMES[raw.toLowerCase()];
  if (knownName) return knownName;

  if (!raw.includes("@")) return raw;
  return titleCase(raw.split("@", 1)[0]);
}

/**
 * The Home greeting must prefer the canonical login email over partial Entra
 * name claims. Some profiles report only a surname in the name fields even
 * though the email identifies the employee correctly.
 */
export function resolveGreetingFirstName(
  agentName: string,
  agentIdentity?: string,
): string {
  const identity = agentIdentity?.trim() ?? "";
  if (identity.includes("@")) {
    return formatPersonDisplayName(identity).split(/\s+/)[0] || "Agent";
  }

  return resolveAgentFirstName({
    firstName: agentName,
    email: identity || undefined,
  });
}