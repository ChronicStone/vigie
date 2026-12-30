/**
 * evlog in an app of its own: what it says of a request is on the event of that request, any other of its events is a line, and
 * each arrives once, whether it is printed, given to a drain, said on its channel, or all three.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const app = join(root, "test/fixtures/evlogging.mjs");
const folder = mkdtempSync(join(tmpdir(), "vigie-evlog-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
/** An app that has evlog among its packages, and one file that stands alone. */
const [shop, alone] = [join(folder, "shop"), join(folder, "alone")];
for (const one of [shop, alone]) mkdirSync(one);
writeFileSync(join(shop, "package.json"), JSON.stringify({ name: "shop", version: "1.0.0", dependencies: { evlog: "*" } }));
symlinkSync(join(root, "node_modules"), join(shop, "node_modules"));

let file: Promise<string> | undefined;
async function inOneFile() {
  const outfile = join(alone, "app");
  const { success, logs } = await Bun.build({ entrypoints: [app.replace(".mjs", "-one.mjs")], compile: { outfile }, throw: false });
  if (!success) throw new Error(logs.join("\n"));
  return outfile;
}
const WAYS: Record<string, () => Promise<{ command: string[]; cwd: string }>> = {
  "Node.js": async () => ({ command: ["node", "--import", "@vigiejs/sdk/register", app], cwd: shop }),
  Bun: async () => ({ command: [process.execPath, "--preload", "@vigiejs/sdk/register", app], cwd: shop }),
  "one compiled file": async () => ({ command: [await (file ??= inOneFile())], cwd: alone }),
};
async function live(way: string, more: Record<string, string>) {
  const { command, cwd } = await WAYS[way]!();
  const vigie = standIn();
  try {
    const run = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: vigie.url, ...more }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [printed, wrong] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
    await run.exited;
    const lines = vigie.events as Record<string, any>[];
    const asked = Object.fromEntries(vigie.spans.filter(({ kind }) => kind === 2).map(({ attributes }) => [attributes["url.path"], attributes]));
    return { lines, asked: asked as Record<string, Record<string, string>>, printed, wrong, said: lines.map(({ level, message, operation }) => (operation ? `run ${operation}` : `${level}: ${message}`)).sort(), all: JSON.stringify([lines, vigie.spans]) };
  } finally {
    await vigie.stop();
  }
}

const IN_A_REQUEST = ["info: bank asked", "info: beside", "info: packed", "warn: one cup is broken", "error: No printer"];
const OUTSIDE = ['info: job=invoice rows=3', "info: outside", "run print"];
const MODES: Record<string, Record<string, string>> = {
  "it prints": {},
  "it prints for a person": { PRETTY: "1" },
  "it prints and gives": { DRAIN: "1" },
  "it prints for a person and gives": { PRETTY: "1", DRAIN: "1" },
  "it gives alone, later": { DRAIN: "1", SILENT: "1", SLOW: "1" },
};
describe.each(["Node.js", "Bun"])("evlog, under %s", (way) => {
  test.each(Object.keys(MODES))("%s: each event once, and those of a request on it", async (mode) => {
    const { said, asked, lines, all } = await live(way, MODES[mode]!);
    expect(said).toEqual([...IN_A_REQUEST, ...OUTSIDE].sort());
    // Whose it is, for customers, flows and filters.
    expect(asked["/pay"]).toMatchObject({ "order.id": "7", "order.items": "2", customerId: "c_7", "user.id": "u_1", "ai.model": "large", "ai.inputTokens": "12", "audit.action": "order.pay", "audit.outcome": "success", region: "eu" });
    expect(asked["/pay"]!["vigie.says"]!.split(",")).toEqual(expect.arrayContaining(["order.id", "customerId", "user.id", "ai.model", "audit.action"]));
    // It answered 200: what went wrong in it is on its line, and it is as bad as that.
    expect(asked["/handled"]).toMatchObject({ "vigie.level": "error" });
    expect(lines.find(({ message }) => message === "No printer")).toMatchObject({ error: { why: "It is off", fix: "Turn it on" } });
    expect(lines.find(({ operation }) => operation === "print")).toMatchObject({ job: "print", pages: 3, outcome: "succeeded" });
    for (const line of lines) expect([line.message ?? "run", Boolean(line.trace_id)]).toEqual([line.message ?? "run", !/invoice|outside/.test(line.message ?? "")]);
    // One that it threw away is a request all the same, and what a refusal says is between the app and its caller.
    expect(Object.keys(asked).sort()).toEqual(["/dropped", "/handled", "/pay", "/taken"]);
    expect(all).not.toMatch(/Lovelace|raw-card/);
  }, 60_000);

  test("what it samples out is a line less, and no request less", async () => {
    const { said, asked } = await live(way, { SAMPLED: "1" });
    expect(said).toEqual(["error: No printer", "info: bank asked", "info: packed", "run print", "warn: one cup is broken"]);
    expect(Object.fromEntries(Object.entries(asked).map(([path, about]) => [path, about["http.response.status_code"]]))).toEqual({ "/pay": "200", "/handled": "200", "/taken": "409", "/dropped": "200" });
  }, 60_000);

  test("`logs: false` turns it off, and `console: false` leaves it", async () => {
    const [off, quiet] = await Promise.all([live(way, { FOLLOW: '{"logs":false}', DRAIN: "1" }), live(way, { FOLLOW: '{"console":false}' })]);
    expect(off.said).toEqual(["run print"]);
    expect(off.asked["/pay"]).not.toHaveProperty("customerId");
    expect(quiet.said).toEqual([...IN_A_REQUEST, ...OUTSIDE].filter((one) => !one.includes("bank")).sort());
    expect(quiet.asked["/pay"]).toMatchObject({ customerId: "c_7" });
  }, 60_000);
});

// There is no package to look for beside it, so evlog is heard by what it prints or gives.
test.each([["it prints", {}], ["it prints and gives", { DRAIN: "1" }], ["it is given", { GIVEN: "1", SILENT: "1" }]] as [string, Record<string, string>][])("evlog, in one compiled file: %s", async (_, mode) => {
  const { said, asked, lines, all } = await live("one compiled file", mode);
  expect(said).toEqual([...IN_A_REQUEST, ...OUTSIDE].sort());
  expect(asked["/pay"]).toMatchObject({ "order.id": "7", "order.items": "2", customerId: "c_7", "user.id": "u_1", "ai.model": "large", "audit.action": "order.pay" });
  expect(asked["/handled"]).toMatchObject({ "vigie.level": "error" });
  expect(lines.find(({ message }) => message === "No printer")).toMatchObject({ error: { why: "It is off" } });
  expect(all).not.toMatch(/Lovelace|raw-card/);
}, 60_000);

test.each(["node", process.execPath])("a test hears the first word of evlog, said as the test begins: %s", async (runtime) => {
  const run = Bun.spawn([runtime, join(root, "test/fixtures/evlog-at-once.mjs")], { cwd: shop, env: { PATH: process.env.PATH }, stdout: "pipe", stderr: "pipe" });
  expect([await new Response(run.stdout).text(), await new Response(run.stderr).text()]).toEqual(["[3]\n", ""]);
});
