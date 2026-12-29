import { ownNames } from "../../../server/lib/own-names.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import type { Lang } from "./highlighter.ts";
import type { Kind } from "./pixel.tsx";
import { readStack, type Ink, type Piece } from "./reading.ts";

/** What a name is of, when its text alone does not say: `api.paynest.com` reads like a job. `text`: words, never inked. A statement, a payload and a command are no names but languages, and are read by their grammar. */
export type NameOf = "address" | "cache" | "status" | "level" | "operation" | "release" | "error" | "column" | "type" | "text" | Lang;
/** What is said beside the icon of a kind. Not here: it is read from its text alone. */
const AS: Partial<Record<Kind, NameOf>> = { database: "sql", cache: "cache", provider: "address", issue: "error", release: "release", person: "text", agent: "text", bell: "text", alert: "text", message: "text", mail: "text", boards: "text", key: "text", steps: "text" };
export const asOf = (kind: Kind | undefined): NameOf | undefined => kind && AS[kind];
/** The same for a step or a box, which code has named, even beside the icon of an agent: "asks for find_order". Only a title is what people wrote. */
export const asStep = (kind: Kind | undefined): NameOf | undefined => { const as = asOf(kind); return as === "text" ? undefined : as; };

const LANGS = new Set<string>(["sql", "json", "bash", "ts"] satisfies Lang[]);
/** People name things of a database too: "Orders moved to the new table", "15 more". */
const STATEMENT = /^[\s(]*(?:--|\/\*|(?:SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|ALTER|DROP|TRUNCATE|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|SET|SHOW|COPY|VACUUM|ANALYZE|REFRESH|EXPLAIN|MERGE|CALL|LOCK|LISTEN|NOTIFY|VALUES|WHERE|select|insert|update|delete|with|create|alter|drop|truncate|begin|commit|rollback|savepoint|release|set|show|copy|vacuum|analyze|refresh|explain|merge|call|lock|listen|notify|values|where)\b)/;
/** `SELECT price`: a statement in two words, as a trace records it. */
const OPERATION = /^(SELECT|INSERT|UPDATE|UPSERT|DELETE|CREATE|ALTER|DROP|TRUNCATE|MERGE|COPY)( )([\w."$]+)$/;
/** The same as it is said: `select from price`. */
const SAID = /^((?:select|delete) from|(?:insert|upsert|merge) into|update|create|alter|drop|truncate|copy)( )([\w."$]+)$/;
const BETWEEN: Record<string, string> = { SELECT: " from ", DELETE: " from ", INSERT: " into ", UPSERT: " into ", MERGE: " into " };
/** `SELECT price` is said `select from price`, as the statement it stands for, and a release that is a commit in seven letters: one reading in a list, a trace, a rail and a title. Every other text is itself. */
export function said(text: string, of?: NameOf): string {
  if (of === "release") return shortRelease(text);
  const [, operation = "", , table = ""] = OPERATION.exec(text) ?? [];
  return operation && (of === "sql" || operation !== "DELETE") ? `${operation.toLowerCase()}${BETWEEN[operation] ?? " "}${table}` : text;
}
/** The language of a text: the one that was said, or JSON, which says so itself. */
export function langOf(text: string, of?: NameOf): Lang | null {
  if (!of && /^(?:SELECT\s.+\sFROM|INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM)\s/s.test(text)) return "sql";
  if (of === "sql" && (!STATEMENT.test(text) || SAID.test(text))) return null;
  if (of && LANGS.has(of)) return of as Lang;
  if (of || !/^(?:\{\s*"|\[\s*[[{"\d]).*[}\]]$/s.test(text) || text.length > 4_000) return null;
  try { JSON.parse(text); return "json"; } catch { return null; }
}

const LEVELS: Record<string, Ink> = ownNames({ fatal: "level-error", error: "level-error", warn: "level-warn", warning: "level-warn", info: "level-info", debug: "level-debug", trace: "level-debug" });
/** The ink of a level, however it is written. undefined: it is none that is known. */
export const levelInk = (level: string): Ink | undefined => LEVELS[level.toLowerCase()];

const METHODS: Record<string, Ink> = { GET: "http-get", POST: "http-post", PUT: "http-put", PATCH: "http-patch", DELETE: "http-delete", HEAD: "http-other", OPTIONS: "http-other" };
/** The ink of an HTTP method. undefined: it is none. */
export const methodInk = (method: string): Ink | undefined => (Object.hasOwn(METHODS, method) ? METHODS[method] : undefined);
/** The ink of what was answered: 200, 404, 500. undefined: it is no status. */
export const statusInk = (status: string | number): Ink | undefined => (/^[1-5]\d\d$/.test(String(status)) ? (["status-done", "status-done", "status-moved", "status-refused", "status-failed"] as const)[Number(String(status)[0]) - 1] : undefined);

/** Neighbours of one ink are one piece, and empty ones are none. */
function joined(pieces: readonly Piece[]): Piece[] {
  const all: Piece[] = [];
  for (const piece of pieces) {
    const last = all.at(-1);
    if (!piece.text) continue;
    if (last && last.ink === piece.ink) last.text += piece.text;
    else all.push({ ...piece });
  }
  return all;
}

const VARIES = /^(?::.+|\*+|\{.*\}|\[.*\]|<.*>|\d+|[0-9a-f]{8}-[0-9a-f-]{20,}|(?=[^\s]*\d)[0-9a-f]{12,})$/i;
/** `/v1/orders/:id/checkout`: what leads there steps back, what varies is orange, the last word is the name. */
function readPath(path: string): Piece[] {
  const [address = "", ...asked] = path.split(/(?=\?)/);
  const parts = address.split(/(\/)/).filter(Boolean);
  const last = parts.findLastIndex((part) => part !== "/");
  if (last < 0) return joined([{ text: path, ink: "path-name" }]);
  const pieces = parts.map((part, i): Piece => {
    if (part !== "/") return { text: part, ink: VARIES.test(part) ? "path-param" : i === last ? "path-name" : "path-part" };
    // After what varies, the last word keeps its slash: `:id/checkout` would read as one word.
    const closes = i === last - 1 && !VARIES.test(parts[last]!) && i > 0 && VARIES.test(parts[i - 1]!);
    return { text: part, ink: closes ? "path-name" : "path-part" };
  });
  return joined([...pieces, { text: asked.join(""), ink: "path-part" }]);
}

const NUMBERS = /^[\d.:,]+$/;
/** `gpt-5.5`, `python3.12`: the dot is in a number, so the name is one word. */
const NUMBERED = /^[^.:/]*\d\.\d[^.:/]*$/;
const HOST = /^(?:[a-z\d-]+\.)+(?:com|net|org|io|dev|app|cloud|fr|de|uk|eu|example|local|internal)$/i;
/** `api.` steps back and `paynest.example` is the name: the domain is what tells it from another. */
function readHost(host: string): Piece[] {
  const parts = host.split(".");
  // `co.uk` counts as one.
  const domain = NUMBERS.test(host) ? 0 : Math.max(0, parts.length - (/^(?:com?|org|gov|ac)$/.test(parts.at(-2) ?? "") && parts.at(-1)!.length === 2 ? 3 : 2));
  return [{ text: parts.slice(0, domain).map((part) => `${part}.`).join(""), ink: "host-part" }, { text: parts.slice(domain).join("."), ink: "host-name" }];
}

/** `order_7862`, a trace, a commit by itself: it is code, so it is in mono, and it has no parts to tell apart. */
const ID = /^(?:[a-z][a-z\d]{1,11}_(?=[a-z\d]*\d)|(?:usr|cus|acct|evt)_)[a-z\d]{4,}$/i;
const HEX = /^(?=.*\d)(?=.*[a-f])(?:[\da-f]{7,64}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;

const URL_OF = /^([a-z][a-z0-9+.-]*:\/\/)?([^/\s:?#]+)(:\d+)?( ?[/?#]\S*)?$/i;
/** An address, or a provider and the path it was asked for: `paynest.example /v1/charges`. */
function readAddress(text: string): Piece[] | null {
  const [, scheme = "", host = "", port = "", rest = ""] = URL_OF.exec(text) ?? [];
  if (!host || (!scheme && !port && !rest && !host.includes("."))) return null;
  const gap = rest.startsWith(" ") ? " " : "";
  return joined([{ text: scheme, ink: "host-part" }, ...readHost(host), { text: port, ink: "host-part" }, { text: gap }, ...(rest ? readPath(rest.slice(gap.length)) : [])]);
}

const CALL = /^([A-Z]{3,7})( +)(\S+)$/;
/** `Taxbox createQuote`: what a company was asked to do, by the name its own library gives it. */
const ASKED = /^([\p{Lu}\d][\p{L}\p{N}-]*(?: [\p{Lu}\d][\p{L}\p{N}-]*)*)( )([a-z]+(?:[A-Z_.]\w*)+)$/u;
/** `GET session:*`: a command of a cache, and its key. */
const CACHED = /^([A-Z]{2,14})( )([^\s/]+)$/;
/** The same once it is said, in small letters: beside a cache alone, or any two words would be one. */
const ASKS = /^([a-z]{2,14})( )([^\s/]+)$/;
const FILE = /^((?:[^\s:]*\/)?)([^\s/:]+\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|go|rb|rs|java|kt|php|cs|exs?|sql|css|html|json|ya?ml|toml|sh|webp|avif|png|jpe?g|gif|svg|woff2?|mp4))(?:(:)(\d+)((?::\d+)?))?$/;
/** `2.31.0`, `v7`, `2026.12.25-a41c7de`: a commit after it, joined or apart, is how the release was built. */
const VERSION = /^(v?\d+(?:\.\d+){1,3}|v\d+)((?:[-+ ]\S+)?)$/;
const CRON = /^(?=.*[\d*])(?:[\d*,/?LW#-]+|[A-Z]{3}(?:[-,][A-Z]{3})*)(?: (?:[\d*,/?LW#-]+|[A-Z]{3}(?:[-,][A-Z]{3})*)){4,5}$/;
const DOTTED = /^((?:[\p{L}\p{N}_$-]+[.:])*[\p{L}\p{N}_$-]+)([.:])([\p{L}\p{N}_$-]+)((?:\(\))?)$/u;
const ERROR = /^((?:[A-Z][\w$]*(?:Error|Exception|Fault|Timeout)|Error|[A-Z][A-Z\d]*(?:_[A-Z\d]+)+))(: )(.*)$/s;
/** The type of an error by itself, as a list of them says it. */
const FAULT = /^[A-Z][a-z][\w$]*(?:Error|Exception|Fault)$/;
const QUOTED = /('[^']*'|"[^"]*"|`[^`]*`|<[^<>\s]+>)/;
/** What failed, by its code, wherever a message says it: `ECONNRESET`, `CARD_DECLINED`, `DNSException`. */
const CODED = /((?<![\w./-])(?:E[A-Z\d]{4,}|[A-Z][A-Z\d]*(?:_[A-Z\d]+)+|[A-Z][A-Za-z\d]*[a-z](?:Error|Exception|Fault))(?![\w./-]))/;
const COUNTED = /((?<![\w.:/@-])\d+(?:[.,]\d+)*(?![\w:/@-]|\.\w))/;

/** `request_id`, `durationMs`, `CARD_DECLINED`: only code is written so. An iPhone and an eBay are brands. */
const WORD = /^(?:[a-z][a-z\d]*(?:_[a-z\d]+)+|[a-z]{2,}[a-z\d]*(?:[A-Z][a-z\d]+)+|[A-Z][A-Z\d]*(?:_[A-Z\d]+)+)$/;

const readKey = (key: string): Piece[] => key.split(/(:)/).map((part): Piece => ({ text: part, ink: part === ":" ? "cache-mark" : VARIES.test(part) ? "cache-param" : "cache-key" }));

/** A job, a queue, a schedule, a switch, a field: its family in blue, then the word that tells it from its neighbours. The one place that says how a job reads. */
function readJob(text: string): Piece[] | null {
  const [, family = "", dot = "", name = "", called = ""] = DOTTED.exec(text) ?? [];
  // `gpt-5.5` is a name with its version, and no family.
  if (/^\d+$/.test(name)) return null;
  // A class and what it does is code, and is read as in a stack: `PriceList.total`.
  if (/^\p{Lu}/u.test(family)) return joined([{ text: family, ink: "code-type" }, { text: dot, ink: "code-mark" }, { text: name, ink: "code-function" }, { text: called, ink: "code-mark" }]);
  return family ? joined([{ text: family, ink: "job-family" }, { text: dot, ink: "job-mark" }, { text: name, ink: "job-name" }, { text: called, ink: "job-mark" }]) : null;
}

/** `after 30000 ms`, `status 502`: a number between plain words. */
const counted = (piece: Piece): Piece[] => (piece.ink ? [piece] : piece.text.split(COUNTED).map((text, i): Piece => (i % 2 ? { text, ink: (/^[45]\d\d$/.test(text) && statusInk(text)) || "code-number" } : { text })));
/** `TypeError: Cannot read 'total' of undefined`: its type is what is wrong, what stands between quotes is a value. */
function readError(text: string): Piece[] | null {
  if (FAULT.test(text) || (WORD.test(text) && /^[A-Z]/.test(text))) return [{ text, ink: "error" }];
  const [, type = "", mark = "", says = text] = ERROR.exec(text) ?? [];
  const pieces = joined([{ text: type, ink: "error" }, { text: mark, ink: "code-mark" }, ...says.split(QUOTED).flatMap((part, i): Piece[] => (i % 2 ? [{ text: part, ink: "code-string" }] : part.split(CODED).flatMap((words, k): Piece[] => (k % 2 ? [{ text: words, ink: "error" }] : (readSentence(words) ?? [{ text: words }]).flatMap(counted)))))]);
  return pieces.some(({ ink }) => ink) ? pieces : null;
}

const NAMED = /(?:(?<![\w./:@-])|(?<=\w:)(?=\/[a-z:*{[]))([a-z][a-z\d+.-]*:\/\/[^\s,;"]*[^\s,;".)]|(?:[\w.-]+\/)+[\w-][\w.-]*\.(?:[cm]?[jt]sx?|vue|py|go|rb|php|css|html|json|ya?ml|sql)(?::\d+)*|(?:(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) )?\/[a-z:*{[][^\s,;"]*|[a-z][\w-]*[a-z\d](?:\.[a-z_][\w-]*)+|[a-z][a-z\d]*(?:_[a-z\d]+)+|[a-z]{2,}(?:[A-Z][a-z\d]+)+|[A-Z][A-Z\d]*(?:_[A-Z\d]+)+)(?![\w@/-])/g;
/** `parcelo.ship calls Parcelo exactly once`: a sentence stays in words, and the names of code in it are read. */
export function readSentence(text: string): Piece[] | null {
  const parts = text.split(NAMED);
  return parts.length < 2 ? null : joined(parts.flatMap((part, i): Piece[] => (i % 2 ? (readName(part) ?? [{ text: part }]) : [{ text: part }])));
}
/** Words with a name of code among them: only the name is in mono. */
export const isSentence = (pieces: readonly Piece[]) => pieces.some(({ ink }) => ink) && pieces.some(({ ink, text }) => !ink && /\p{L}/u.test(text));

/**
 * The name of something in code, in its parts: what it does, what leads to it, what varies, and the word that tells it from its neighbours.
 * null: it is a word of the language, or words that people wrote, and it stays as it is. `request_id` is a word of code: it is read as the last word of any name. No character is added or lost, except where `said` says so: `SELECT price` is `select from price`.
 */
export function readName(text: string, of?: NameOf): Piece[] | null {
  if (!text || text.length > 4_000) return null;
  // Somebody without a name is known by an id.
  if (of === "text") return ID.test(text) ? [{ text }] : null;
  if (of === "error" || (!of && ERROR.test(text))) return readError(text);
  // `Queries/min` is a pace, not a path.
  if (!of && /^[A-Z][a-z]+\/(?:min|s|h|day)$/.test(text)) return null;
  if (of === "column") return [{ text, ink: "sql-column" }];
  if (of === "type") return [{ text, ink: "code-type" }];
  if (of === "status") return statusInk(text) ? [{ text, ink: statusInk(text) }] : null;
  if (of === "level") return levelInk(text) ? [{ text, ink: levelInk(text) }] : null;
  if (of === "operation" && /^[a-z]\w*$/i.test(text)) return [{ text, ink: "call-operation" }];
  const [, operation = "", space = "", table = ""] = ((of === "sql" || /^[A-Z]|^\w+ (?:from|into) /.test(text)) && SAID.exec(said(text, of))) || [];
  if (operation) return joined([{ text: operation, ink: "sql-keyword" }, { text: space }, { text: table, ink: "sql-table" }]);
  const [, command = "", then = "", key = ""] = CACHED.exec(text) || (of === "cache" && ASKS.exec(text)) || [];
  if (command && (of === "cache" || (key.includes(":") && !/:\d+$/.test(key)))) return joined([{ text: command, ink: "cache-command" }, { text: then }, ...readKey(key)]);
  // What a company answered, and how it calls it: `429 THROTTLED`. `550 KB` is a size.
  const [, answered = "", apart = "", why = ""] = /^([1-5]\d\d)( )(?![KMGT]B$)([A-Z][A-Z\d_]+)$/.exec(text) ?? [];
  if (answered) return [{ text: answered, ink: statusInk(answered) }, { text: apart }, { text: why, ink: "job-name" }];
  // A line of .env, as a shell reads it.
  const [, variable = "", held = ""] = /^([A-Z][A-Z\d]*(?:_[A-Z\d]+)+)(=.*)$/.exec(text) ?? [];
  if (variable) return [{ text: variable, ink: "shell-option" }, { text: held, ink: "shell-rest" }];
  const alone = methodInk(text);
  if (alone) return [{ text, ink: alone }];
  // What was answered, or what somebody says of a route, comes after it: `GET /reset 404`, `POST /orders runs at most 20 queries`.
  const [, call = "", after = ""] = /^([A-Z]{3,7} \/\S*)( .+)$/s.exec(text) ?? [];
  if (methodInk(call.split(" ")[0]!)) return joined([...readName(call)!, { text: after, ink: statusInk(after.trim()) }]);
  const [, verb = "", gap = "", rest = ""] = CALL.exec(text) ?? [];
  const does = methodInk(verb);
  // A method stands before a path, an address, or the one word a provider gives to a call.
  if (does) return joined([{ text: verb, ink: does }, { text: gap }, ...(rest.startsWith("/") ? readPath(rest) : (readAddress(rest) ?? readName(rest) ?? [{ text: rest, ink: "path-name" as const }]))]);
  // A frame of a stack: the function, the file and its line.
  if (/^\s*at \S.*:\d+\)?$/.test(text)) return readStack(text)[0]!.pieces;
  const version = VERSION.exec(text);
  if (version && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(text) && (/^v|\..*\./.test(text) || of === "release")) return joined([{ text: version[1]!, ink: "release-version" }, { text: version[2]!, ink: "release-build" }]);
  if (of === "release") return /\s/.test(text) || !/\d/.test(text) ? null : [{ text, ink: "release-version" }];
  if (CRON.test(text)) return joined(text.split(/(\d[\d,/-]*|[A-Z]{3}(?:[-,][A-Z]{3})*)/).map((part, i): Piece => ({ text: part, ink: i % 2 ? "log-number" : "log-quiet" })));
  const [, company = "", to = "", operationOf = ""] = (of === "address" && ASKED.exec(text)) || [];
  if (company) return [{ text: company, ink: "call-company" }, { text: to }, { text: operationOf, ink: "call-operation" }];
  // A company and the path it was asked for, or a page and how it came: `load /products/:slug`.
  if (/^[^\s/]+ \/\S*$/.test(text)) { const at = text.indexOf(" ") + 1; return of === "address" || HOST.test(text.slice(0, at - 1)) ? readAddress(text) : joined([...(/^[a-z]+ /.test(text) ? [{ text: text.slice(0, at - 1), ink: "path-name" } as const, { text: " " }] : [{ text: text.slice(0, at) }]), ...readPath(text.slice(at))]); }
  // A metric, and which of its series.
  const [measured = "", which = ""] = text.split(/(?=, )/);
  if (which && /^\S+\.\S+$/.test(measured)) { const name = readJob(measured); return name && joined([...name, { text: text.slice(measured.length), ink: "job-mark" }]); }
  if (/\s/.test(text)) return readSentence(text);
  if (text.includes("@") || NUMBERS.test(text) || NUMBERED.test(text)) return null;
  // Node.js, Next.js: a product, not a file.
  if (!of && /^[A-Z][a-z]+\.js$/.test(text)) return null;
  const [, folder = "", file = "", mark = "", line = "", column = ""] = FILE.exec(text) ?? [];
  // `[id]` is what varies there too: `app/orders/[id]/page.tsx`.
  if (file) return joined([...folder.split(/(\[[^/]+\])/).map((part, i): Piece => ({ text: part, ink: i % 2 ? "path-param" : "code-comment" })), { text: file, ink: "code-file" }, { text: mark, ink: "code-mark" }, { text: line, ink: "code-number" }, { text: column, ink: "code-comment" }]);
  if (text.startsWith("/")) return readPath(text);
  if (of === "address" || /^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return readAddress(text);
  if (HEX.test(text) || ID.test(text)) return [{ text }];
  if (HOST.test(text.split(/[:/]/)[0]!)) return readAddress(text);
  if (text.includes("/")) return readPath(text);
  if (FAULT.test(text)) return [{ text, ink: "error" }];
  return WORD.test(text) || (of === "sql" && /^[a-z]\w+$/.test(text)) ? [{ text, ink: of === "sql" ? "sql-table" : "job-name" }] : readJob(text);
}

/** The same pieces, in two: before this letter, and from it on. */
export function cutAt(pieces: readonly Piece[], at: number): [Piece[], Piece[]] {
  const [before, after]: [Piece[], Piece[]] = [[], []];
  let from = 0;
  for (const piece of pieces) {
    const here = Math.min(piece.text.length, Math.max(0, at - from));
    if (here > 0) before.push({ ...piece, text: piece.text.slice(0, here) });
    if (here < piece.text.length) after.push({ ...piece, text: piece.text.slice(here) });
    from += piece.text.length;
  }
  return [before, after];
}

/** The parts of the name of a field, `vitals.`, `lcp`, `Element`: it goes on to the next line between two of them, never inside a word. */
export const partsOfField = (name: string): string[] => name.split(/(?<=[._])(?=[^._])|(?<=[a-z\d])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
