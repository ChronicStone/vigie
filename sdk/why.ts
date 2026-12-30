/**
 * What may be written of an error that Vigie did not make: its class, its code and where it was. Never its words. A client
 * of a database puts the query and its values in them, and the console of an app is read, kept and copied by others.
 */
type Raised = { name?: unknown; code?: unknown; errno?: unknown; cause?: unknown; message?: unknown; stack?: unknown; [field: string]: unknown };
const CHAIN = 5;
const isPlain = (text: unknown): text is string | number => (typeof text === "number" || typeof text === "string") && /^[\w$.-]{1,60}$/.test(String(text));
function chainOf(error: unknown): Raised[] {
  const all: Raised[] = [];
  for (let one = error; typeof one === "object" && one !== null && all.length < CHAIN; one = (one as Raised).cause) all.push(one as Raised);
  return all;
}

const nameOf = (one: Raised) => [one.name === "Error" ? undefined : one.name, one.constructor?.name, one.name].find((name) => isPlain(name) && name !== "Object") as string | undefined;
/** The first line of the stack that is no line of the words: they may have several. */
function placeOf({ stack, message }: Raised) {
  if (typeof stack !== "string") return undefined;
  const from = typeof message === "string" && message ? stack.indexOf(message) + message.length : 0;
  // A line at a time, and of each its end: one expression for all of it would read it again from every line.
  for (let at = from; at < stack.length; ) {
    const next = stack.indexOf("\n", at);
    const end = next < 0 ? stack.length : next;
    const place = /^\s{1,20}at /.test(stack.slice(at, at + 24)) && /([^/\\()\s]{1,80}:\d{1,9}):\d{1,9}\)?$/.exec(stack.slice(Math.max(at, end - 110), end))?.[1];
    if (place) return place;
    at = end + 1;
  }
  return undefined;
}
/** An import that finds nothing, or a name that nobody gave: these words are of the code alone, and nothing else tells what to mend. */
const isOfCode = ({ name, code, message }: Raised) =>
  typeof message === "string" && (/^(?:ERR_)?(?:MODULE_NOT_FOUND|PACKAGE_\w+|UNSUPPORTED_DIR_IMPORT)$/.test(String(code)) || name === "ReferenceError" || (name === "SyntaxError" && / export |import/.test(message) && !/JSON/.test(message)));

/** `DrizzleQueryError, 57014`, or `TypeError at orders.ts:12`. */
export function whyOf(error: unknown): string {
  const chain = chainOf(error);
  const [first] = chain;
  if (!first) return error === undefined || error === null ? `${error} was thrown` : `a ${typeof error} was thrown`;
  if (isOfCode(first)) return String(first.message).split("\n")[0]!.slice(0, 300);
  const code = chain.flatMap(({ code: own, errno }) => [own, errno]).find(isPlain);
  const place = code === undefined ? placeOf(first) : undefined;
  return `${nameOf(first) ?? "Error"}${code === undefined ? "" : `, ${code}`}${place ? ` at ${place}` : ""}`;
}

/** What the clients of databases keep on their errors, and how a query begins in what they say. */
const OF_A_DRIVER = ["query", "sql", "sqlMessage", "sqlState", "params", "parameters", "bindings", "severity", "routine"];
const [A_QUERY, BEGINS] = [/\bFailed query\b|\b(?:insert\s{1,20}(?:ignore\s{1,20})?into|replace\s{1,20}into|delete\s{1,20}from)\b/i, [[/\bselect\s/i, /\sfrom\b/gi], [/\bupdate\s/i, /\sset\b/gi], [/\bwith\s/i, /\sas\s{0,20}\(/gi]] as const];
/** After the first word of one, wherever the second is: each is looked for once. */
function hasQuery(text: string): boolean {
  return A_QUERY.test(text) || BEGINS.some(([first, second]) => {
    const at = text.search(first);
    second.lastIndex = at + 4;
    return at >= 0 && second.test(text);
  });
}
/** The words of an error that the app threw for a person to read, unless a query is behind it. */
export function wordsOf(error: unknown): string {
  const chain = chainOf(error);
  const isQuery = chain.some((one) => OF_A_DRIVER.some((field) => one[field] !== undefined) || hasQuery(String(one.message)));
  return error instanceof Error && !isQuery ? `${error.name}: ${error.message}`.slice(0, 300) : whyOf(error);
}
