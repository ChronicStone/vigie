/** What an app prints, whoever wrote it: each logger there is, one that nobody knows, `console`, and what is written to the terminal by hand. */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const app = join(root, "test/fixtures/printing.mjs");
const alone = mkdtempSync(join(tmpdir(), "vigie-prints-"));
afterAll(() => rmSync(alone, { recursive: true, force: true }));

type Event = Record<string, any>;
async function live(command: string[], more: Record<string, string> = {}, cwd = root, isThere = true) {
  const vigie = standIn();
  try {
    const run = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_SERVICE: "shop", ROARR_LOG: "true", ...(isThere && { VIGIE_URL: vigie.url }), ...more }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [printed, wrong] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
    if (await run.exited) throw new Error(wrong || printed);
    const lines = vigie.events as Event[];
    return { printed, wrong, lines, all: JSON.stringify(lines) + vigie.logs(), about: (words: string) => lines.filter(({ message = "" }) => message.includes(words)), /** `pino inside`, and not `loglayer, pino inside`. */ by: (logger: string, where: string) => lines.filter(({ message }) => message.includes(`${logger} ${where}`) && !message.includes(`, ${logger} ${where}`)) };
  } finally {
    await vigie.stop();
  }
}
type Heard = Awaited<ReturnType<typeof live>>;
const node = ["node", "--import", "@vigiejs/sdk/register", app];
const bun = [process.execPath, "--preload", "@vigiejs/sdk/register", app];
let file: Promise<string> | undefined;
async function inOneFile() {
  const outfile = join(alone, "shop");
  const { success, logs } = await Bun.build({ entrypoints: [app.replace(".mjs", "-one.mjs")], compile: { outfile }, external: ["dtrace-provider"], throw: false });
  if (!success) throw new Error(logs.join("\n"));
  return outfile;
}
const WAYS: Record<string, (more: Record<string, string>, isThere?: boolean) => Promise<Heard>> = {
  "Node.js": (more, isThere) => live(node, more, root, isThere),
  Bun: (more, isThere) => live(bun, more, root, isThere),
  "one compiled file": async (more, isThere) => live([await (file ??= inOneFile())], { IN_ONE_FILE: "1", ...more }, alone, isThere),
};
/** Each is run once, whoever asks. */
const runs = new Map<string, Promise<Heard>>();
function heardOn(way: string, more: Record<string, string>): Promise<Heard> {
  const name = JSON.stringify([way, more]);
  if (!runs.has(name)) runs.set(name, WAYS[way]!(more));
  return runs.get(name)!;
}

/** `order`: it is a field, and not only in the words. */
const LOGGERS: Record<string, { level?: string; order?: false; logger?: string }> = {
  console: { logger: "console" },
  "console.warn": { level: "warn", logger: "console" },
  pino: {},
  "pino, later": {},
  "pino, pretty": {},
  "pino, pretty in a worker": {},
  winston: {},
  bunyan: { logger: "mails" },
  consola: { order: false },
  "tslog, json": {},
  "tslog, pretty": { order: false },
  "logtape, json": { logger: "json" },
  "logtape, text": { level: "warn", order: false },
  evlog: {},
  log4js: { order: false },
  loglevel: { level: "warn", logger: "console" },
  signale: { order: false },
  roarr: {},
  debug: { order: false },
  npmlog: { order: false },
  "loglayer, console": { level: "warn", logger: "console" },
  "loglayer, structured": { level: "warn" },
  "loglayer, pino": { level: "warn" },
  "loglayer, consola": { level: "warn", order: false },
  "of the shop, json": { level: "warn", logger: "till.front" },
  "of the shop, text": { level: "warn", order: false },
};
describe.each(Object.keys(WAYS))("what an app prints, under %s", (way) => {
  const isAlone = way === "one compiled file";
  // A worker is a file beside the app, and there is none.
  const names = Object.keys(LOGGERS).filter((name) => !isAlone || !name.endsWith("worker"));

  test.each(names)("%s: each line once, with its level and what it holds", async (name) => {
    const { level = "info", order, logger } = LOGGERS[name]!;
    const heard = await heardOn(way, { WHAT: "loggers" });
    const [first, second, ...more] = [...heard.by(name, "inside"), ...heard.by(name, "outside")];
    expect(more).toEqual([]);
    for (const line of [first, second]) expect(line).toMatchObject({ level, service: "shop", ...(order !== false && { order: 7 }), ...(logger && { logger }) });
    expect([first!.trace_id, second!.trace_id]).toEqual([expect.stringMatching(/^[0-9a-f]{32}$/), undefined]);
  }, 60_000);

  test("nothing else, and nothing of Vigie", async () => {
    const heard = await heardOn(way, { WHAT: "loggers" });
    expect(heard.lines).toHaveLength(names.length * 2);
    expect(heard.about("loglayer, structured inside")[0]).toMatchObject({ "exception.type": "Error", "exception.message": "late" });
  }, 60_000);

  test("what is written by hand: pieces, stacks, pairs and bytes", async () => {
    const { lines } = await heardOn(way, { WHAT: "awkward" });
    const said = lines.map(({ level, message }) => `${level}: ${message.split("\n")[0]}`);
    expect(said).toEqual(["info: in one piece", "info: a café is paid", "info: no end to it", "info: written later", "info: by its bytes", "info: first of two", "warn: second of two", "info: {", "error: Out of cups", "info: on stderr, and well", "error: Card refused", 'info: {"log.size":1250001}', "info: with an answer"]);
    expect(lines.find(({ message }) => message === "Out of cups")).toMatchObject({ "exception.type": "Error", "exception.stacktrace": expect.stringContaining("awkward") });
    expect(lines.find(({ message }) => message === "Card refused")).toMatchObject({ order: 7 });
  }, 60_000);

  test("what it takes out does not leave it, and nothing of it is called for that", async () => {
    const { all, wrong, about, lines } = await heardOn(way, { WHAT: "masks" });
    expect(lines.filter((line) => JSON.stringify(line).includes("raw-")).map(({ message }) => message)).toEqual([]);
    expect(all).not.toContain("raw-");
    // Once by `console`, for what says itself in its own way.
    expect(wrong).toContain("ASKED 1 0\n");
    expect(about("logtape paid by")[0]).toMatchObject({ card: "***", order: 7 });
    expect(about("evlog paid")[0]).toMatchObject({ order: 7 });
    for (const words of ["basket", "buyer", "round", "throws", "big", "now"]) expect(about(words)).toEqual([expect.objectContaining({ message: words, order: 7 })]);
    expect(about("ann paid")[0]).toMatchObject({ message: expect.stringMatching(/^ann paid 7 of \{ cups: 2 \}\.$/) });
    expect(about("a record")).toEqual([expect.objectContaining({ level: "warn", logger: "till", order: 7 })]);
    expect(lines.find(({ paid }) => paid)).toMatchObject({ order: 7 });
    expect(about("many")[0]!.message).toContain("cups");
    expect(about("failed")).toEqual([expect.objectContaining({ level: "error", message: "failed", "exception.type": "RangeError", "exception.message": "too many", error: expect.objectContaining({ code: "E_CUPS", cause: expect.objectContaining({ message: "no more cups" }) }) })]);
    expect(about("alone")).toEqual([expect.objectContaining({ level: "error", message: "alone", "exception.type": "TypeError" })]);
  }, 60_000);

  test("the kind of a refusal and none of its words, and all of a failure", async () => {
    const { all, about, lines } = await heardOn(way, { WHAT: "refusals" });
    expect(all).not.toContain("Lovelace");
    expect(lines.filter(({ message }) => /^Error( 409)?$/.test(message))).toHaveLength(4);
    const failures = lines.filter((line) => line["exception.message"] === "No stock");
    expect(failures.map(({ level }) => level)).toEqual(["error", "error", "warn", "error"]);
    for (const line of failures) expect(line["exception.stacktrace"]).toContain("refuse");
    expect(about("{}")).toEqual([]);
  }, 60_000);

  // With a job beside it, nobody can tell whose each one is, and a wrong request is worse than none.
  test("lines that a logger writes together are of their request when there was no other", async () => {
    const { about } = await heardOn(way, { WHAT: "together" });
    const [one, other, ...more] = about("tslog ").filter(({ message }) => /first|second/.test(message));
    expect([one, other].map((line) => line?.message)).toEqual(["tslog first", "tslog second"]);
    expect(one!.trace_id).toMatch(/^[0-9a-f]{32}$/);
    expect(other!.trace_id).toBe(one!.trace_id);
    expect(more).toHaveLength(2);
    // On Bun it writes each at once, so each says whose it is.
    for (const { trace_id } of more) expect(trace_id).toEqual(way === "Node.js" ? undefined : expect.stringMatching(/^[0-9a-f]{32}$/));
    expect(more.map(({ trace_id }) => trace_id)).not.toContain(one!.trace_id);
  }, 60_000);

  test("is printed as it was, byte for byte", async () => {
    const withVigie = await heardOn(way, { WHAT: "awkward" });
    const without = await WAYS[way]!({ WHAT: "awkward" }, false);
    expect(withVigie.printed).toBe(without.printed);
    expect(without.lines).toEqual([]);
  }, 60_000);

  test("`follow`: its loggers alone, or nothing", async () => {
    const [loggers, nothing] = await Promise.all([heardOn(way, { FOLLOW: '{"console":false}' }), heardOn(way, { FOLLOW: '{"logs":false}' })]);
    // Elsewhere it is looked for among the dependencies of the app, and this one has it for its tests.
    for (const name of ["pino", "bunyan"]) expect(loggers.by(name, "inside")).toHaveLength(way !== "Node.js" && name === "bunyan" ? 0 : 1);
    for (const name of ["console", "consola", "tslog", "evlog"]) expect(loggers.by(name, "inside")).toEqual([]);
    expect(nothing.lines).toEqual([]);
  }, 60_000);
});

test("a `stdout` that the app wrote itself says what comes out of it", async () => {
  const own = join(root, "test/fixtures/printing-own.mjs");
  const { all, about } = await live(["node", own]);
  expect(all).not.toContain("raw-");
  for (const one of ["till", "console"]) expect(about(`${one} paid with ***`)).toHaveLength(1);
  // There, what is under it says nothing.
  const onBun = await live([process.execPath, own]);
  expect(onBun.about("till")).toEqual([]);
  expect(onBun.wrong).toContain("`process.stdout.write` was replaced before Vigie started");
}, 60_000);
