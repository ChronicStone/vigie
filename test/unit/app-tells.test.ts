/** The door for a logger that prints nothing here: `vigie.drain`, given as it is to a sink, a transport or a drain. */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const WAYS = {
  "Node.js": ["node", "--import", "@vigiejs/sdk/register"],
  Bun: [process.execPath, "--preload", "@vigiejs/sdk/register"],
};
const running = (way: keyof typeof WAYS, file: string, url: string) => Bun.spawn([...WAYS[way], join(root, "test/fixtures", file)], { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: url }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
describe.each(Object.keys(WAYS) as (keyof typeof WAYS)[])("what a logger gives to Vigie, under %s", (way) => {
  test("one line each, read by the names that loggers use, in the request that it is of", async () => {
    const vigie = standIn();
    try {
      const run = running(way, "telling.mjs", vigie.url);
      const [printed, wrong] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
      expect([await run.exited, printed]).toEqual([0, ""]);
      const lines = vigie.events as Record<string, any>[];
      const of = (where: string) => lines.filter(({ message }) => message.includes(where)).sort((one, other) => (one.message < other.message ? -1 : 1));
      for (const where of ["outside", "inside"]) {
        const trace = where === "inside" ? { trace_id: expect.stringMatching(/^[0-9a-f]{32}$/) } : {};
        expect(of(where)).toEqual([
          expect.objectContaining({ level: "info", message: `2 cups ${where} by till.`, logger: "till.front", order: 7, cups: 2, ...trace }),
          expect.objectContaining({ level: "debug", message: `first of two ${where}` }),
          expect.objectContaining({ level: "error", message: `flat ${where}`, order: 7, ...trace }),
          expect.objectContaining({ level: "error", message: `layer ${where}`, order: 7, cups: 3, "exception.type": "RangeError", "exception.message": "too many", ...trace }),
          expect.objectContaining({ level: "error", message: `second of two ${where}`, order: 7 }),
          expect.objectContaining({ level: "info", message: `text ${where}`, ...trace }),
          expect.objectContaining({ level: "warn", message: `whole ${where}`, logger: "bank", order: 7, "exception.type": "TypeError", ...trace }),
          expect.objectContaining({ level: "info", message: `words alone ${where}`, ...trace }),
        ]);
      }
      expect(of("outside").filter(({ trace_id }) => trace_id)).toEqual([]);
      // The error is said once.
      for (const line of lines.filter(({ message }) => message.startsWith("layer"))) expect(line).not.toHaveProperty("err");
      // Whatever it is given, the app goes on.
      expect(lines.filter(({ message }) => !/side/.test(message)).map(({ message, order }) => [message, order])).toEqual([["round", 7], ["after all that", 7]]);
      expect(JSON.stringify(lines) + wrong).not.toContain("raw-");
    } finally {
      await vigie.stop();
    }
  }, 60_000);

  test("what is printed too is one line: what it holds as it was printed, and of the request that said it", async () => {
    const vigie = standIn();
    try {
      const run = running(way, "telling-both.mjs", vigie.url);
      await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
      const lines = vigie.events as Record<string, any>[];
      const of = (who: string) => lines.filter(({ message }) => message.replaceAll('"', "").endsWith(`for ${who}`)).sort((one, other) => (one.logger + one.level < other.logger + other.level ? -1 : 1));
      const traces = new Set<string>();
      for (const who of ["ada", "bob"]) {
        const those = of(who);
        expect(those.map(({ logger, level, card }) => [logger, level, card])).toEqual([["after", "info", "***"], ["before", "info", "***"], ["collects", "error", undefined], ["collects", "info", "[***]"], ["pretty", "warn", "[***]"], ["words", "info", undefined]]);
        expect(those[2]).toMatchObject({ "exception.type": "RangeError", "exception.message": "too many", "exception.stacktrace": expect.stringMatching(/^RangeError: too many\n {4}at /) });
        for (const line of those) traces.add(line.trace_id);
        expect(new Set(those.map(({ trace_id }) => trace_id)).size).toBe(1);
      }
      expect([traces.size, traces.has(undefined as never), lines.length]).toEqual([2, false, 12]);
    } finally {
      await vigie.stop();
    }
  }, 60_000);
});

test("in a page it is there, and says nothing", async () => {
  const { success, outputs } = await Bun.build({ entrypoints: [join(root, "test/fixtures/telling-page.ts")], target: "browser" });
  expect(success).toBe(true);
  const text = await outputs[0]!.text();
  expect(text).not.toMatch(/node:|evlog/);
  expect(new Function(`${text}; return globalThis.toldInPage;`)()).toBe("undefined");
});
