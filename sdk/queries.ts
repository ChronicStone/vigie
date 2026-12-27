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
/** Where the next one is, from there on. It is looked for once, so a long text is read once. */
function ahead(text: string, what: RegExp) {
  let at = -1;
  return (from: number) => {
    if (at < from) {
      what.lastIndex = from;
      at = what.exec(text)?.index ?? text.length;
    }
    return at;
  };
}
/** The end of the line, or of the part when it is its last. */
const lineOf = (part: string) => (part.includes("\n") ? part.slice(0, part.indexOf("\n")) : part);

/** `Key (email)=(…) already exists`, as Postgres says it, also for `lower(email)`. An id leads to the row, and says nothing of a person. */
const KEY = /\bkey \(/gi;
const KEY_ENDS = /\) (?:already exists|is not present|is still referenced|conflicts with)/;
const IS_ID = /^"?(?:id|\w{1,60}(?:_id|Id))"?$/;
const LONGEST_COLUMNS = 600;
function hideKeys(text: string) {
  const nextKey = ahead(text, new RegExp(KEY));
  const nextFrame = ahead(text, new RegExp(FRAME));
  const nextValue = ahead(text, /\)=\(/g);
  let out = "";
  let done = 0;
  for (let key = nextKey(0); key < text.length; key = nextKey(key + 1)) {
    const columns = key + "key (".length;
    const until = nextValue(columns);
    const start = until + ")=(".length;
    if (until === text.length) break;
    const names = until - columns > LONGEST_COLUMNS || nextKey(key + 1) < until ? "" : text.slice(columns, until);
    if (!names || names.includes("\n") || names.split(", ").every((name) => IS_ID.test(name))) continue;
    const part = text.slice(start, Math.min(nextKey(start), nextFrame(start)));
    let last = part.search(KEY_ENDS);
    if (last < 0) last = lineOf(part).lastIndexOf(")");
    if (last < 0) last = part.length;
    out += `${text.slice(done, start)}[REDACTED]`;
    done = start + last;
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
  [/\b[Ii]ncorrect [\w ]{1,40} value: '/g, "' for column ", true],
  [/\bvalue "/g, '" is out of range for type ', false],
  [/\bToken "/g, '" is invalid', false],
] as const;
const SAYS_ONE = /\binvalid\b|out of range|malformed |Failing row|Duplicate entry |ncorrect /;
const JSON_DATA = /(\bJSON data, line \d{1,9}: )[^\n]+/g;
/** To the last sign of the line, since a value has quotes of its own. Else further, for one with lines of its own. */
function hideBetween(text: string, before: RegExp, after: string, always: boolean) {
  const nextFrame = ahead(text, new RegExp(FRAME));
  const next = ahead(text, new RegExp(before));
  let out = "";
  let done = 0;
  before.lastIndex = 0;
  for (let found = before.exec(text); found; found = before.exec(text)) {
    const start = found.index + found[0].length;
    const part = text.slice(start, Math.min(next(start), nextFrame(start)));
    const line = lineOf(part);
    let last = line.lastIndexOf(after);
    if (last < 0) last = part.lastIndexOf(after);
    // Said in other words, or cut before its end.
    if (last < 0 && always) last = line.lastIndexOf(after[0]!);
    if (last < 0 && always) last = part.length;
    if (last < 0) continue;
    out += `${text.slice(done, start)}[REDACTED]`;
    done = start + last;
  }
  return done ? out + text.slice(done) : text;
}

/** `SqliteError: insert into "users" … - no such column: card`, as Knex and all that is built on it writes it. */
const BY_KNEX = /^(?:[\w.$ ]{1,80}: )?(?:select\s[\s\S]*?\sfrom\s|insert\s+(?:ignore\s+)?into\s|replace\s+into\s|update\s[\s\S]*?\sset\s|delete\s+from\s|with\s[\s\S]*?\sas\s*\(|call\s+[\w."`]+\()/i;
/** A text or a number that a query has in itself. */
export const IN_A_QUERY = /'(?:[^'\\]|''|\\[\s\S])*(?:'|$)|(?<![\w"`.$?])-?\d+(?:\.\d+)?(?![\w"`.])/g;
/** Knex writes the values in the query itself, and the reason after a `-` that no value holds. */
function hideByKnex(text: string) {
  if (!text.includes(" - ") || !BY_KNEX.test(text)) return text;
  const end = ahead(text, new RegExp(FRAME))(0);
  const said = text.slice(0, end);
  let query = "";
  let rest = "";
  let from = 0;
  const take = (words: string) => {
    const reason = words.lastIndexOf(" - ");
    if (reason < 0) return void (rest += words);
    query += rest + words.slice(0, reason);
    rest = words.slice(reason);
    told = from + reason;
  };
  let told = -1;
  for (const value of said.matchAll(IN_A_QUERY)) {
    take(said.slice(from, value.index));
    rest += "?";
    from = value.index + value[0].length;
  }
  take(said.slice(from));
  return (told < 0 ? rest : query + said.slice(told)) + text.slice(end);
}

export function withoutValues(text: string, found?: () => void): string {
  let out = text;
  try {
    out = hidden(text);
  } catch {
    // Node cannot read a query of some 10 MB so. What cannot be read is not sent.
    out = "[REDACTED]";
  }
  if (out !== text) found?.();
  return out;
}
function hidden(text: string) {
  let out = hideByKnex(text);
  if (out.includes(QUERY)) out = hideParams(out);
  if (/key \(/i.test(out)) out = hideKeys(out);
  if (SAYS_ONE.test(out)) for (const [before, after, always] of UNREAD) out = hideBetween(out, before, after, always);
  return out.includes("JSON data, line ") ? out.replace(JSON_DATA, "$1[REDACTED]") : out;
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
