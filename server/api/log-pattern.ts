import { asJob, asJobSql, eitherWord } from "../lib/job-word.ts";
import { ANY, shapesBehind } from "../lib/pattern-merge.ts";

/** The words that take the place of what changes from one line to the next, so that lines of one shape count together. */
const PLACES: readonly (readonly [RegExp, string])[] = [
  [/\{.*\}/g, "<json>"],
  [/"[^"]*"/g, "<text>"],
  [/[\w.+-]+@[\w-]+\.[\w.]+/g, "<email>"],
  [/\b(?:[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-fA-F]{12,}|[a-z]{2,5}_[A-Za-z0-9]{8,})\b/g, "<id>"],
  [/\b\d+(?:\.\d+)? ?ms\b/g, "<ms>"],
  [/\b\d+(?:\.\d+)? ?s\b/g, "<s>"],
];
const NUMBER: readonly [RegExp, string] = [/\b\d+(?:[.,:]\d+)*\b/g, "<n>"];
/**
 * The store looks for these two in time that grows with the line alone. A regular expression here starts again at each
 * bracket and each letter, and a visitor can write a line of nothing else. Both find what theirs in `PLACES` does.
 */
const AT_ONCE = new Map<string, (text: string) => string>([
  ["<json>", (text) => text.replace(/[^\n\r\u2028\u2029]+/g, (line) => {
    const [from, to] = [line.indexOf("{"), line.lastIndexOf("}")];
    return from >= 0 && to > from ? `${line.slice(0, from)}<json>${line.slice(to + 1)}` : line;
  })],
  ["<email>", (text) => {
    if (!text.includes("@")) return text;
    const [before, after] = [/[\w.+-]+/g, /@[\w-]+\.[\w.]+/y];
    let [out, done] = ["", 0];
    for (let found = before.exec(text); found; found = before.exec(text)) {
      after.lastIndex = before.lastIndex;
      if (!after.test(text)) continue;
      out += `${text.slice(done, found.index)}<email>`;
      done = before.lastIndex = after.lastIndex;
    }
    return out + text.slice(done);
  }],
]);
const ROUTE = " <route>";
const CALL = "<method> <path> <status> in <ms>";
const LOUD = new Set(["warn", "error", "fatal"]);

/** Enough of a line to know it by: some hold a whole document. */
const READ = 2000;

export interface Shaped { body: string; template: string; kind: string; level: string; /** What an event without a word is told by: `page.viewed`. */ operation?: string; route?: string }

/** For the test that holds both to the same answer. */
export const bothWays = (word: string, text: string) => [PLACES.find(([, place]) => place === word)!, AT_ONCE.get(word)!].map((way) => (typeof way === "function" ? way(text) : text.replace(way[0], way[1])));

/** The shape of a line. Calls that went well are one shape; one that did not keeps its route and its status, which is what you look for. */
export const patternOf = (line: Shaped) => (line.kind === "task" ? asJob(shapeOf(line)) : shapeOf(line));
function shapeOf({ body: whole, template, kind, level, operation, route }: Shaped) {
  if (template) return template;
  if (!whole && operation) return `${operation}${route ? ROUTE : ""}`;
  const body = whole.slice(0, READ);
  const request = kind === "request";
  if (request && !LOUD.has(level)) return CALL;
  return [...PLACES, ...(request ? [] : [NUMBER])].reduce((text, [shape, word]) => AT_ONCE.get(word)?.(text) ?? text.replace(shape, word), body);
}

const quoted = (text: string) => `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const replacing = (from: string, places: typeof PLACES) => places.reduce((sql, [shape, word]) => `replaceRegexpAll(${sql}, ${quoted(shape.source)}, ${quoted(word)})`, from);
const BODY = `substringUTF8(Body, 1, ${READ})`;
/** The same, computed by the store for the lines it got before Vigie wrote their shape down. */
const SHAPE = `multiIf(BodyTemplate != '', BodyTemplate, Body = '' AND Operation != '', concat(Operation, if(Route = '', '', '${ROUTE}')), Kind = 'request' AND SeverityText NOT IN ('warn', 'error', 'fatal'), ${quoted(CALL)}, Kind = 'request', ${replacing(BODY, PLACES)}, ${replacing(BODY, [...PLACES, NUMBER])})`;

export const PATTERN = `if(Kind = 'task', ${asJobSql(SHAPE)}, ${SHAPE})`;

/** Whether a line has the shape that was chosen, for the store. An old link may say "task" of a job. */
export function patternSql(pattern: string, params: Record<string, unknown>) {
  const has = (name: string, shape: string) => {
    params[name] = shape.includes(ANY) ? shapesBehind(shape) : shape;
    return shape.includes(ANY) ? `match(${PATTERN}, {${name}:String})` : `${PATTERN} = {${name}:String}`;
  };
  const job = asJob(pattern);
  return job === pattern ? has("pattern", pattern) : `(${has("pattern", pattern)} OR (Kind = 'task' AND ${has("patternOfJob", job)}))`;
}
/** The same, for a line that arrives. */
export function hasPattern(chosen: string) {
  const has = (shape: string) => {
    if (!shape.includes(ANY)) return (line: Shaped) => patternOf(line) === shape;
    const behind = new RegExp(shapesBehind(shape));
    return (line: Shaped) => behind.test(patternOf(line));
  };
  const [plain, ofJob] = [has(chosen), has(asJob(chosen))];
  return (line: Shaped) => (line.kind === "task" ? ofJob(line) : plain(line));
}

/** What an app that logs with a template sends beside the line, by the name its library gives it. */
const SENT = ["log.template", "messageTemplate", "message_template", "message.template", "{OriginalFormat}"];
export const templateSent = (attributes: Record<string, string>) => attributes[SENT.find((name) => attributes[name]) ?? ""]?.slice(0, READ) ?? "";

/** The places of a shape, in order: how each is found in the line, or which field holds it. */
export type Place = { word: string; column?: string };
export function placesOf(pattern: string): { places: Place[]; reads: string | null } {
  if (pattern === CALL) return { reads: null, places: [{ word: "method", column: "Method" }, { word: "path", column: "Route" }, { word: "status", column: "toString(Status)" }, { word: "ms", column: "toString(round(DurationMs))" }] };
  if (pattern.endsWith(ROUTE)) return { reads: null, places: [{ word: "route", column: "Route" }] };
  const named = [...pattern.matchAll(/\{([\w.]+)\}/g)].map(([, name]) => name!);
  if (named.length) return { reads: null, places: named.map((word) => ({ word, column: `LogAttributes[${quoted(word)}]` })) };
  const finds = new Map<string, string>([...PLACES, NUMBER].map(([shape, word]) => [word, shape.source.replaceAll("\\b", "")]));
  finds.set(ANY, "[^ ]+");
  const parts = pattern.split(/(<\w+>)/);
  const places = parts.filter((part, i) => i % 2 && finds.has(part)).map((part): Place => ({ word: part.slice(1, -1) }));
  return { places, reads: `^${eitherWord(parts.map((part, i) => (i % 2 && finds.has(part) ? `(${finds.get(part)!.replace(/\((?!\?)/g, "(?:")})` : part.replace(/[\\.+*?()|[\]{}^$]/g, "\\$&"))).join(""))}` };
}
