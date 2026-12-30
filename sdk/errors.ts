/** An error as an event keeps it: its words, where it was thrown, and what libraries put on theirs. */
const KEPT = ["code", "status", "statusText", "statusCode", "statusMessage", "data", "internal", "why", "fix", "link"];
const MOST_CAUSES = 20;
export function serializeError(error: Error, deep = 0): Record<string, unknown> {
  const said: Record<string, unknown> = { name: error.name, message: error.message, stack: error.stack };
  for (const name of KEPT) {
    try {
      const value = (error as unknown as Record<string, unknown>)[name];
      if (value !== undefined && typeof value !== "function") said[name] = value;
    } catch {
      // One that is worked out as it is read, and cannot be.
    }
  }
  const { cause } = error;
  if (cause !== undefined) said.cause = !(cause instanceof Error) ? cause : cause === error || deep >= MOST_CAUSES ? "[Circular]" : serializeError(cause, deep + 1);
  return said;
}
