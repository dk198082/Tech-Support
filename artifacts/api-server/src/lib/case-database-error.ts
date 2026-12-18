/** Public dependency classification; never expose driver messages to clients. */
export class CaseDatabaseError extends Error {
  constructor(cause?: unknown) {
    super("The case database is temporarily unavailable. Please try again.", { cause });
  }
}

export async function caseDatabaseOperation<T>(action: () => Promise<T>): Promise<T> {
  try { return await action(); }
  catch (error) { throw new CaseDatabaseError(error); }
}
