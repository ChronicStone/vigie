import { HttpError } from "./http-error.ts";
import { Left, QueueFull } from "./read-queue.ts";

/** Why the telemetry store gave no answer. `refused` is about the text of the query itself. */
export type StoreProblem = "busy" | "unreachable" | "heavy" | "refused" | "left";

const SAYS: Record<StoreProblem, [status: number, says: string]> = {
  busy: [503, "The database is busy with other reads. Try again in a moment."],
  unreachable: [503, "The database does not answer. What your apps send is kept until it does."],
  heavy: [422, "This reads too much at once. Choose a shorter period or add a filter."],
  refused: [500, "This could not be read. The server's log says why."],
  left: [499, "Nobody waits for this any more."],
};
const SIGNS: readonly (readonly [StoreProblem, RegExp])[] = [
  ["busy", /TOO_MANY_SIMULTANEOUS_QUERIES|Code: 202\b|\(total\) memory limit/],
  ["heavy", /MEMORY_LIMIT_EXCEEDED|TIMEOUT_EXCEEDED|TOO_MANY_ROWS|TOO_MANY_BYTES|TOO_SLOW|Code: (?:241|159|158|307|160)\b/],
];

/** Its message is for whoever looks at the page. What the store said is in `raw`, for the server's log and for people who typed the SQL. */
export class ClickHouseError extends HttpError {
  constructor(
    readonly problem: StoreProblem,
    readonly raw: string,
    readonly sql: string,
    says = SAYS[problem][1],
  ) {
    super(problem === "refused" && says !== SAYS.refused[1] ? 400 : SAYS[problem][0], says);
    this.name = "ClickHouseError";
    // Printed with the error by whoever prints one, and they can quote what was recorded.
    for (const key of ["raw", "sql"]) Object.defineProperty(this, key, { enumerable: false });
  }
}

const tidy = (raw: string) => raw.replace(/^Code: \d+\. DB::Exception: /, "").replace(/\s*\([A-Z_]+\)\s*$/, "").slice(0, 300);

const ABOUT_THE_TEXT = /\((?:SYNTAX_ERROR|UNKNOWN_IDENTIFIER|UNKNOWN_FUNCTION|UNKNOWN_TABLE|NUMBER_OF_ARGUMENTS_DOESNT_MATCH|ILLEGAL_TYPE_OF_ARGUMENT|NOT_AN_AGGREGATE|ILLEGAL_AGGREGATION|NO_COMMON_TYPE)\)/;
/**
 * What the store said, when it cannot hold anything that was recorded: it found this in the text of the query, by types
 * and names. Any other failure can quote a row: "Cannot parse 'ada@shop.example' as Float64".
 */
export function aboutTheText(raw: string) {
  if (!ABOUT_THE_TEXT.test(raw)) return undefined;
  const [, meant] = raw.match(/Maybe you meant: \[([^\]]+)\]/) ?? [];
  return `${tidy(raw).replace(/[:.]? in scope .*$/is, "").replace(/\.$/, "")}.${meant ? ` Maybe you meant ${meant.replaceAll("'", "")}.` : ""}`;
}

const quoted = (text: string) => text.replace(/'(?:[^'\\]|\\.)*(?:'|$)/g, "'…'");
/**
 * What the store said, as the server's own output may have it: whoever runs a server reads that output, and may not read what
 * people do. Its number and its name for what is wrong, and its words only when they are about the query or the machine.
 */
export function withoutValues(raw: string) {
  if (SIGNS.some(([, sign]) => sign.test(raw)) || !/\bCode: \d+/.test(raw)) return quoted(raw);
  return aboutTheText(raw) ?? [raw.match(/\bCode: \d+/)![0], raw.match(/\(([A-Z][A-Z0-9_]{3,})\)\W*$/)?.[1]].filter(Boolean).join(" ");
}

/** `typed`: someone wrote this SQL, so what is wrong with it is theirs to read. */
export function storeProblem(raw: string, sql: string, typed: boolean) {
  const problem = SIGNS.find(([, sign]) => sign.test(raw))?.[0] ?? "refused";
  // It was tried again for ten seconds. Others may hold the memory, or this needs more than there is.
  if (problem === "busy" && raw.includes("(total) memory limit")) return new ClickHouseError(problem, raw, sql, "The database has no memory left for this. Try again in a moment, or choose a shorter period.");
  return new ClickHouseError(problem, raw, sql, problem === "refused" && typed ? tidy(raw) : undefined);
}

export function unanswered(error: unknown, sql: string): ClickHouseError {
  if (error instanceof ClickHouseError) return error;
  if (error instanceof QueueFull) return new ClickHouseError("busy", "Waited too long in Vigie's own queue.", sql);
  if (error instanceof Left) return new ClickHouseError("left", error.message, sql);
  const { name, message } = error instanceof Error ? error : { name: "", message: String(error) };
  // It took longer than the store itself was told to take.
  return new ClickHouseError("unreachable", name === "TimeoutError" ? "No answer in time." : message, sql);
}

/** The key that people's aliases are made with is part of a query that shows them. */
const withoutKey = (text: string) => text.replace(/\b[0-9a-f]{64}\b/g, "…");
const QUIET_MS = 10_000;
const said = new Map<string, { at: number; more: number }>();
/** Once per kind of failure every few seconds: when the store is down, each read fails the same way. */
export function logProblem({ problem, raw, sql }: ClickHouseError, now = Date.now()) {
  if (problem === "left") return;
  const key = `${problem}|${raw.replace(/\d+/g, "").slice(0, 80)}`;
  const before = said.get(key);
  if (before && now - before.at < QUIET_MS) return void before.more++;
  if (said.size > 200) said.clear();
  said.set(key, { at: now, more: 0 });
  console.error(`The store: ${problem}${before?.more ? `, and ${before.more} times more` : ""}. ${withoutKey(withoutValues(raw)).slice(0, 500)}\n  ${quoted(withoutKey(sql)).replace(/\s+/g, " ").slice(0, 300)}`);
}
