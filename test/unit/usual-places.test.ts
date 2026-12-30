/** An app keeps its definitions in one file, in a folder, or in both: `vigie init` writes the first, and `vigie export` the second. */
import { afterAll, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { check, find, read, usualIn, withImports } from "../../cli/commands/definitions.ts";
import { deploy } from "../../cli/commands/deploy.ts";

const home = process.cwd();
const made: string[] = [];
/** An app with these files, and the folder that a command is typed in. */
function app(files: Record<string, string>) {
  const at = realpathSync(mkdtempSync(join(tmpdir(), "vigie-usual-")));
  made.push(at);
  for (const [name, text] of Object.entries({ "package.json": '{ "name": "shop" }', ...files })) { mkdirSync(dirname(join(at, name)), { recursive: true }); writeFileSync(join(at, name), text); }
  process.chdir(at);
  return at;
}
const said: string[] = [];
const spy = spyOn(console, "log").mockImplementation((text = "") => void said.push(Bun.stripANSI(String(text))));
afterAll(() => { spy.mockRestore(); process.chdir(home); for (const each of made) rmSync(each, { recursive: true, force: true }); });

const alert = (id: string) => `import { defineAlert } from "@vigiejs/sdk";\ndefineAlert("${id}", { on: "requests", share: { outcome: "failed" }, above: "5%" });\n`;
const names = (at: string) => usualIn(at).map((path) => path.slice(at.length + 1));

test("a file beside a folder is read with it, and nothing in either is lost", async () => {
  const at = app({ "vigie.ts": alert("from-init"), "vigie/from-pages.ts": alert("from-pages") });
  expect(find()).toEqual([join(at, "vigie"), join(at, "vigie.ts")]);
  const { app: all, problems, files } = await read(find());
  expect(problems).toEqual([]);
  expect(Object.keys(all.alerts).toSorted()).toEqual(["from-init", "from-pages"]);
  expect(files).toHaveLength(2);
  // It is said, and a path that somebody gives is the only one.
  said.length = 0;
  await check(undefined, { url: "http://127.0.0.1:9" });
  expect(said[0]).toBe("From vigie and vigie.ts");
  expect(find("vigie.ts")).toEqual([join(at, "vigie.ts")]);
}, 20_000);

test("one that imports the other defines nothing twice", async () => {
  app({ "src/vigie.ts": `import "./vigie/late.ts";\n${alert("own")}`, "src/vigie/late.ts": alert("late") });
  const { app: all, problems } = await read(find());
  expect([Object.keys(all.alerts).toSorted(), problems]).toEqual([["late", "own"], []]);
}, 20_000);

test("two that differ under one name are a mistake, and neither of them wins", async () => {
  app({ "vigie.ts": alert("late"), "vigie/late.ts": alert("late").replace("5%", "9%") });
  const { problems } = await read(find());
  expect(problems.map(({ says }) => says)).toEqual(["Two different definitions have this name."]);
}, 20_000);

test("what stands at a usual place and defines nothing is left alone", () => {
  const start = 'import { startVigie } from "@vigiejs/sdk";\nstartVigie({ service: "shop" });\nconsole.error("started");\n';
  expect(names(app({ "vigie/late.ts": alert("late"), "vigie.ts": start, "definitions/words.ts": 'export const defineWord = (word: string) => word;\ndefineWord("a");' }))).toEqual(["vigie"]);
  // Those of the first version are for the folder of the server.
  expect(names(app({ "vigie/late.ts": alert("late"), "definitions/late.ts": 'import { defineAlert } from "@vigiejs/sdk/v1";\ndefineAlert({ id: "late" });' }))).toEqual(["vigie"]);
  // Under the names of before 2.4 too.
  expect(names(app({ "vigie/late.ts": alert("late"), "src/vigie.ts": 'import { vigie } from "@vigiejs/sdk";\nvigie.flow("order", {});' }))).toEqual(["vigie", "src/vigie.ts"]);
  expect(names(app({}))).toEqual([]);
});

test("an alert that is exported imports its flow and its events from where they are, under either name", () => {
  app({
    "vigie.ts": 'import { defineFlow } from "@vigiejs/sdk";\nexport const orders = defineFlow("order", {});',
    "vigie/old.ts": 'import { vigie } from "@vigiejs/sdk";\nexport const parcel = vigie.flow("parcel", {});',
    "src/events.ts": 'import { vigie } from "@vigiejs/sdk";\nexport const checkout = vigie.events("checkout", {});',
  });
  const wanted = ["flow:order", "flow:parcel", "events:checkout", "flow:gone", "events:gone"].map((id) => `import { ${id.split(":")[1]} } from "definitions:${id}";`).join("\n");
  expect(withImports(wanted, "vigie/from-pages.ts").split("\n")).toEqual([
    'import { orders as order } from "../vigie.ts";',
    'import { parcel } from "./old.ts";',
    'import { checkout } from "../src/events.ts";',
    '// Import gone from the file that has defineFlow("gone", …).',
    '// Import gone from the file that has vigie.events("gone", …).',
  ]);
});

test("a release applies the definitions of one app, and names those it leaves", async () => {
  const at = app({ "package.json": '{ "name": "shop", "workspaces": ["apps/*"] }', "apps/api/package.json": '{ "name": "shop-api", "scripts": { "start": "node ." }, "dependencies": { "hono": "5" } }', "apps/api/vigie.ts": alert("a"), "apps/api/vigie/b.ts": alert("b"), "apps/work/package.json": '{ "name": "shop-work", "scripts": { "start": "node ." }, "dependencies": { "hono": "5" } }', "apps/work/vigie.ts": alert("c") });
  const heard: Record<string, unknown>[] = [];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) { const { pathname } = new URL(request.url); if (pathname.endsWith("/apply")) heard.push((await request.json()) as never); return Response.json(pathname.endsWith("/plan") ? { problems: [], findings: [], differs: [], version: 1, changes: [{ at: "alerts/a", does: "add" }] } : { version: 2, key: "k", changes: [] }); } });
  said.length = 0;
  expect(await deploy({ url: `http://127.0.0.1:${server.port}`, token: "vd_1" }, at, { version: "1.4.2" })).toBe(0);
  expect(heard.map(({ app: all, part }) => [part, Object.keys((all as { alerts: object }).alerts).toSorted()])).toEqual([["shop-api", ["a", "b"]]]);
  expect(said.filter((line) => line.includes("another app"))).toEqual(["✗ apps/work/vigie.ts is of another app, and was not applied. In its folder: vigie apply"]);
  await server.stop(true);
}, 20_000);

test("what goes in version 3 is named in both places, also when no Vigie answers", async () => {
  app({
    "package.json": '{ "name": "shop", "dependencies": { "@vigiejs/adonis": "2.4.0" } }',
    "vigie.ts": alert("own"),
    "vigie/card.ts": `import { vigie } from "@vigiejs/sdk";\nvigie.entity("card", { ids: ["card.id"] });\n`,
    "app/pay.ts": `import { useLogger } from "@vigiejs/adonis";\nuseLogger().set({}); useLogger().info("paid");`,
  });
  said.length = 0;
  expect(await check(undefined, { url: "http://127.0.0.1:9" })).toBe(0);
  const all = said.join("\n");
  expect(all).toContain("Goes in version 3\n! useLogger  2 uses in 1 file.");
  expect(all).toContain("1 file has the names of before 2.4, such as vigie.alert: vigie/card.ts.");
}, 20_000);
