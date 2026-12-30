/** A line that is heard in two places is one line, and a print that only says the same words is another. An error is counted once. */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const folder = mkdtempSync(join(tmpdir(), "vigie-once-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const app = join(root, "test/fixtures/heard-once.mjs");
const WAYS = { "Node.js": ["node", "--import", "@vigiejs/sdk/register", app], Bun: [process.execPath, "--preload", "@vigiejs/sdk/register", app] };

describe.each(Object.entries(WAYS))("under %s", (way, command) => {
  test.concurrent("each line once, each print once, and each error counted once", async () => {
    const [vigie, file] = [standIn(), join(folder, `${way}.log`)];
    const run = Bun.spawn(command, { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: vigie.url, FILE: file }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [, wrong] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
    if (await run.exited) throw new Error(wrong);
    await vigie.stop();
    const lines = vigie.events as Record<string, any>[];
    const said = (words: string) => lines.filter(({ message }) => String(message).includes(words)).map(({ level }) => level).sort();
    expect(readFileSync(file, "utf8").trim().split("\n")).toHaveLength(2);
    // The file has one, and the terminal two others.
    expect(said("Order paid")).toEqual(["info", "info", "info"]);
    // Nobody can tell whether this print is the line of the file: it is there, and is no second error.
    expect(said("Not paid")).toEqual(["error", "warn"]);
    expect(lines.find(({ message, level }) => level === "warn" && message.includes("Not paid"))).toMatchObject({ "log.level": "error", logger: "console" });
    // To two places at once.
    for (const words of ["Not packed", "Not printed", "Not labelled"]) expect([words, said(words)]).toEqual([words, ["error"]]);
    expect(said("Packed")).toEqual(["info"]);
    // In a form of its own, without its time, and later.
    for (const words of ["Not sent", "Not rung"]) expect([words, said(words)]).toEqual([words, ["error"]]);
    expect(said("Sent")).toEqual(["info"]);
    // What the app takes out where it prints is taken out here.
    expect(said("For …")).toEqual(["info"]);
    expect(JSON.stringify(lines)).not.toContain("ada");
    // What prints it may have something to say too.
    expect(said("The file is turned")).toEqual(["info"]);
    expect(said("The same")).toEqual(["info", "info", "info"]);
    expect(lines).toHaveLength(17);
  }, 60_000);
});
