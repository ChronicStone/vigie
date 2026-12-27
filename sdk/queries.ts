import { withoutSecrets } from "./addresses.ts";

/**
 * The client of a database writes in its errors what was in the query: who signed up, with which address, born when.
 * It is taken out inside the app, so that it never leaves it. The query stays, and so do the names of the columns.
 */
const VALUES = /(Failed query: [\s\S]*?\nparams: )(?=\S)[\s\S]*?(?=\n\s{1,20}at |$)/g;
/** `Key (email)=(…) already exists`, as Postgres says it. An id leads to the row, and says nothing of a person. */
const KEY = /(\bKey \(([^)]{1,300})\)=\()[\s\S]{1,2000}?(\)(?= (?:already exists|is not present|is still referenced|conflicts with))|$)/g;
/** A value that Postgres cannot read, or MySQL has already, is in what it says: what comes before it, and after. */
const UNREAD = [
  [/\binvalid input (?:syntax|value) for [^:\n]{1,80}: "/g, '"'],
  [/\bvalue out of range: "/g, '"'],
  [/\bvalue "/g, '" is out of range for type '],
  [/\bDuplicate entry '/g, "' for key "],
] as const;
/** From the first of a line to the last of it, since a value has quotes of its own. Each line is read once. */
function hideBetween(text: string, before: RegExp, after: string) {
  let out = "";
  let done = 0;
  before.lastIndex = 0;
  for (let found = before.exec(text); found; found = before.exec(text)) {
    const start = found.index + found[0].length;
    const line = text.indexOf("\n", start);
    const end = text.lastIndexOf(after, (line < 0 ? text.length : line) - after.length);
    if (end >= start) {
      out += `${text.slice(done, start)}[REDACTED]`;
      done = end;
    }
    if (line < 0) break;
    before.lastIndex = line;
  }
  return done ? out + text.slice(done) : text;
}
const IS_ID = /^"?(?:id|\w{1,60}(?:_id|Id))"?$/;

export function withoutValues(text: string, found?: () => void): string {
  let out = text;
  if (out.includes("Failed query: ")) out = out.replace(VALUES, "$1[REDACTED]");
  if (out.includes("Key (")) out = out.replace(KEY, (match, start: string, columns: string, end: string) => (columns.split(", ").every((name) => IS_ID.test(name)) ? match : `${start}[REDACTED]${end}`));
  if (/invalid input |out of range|Duplicate entry /.test(out)) for (const [before, after] of UNREAD) out = hideBetween(out, before, after);
  if (out !== text) found?.();
  return out;
}

/** The same for every text of an event, or of what is said in a step, and the secrets of its addresses. Written in place. */
export function hideValues(held: unknown, seen = new Set<object>()): void {
  if (typeof held !== "object" || held === null || ArrayBuffer.isView(held) || seen.has(held)) return;
  seen.add(held);
  const own = held as Record<string, unknown>;
  for (const key of Object.keys(own)) {
    const value = own[key];
    if (typeof value !== "string") hideValues(value, seen);
    else {
      const said = withoutSecrets(withoutValues(value));
      if (said !== value) own[key] = said;
    }
  }
}

/** The same for a step of a trace. */
export function hideInSpan(span: object): void {
  const said = span as { name?: string; attributes?: Record<string, unknown>; events?: readonly { attributes?: object }[]; status?: { message?: string } };
  const { attributes = {}, status } = said;
  hideValues(attributes);
  // A query alone has no `?` in front of it.
  const alone = attributes["url.query"];
  if (typeof alone === "string") attributes["url.query"] = withoutSecrets(`?${alone.replace(/^\?/, "")}`).slice(alone.startsWith("?") ? 0 : 1);
  for (const event of said.events ?? []) hideValues(event.attributes);
  if (status?.message) status.message = withoutSecrets(withoutValues(status.message));
  if (said.name?.includes("/")) {
    const name = withoutSecrets(said.name);
    if (name !== said.name) said.name = name;
  }
}
