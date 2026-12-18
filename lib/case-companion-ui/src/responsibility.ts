/**
 * Host-neutral responsibility rules shared by Outlook and (later) Teams.
 * Mirrors support-cockpit/src/lib/caseResponsibilityPeople.ts — keep in sync
 * until main packages a single source.
 */
export interface ResponsibilityPerson {
  name: string;
  email: string;
  value: string;
}

export const CASE_RESPONSIBILITY_PEOPLE: ResponsibilityPerson[] = [
  { name: 'Bushey, Brian', email: 'BBushey@tiniusolsen.com' },
  { name: 'Camp, Shannon', email: 'SCamp@tiniusolsen.com' },
  { name: 'Costa, James', email: 'JCosta@tiniusolsen.com' },
  { name: 'Gabriel, Monroy', email: 'MGabriel@tiniusolsen.com' },
  { name: 'Jansen, Brian', email: 'BJansen@tiniusolsen.com' },
  { name: 'Kiser, Mike', email: 'mkiser@tiniusolsen.com' },
  { name: 'Mullen, Brian', email: 'bmullen@tiniusolsen.com' },
  { name: 'Neale Apsey', email: 'Neale.Apsey@TiniusOlsen.co.uk' },
  { name: 'Paul Codd', email: 'Paul.Codd@tiniusolsen.co.uk' },
].map((p) => ({ ...p, value: p.email.toLowerCase() }));

export const UNASSIGNED = 'Unassigned';
/** Canonical value persisted when Customer is chosen; inbound customer-reply hand-back keys on it. */
export const CUSTOMER_MARKER = 'Waiting on Customer';
/** Markers the backend recognises as customer responsibility (legacy + canonical). */
export const CUSTOMER_MARKERS = ['Customer', CUSTOMER_MARKER] as const;
export const CUSTOMER_DEFAULT_HOURS = 48;

/**
 * person: one of the allowed agents. customer: a customer marker.
 * unassigned: empty/Unassigned. legacy: anything else stored historically
 * (unknown email, contact name, other markers) — shown and retained, never newly chosen.
 */
export type ResponsibilityKind = 'person' | 'customer' | 'unassigned' | 'legacy';

export function isCustomerMarker(v: string | undefined | null): boolean {
  return (CUSTOMER_MARKERS as readonly string[]).includes((v ?? '').trim());
}

export function classifyAssignee(
  assignedTo: string | undefined,
  people: ResponsibilityPerson[] = CASE_RESPONSIBILITY_PEOPLE,
): ResponsibilityKind {
  const v = (assignedTo ?? '').trim();
  if (!v || v === UNASSIGNED) return 'unassigned';
  if (people.some((p) => p.value === v.toLowerCase())) return 'person';
  if (isCustomerMarker(v)) return 'customer';
  return 'legacy';
}

export function assigneeLabel(
  assignedTo: string | undefined,
  people: ResponsibilityPerson[] = CASE_RESPONSIBILITY_PEOPLE,
): string {
  const v = (assignedTo ?? '').trim();
  if (!v) return UNASSIGNED;
  if (isCustomerMarker(v)) return 'Customer';
  return people.find((p) => p.value === v.toLowerCase())?.name ?? v;
}

/**
 * Parses stored case timestamps: ISO 8601, "YYYY-MM-DD HH:mm[:ss]" display/DB
 * formats, and "DD/MM/YYYY[ HH:mm]". Returns null when unrecognised.
 */
export function parseCaseTimestamp(raw: string | undefined | null): Date | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  let d = new Date(v);
  if (!Number.isNaN(d.getTime())) return d;
  const sql = v.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (sql) d = new Date(+sql[1], +sql[2] - 1, +sql[3], +sql[4], +sql[5], +(sql[6] ?? 0));
  const dmy = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2}))?/);
  if (!sql && dmy) d = new Date(+dmy[3], +dmy[2] - 1, +dmy[1], +(dmy[4] ?? 0), +(dmy[5] ?? 0));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Stored timestamp -> value for <input type="datetime-local"> in local time. */
export function isoToLocalInput(iso: string | undefined | null): string {
  const d = parseCaseTimestamp(iso);
  if (!d) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function localInputToIso(local: string): string {
  if (!local) return '';
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

export function hoursFromNowLocal(hours: number): string {
  return isoToLocalInput(new Date(Date.now() + hours * 3_600_000).toISOString());
}

export function tomorrowAtLocal(hour: number): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return isoToLocalInput(d.toISOString());
}

/**
 * Value to persist for a chosen responsibility mode. Unchanged modes retain the
 * raw stored value (legacy entries and the older "Customer" marker stay verbatim);
 * choosing Customer anew always persists the canonical CUSTOMER_MARKER, never a name.
 */
export function resolveAssignedTo(mode: ResponsibilityKind, personValue: string, raw: string): string {
  if (mode === 'legacy') return raw;
  if (mode === 'customer') return isCustomerMarker(raw) ? raw.trim() : CUSTOMER_MARKER;
  if (mode === 'person') return personValue;
  return raw.trim() === UNASSIGNED ? raw : UNASSIGNED;
}
