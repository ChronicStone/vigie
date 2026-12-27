import { withoutSecrets } from "./addresses.ts";

/**
 * The client of a database writes in its errors what was in the query: who signed up, with which address, born when.
 * It is taken out inside the app, so that it never leaves it. The query stays, and so do the names of the columns.
 */
const QUERY = "Failed query: ";
/** As a line of its own, and as it is written in a text of JSON. */
const PARAMS = /(\n|\\n)params: /g;
/** What was in the query goes on until the first line of a stack, and a value can have lines of its own. */
const FRAME = /\n\s{1,20}at [^\n]{0,1000}(?::\d{1,9}\)?|\([^()\n]{0,200}\)|<anonymous>)(?=\n|$)/g;
const FRAME_IN_JSON = /\\n\s{1,20}at |(?<!\\)"/g;
/** Each part of the text is read once. */
function hideParams(text: string) {
  let out = "";
  let done = 0;
  PARAMS.lastIndex = text.indexOf(QUERY);
  for (let found = PARAMS.exec(text); found; found = PARAMS.exec(text)) {
    const start = found.index + found[0].length;
    const frame = found[1] === "\n" ? FRAME : FRAME_IN_JSON;
    frame.lastIndex = start;
    const end = frame.exec(text)?.index ?? text.length;
    if (text.slice(start, end).trim()) {
      out += `${text.slice(done, start)}[REDACTED]`;
      done = end;
    }
    PARAMS.lastIndex = end;
  }
  return done ? out + text.slice(done) : text;
}
/** `Key (email)=(…) already exists`, as Postgres says it, also for `lower(email)`. An id leads to the row, and says nothing of a person. */
const KEY = /\bkey \(([^()]{1,300}(?:\([^()]{0,300}\)[^()]{0,300}){0,4})\)=\(/gi;
const KEY_ENDS = /\)(?= (?:already exists|is not present|is still referenced|conflicts with)|\.?(?:"|\n|$))/g;
const IS_ID = /^"?(?:id|\w{1,60}(?:_id|Id))"?$/;
function hideKeys(text: string) {
  let out = "";
  let done = 0;
  KEY.lastIndex = 0;
  for (let found = KEY.exec(text); found; found = KEY.exec(text)) {
    const start = found.index + found[0].length;
    KEY_ENDS.lastIndex = start;
    const end = KEY_ENDS.exec(text)?.index ?? text.length;
    if (!found[1]!.split(", ").every((name) => IS_ID.test(name))) {
      out += `${text.slice(done, start)}[REDACTED]`;
      done = end;
    }
    KEY.lastIndex = end;
  }
  return done ? out + text.slice(done) : text;
}

/** A value that Postgres cannot read, or MySQL has already, is in what it says: what comes before it, what comes after, and whether nothing else begins so. */
const UNREAD = [
  [/\binvalid input (?:syntax|value) for [^:\n]{1,80}: "/g, '"', true],
  [/\bmalformed \w{1,20} literal: "/g, '"', true],
  [/\bvalue out of range: "/g, '"', true],
  [/\bFailing row contains \(/g, ")", true],
  [/\bDuplicate entry '/g, "' for key ", true],
  [/\bvalue "/g, '" is out of range for type ', false],
  [/\bToken "/g, '" is invalid', false],
] as const;
const JSON_DATA = /(\bJSON data, line \d{1,9}: )[^\n]+/g;
/** From the first of a line to the last of it, since a value has quotes of its own. Then further, for one with lines of its own. */
function hideBetween(text: string, before: RegExp, after: string, always: boolean) {
  let out = "";
  let done = 0;
  before.lastIndex = 0;
  for (let found = before.exec(text); found; found = before.exec(text)) {
    const start = found.index + found[0].length;
    const line = text.indexOf("\n", start);
    let next = line < 0 ? text.length : line;
    let last = text.slice(start, next).lastIndexOf(after);
    if (last < 0 && line >= 0) {
      FRAME.lastIndex = start;
      next = FRAME.exec(text)?.index ?? text.length;
      last = text.slice(start, next).lastIndexOf(after);
    }
    // The text was cut before the value ended.
    if (last < 0 && always) last = next - start;
    if (last >= 0) {
      out += `${text.slice(done, start)}[REDACTED]`;
      done = start + last;
    }
    before.lastIndex = next;
  }
  return done ? out + text.slice(done) : text;
}

/** `SqliteError: insert into "users" … - no such column: card`, as Knex and all that is built on it writes it. */
const BY_KNEX = /^(?:[\w.$ ]{1,80}: )?(?:select\s[\s\S]*?\sfrom\s|insert\s+(?:ignore\s+)?into\s|replace\s+into\s|update\s[\s\S]*?\sset\s|delete\s+from\s|with\s[\s\S]*?\sas\s*\(|call\s+[\w."`]+\()/i;
/** A text or a number that a query has in itself. */
export const IN_A_QUERY = /'(?:[^'\\]|''|\\[\s\S])*(?:'|$)|(?<![\w"`.$?])-?\d+(?:\.\d+)?(?![\w"`.])/g;
/** Where the stack begins, or the end. Each blank part is read once, however long. */
function stackIn(text: string) {
  for (const blank of text.matchAll(/\n\s+/g)) if (text.startsWith("at ", blank.index + blank[0].length)) return blank.index;
  return text.length;
}
/** Knex writes the values in the query itself, and the reason after it. */
function hideByKnex(text: string) {
  if (!BY_KNEX.test(text)) return text;
  const end = stackIn(text);
  const reason = text.slice(0, end).lastIndexOf(" - ");
  return reason < 0 ? text : text.slice(0, reason).replace(IN_A_QUERY, "?") + text.slice(reason);
}

export function withoutValues(text: string, found?: () => void): string {
  let out = hideByKnex(text);
  if (out.includes(QUERY)) out = hideParams(out);
  if (/key \(/i.test(out)) out = hideKeys(out);
  if (/invalid |out of range|malformed |Failing row|Duplicate entry /.test(out)) for (const [before, after, always] of UNREAD) out = hideBetween(out, before, after, always);
  if (out.includes("JSON data, line ")) out = out.replace(JSON_DATA, "$1[REDACTED]");
  if (out !== text) found?.();
  return out;
}

/** The query of a step is no error: Knex keeps its values apart, and a `-` in it is a minus. */
const IS_QUERY = /^(?:db\.query\.text|db\.statement|repeatedStatement)$/;
/** The same for every text of an event, or of what is said in a step, and the secrets of its addresses. Written in place. */
export function hideValues(held: unknown, seen = new Set<object>()): void {
  if (typeof held !== "object" || held === null || ArrayBuffer.isView(held) || seen.has(held)) return;
  seen.add(held);
  const own = held as Record<string, unknown>;
  for (const key of Object.keys(own)) {
    const value = own[key];
    if (typeof value !== "string") hideValues(value, seen);
    else if (!IS_QUERY.test(key)) {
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
