import { redactSecrets } from "./secrets.ts";

/** An address with a password, a query with its key: an error can quote either, and a log is read by more people than a server. */
export const forLog = (said: unknown): unknown => (typeof said === "string" ? redactSecrets(said) : said instanceof Error || (typeof said === "object" && said !== null) ? redactSecrets(Bun.inspect(said)) : said);

/** Everything Vigie writes to its own output goes through here, whoever wrote it. */
export function watchOwnLog() {
  for (const level of ["log", "warn", "error"] as const) {
    const write = console[level].bind(console);
    console[level] = (...said: unknown[]) => {
      // A browser cancelling a query it no longer needs is normal: it must not read as a server error.
      // So is a page of the version before, which asks for a function that is no longer there. Anyone can ask for one that never was.
      if (level === "error" && said.some((each) => each instanceof Error && (each.name === "AbortError" || each.message.startsWith("Server function info not found")))) return;
      write(...said.map(forLog));
    };
  }
}
