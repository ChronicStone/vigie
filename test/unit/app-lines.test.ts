/** The lines that an app writes with its own logger, from the real pino, winston and bunyan to what Vigie is sent. Those of Adonis and of Nest have a test beside their code. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const fixture = (name: string) => join(root, "test/fixtures", name);
/** An app of its own, with these in its package.json. */
const folder = mkdtempSync(join(tmpdir(), "vigie-lines-"));
writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "shop", version: "1.0.0", dependencies: { pino: "*", winston: "*", bunyan: "*" } }));
symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
/** Nothing is beside it. */
const alone = mkdtempSync(join(tmpdir(), "vigie-one-"));
afterAll(() => [folder, alone].forEach((one) => rmSync(one, { recursive: true, force: true })));

type Event = Record<string, any>;
async function live(command: string[], more: Record<string, string> = {}, cwd = folder) {
  const vigie = standIn();
  try {
    const app = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: vigie.url, VIGIE_KEY: "vk_shop", ...more }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [printed, wrong] = await Promise.all([new Response(app.stdout).text(), new Response(app.stderr).text()]);
    if (await app.exited) throw new Error(wrong || printed);
    const lines = vigie.events as Event[];
    return { printed, wrong, lines, logs: vigie.logs(), says: (message: string) => lines.filter((line) => line.message === message), about: (path: string) => lines.filter(({ message }) => message.includes(path)) };
  } finally {
    await vigie.stop();
  }
}
const onNode = ["node", "--import", "@vigiejs/sdk/register", fixture("logging.mjs")];
const onBun = [process.execPath, "--preload", "@vigiejs/sdk/register", fixture("logging.mjs")];
async function inOneFile() {
  const outfile = join(alone, "shop");
  const { success, logs } = await Bun.build({ entrypoints: [fixture("logging-one.mjs")], compile: { outfile }, external: ["dtrace-provider"], throw: false });
  if (!success) throw new Error(logs.join("\n"));
  return [outfile];
}

/** Each way of starting it is run once, whoever asks. */
const runs = new Map<string, ReturnType<typeof live>>();
const nodeWith = (more: Record<string, string> = {}) => {
  const name = JSON.stringify(more);
  if (!runs.has(name)) runs.set(name, live(onNode, more));
  return runs.get(name)!;
};
const ways: [string, boolean, () => Promise<Awaited<ReturnType<typeof live>>>][] = [
  ["Node.js", true, () => nodeWith()],
  ["Bun", true, () => live(onBun)],
  // It has no OpenTelemetry in it: its lines arrive, and no request says that they are its own.
  ["one compiled file", false, async () => live(await inOneFile(), { IN_ONE_FILE: "1", VIGIE_SERVICE: "shop" }, alone)],
];
describe.each(ways)("what an app writes with its own logger, under %s", (_, hasRequests, run) => {
  let heard: Awaited<ReturnType<typeof live>>;
  beforeAll(async () => void (heard = await run()), 60_000);

  test("arrives once, with its level, its fields and the name of its logger", () => {
    if (hasRequests) expect(heard.wrong).not.toContain("[vigie]");
    for (const where of ["outside", "inside"]) {
      expect(heard.says(`pino ${where}`)).toEqual([expect.objectContaining({ level: "info", logger: "orders", part: "pay", order: 7, service: "shop" })]);
      expect(heard.says(`winston ${where}`)).toEqual([expect.objectContaining({ level: "info", logger: "stock", order: 7 })]);
      expect(heard.says(`bunyan ${where}`)).toEqual([expect.objectContaining({ level: "warn", logger: "mails", order: 7 })]);
      expect(heard.says(`pretty ${where}`)).toEqual([expect.objectContaining({ level: "info", logger: "pretty", "log.level": "chatty" })]);
    }
    expect(heard.logs).toBe("");
  });

  test("says when, and in which process, once: not what the logger writes of itself", () => {
    const [line] = heard.says("bunyan outside");
    expect(Math.abs(Date.now() - line!.time)).toBeLessThan(60_000);
    expect(line!["service.instance.id"]).toMatch(/:\d+$/);
    expect(line).not.toHaveProperty(["log.level"]);
    for (const name of ["pid", "hostname", "v", "msg"]) expect(line).not.toHaveProperty([name]);
  });

  test("stays a line, whatever its fields are called", () => {
    const [line] = heard.says("pino inside");
    expect(line).toMatchObject({ service: "shop", "log.method": "card", "log.service": "bank" });
    expect(line).not.toHaveProperty("method");
  });

  test("is what the app prints: nothing under its level, and nothing that it took out", () => {
    expect(heard.about("hidden")).toEqual([]);
    // Without their times, which may hold the same figures by chance.
    expect(JSON.stringify(heard.lines, (key, value) => (key === "time" ? undefined : value))).not.toContain("4242");
    expect(heard.says("from the console")).toEqual([expect.objectContaining({ level: "info", logger: "console" })]);
    expect(heard.printed).toContain('"card":"[Redacted]"');
    expect(heard.printed).not.toContain("trace_id");
  });

  test("has no secret of an address", () => {
    expect(heard.about("shop.example/reset")).toHaveLength(1);
    expect(JSON.stringify(heard.lines)).not.toContain("t0ken-of-ann");
  });

  test.if(hasRequests)("is left out with its path", () => {
    expect(heard.printed).toContain("from the health check");
    expect(heard.about("health")).toEqual([]);
  });

  test.if(hasRequests)("is under the request it was written in", () => {
    const traces = ["pino", "winston", "bunyan", "pretty"].map((one) => heard.says(`${one} inside`)[0]!.trace_id as string);
    expect(traces[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(traces).size).toBe(1);
    expect(heard.says("pino outside")[0]!.trace_id).toBeUndefined();
  });

  test.if(hasRequests)("says the kind of a refusal and none of its words, and all of a failure", () => {
    // bunyan does not write the status of an error down.
    const refused = heard.lines.filter(({ message }) => /^Error( 409)?$/.test(message));
    expect(refused.map(({ logger }) => logger).sort()).toEqual(["mails", "orders", "stock"]);
    for (const line of refused) expect(line).not.toHaveProperty(["exception.stacktrace"]);
    expect(JSON.stringify(heard.lines)).not.toContain("Lovelace");
    // winston adds the words of the error to those of the line.
    for (const said of ["pino could not", "winston could not No stock", "bunyan could not"]) {
      const [line] = heard.says(said);
      expect(line).toMatchObject({ level: "warn", "exception.type": "Error", "exception.message": "No stock" });
      expect(line!["exception.stacktrace"]).toContain("logging.mjs");
    }
  });
});

test("pino-http: its line at the end of a request is not a second request, and no cookie leaves", async () => {
  const { lines, says, printed } = await nodeWith();
  expect(printed).toContain("request completed");
  expect(says("request completed")).toEqual([]);
  expect(says("inside pino-http")).toEqual([expect.objectContaining({ logger: "web", trace_id: expect.any(String) })]);
  expect(JSON.stringify(lines)).not.toContain("8f2c11d0");
}, 30_000);

test("a pino from before it says its lines is heard once the app gives it, and once only", async () => {
  const heard = await nodeWith({ OLDER: "1" });
  expect(heard.wrong).not.toContain("[vigie]");
  expect(heard.says("from an older pino")).toEqual([expect.objectContaining({ level: "info", logger: "older", order: 7 })]);
  expect(heard.says("pino inside")).toHaveLength(1);
}, 30_000);

test("`follow.logs: false`: they stay here", async () => {
  const { lines, printed } = await nodeWith({ LINES: "off" });
  expect(printed).toContain("pino inside");
  expect(lines).toEqual([]);
}, 30_000);

test("`follow.console: false`: its loggers, and nothing else that it prints", async () => {
  const { says, printed } = await nodeWith({ LINES: "loggers" });
  expect(printed).toContain("from the console");
  expect(says("from the console")).toEqual([]);
  for (const one of ["pino", "winston", "bunyan"]) expect(says(`${one} inside`)).toHaveLength(1);
}, 30_000);

test("a flood of lines arrives, and what is more than can wait is counted", async () => {
  const [all, more] = await Promise.all([nodeWith({ FLOOD: "9000" }), nodeWith({ FLOOD: "30000" })]);
  expect(all.says("counted")).toHaveLength(9_000);
  const [left] = more.lines.filter((line) => line["vigie.linesLost"]);
  expect(more.says("counted").length + left!["vigie.linesLost"]).toBe(30_000);
  // The last ones are those that stay.
  expect(more.says("counted").at(-1)!.order).toBe(29_999);
  console.log(`a line costs the app ${Number(/FLOOD ([\d.]+)/.exec(all.wrong)?.[1]).toFixed(1)} µs with its print`);
}, 60_000);
