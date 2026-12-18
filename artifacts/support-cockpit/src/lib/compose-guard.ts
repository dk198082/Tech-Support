/**
 * Shared navigation guard. A mounted composer with unsaved changes registers
 * itself; app-level navigation runs through runWithComposeGuard so the agent
 * can save, discard or keep editing before the draft is torn down.
 */
export interface ComposeGuard {
  isDirty: () => boolean;
  /** Ask the agent what to do, then call `go` only if navigation may proceed. */
  confirm: (go: () => void) => void;
}

const guards = new Set<ComposeGuard>();

export function registerComposeGuard(guard: ComposeGuard): () => void {
  guards.add(guard);
  return () => { guards.delete(guard); };
}

export function runWithComposeGuard(go: () => void): void {
  const dirty = [...guards].find(guard => guard.isDirty());
  if (dirty) dirty.confirm(go);
  else go();
}
