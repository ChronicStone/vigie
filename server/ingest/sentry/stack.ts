// From Loglane (MIT), see THIRD_PARTY_NOTICES.md.
import type { Json } from "./envelope.ts";

// A stack trace is printed the way its own runtime prints it, because that text is what issues are grouped by and what an
// issue's page shows. Source lines and local variables are left out.

const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((item): item is Json => Boolean(item) && typeof item === "object") : []);

export const MAX_FRAMES = 50;
const PYTHON = "python";
const JVM: ReadonlySet<string> = new Set(["java", "kotlin", "scala", "groovy"]);

function frameLine(frame: Json, platform: string): string {
  const file = text(frame.abs_path) || text(frame.filename) || text(frame.module) || "<anonymous>";
  const name = text(frame.function) === "?" ? "" : text(frame.function);
  const line = typeof frame.lineno === "number" ? frame.lineno : undefined;
  if (platform === PYTHON) return `  File "${file}", line ${line ?? 0}, in ${name || "<module>"}`;
  if (JVM.has(platform))
    return `    at ${[text(frame.module), name].filter(Boolean).join(".")}(${text(frame.filename) || "Unknown Source"}${line === undefined ? "" : `:${line}`})`;
  const position = `${file}${line === undefined ? "" : `:${line}`}${typeof frame.colno === "number" ? `:${frame.colno}` : ""}`;
  return name ? `    at ${name} (${position})` : `    at ${position}`;
}

export function exceptionTitle(exception: Json): string {
  return [text(exception.type), text(exception.value)].filter(Boolean).join(": ");
}

/** From the outermost call to the one that failed. */
export function framesOf(exception: Json): Json[] {
  return list((exception.stacktrace as Json | undefined)?.frames);
}

function exceptionText(exception: Json, platform: string): string {
  const frames = framesOf(exception).slice(-MAX_FRAMES);
  if (platform === PYTHON)
    return [...(frames.length ? ["Traceback (most recent call last):"] : []), ...frames.map((frame) => frameLine(frame, platform)), exceptionTitle(exception)].join("\n");
  return [exceptionTitle(exception), ...frames.reverse().map((frame) => frameLine(frame, platform))].join("\n");
}

export function exceptionsOf(event: Json): Json[] {
  const { exception } = event;
  return Array.isArray(exception) ? list(exception) : list((exception as Json | undefined)?.values);
}

/** The whole chain. Sentry puts the exception that was caught last, and what caused it before it. */
export function stacktraceOf(event: Json): string | undefined {
  const chain = exceptionsOf(event).filter((exception) => framesOf(exception).length);
  if (!chain.length) return undefined;
  const platform = text(event.platform);
  if (platform === PYTHON) return chain.map((exception) => exceptionText(exception, platform)).join("\n\nDuring handling of the above exception, another exception occurred:\n\n");
  return chain
    .reverse()
    .map((exception, index) => (index ? "Caused by: " : "") + exceptionText(exception, platform))
    .join("\n");
}
