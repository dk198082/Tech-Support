/**
 * Release-level rollback switch, deliberately not controlled by browser storage
 * or URL parameters. Restore true and rebuild BOTH entry points to restore the
 * legacy communication UI. Never delete underlying drafts, preferences or jobs.
 */
export const LEGACY_COMMUNICATION_UI = false;
