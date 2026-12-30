/**
 * What an app prints, heard where it leaves the process: `console`, what is written to `stdout` and `stderr`, and to the files 1
 * and 2. A logger that nobody here knows prints there too, so none has to be known. What the app writes is written as it was
 * asked, at once, and first: it is read afterwards, as a line, by its shape alone.
 *
 * One print is one line. `console` writes to `stdout`, which writes to a file: the first of them that the app called is heard,
 * and what is under it says what was really printed. A logger that `loggers.ts` hears has given its line before it prints it.
 */
import { builtin } from "./builtin.ts";
import { hasPrinted, isPrinting } from "./evlog.ts";
import { copied } from "./copied.ts";
import { aloneSince, countRequests } from "./in-hand.ts";
import { hears, isGiven, type Moment, moment, type Print, printed } from "./lines.ts";
import { place } from "./options.ts";
import { wasPrinted } from "./twice.ts";
import { quietly } from "./quietly.ts";
import { say } from "./say.ts";
import { isHead, timeIn } from "./shapes.ts";

type Called = (this: any, ...given: any[]) => any;
type Decoder = { write(bytes: Uint8Array): string };
const LONGEST = 1_000_000;
/** A line that was begun, and is not ended soon, is all there is of it. */
const PATIENCE = 100;

const isBun = () => Boolean(globalThis.process?.versions?.bun);
/** A command prints its result, for whoever asked for it. What its loggers write is of the app all the same. */
export const isOpen = () => hears() && (place().settled.console ?? !place().isCommand);

/** How many of those below are at work, one inside the other, and what the last one has printed. */
let depth = 0;
let shown: string[] | undefined;
const under = (chunk: unknown) => void (shown && typeof chunk === "string" && shown.push(chunk));
function inside<T>(print: () => T): T {
  depth++;
  try {
    return print();
  } finally {
    depth--;
  }
}

// What is written

type Held = { text: string; size: number; when: Moment };
/** Of each file, the end that has no end of line yet, and the letter that was cut in two. */
const held = new Map<number, Held>();
const decoders = new Map<number, Decoder>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** Before what this process has said leaves: a line that was just begun is let end, and what does not end is a line. */
const ended = (isNow = false) => (isNow ? endPieces() : held.size ? new Promise<void>((done) => void setTimeout(() => (endPieces(), done()), PATIENCE)) : undefined);
function endPieces(): void {
  for (const [fd, { text, size, when }] of held) {
    held.delete(fd);
    quietly(() => pieces(text, size, when));
  }
}

const ESCAPE = String.fromCharCode(27);
const DECORATION = new RegExp(`${ESCAPE}(?:\\[[\\d;:]*m|\\]8;[^\\u0007${ESCAPE}]*(?:\\u0007|${ESCAPE}\\\\))`, "g");
/** One that is written over again, as a bar that fills or a wheel that turns, is a drawing for whoever looks at the terminal. */
const isDrawn = (row: string) => row.includes(ESCAPE) || row.includes("\r");
const SAYS_SOMETHING = /[\p{L}\p{N}]/u;
function rowsOf(text: string): string[] {
  const rows = (text.includes(ESCAPE) ? text.replace(DECORATION, "") : text).split("\n");
  return rows.map((row) => (row.endsWith("\r") ? row.slice(0, -1) : row)).filter((row) => !isDrawn(row));
}
const isRecord = (row: string) => row.startsWith("{") && row.endsWith("}");
/** Each JSON is a line, and so is each row that begins as one when the first did. Anything else that comes together is one: a stack, an object over many rows. */
function pieces(text: string, size: number, when: Moment): void {
  if (size > LONGEST) return void printed({ text: "", size }, when);
  const isKnown = isGiven(text);
  if (isKnown === true) return;
  const all: string[] = [];
  let hasHeads = false;
  let isOne = false;
  for (const row of rowsOf(text)) {
    const isNew = !isOne && !/^\s/.test(row) && (isRecord(row) || (hasHeads && isHead(row)) || !all.length || isRecord(all.at(-1)!));
    if (!isNew && all.length) {
      all[all.length - 1] += `\n${row}`;
      continue;
    }
    if (!all.length) [hasHeads, isOne] = [isHead(row), row === "{"];
    all.push(row);
  }
  const said = all.filter((one) => SAYS_SOMETHING.test(one));
  // The first of them is why they are written now. With one request in hand since then, all are of it.
  const since = said.length > 1 ? aloneSince() : undefined;
  const isOneOf = since !== undefined && (timeIn(said[0]!) ?? 0) >= since ? 1 : said.length;
  for (const one of said) {
    const isUnsure = isKnown || isGiven(one);
    if (isUnsure !== true) wasPrinted({ text: one, size: one.length, isOneOf, ...(isUnsure && { isUnsure: true }) }, when);
  }
}

const TEXT = new Set([undefined, null, "utf8", "utf-8", "UTF-8", "ascii"]);
const bytesOf = (chunk: ArrayBufferView) => new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
/** Bytes that are no text are not read: a command may write a picture to its caller. */
function textOf(fd: number, chunk: unknown, encoding?: unknown): string | undefined {
  if (typeof chunk === "string") return typeof encoding !== "string" || TEXT.has(encoding) ? chunk : undefined;
  if (!ArrayBuffer.isView(chunk)) return undefined;
  const bytes = bytesOf(chunk);
  const { StringDecoder } = builtin("node:string_decoder")!;
  if (!decoders.has(fd)) decoders.set(fd, new StringDecoder("utf8"));
  const text = decoders.get(fd)!.write(bytes);
  if (!text.includes("\0") && (text.match(/\uFFFD/g)?.length ?? 0) * 20 <= text.length) return text;
  decoders.delete(fd);
  return undefined;
}
/** One that is too long to be kept is not read either: that would hold the app. */
function wroteLong(fd: number, bytes: Uint8Array, now: Moment): void {
  decoders.delete(fd);
  if (bytes.subarray(0, 1_000).includes(0)) return;
  const { size = 0, when = now } = held.get(fd) ?? {};
  const all = { text: "", size: size + bytes.length, when };
  held.delete(fd);
  if (bytes.at(-1) === 10) pieces("", all.size, when);
  else hold(fd, all);
}
function wrote(fd: number, chunk: unknown, encoding: unknown, now: Moment): void {
  if (ArrayBuffer.isView(chunk) && chunk.byteLength > LONGEST) return wroteLong(fd, bytesOf(chunk), now);
  let text = textOf(fd, chunk, encoding);
  if (!text) return;
  const before = held.get(fd);
  const end = text.lastIndexOf("\n") + 1;
  const [size, when] = [(before?.size ?? 0) + (end || text.length), before?.when ?? now];
  const whole = size > LONGEST ? "" : (before?.text ?? "") + (end ? text.slice(0, end) : text);
  if (!end) return hold(fd, { text: whole, size, when });
  held.delete(fd);
  pieces(whole, size, when);
  text = text.slice(end);
  if (text) hold(fd, { text, size: text.length, when: now });
}
function hold(fd: number, one: Held) {
  held.set(fd, one);
  timer ??= setTimeout(() => {
    timer = undefined;
    endPieces();
  }, PATIENCE);
  (timer as { unref?(): void }).unref?.();
}

function hearStream(to: NodeJS.WriteStream, fd: number): void {
  const own = to.write as Called;
  // The app wrote it before us, to take something out of what it is given: only what comes out of it is heard.
  if (isBun() ? !["write", "writeFast"].includes(own.name) : Object.hasOwn(to, "write")) return hearBelow(to, fd);
  to.write = function (this: unknown, ...given: [unknown, unknown]) {
    if (depth || !isOpen()) {
      under(given[0]);
      return own.apply(this, given);
    }
    const when = moment();
    const isEvlog = isPrinting() && typeof given[0] === "string";
    const answer: unknown = inside(() => own.apply(this, given));
    quietly(() => {
      if (!isEvlog) return wrote(fd, given[0], given[1], when);
      const text = String(given[0]).trimEnd();
      hasPrinted(text, when, () => printed({ text, size: text.length }, when));
    });
    return answer;
  } as never;
}
type Low = { _write?: Called; _writev?: Called | null };
function hearBelow(to: NodeJS.WriteStream, fd: number): void {
  if (isBun()) return say(`\`process.${fd === 1 ? "stdout" : "stderr"}.write\` was replaced before Vigie started, and nothing says here what it prints, so its lines are not sent. Start Vigie before that.`);
  const low = to as unknown as Low;
  const { _write: write, _writev: many } = low;
  const heard = (chunk: unknown, encoding: unknown) => (depth || !isOpen() ? under(shown && ArrayBuffer.isView(chunk) && chunk.byteLength < LONGEST ? textOf(fd, chunk) : chunk) : void quietly(() => wrote(fd, chunk, encoding === "buffer" ? undefined : encoding, moment())));
  low._write = function (chunk, encoding, ...rest) {
    heard(chunk, encoding);
    return inside(() => write!.call(this, chunk, encoding, ...rest));
  };
  if (many) low._writev = function (all: { chunk: unknown; encoding: unknown }[], ...rest) {
    for (const { chunk, encoding } of all) heard(chunk, encoding);
    return inside(() => many.call(this, all, ...rest));
  };
}

/** What of it was written: a file that is full for a moment takes some, and is given the rest again. */
function partOf(chunk: unknown, [from, most]: unknown[], count: number): unknown {
  if (typeof chunk === "string") return count >= Buffer.byteLength(chunk) ? chunk : Buffer.from(chunk).subarray(0, count);
  if (!ArrayBuffer.isView(chunk)) return undefined;
  const { offset = 0 } = (typeof from === "object" && from !== null ? from : { offset: from ?? 0 }) as { offset?: number };
  return new Uint8Array(chunk.buffer, chunk.byteOffset + offset, Math.min(count, typeof most === "number" ? most : count));
}
/** `writeSync(fd, text, position, encoding)`. */
const encodingOf = (chunk: unknown, rest: unknown[]) => (typeof chunk === "string" ? rest[1] : undefined);
function hearFiles(): void {
  const fs = builtin("node:fs") as unknown as Record<"write" | "writeSync", Called>;
  const { write, writeSync } = fs;
  const heard = (fd: unknown) => (fd === 1 || fd === 2) && !depth && isOpen();
  const took = (fd: number, chunk: unknown, rest: unknown[], count: unknown, when: Moment) => void quietly(() => typeof count === "number" && count > 0 && wrote(fd, partOf(chunk, rest, count), encodingOf(chunk, rest), when));
  const ours = {
    writeSync(this: unknown, fd: number, chunk: unknown, ...rest: unknown[]) {
      if (!heard(fd)) return writeSync.call(this, fd, chunk, ...rest);
      const when = moment();
      const count: unknown = writeSync.call(this, fd, chunk, ...rest);
      took(fd, chunk, rest, count, when);
      return count;
    },
    write(this: unknown, fd: number, chunk: unknown, ...rest: unknown[]) {
      const done = rest.at(-1);
      if (typeof done !== "function" || !heard(fd)) return write.call(this, fd, chunk, ...rest);
      const when = moment();
      const more = rest.slice(0, -1);
      return write.call(this, fd, chunk, ...more, function (this: unknown, ...answer: unknown[]) {
        if (!answer[0]) took(fd, chunk, more, answer[1], when);
        return done.apply(this, answer);
      });
    },
  };
  for (const name of ["write", "writeSync"] as const) {
    // `promisify` finds on it how it answers.
    Object.defineProperties(ours[name], Object.getOwnPropertyDescriptors(fs[name]));
    fs[name] = ours[name];
  }
  // For an app that has them from `import`.
  (builtin("node:module") as { syncBuiltinESMExports?(): void } | undefined)?.syncBuiltinESMExports?.();
}

// What is given to `console`

const CONSOLE = { log: "log", info: "info", debug: "debug", warn: "warn", error: "error", trace: "trace" } as const;
const isOwn = (print: Called) => Function.prototype.toString.call(print).includes("[native code]");
/** What Vigie says to whoever runs the app, in either of its forms, and what evlog says of its own config. */
const OF_OURS = /^(?:\[(?:vigie|evlog)|vigie: )/i;

/** The one of Node shows where it was called, which would be here. This one shows it from `from` on, and is the same else. */
function tracing(from: () => object): Called {
  const { formatWithOptions } = builtin("node:util")!;
  const { WriteStream } = builtin("node:tty")!;
  const hasColors = () => (process.env.FORCE_COLOR === undefined ? process.stderr.isTTY && process.stderr.getColorDepth() > 2 : WriteStream.prototype.getColorDepth() > 2);
  return (...given) => {
    const told = { name: "Trace", message: formatWithOptions({ colors: hasColors() }, ...given), stack: "" };
    Error.captureStackTrace(told, from() as never);
    console.error(told.stack);
  };
}
function hearConsole(): void {
  const own = console as unknown as Record<string, Called>;
  for (const [name, level] of Object.entries(CONSOLE)) {
    const isTheirs = !isOwn(own[name]!);
    const print = name === "trace" && !isTheirs && !isBun() ? tracing(() => ours) : own[name]!;
    const hear = (given: unknown[], printedText: string, when: Moment, isEvlog: boolean) =>
      quietly(() => {
        if (typeof given[0] === "string" && OF_OURS.test(given[0])) return;
        if (isBun() && isTheirs) return say("`console` was replaced before Vigie started, and nothing says here what it prints, so its lines are not sent. Start Vigie before that.");
        // Bun prints it from within, so there it is said again, from a copy.
        const one = copied(given);
        const text = isBun() ? one.text() : printedText.trimEnd();
        const isUnsure = Boolean(text) && isGiven(text);
        if (!text || isUnsure === true) return;
        const all: Print = { ...(isUnsure && { isUnsure: true }), text, size: text.length + (one.given?.length ?? 0), level, isOfConsole: true, ...(one.given && { given: one.given, words: one.words }) };
        if (isEvlog) hasPrinted(text, when, () => printed(all, when));
        else wasPrinted(all, when);
      });
    const ours = function (this: unknown, ...given: unknown[]) {
      if (depth || !isOpen()) return print.apply(this, given);
      const [when, before] = [moment(), shown];
      // Bun shows where it was called. It is called last, which leaves nothing of ours there.
      if (isBun() && name === "trace") {
        hear(given, "", when, false);
        return print.apply(this, given);
      }
      const isEvlog = isPrinting();
      const texts: string[] = (shown = []);
      let answer: unknown;
      try {
        answer = inside(() => print.apply(this, given));
      } finally {
        shown = before;
      }
      hear(given, texts.join(""), when, isEvlog);
      return answer;
    };
    Object.defineProperty(ours, "name", { value: name, configurable: true });
    own[name] = ours;
  }
}

/** Once in a process, and in the thread that has them: what another prints comes through this one. */
export function hearExits(): void {
  const here = globalThis as unknown as Record<symbol, boolean>;
  const HEARD = Symbol.for("vigie.exits");
  if (here[HEARD] || !globalThis.process?.stdout || builtin("node:worker_threads")?.isMainThread === false) return;
  here[HEARD] = true;
  place().endPieces = ended;
  quietly(countRequests);
  // The console of Node writes to these, so it is after them that what it prints is known.
  quietly(() => hearStream(process.stdout, 1));
  quietly(() => hearStream(process.stderr, 2));
  quietly(hearFiles);
  quietly(hearConsole);
}
