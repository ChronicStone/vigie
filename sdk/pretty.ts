/** An event as somebody reads it in a terminal, while the app is being written: one line, what went wrong, and what was said in it. */
import { inOwnFiles } from "./files.ts";
import { summaryOf } from "./records.ts";

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

type Paint = (text: string) => string;
const plain: Paint = (text) => text;
const paint = (code: number): Paint => (text) => (process.env.NO_COLOR ? text : `\u001B[${code}m${text}\u001B[0m`);
const [bold, dim, red, green, yellow, cyan] = [paint(1), paint(2), paint(31), paint(32), paint(33), paint(36)];
const LEVELS: Record<string, Paint> = { debug: dim, trace: dim, info: cyan, warn: yellow, error: red, fatal: red };

/** What a visitor wrote is in it, and must not move the cursor of whoever reads. */
const shown = (text: string) => text.replace(/\p{Cc}/gu, (one) => (one === "\n" ? "\\n" : one === "\t" ? "\\t" : `\\x${one.charCodeAt(0).toString(16).padStart(2, "0")}`));
const written = (value: unknown) => (typeof value === "string" ? value : typeof value === "object" && value !== null ? JSON.stringify(value) : String(value));
const inOneLine = (value: unknown) => shown(isFields(value) ? Object.entries(value).flatMap(([name, one]) => (one === undefined || one === null ? [] : [`${name}=${written(one)}`])).join(" ") : written(value));
const timeOf = (value: unknown) => String(value).slice(11, 23);

const MOST_FRAMES = 6;
/** Where the app itself was, from its own folder. Without one, where the library was. */
function framesOf(stack: unknown): string[] {
  if (typeof stack !== "string") return [];
  const frames = inOwnFiles(stack).split("\n").filter((line) => /^\s*at /.test(line)).map((line) => shown(line.trim()).replaceAll("file://", "").replaceAll(`${process.cwd()}/`, ""));
  const own = frames.filter((frame) => !/node_modules|\(?(?:node|bun):|<anonymous>/.test(frame));
  return (own.length ? own : frames.slice(0, 2)).slice(0, MOST_FRAMES);
}
const MOST_CAUSES = 5;
function* errorOf(error: unknown): Generator<string> {
  if (!isFields(error)) return;
  for (const name of ["code", "why", "fix", "link"]) if (error[name] !== undefined) yield `${dim(`${name}:`)} ${inOneLine(error[name])}`;
  yield* framesOf(error.stack).map(dim);
  let { cause } = error;
  for (let deep = 0; cause !== undefined && cause !== null && deep < MOST_CAUSES; deep++) {
    const { name, message, stack, code } = isFields(cause) ? cause : ({} as Fields);
    yield `${dim("caused by:")} ${typeof message === "string" ? shown(`${written(name ?? "Error")}: ${message}${code === undefined ? "" : ` (${written(code)})`}`) : inOneLine(cause)}`;
    yield* framesOf(stack).slice(0, 2).map(dim);
    cause = isFields(cause) ? cause.cause : undefined;
  }
}

export function pretty(event: Fields): string {
  const { timestamp, level, service, environment: _, version: __, commitHash: ___, region: ____, method, path, status, duration, durationMs: _____, message, error, requestLogs, ...rest } = event;
  const how = LEVELS[String(level)] ?? plain;
  const answered = typeof status === "number" ? ` ${(status >= 400 ? red : green)(String(status))}` : "";
  const what = shown(method && path ? `${String(method)} ${String(path)}` : summaryOf({ ...event, status: undefined }));
  const head = `${dim(timeOf(timestamp))} ${how(String(level).toUpperCase())} ${cyan(`[${shown(String(service))}]`)} ${what}${answered}${duration ? ` ${dim(`in ${String(duration)}`)}` : ""}`;

  const entries: [string, string, string[]?][] = [];
  if (error !== undefined) entries.push(["error", bold(red(isFields(error) ? inOneLine(error.message ?? error) : inOneLine(error))), [...errorOf(error)]]);
  // The words of a request are not in its first line, which is about its address.
  if (method && path && message !== summaryOf({ ...event, message: undefined })) entries.push(["message", inOneLine(message)]);
  if (Array.isArray(requestLogs)) entries.push(["said", "", requestLogs.map((line: Fields) => `${dim(timeOf(line.timestamp))} ${(LEVELS[String(line.level)] ?? plain)(String(line.level))} ${inOneLine(line.message)}`)]);
  for (const [name, value] of Object.entries(rest)) if (value !== undefined && value !== null) entries.push([shown(name), inOneLine(value)]);

  const lines = entries.flatMap(([name, value, more = []], at) => {
    const isLast = at === entries.length - 1;
    return [`  ${dim(isLast ? "└─" : "├─")} ${cyan(`${name}:`)}${value && ` ${value}`}`, ...more.map((one) => `  ${dim(isLast ? " " : "│")}    ${one}`)];
  });
  return [head, ...lines].join("\n");
}
