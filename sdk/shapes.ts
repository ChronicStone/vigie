/**
 * A line of any logger, read by the names that loggers give to its parts and never by whose it is: what says how bad it is,
 * what it says, when, of which part of the app and with which error. All the rest are its fields.
 */
type Fields = Record<string, unknown>;
export type Shape = { level?: string | number; message?: string; name?: string; error?: unknown; /** In milliseconds. */ time?: number; fields: Fields };

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const LEVELS = ["level", "severity", "lvl", "levelName", "level_name", "logLevel", "logLevelName", "log.level", "severityText", "severity_text", "@l"];
const MESSAGES = ["message", "msg", "@message", "@m", "messages", "body", "text", "event"];
const TIMES = ["time", "timestamp", "@timestamp", "ts", "@t", "date", "datetime"];
const NAMES = ["logger", "name", "category", "context", "scope", "module", "label", "channel", "log.logger"];
const ERRORS = ["err", "error", "exception"];
/** Where some keep the fields apart from what they say themselves. */
const APART = ["properties", "data", "metadata", "fields", "context", "extra"];
/** What a logger says of itself and of its process: the line has it already. */
const OF_ITSELF = ["pid", "hostname", "host", "v", "levelId", "level_value", "logLevelId", "sequence", "_logMeta", "_meta", "rawMessage", "hasData", "groups", "schema", "prefix", "trace_id", "span_id", "trace_flags"];

/** In tens, as pino and bunyan count, or from 0 for the worst to 7, as syslog does. */
const ofNumber = (level: number) => (level >= 10 ? level : ([60, 60, 60, 50, 40, 30, 30, 20][level] ?? 30));
const isLevel = (value: unknown): value is string | number => (typeof value === "string" && value.length > 0 && value.length < 20) || (typeof value === "number" && value >= 0 && value <= 100);
const textOf = (value: unknown): string => (typeof value === "string" ? value : (JSON.stringify(value) ?? String(value)));
function timeOf(value: unknown): number | undefined {
  const at = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : value instanceof Date ? value.getTime() : NaN;
  return at > 1e12 && at < 1e14 ? at : undefined;
}

/** Where tslog says how bad, when and by whom. */
const ABOUT = ["_logMeta", "_meta"];
function unpack(rest: Fields): void {
  const words: string[] = [];
  for (let at = 0; String(at) in rest; at++) {
    const one = rest[at];
    delete rest[at];
    if (isFields(one) && typeof one.stack !== "undefined" && typeof one.message === "string") rest.error ??= one;
    else if (isFields(one)) Object.assign(rest, { ...one, ...rest });
    else words.push(textOf(one));
  }
  rest.message ??= words.length ? words.join(" ") : (rest.error as Fields | undefined)?.message;
}
type Frame = { method?: string; fullFilePath?: string };
/** tslog has the error itself in it, or where it was, each step in parts. */
function wholeOf({ nativeError, ...error }: Fields): Fields {
  if (isFields(nativeError) && typeof nativeError.stack === "string") return nativeError;
  if (!Array.isArray(error.stack)) return error;
  const steps = (error.stack as Frame[]).map(({ method, fullFilePath = "" }) => `    at ${method && method !== "[undefined]" ? `${method} (${fullFilePath})` : fullFilePath}`);
  return { ...error, stack: [`${String(error.name ?? "Error")}: ${String(error.message)}`, ...steps].join("\n") };
}

/** Undefined: it has no level and no words that go with a time, so it is no line. An app may print JSON because that is its result. `isLine`: it was given as one. */
export function shapeOf(record: Fields, isLine = false): Shape | undefined {
  const rest: Fields = { ...record };
  const taken = <T>(names: readonly string[], is: (value: unknown) => T | undefined, from: Fields = rest): T | undefined => {
    for (const name of names) {
      if (!Object.hasOwn(from, name)) continue;
      const found = is(from[name]);
      if (found === undefined) continue;
      delete from[name];
      return found;
    }
    return undefined;
  };
  const level = (from: Fields) => taken(LEVELS, (value) => (isLevel(value) ? value : undefined), from);
  // Some say it a step further in: `log: { level }`, `_meta: { logLevelName }`, `context: { logLevel }`.
  let how = level(rest);
  for (const name of ["log", ...ABOUT, "context"]) {
    const inside = rest[name];
    if (how !== undefined || !isFields(inside)) continue;
    const copy = { ...inside };
    how = level(copy);
    if (how !== undefined) rest[name] = copy;
  }
  // tslog gives what it was called with one by one: `log.info("Card refused", { order }, error)`.
  if ("0" in rest) unpack(rest);
  // What stands around each value, with the value between: LogTape.
  const isTemplate = "rawMessage" in rest;
  const message = taken(MESSAGES, (value) => (typeof value === "string" ? value : Array.isArray(value) ? value.map(textOf).join(isTemplate ? "" : " ") : undefined));
  const about = ABOUT.map((one) => rest[one]).find(isFields) ?? {};
  const time = taken(TIMES, timeOf) ?? timeOf(about.date);
  if (!isLine && (how === undefined ? message === undefined || time === undefined : message === undefined && time === undefined)) return undefined;
  let name = taken(NAMES, (value) => (typeof value === "string" ? value : Array.isArray(value) && value.length && value.every((one) => typeof one === "string") ? value.join(".") : undefined));
  const error = taken(ERRORS, (value) => (isFields(value) && (typeof value.stack === "string" || typeof value.message === "string") ? wholeOf(value) : undefined));
  name ??= typeof about.name === "string" ? about.name : undefined;
  for (const one of OF_ITSELF) delete rest[one];
  let fields = rest;
  for (const one of APART) {
    const { [one]: inside, ...others } = fields;
    if (isFields(inside)) fields = { ...inside, ...others };
  }
  // LogLayer says it beside its fields and in them.
  if (error) for (const one of ERRORS) if (isFields(fields[one]) && (fields[one] as Fields).stack === error.stack) delete fields[one];
  return { fields, ...(how !== undefined && { level: typeof how === "number" ? ofNumber(how) : how }), ...(message !== undefined && { message }), ...(name !== undefined && { name }), ...(error !== undefined && { error }), ...(time !== undefined && { time }) };
}

const HOW = "trace|debug|verbose|info|log|notice|warn|warning|error|err|fatal|critical|crit|alert|emerg|emergency";
/** As three letters, in a column. */
const SHORT = "TRC|DBG|INF|WRN|FTL";
/** Before its level, a line may say when, in which process and of what: numbers, dates, signs, and names in brackets. */
const BEFORE = "(?:[^\\p{L}\\n]|\\d\\w*|[TZ](?=[\\d\\s\\]]|$)|\\b(?:AM|PM|UTC|GMT)\\b|\\[[^\\]\\n]{1,60}\\])*?";
const SAYS = new RegExp(`^${BEFORE}(?:level=)?\\b(?:(${HOW.toUpperCase()}|${SHORT})\\b|(${HOW})(?=\\s*[\\]:|]|\\s{2,}| - |\\s+\\w+=)|(Error|Warning)(?=:))`, "u");
/** The level of a text, where it is plainly written. A word in a sentence is none: `error connecting` says nothing of how bad it is. */
export function levelIn(text: string): string | undefined {
  const found = SAYS.exec(text.slice(0, 160));
  return found ? (found[1] ?? found[2] ?? found[3])!.toLowerCase() : undefined;
}
/** A text without what stands before its words. */
export const wordsIn = (text: string): string => { const found = SAYS.exec(text.slice(0, 160)); return (found ? text.slice(found[0].length).replace(/^[\s\]:|-]+/, "") : text).trim(); };
/** Whether a text begins as a line of a log does: with when it was, or with how bad it is. */
export const isHead = (text: string): boolean => /^\W{0,3}(?:\d{4}-\d\d-\d\d|\d{1,2}[/:.]\d\d[/:.]\d\d)/.test(text) || levelIn(text) !== undefined;

const PAIR = /([\w.@-]+)=("(?:[^"\\]|\\.)*"|[^\s"]*)(?:\s+|$)/y;
/** `level=warn msg="Card refused" order=7`: a line that is pairs from its beginning to its end. */
export function pairsOf(text: string): Fields | undefined {
  if (!/^[\w.@-]+=/.test(text) || text.length > 100_000) return undefined;
  const all: Fields = {};
  for (PAIR.lastIndex = 0; PAIR.lastIndex < text.length; ) {
    const [, name, value] = PAIR.exec(text) ?? [];
    if (!name) return undefined;
    all[name] = value!.startsWith('"') ? value!.slice(1, -1).replace(/\\(.)/g, "$1") : value !== "" && Number.isFinite(Number(value)) && String(Number(value)) === value ? Number(value) : value;
  }
  return Object.keys(all).length > 1 ? all : undefined;
}
/** When a line that is one JSON was said. */
export function timeIn(text: string): number | undefined {
  try {
    return text.startsWith("{") ? shapeOf(JSON.parse(text) as Fields)?.time : undefined;
  } catch {
    return undefined;
  }
}
