/**
 * The client of a database writes in its errors what was in the query: who signed up, with which address, born when.
 * It is taken out inside the app, so that it never leaves it. The query stays, and so do the names of the columns.
 */
const VALUES = /(Failed query: [\s\S]*?\nparams: )(?=\S)[\s\S]*?(?=\n\s{1,20}at |$)/g;
/** `Key (email)=(…) already exists`, as Postgres says it. An id leads to the row, and says nothing of a person. */
const KEY = /(\bKey \(([^)]{1,300})\)=\()[\s\S]{1,2000}?(\)(?= (?:already exists|is not present|is still referenced|conflicts with))|$)/g;
const IS_ID = /^"?(?:id|\w{1,60}(?:_id|Id))"?$/;

export function withoutValues(text: string, found?: () => void): string {
  let out = text;
  if (out.includes("Failed query: ")) out = out.replace(VALUES, "$1[REDACTED]");
  if (out.includes("Key (")) out = out.replace(KEY, (match, start: string, columns: string, end: string) => (columns.split(", ").every((name) => IS_ID.test(name)) ? match : `${start}[REDACTED]${end}`));
  if (out !== text) found?.();
  return out;
}

/** The same for every text of an event, or of what is said in a step. Written in place. */
export function hideValues(held: unknown, seen = new Set<object>()): void {
  if (typeof held !== "object" || held === null || ArrayBuffer.isView(held) || seen.has(held)) return;
  seen.add(held);
  const own = held as Record<string, unknown>;
  for (const key of Object.keys(own)) {
    const value = own[key];
    if (typeof value !== "string") hideValues(value, seen);
    else {
      const said = withoutValues(value);
      if (said !== value) own[key] = said;
    }
  }
}
