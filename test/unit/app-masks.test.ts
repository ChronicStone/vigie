/** What an app takes out of its own lines never leaves it: what Vigie is sent is what the app prints, with its masks and without the lines that it drops. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const app = join(root, "test/fixtures/masking.mjs");
const alone = mkdtempSync(join(tmpdir(), "vigie-masks-"));
afterAll(() => rmSync(alone, { recursive: true, force: true }));

type Event = Record<string, any>;
async function live(command: string[], more: Record<string, string> = {}, cwd = root) {
  const vigie = standIn();
  try {
    const run = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_SERVICE: "shop", VIGIE_URL: vigie.url, ...more }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [printed, wrong] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
    if (await run.exited) throw new Error(wrong || printed);
    const lines = vigie.events as Event[];
    return { printed, wrong, lines, all: JSON.stringify(lines) + vigie.logs(), /** A text that does not say the name of its logger has none. */ of: (logger: string) => lines.filter((line) => line.logger === logger || (!line.logger && line.message.includes(`: ${logger} `))) };
  } finally {
    await vigie.stop();
  }
}
const onNode = ["node", "--import", "@vigiejs/sdk/register", app];
const onBun = [process.execPath, "--preload", "@vigiejs/sdk/register", app];
async function inOneFile() {
  const outfile = join(alone, "shop");
  const { success, logs } = await Bun.build({ entrypoints: [app.replace(".mjs", "-one.mjs")], compile: { outfile }, external: ["dtrace-provider"], throw: false });
  if (!success) throw new Error(logs.join("\n"));
  return [outfile];
}

describe.each([
  ["Node.js", () => live(onNode)],
  ["Bun", () => live(onBun)],
  ["one compiled file", async () => live(await inOneFile(), {}, alone)],
] as const)("what an app masks, under %s", (_, run) => {
  let heard: Awaited<ReturnType<typeof live>>;
  beforeAll(async () => void (heard = await run()), 60_000);

  test("does not leave it, whichever way it is masked", () => {
    expect(heard.lines.filter((line) => JSON.stringify(line).includes("raw-")).map(({ logger, message }) => `${logger}: ${message}`)).toEqual([]);
    expect(heard.all).not.toContain("raw-");
    expect(heard.wrong).not.toContain("the app goes on");
  });

  test("and a line that it drops is not sent", () => {
    expect(heard.all).not.toContain("health");
    for (const name of ["logger-json", "place-json", "place-without", "replacer", "text", "simple", "two", "one-of-two", "under"]) expect([name, heard.of(name).length]).toEqual([name, 2]);
  });

  test("the rest of the line is there", () => {
    for (const name of ["logger-json", "place-json", "replacer", "simple", "under"]) expect(heard.of(name)[0]).toMatchObject({ message: `${name} paid with ***`, level: "info", order: 7, card: "***", buyer: { name: "***", city: "Lyon" } });
    expect(heard.of("place-without")[0]).toMatchObject({ message: "place-without paid with ***", order: 7 });
    expect(heard.of("place-without")[0]).not.toHaveProperty("card");
    // Only what it prints of its fields.
    expect(heard.of("text")[0]).toMatchObject({ message: expect.stringContaining("text paid with ***"), order: 7 });
    // `Lyon` has no name there: it is in the words, and in no field.
    expect(heard.of("text")[0]).not.toHaveProperty("buyer");
    // Each place says something else of them: what both say.
    expect(heard.of("two")[0]).toMatchObject({ order: 7, buyer: { city: "Lyon" } });
    expect(heard.of("pino-paths")).toEqual([expect.objectContaining({ message: "[Redacted]", order: 7, card: "[Redacted]", buyer: { name: "[Redacted]", city: "Lyon" } })]);
    expect(heard.of("pino-all")[0]).toMatchObject({ message: "pino-all paid with ***", order: 7, shop: "Lyon", key: "***", buyer: { city: "Lyon" } });
    expect(heard.of("pino-write")).toEqual([expect.objectContaining({ message: "pino-write paid with ***", order: 7 })]);
    expect(heard.of("pino-method")).toEqual([expect.objectContaining({ message: "pino-method paid with ***", order: 7, card: "***" })]);
    expect(heard.of("bunyan")).toEqual([expect.objectContaining({ message: "bunyan paid", order: 7, card: "***", buyer: { city: "Lyon" } })]);
    expect(heard.of("console")).toEqual([expect.objectContaining({ message: "console paid with ***" })]);
  });

  test("of an error, only what is printed", () => {
    const [alone, by, inField] = heard.of("broken");
    expect(alone).toMatchObject({ message: "error: broken alone ***", level: "error" });
    expect(by).toMatchObject({ message: expect.stringContaining("error: broken by ***"), "exception.type": "Error", "exception.stacktrace": expect.stringMatching(/^Error\n\s+at /) });
    // JSON has only the code of an error that is a field.
    expect(inField).toMatchObject({ message: "broken with", level: "error", error: { code: "E_CARD" } });
    for (const one of [alone, inField]) expect(one).not.toHaveProperty(["exception.stacktrace"]);
  });
});

test("a `console` that the app wrote itself says what it prints", async () => {
  const { all, of } = await live(onNode, { OWN_CONSOLE: "1" });
  expect(all).not.toContain("raw-");
  expect(of("console")).toEqual([expect.objectContaining({ message: "console paid with ***" })]);
  // There, nothing says what was printed.
  expect((await live(onBun, { OWN_CONSOLE: "1" })).all).not.toContain("raw-");
}, 60_000);
