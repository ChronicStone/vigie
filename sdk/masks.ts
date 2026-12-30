/**
 * What an event says of a person, or opens a door, is masked inside the app, so that it never leaves it: a card, a token, an
 * e-mail, an address, a phone. Enough stays to know one from another. Vigie masks again what arrives.
 *
 * Everything here reads a text in time that grows with its length alone: it runs on every text of every event.
 */
import { readOnceClean } from "./again.ts";
import { serializeError } from "./errors.ts";
import { hideValues } from "./queries.ts";

type Wire = Record<string, unknown>;
const HIDDEN = "[REDACTED]";

// ── A copy ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const isPlain = (value: object) => [Object.prototype, null].includes(Object.getPrototypeOf(value));
const DEEPEST = 60;
/** As it is written for Vigie: JSON has no bigint, no function and no circle, and one of them would lose the event. `inside`: what it is in. */
function copied(value: unknown, inside: object[] = []): unknown {
  if (typeof value === "bigint") return String(value);
  if (typeof value === "function" || typeof value === "symbol") return undefined;
  if (typeof value !== "object" || value === null) return value;
  if (inside.includes(value) || inside.length > DEEPEST) return "[Circular]";
  inside.push(value);
  try {
    return copyOf(value, inside);
  } finally {
    inside.pop();
  }
}
function copyOf(value: object, around: object[]): unknown {
  if (value instanceof Error) return copied(serializeError(value), around);
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return `${value.byteLength} bytes`;
  if (value instanceof Map) return copied(Object.fromEntries(value), around);
  if (value instanceof Set) return copied([...value], around);
  if (Array.isArray(value)) return value.map((one) => copied(one, around) ?? null);
  if (!isPlain(value) && typeof (value as { toJSON?: unknown }).toJSON === "function") {
    try {
      return copied((value as { toJSON(): unknown }).toJSON(), around);
    } catch {
      return undefined;
    }
  }
  const copy: Wire = {};
  for (const name of Object.keys(value)) {
    if (name === "__proto__") continue;
    try {
      const one = copied((value as Wire)[name], around);
      if (one !== undefined) copy[name] = one;
    } catch {
      // A field that cannot be read. The others can.
    }
  }
  return copy;
}

// ── What a text holds ───────────────────────────────────────────────────────────────────────────────────────────────

type Rule = { /** Without it in the text, there is nothing to look for. */ has: RegExp; hide(text: string): string };
/** Keys of providers, which begin in a way nothing else does. */
const KEYS = /(github_pat_)\w{22,}|(gh[pousr]_)[A-Za-z\d]{30,}|(glpat-)[\w-]{20,}|(npm_)[A-Za-z\d]{36,}|(sk-ant-|sk-proj-)[\w-]{20,}|([sr]k_(?:live|test)_)[A-Za-z\d]{16,}|(whsec_)[A-Za-z\d+/]{16,}|(xox[abposr]-|xapp-)[A-Za-z\d-]{10,}|\b(AIza)[\w-]{35}|\b(AKIA|ASIA)[\dA-Z]{16}\b/g;
const PRIVATE_KEY = /(-----BEGIN [A-Z\d ]{0,40}PRIVATE KEY-----)[\s\S]*?(?:-----END [A-Z\d ]{0,40}PRIVATE KEY-----|$)/g;
/** `redis://:secret@cache`. What comes before a port is no password, and neither is what comes after a `/`. */
const IN_AN_ADDRESS = /(\b[a-z][a-z\d+.-]{0,31}:\/\/[^\s:/?#@]{0,256}:)(?!\d{1,5}[?#])[^\s/@]+(?:@[^\s/?#@]*)*@/gi;
const IBAN = /\b[A-Z]{2}\d{2}(?:[\s-]?[\dA-Z]{4}){3}(?:[\s-]?[\dA-Z]{1,4}){0,3}[\dA-Z]{0,6}\b/g;
const CARD = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const UUID = /(?<![\da-f])[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}(?![\da-f])/gi;
const UUID_LENGTH = 36;
/** `@`, or `%40` as an address writes it, `%2540` in an address inside another. */
const AT = /@|%(?:25){0,4}40/g;
const DOMAIN = /(?:[\p{L}\p{N}_-]|%(?:25){0,4}[89A-F][\dA-F]){1,63}(?:\.(?:[\p{L}\p{N}_-]|%(?:25){0,4}[89A-F][\dA-F]){1,63})*(\.[a-z]{2,63})\b/iuy;
const IN_A_NAME = /[\p{L}\p{N}_.+-]/u;
/** In an address, `=` is written `%3D` and ends a name like any other. `+`, `-`, `.` and `_` belong to it. */
const ENDS = /%(?:25){0,4}(?!2[5BDE]|5F)[2-7][\dA-F]/gi;
const LONGEST_NAME = 64;
const IPV4 = /\b(?!0\.0\.0\.0\b|127\.0\.0\.1\b)(?:\d{1,3}\.){3}(\d{1,3})\b/g;
/** With its country, or with an area between brackets: any other long number may be an id. */
const PHONE = /(?:(\+\d{1,3})[\s.-]?\(?\d{1,4}\)?|\(\d{1,4}\))(?:[\s.-]?\d{2,4}){2,4}\b/g;
/** Three parts, the first of which begins with `{"` in base64. */
const JWT = /(?<![\w-])(?=[\w-]*\.[\w-]*\.)([\w-]*?)\beyJ[\w-]*\.[\w-]*\.[\w-]*/g;

/** The check that every card number passes, and one other number in ten. */
function isCard(digits: string) {
  let sum = 0;
  for (let at = 0; at < digits.length; at++) {
    const digit = Number(digits[digits.length - 1 - at]);
    sum += at % 2 ? (digit * 2) % 10 + Math.floor(digit / 5) : digit;
  }
  return sum % 10 === 0;
}
function hideCards(text: string) {
  let [out, done] = ["", 0];
  let ids: number[] | undefined;
  CARD.lastIndex = 0;
  for (let found = CARD.exec(text); found; found = CARD.exec(text)) {
    const { index, 0: said } = found;
    const digits = said.replace(/[\s-]/g, "");
    // Its first group may be nobody's, and the card begin with the next one.
    CARD.lastIndex = index + 4;
    if (!isCard(digits)) continue;
    ids ??= [...text.matchAll(UUID)].map((id) => id.index);
    if (ids.some((at) => at < index + said.length && index < at + UUID_LENGTH)) continue;
    out += `${text.slice(done, index)}****${digits.slice(-4)}`;
    done = CARD.lastIndex = index + said.length;
  }
  return done ? out + text.slice(done) : text;
}
/** From each `@`: who is before it, back to where the last one ended. */
function hideMails(text: string) {
  let [out, done] = ["", 0];
  AT.lastIndex = 0;
  for (let found = AT.exec(text); found; found = AT.exec(text)) {
    const { index: at, 0: sign } = found;
    DOMAIN.lastIndex = at + sign.length;
    const domain = DOMAIN.exec(text);
    if (!domain) continue;
    const written = sign !== "@";
    let from = at;
    while (from > done && at - from < LONGEST_NAME && (IN_A_NAME.test(text[from - 1]!) || (written && text[from - 1] === "%"))) from--;
    const end = written && [...text.slice(from, at).matchAll(ENDS)].at(-1);
    if (end) from += end.index + end[0].length;
    if (from === at) continue;
    // Half of `%C3` alone would break the address for who reads it.
    out += `${text.slice(done, from)}${text[from] === "%" ? "" : text[from]}***${sign}***${domain[1]}`;
    done = AT.lastIndex = DOMAIN.lastIndex;
  }
  return done ? out + text.slice(done) : text;
}

/** In this order: what holds a shorter one is hidden whole, before it. */
const RULES: readonly Rule[] = [
  { has: /bearer\s/i, hide: (text) => text.replace(/\bbearer\s+[\w.~+/-]{8,}=*/gi, "Bearer ***") },
  { has: /[-_]|A[KS]IA|AIza/, hide: (text) => text.replace(KEYS, (_, ...of: unknown[]) => `${of.find(Boolean) as string}***`) },
  { has: /-----BEGIN /, hide: (text) => text.replace(PRIVATE_KEY, "$1***") },
  { has: /:\/\//, hide: (text) => text.replace(IN_AN_ADDRESS, "$1***@") },
  { has: /[A-Z]{2}\d{2}/, hide: (text) => text.replace(IBAN, (said) => { const all = said.replace(/[\s-]/g, ""); return `${all.slice(0, 4)}****${all.slice(-3)}`; }) },
  { has: /\d{4}/, hide: hideCards },
  { has: /@|%(?:25){0,4}40/, hide: hideMails },
  { has: /\d\.\d/, hide: (text) => text.replace(IPV4, "***.***.***.$1") },
  { has: /[+(]\d/, hide: (text) => text.replace(PHONE, (said, country?: string) => { const all = said.replace(/\D/g, ""); return country ? `${country}******${all.slice(-2)}` : `${"*".repeat(all.length - 2)}${all.slice(-2)}`; }) },
  { has: /eyJ/, hide: (text) => text.replace(JWT, "$1eyJ***.***") },
];
/** The shortest that any of them looks for. */
const SHORTEST = 5;

const IS_SECRET = /(?:password|passwd|secret|token)$/i;
/** What Vigie hides by its name as it arrives. One that is an object holds more than the secret: `apiKey.id`. */
const IS_SECRET_TEXT = /(?:^|[._-])(?:pwd|passphrase|passcode|authorization|(?:set-)?cookies?|credentials?|otp|cvv|cvc|(?:api|private|access|encryption|signing)[_-]?key)$|[a-z\d](?:Pwd|Passphrase|Passcode|Authorization|Cookies?|Credentials?|Otp|Cvv|Cvc|(?:Api|Private|Access|Encryption|Signing)Key)$/;
/** The same names come back in every event. */
const names = new Map<string, 0 | 1 | 2>();
const MOST_NAMES = 2_000;
function secrecyOf(name: string): 0 | 1 | 2 {
  let is = names.get(name);
  if (is !== undefined) return is;
  is = IS_SECRET.test(name) ? 2 : IS_SECRET_TEXT.test(name) || IS_SECRET_TEXT.test(name.toLowerCase()) ? 1 : 0;
  if (names.size < MOST_NAMES && name.length < 100) names.set(name, is);
  return is;
}
/** `hasPassword: true` says nothing. */
function isSecret(name: string, value: unknown) {
  const is = secrecyOf(name);
  return is > 0 && value !== null && typeof value !== "boolean" && (is === 2 || typeof value !== "object");
}
const unescaped = (name: string) => name.replace(/%([0-7][\da-f])/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)));
/** `?newPassword=…`. The names of the app, and the usual ones, are hidden by `withoutSecrets`. */
const hideParams = (text: string) => (text.includes("=") ? text.replace(/([?&#])([^\s=&#?]+)=([^\s&#"'\\]+)/g, (said, before: string, name: string) => (secrecyOf(unescaped(name)) ? `${before}${name}=${HIDDEN}` : said)) : text);

export const hideInText = readOnceClean((text) => {
  let said = hideParams(text);
  if (said.length >= SHORTEST) for (const { has, hide } of RULES) if (has.test(said)) said = hide(said);
  return said;
});

/** An id of a trace is sixteen digits about once in two thousand, and one of them in ten would pass for a card. */
const IS_ID = /^(?:traceId|spanId|parentSpanId|trace_id|span_id|parent_span_id|traceparent)$/;
const LIKE_AN_ID = /^(?:[\da-f]{16}|[\da-f]{32}|\d{1,20}|[\da-f]{2}-[\da-f]{32}-[\da-f]{16}-[\da-f]{2})$/i;
/** Of a job, why it failed, waits or was left is what an error says. */
const isWhy = (name: string, { type }: Wire) => (name === "reason" || name === "code") && typeof type === "string";
function hide(held: Wire | unknown[], isLine = false): void {
  const own = held as Wire;
  const isError = !Array.isArray(held) && typeof held.name === "string" && typeof held.message === "string";
  for (const [name, value] of Object.entries(own)) {
    if (!Array.isArray(held) && isSecret(name, value)) own[name] = HIDDEN;
    else if (typeof value === "object" && value !== null) hide(value as Wire);
    else if (typeof value === "string" && !(IS_ID.test(name) && LIKE_AN_ID.test(value))) {
      const isWords = (isLine && WORDS.has(name)) || (isError && (name === "message" || name === "stack")) || isWhy(name, own);
      const said = isWords ? hideInWords(value) : hideInText(value);
      if (said !== value) own[name] = said;
    }
  }
}

/**
 * In what is printed for a person: `password: 'x'`, `'password' => 'x'`, `password=x`, and `\"password\":\"x\"` in a text of JSON.
 * After a `:` alone, words may only end a sentence, as in `Invalid token: expired`. What follows a `?` or a `&` is of an address, which has its own.
 */
const SHOWN = /(?<![\w?&-])(?:(\\{1,3}|)["'`]([a-z_][\w.-]{0,63})\1["'`]\s{0,4}(?::|=>)|([a-z_][\w.-]{0,63})\s{0,4}(?:=(?![=>])|:(?=\s{0,4}["'`\d{[]))|((?:[a-z_][\w.-]{0,50})?(?:password|passwd|passphrase|secret|authorization|api[_-]?key))\s{0,4}:(?!\/\/)|((?:set-)?cookie):(?=\s{0,4}[\w.-]{1,64}=))\s{0,4}/gi;
const SAYS_NOTHING = /(?:true|false|null|undefined|\[Object\]|\[Array\]|\[REDACTED\]|"\[REDACTED\]"|'\[REDACTED\]')(?![\w-])/y;
const OF_ONE_WORD = /(?:(?:basic|bearer|digest|token)\s{1,4})?(?:[^\s"'`]|["'`](?=\w))+/iy;
/** Where a value that begins at `from` ends. One that is cut before its end goes on to the end of the text. */
function endOf(text: string, from: number, escapes: string): number {
  const opened = text[from]!;
  if (escapes) {
    if (!text.startsWith(`${escapes}"`, from)) return wordFrom(text, from);
    for (let at = text.indexOf(`${escapes}"`, from + escapes.length + 1); at >= 0; at = text.indexOf(`${escapes}"`, at + 1)) if (text[at - 1] !== "\\") return at + escapes.length + 1;
    return text.length;
  }
  if (`"'\``.includes(opened)) {
    for (let at = from + 1; at < text.length; at++) {
      if (text[at] === "\\") at++;
      else if (text[at] === opened) return at + 1;
    }
    return text.length;
  }
  if (opened !== "{" && opened !== "[") return wordFrom(text, from);
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    const one = text[at]!;
    if (one === "{" || one === "[") depth++;
    else if ((one === "}" || one === "]") && --depth === 0) return at + 1;
    else if (`"'\``.includes(one)) at = endOf(text, at, "") - 1;
  }
  return text.length;
}
/** Without the sign that ends a sentence, or what the value is in. */
function wordFrom(text: string, from: number): number {
  OF_ONE_WORD.lastIndex = from;
  let end = from + (OF_ONE_WORD.exec(text)?.[0].length ?? 0);
  while (end > from + 1 && ",;)}]".includes(text[end - 1]!)) end--;
  return end;
}
const lineFrom = (text: string, from: number) => { const end = text.indexOf("\n", from); return end < 0 ? text.length : end; };
function hideShown(text: string): string {
  let [out, done] = ["", 0];
  SHOWN.lastIndex = 0;
  for (let found = SHOWN.exec(text); found; found = SHOWN.exec(text)) {
    const [from, escapes = ""] = [SHOWN.lastIndex, found[1]];
    const is = secrecyOf(found[2] ?? found[3] ?? found[4] ?? found[5]!);
    if (!is || from >= text.length) continue;
    SAYS_NOTHING.lastIndex = from;
    if (SAYS_NOTHING.test(text) || (is === 1 && "{[".includes(text[from]!))) continue;
    const end = found[5] ? lineFrom(text, from) : endOf(text, from, escapes);
    if (end === from) continue;
    const sign = `"'\``.includes(text[from]!) ? text[from]! : text.startsWith(`${escapes}"`, from) ? `${escapes}"` : "";
    out += `${text.slice(done, from)}${sign}${HIDDEN}${sign}`;
    done = SHOWN.lastIndex = end;
  }
  return done ? out + text.slice(done) : text;
}
const NAMES_ONE = /pass|secret|token|pwd|auth|cookie|credential|otp|cvv|cvc|key/i;
/** `console.table`: a column, or a row, that has such a name. */
function hideInTable(text: string) {
  let columns: number[] = [];
  return text.split("\n").map((row) => {
    if (/^[┌+]/.test(row)) columns = [];
    if (!/^[│|]/.test(row)) return row;
    const cells = row.split(/[│|]/);
    const isHead = !columns.length;
    if (isHead) return (columns = cells.flatMap((cell, at) => (secrecyOf(cell.trim()) ? [at] : [])).concat(-1)), row;
    const isRow = secrecyOf(cells[1]!.trim()) > 0;
    return cells.map((cell, at) => (cell.trim() && ((isRow && at > 1) || columns.includes(at)) ? ` ${HIDDEN} `.padEnd(cell.length) : cell)).join("│");
  }).join("\n");
}
/** What a line says, for a person to read: a name and its value may be in the middle of it. */
const hideInWords = readOnceClean((text) => {
  let said = text;
  if (NAMES_ONE.test(text)) {
    if (text.includes("│") || text.startsWith("+-")) said = hideInTable(said);
    said = hideShown(said);
  }
  return hideInText(said);
});
const WORDS = new Set(["message", "exception.message", "exception.stacktrace"]);
/** The fields of a line, which are nobody else's: they are masked where they are. */
export function maskLine(fields: Wire): Wire {
  hideValues(fields);
  hide(fields, true);
  return fields;
}

/** A copy of an event as it may leave the app. What the app wrote stays as it is. */
export function masked(event: Wire): Wire {
  const copy = copied(event) as Wire;
  hideValues(copy);
  hide(copy);
  return copy;
}
/** What an error says, masked as it is in an event. */
export const maskError = (message: string): string => (masked({ error: { name: "Error", message } }).error as { message: string }).message;
