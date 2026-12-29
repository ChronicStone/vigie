import { TYPED } from "../../../server/lib/search-words.ts";
import { TERM } from "../lib/query.ts";
import { cutAt, levelInk, readName, statusInk } from "./names.ts";
import { cut, readJson, readStatement, type Piece } from "./reading.ts";

const LOG = /(?<error>^\w+(?:Error|Exception)(?=: ))|(?<url>\bhttps?:\/\/[^\s"']+)|(?<called>\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) +\/\S*)(?:(?<then> +)(?<answered>[1-5]\d\d)(?![\w.%-]| ?(?:ms|s|min|h|kB|KB|MB|GB)\b))?|(?<path>(?<![\w./:<>])\/(?:[\w:.*[\]-]+(?:\/[\w:.*[\]-]+)*)?(?![\w/]))|(?<said>\b(?:HTTP|[Ss]tatus|[Aa]nswered) )(?<status>[1-5]\d\d)(?![\w.%-])|(?<field>\b[A-Za-z_][\w.-]*)=(?<value>"[^"]*"|[^\s,]+)|(?<quoted>"(?:\\.|[^"\\])*"|(?<!\w)'[^']*')|(?<id>\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{8,}\b)|(?<header>(?<![\w.@/-])(?:[Xx]-[A-Za-z][A-Za-z-]*[a-z]|[Cc]ontent-(?:[Tt]ype|[Ll]ength)|[Uu]ser-[Aa]gent|[Aa]uthorization|[Ss]et-[Cc]ookie|[Cc]ache-[Cc]ontrol|[Aa]ccept-[Ll]anguage|[Ii]dempotency-[Kk]ey|traceparent)(?![\w-])(?=(?<=-\w+)|: |=))|(?<file>(?<![\w/.@-])(?:[\w.-]+\/)*[\w-]+\.(?:[cm]?[jt]sx?|vue|py|rb|go|php)(?::\d+)+)|(?<job>(?<![\w.@/-])[A-Za-z][\w-]+(?:\.[A-Za-z][\w-]+)+(?![\w.@/(]))|(?<word>(?<![\w./:=@-])(?:[a-z][a-z\d]*(?:_[a-z\d]+)+|[a-z]{2,}(?:[A-Z][a-z\d]+)+|[A-Z][A-Z\d]*(?:_[A-Z\d]+)+)(?![\w@/=-]))|(?<version>(?<![\w./:=@-])v\d+(?:\.\d+)+(?:[-+][\w.+-]*\w)?(?![\w/]))|(?<number>(?<![\w.-])\d+(?:[.,]\d+)*(?: ?(?:ms|s|min|h|kB|KB|MB|GB|%)(?!\w))?(?![\w-]))/g;
/** A statement in a line, up to its end. */
const STATEMENT = /\b(?:SELECT\s.+?\sFROM|INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM)\s.*$/s;
/** Where a payload begins in a line. It goes to the end of it. */
const PAYLOAD = /(?:\{ *"|\[ *[{"]).*$/s;

/** What a field holds, in a line of log as in a search: a name of code reads as everywhere, any other value is a number or a string. */
export function valued(field: string, value: string): Piece[] {
  if (/^(?:http\.)?(?:response\.)?status(?:_code|Code)?$/.test(field) && statusInk(value)) return [{ text: value, ink: statusInk(value) }];
  if (/^(?:level|severity)$/.test(field) && levelInk(value)) return [{ text: value, ink: levelInk(value) }];
  const pieces = /^(?:.*\.)?(?:version|release)$/.test(field) ? readName(value, "release") : /^[-+]?\d+(?:\.\d+)?\D*$/.test(value) ? null : readName(value);
  // `state=timed_out` is a value like any other: one word has no parts to read.
  if (pieces && !/\s/.test(value) && pieces.some(({ ink }) => ink && ink !== "job-name")) return pieces;
  return [{ text: value, ink: /^"?(?:[<>]=?)?-?\d/.test(value) ? "log-number" : "log-string" }];
}

/** One log line: what was called and what was answered, where, how long, and the value of each field. Ids and the names of fields step back. A payload in it is read as a payload. */
export function readLog(text: string): Piece[] {
  const at = text.search(PAYLOAD);
  if (at >= 0) return [...(at ? readLog(text.slice(0, at)) : []), ...readJson(text.slice(at))];
  const from = text.search(STATEMENT);
  if (from >= 0) return [...(from ? readLog(text.slice(0, from)) : []), ...readStatement(text.slice(from))[0]!];
  return cut(text, LOG, ({ 0: all, groups = {} }) => {
    if (groups.called) return [...(readName(groups.called) ?? [{ text: groups.called }]), { text: groups.then ?? "" }, { text: groups.answered ?? "", ink: statusInk(groups.answered ?? "") }];
    if (groups.status) return [{ text: groups.said ?? "" }, { text: groups.status, ink: statusInk(groups.status) }];
    if (groups.error) return [{ text: all, ink: "error" }];
    if (groups.header) return [{ text: all, ink: "log-field" }];
    if (groups.job || groups.file || groups.word || groups.url || groups.path || groups.version) return readName(all) ?? [{ text: all }];
    if (groups.field) return [{ text: `${groups.field}=`, ink: "log-quiet" }, ...valued(groups.field, groups.value ?? "")];
    return [{ text: all, ink: groups.quoted ? "log-string" : groups.id ? "log-quiet" : "log-number" }];
  });
}

const BLANK = /(<\w+>|\{\w+\})/;
/** The shape of many lines, each blank by its name in the ink of what varies. What is around one is read as in the lines themselves, with a figure in its place: `mail.` is the family of a job, and `v7.` begins a version. */
export function readShape(shape: string): Piece[] {
  const parts = shape.split(BLANK).map((text, i) => ({ isBlank: i % 2 === 1, text: i % 2 === 0 ? text : text === "<any>" ? "*" : text.slice(1, -1) }));
  let rest = readLog(parts.map(({ isBlank, text }, i) => (isBlank ? (/\bv[\d.]+$/.test(parts[i - 1]!.text) ? "0" : "x").repeat(text.length) : text)).join(""));
  return parts.flatMap(({ isBlank, text }) => { const [here, after] = cutAt(rest, text.length); rest = after; return isBlank ? [{ text, ink: "log-varies" as const }] : here; }).filter(({ text }) => text);
}

const WORDS = new RegExp(`(${TYPED})`);
/** The search as it is typed, its fields and their values in the colours of a log line, and `loud` words that mean something by themselves. Nothing is added or lost: the cursor sits on it. */
export function readSearch(text: string, loud: readonly string[] = []): Piece[] {
  return text.split(WORDS).flatMap((piece): Piece[] => {
    const term = TERM.exec(piece);
    if (!term) return piece ? [loud.includes(piece) ? { text: piece, ink: "error" } : { text: piece }] : [];
    const [, field, sign, value] = term as unknown as [string, string, string, string];
    const parts: Piece[] = [{ text: field, ink: "log-field" }, { text: sign, ink: "log-quiet" }, ...valued(field, value)];
    return parts.filter((part) => part.text);
  });
}
