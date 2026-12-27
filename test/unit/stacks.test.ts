import { expect, test } from "bun:test";
import { mapId } from "../../server/lib/map-id.ts";
import { type FlatSourceMap } from "../../server/lib/source-map.ts";
import { forgetFrames, someUnread } from "../../server/ingest/sentry/frames.ts";
import { originalStack, putBack } from "../../server/ingest/stacks.ts";
import { db } from "../../server/state/db.ts";
import { isRepairing, noteIssues, repairIssues, repairUnread } from "../../server/state/issues.ts";
import { saveMap } from "../../server/state/source-maps.ts";

/** Line 1: `pay` of src/pay.ts:8:3 at column 100, called `pay` at column 200 of src/cart.ts:21:10, that react calls at 300. */
const map = (line = 7): FlatSourceMap => ({ version: 3, names: ["pay", "listener"], sources: ["apps/web/src/pay.ts", "apps/web/src/cart.ts", "node_modules/react-dom/client.js"], mappings: encode([[100, 0, line, 2], [200, 1, 20, 9, 0], [300, 2, 5, 0, 1]]) });
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const vlq = (value: number) => {
  let rest = value < 0 ? -value * 2 + 1 : value * 2;
  let out = "";
  do {
    const digit = rest % 32;
    rest = Math.floor(rest / 32);
    out += DIGITS[rest ? digit + 32 : digit];
  } while (rest);
  return out;
};
function encode(segments: number[][]) {
  const last = [0, 0, 0, 0, 0];
  return segments.map((segment) => segment.map((value, field) => { const by = value - last[field]!; last[field] = value; return vlq(by); }).join("")).join(",");
}
const chrome = (file: string) => `TypeError: no card\n    at t (${file}:1:101)\n    at e (${file}:1:201)\n    at ${file}:1:301`;
const ORIGINAL = "TypeError: no card\n    at pay (apps/web/src/pay.ts:8:3)\n    at apps/web/src/cart.ts:21:10\n    at node_modules/react-dom/client.js:6:1";

test("a stack finds the map of its build by the name of its file, wherever that is served from", async () => {
  await saveMap("one", mapId("b1", "assets/index-a1.js"), map());
  for (const from of ["https://shop.example/assets/index-a1.js", "https://cdn.example/shop/v2/assets/index-a1.js?x=1"]) expect(originalStack("one", ["b1"], chrome(from))).toBe(ORIGINAL);
  expect(originalStack("one", ["b1"], "t@https://shop.example/assets/index-a1.js:1:101\ne@https://shop.example/assets/index-a1.js:1:201\n@https://shop.example/assets/index-a1.js:1:301")).toBe(ORIGINAL.split("\n").slice(1).join("\n"));
  for (const [project, build] of [["one", "b2"], ["two", "b1"]] as const) expect(originalStack(project, [build], chrome("https://shop.example/assets/index-a1.js"))).toBe(chrome("https://shop.example/assets/index-a1.js"));
});

test("a library whose file has the name of one of the build stays as it is", async () => {
  await saveMap("server", mapId("api@1.2.0", "index.js"), map());
  await saveMap("server", mapId("api@1.2.0", "orders/index.js"), map(40));
  const stack = "Error: no\n    at a (/app/node_modules/pg/index.js:1:101)\n    at b (/app/dist/orders/index.js:1:101)\n    at c (/app/dist/index.js:1:101)\n    at d (/app/other/index.js:1:101)";
  expect(originalStack("server", ["api@1.2.0"], stack)).toBe("Error: no\n    at a (/app/node_modules/pg/index.js:1:101)\n    at apps/web/src/pay.ts:41:3\n    at apps/web/src/pay.ts:8:3\n    at d (/app/other/index.js:1:101)");
});

test("a server is found by its service and version, in its lines and in its traces", async () => {
  await saveMap("otel", mapId("api@1.2.0", "main.js"), map());
  const row = { ServiceName: "api", ServiceVersion: "1.2.0" };
  const line = { ...row, LogAttributes: { "exception.stacktrace": chrome("/app/dist/main.js"), body: "main.js:1:101" } };
  const span = { ...row, SpanAttributes: {}, EventsAttributes: [{ "exception.stacktrace": chrome("/app/dist/main.js") }] };
  putBack([line, span], { id: "otel" });
  expect([line.LogAttributes, span.EventsAttributes]).toEqual([{ "exception.stacktrace": ORIGINAL, body: "main.js:1:101" }, [{ "exception.stacktrace": ORIGINAL }]]);
});

const broke = (build: string, file: string) => ({ ServiceName: "web", ServiceVersion: "1", Environment: "PRD", Project: "", Timestamp: "2026-12-25 10:00:00.000000000", SeverityText: "error", TraceId: "", Body: "TypeError: no card", LogAttributes: { build, operation: "page.failed", "error.name": "TypeError", "error.message": "no card", "error.stack": chrome(`https://shop.example/assets/${file}`) } as Record<string, string> });
const take = (project: string, row: ReturnType<typeof broke>) => {
  putBack([row], { id: project });
  noteIssues([row], "log", { id: project });
};
const issuesOf = (project: string) => db.query<{ events: number; stack: string }, [string]>("SELECT events, stack FROM issues WHERE project_id = ?").all(project);

test("the same bug in two builds is one issue, also when its line moved", async () => {
  await saveMap("two-builds", mapId("b1", "assets/index-a1.js"), map());
  await saveMap("two-builds", mapId("b2", "assets/index-z9.js"), map(30));
  take("two-builds", broke("b1", "index-a1.js"));
  take("two-builds", broke("b2", "index-z9.js"));
  expect(issuesOf("two-builds")).toMatchObject([{ events: 2 }]);
});

test("a map that comes after the first errors repairs their issue, and the next errors join it", async () => {
  take("late", broke("b1", "index-a1.js"));
  take("late", broke("b1", "index-a1.js"));
  expect(issuesOf("late")).toEqual([{ events: 2, stack: chrome("https://shop.example/assets/index-a1.js") }]);
  await saveMap("late", mapId("b1", "assets/index-a1.js"), map());
  forgetFrames();
  repairIssues("late");
  expect(issuesOf("late")).toEqual([{ events: 2, stack: ORIGINAL }]);
  take("late", broke("b1", "index-a1.js"));
  expect(issuesOf("late")).toEqual([{ events: 3, stack: ORIGINAL }]);
});

test("an error that came between the map and the repair is not a second issue", async () => {
  take("between", broke("b1", "index-a1.js"));
  await saveMap("between", mapId("b1", "assets/index-a1.js"), map());
  forgetFrames();
  take("between", broke("b1", "index-a1.js"));
  expect(issuesOf("between")).toHaveLength(2);
  repairIssues("between");
  expect(issuesOf("between")).toEqual([{ events: 2, stack: ORIGINAL }]);
});

test("a map is read once for all the errors that came together, and pages have so much time of it", async () => {
  // A large file of one line, and errors in as many places near its end.
  await saveMap("large", mapId("b1", "assets/app.js"), { version: 3, names: [], sources: ["src/app.ts"], mappings: `AAAA${",IAAA".repeat(500_000)}` });
  const errors = (from: number) => Array.from({ length: 200 }, (_, i) => ({ ServiceName: "web", ServiceVersion: "", LogAttributes: { build: "b1", "error.stack": `Error: no\n    at https://shop.example/assets/app.js:1:${from + i * 7}` } }));
  const all = errors(1_900_000);
  const began = performance.now();
  putBack(all, { id: "large" }, true);
  expect(performance.now() - began).toBeLessThan(3_000);
  expect(all.every(({ LogAttributes }) => LogAttributes["error.stack"].includes("src/app.ts:1:1"))).toBe(true);
  // One request after the other, each with other places: they stop being read, and what a server says is read all the same.
  const isRead = (rows: ReturnType<typeof errors>) => rows[0]!.LogAttributes["error.stack"].includes("src/app.ts");
  const asked = Array.from({ length: 100 }, (_, i) => {
    const rows = errors(1_500_000 + i * 2_000).slice(0, 1);
    putBack(rows, { id: "large" }, true);
    return isRead(rows);
  });
  expect(asked.at(-1)).toBe(false);
  const own = errors(1_700_000);
  putBack(own, { id: "large" });
  expect(isRead(own)).toBe(true);
  // Those that were not read are, once there is time again, without a new map: a burst leaves one issue, not two.
  const oneMore = (i: number) => {
    const rows = errors(1_300_000 - i * 2_000).slice(0, 1).map((row) => ({ ...row, Environment: "production", LogAttributes: { ...row.LogAttributes, "error.type": "Error", "error.message": "no" } }));
    putBack(rows, { id: "large" }, true);
    return rows;
  };
  let burst = oneMore(0);
  for (let i = 1; i < 100 && isRead(burst as never); i++) burst = oneMore(i);
  expect(isRead(burst as never)).toBe(false);
  noteIssues(burst.map((row) => ({ ...row, SeverityNumber: 17, SeverityText: "ERROR", Timestamp: new Date().toISOString().slice(0, 23).replace("T", " "), Body: "no" })), "log", { id: "large", page: true });
  expect(issuesOf("large")).toHaveLength(1);
  repairUnread("large");
  for (const end = Date.now() + 15_000; Date.now() < end && !issuesOf("large")[0]!.stack.includes("src/app.ts"); ) await Bun.sleep(200);
  expect(issuesOf("large")).toEqual([{ events: 1, stack: expect.stringContaining("src/app.ts") }]);
  expect(someUnread("large")).toBe(false);
}, 45_000);

test("places that no map has are looked for once, and a stack is read whole or stays as it came", async () => {
  const file = (name: string) => saveMap("nowhere", mapId("b1", `assets/${name}.js`), { version: 3, names: [], sources: [`src/${name}.ts`], mappings: `AAAA${",IAAA".repeat(400_000)}` });
  await Promise.all(["one", "two", "three", "four", "five", "six"].map(file));
  // A page names 12,000 places of a line that the file does not have.
  const nowhere = Array.from({ length: 300 }, (_, i) => ({ ServiceName: "web", ServiceVersion: "", LogAttributes: { build: "b1", "error.stack": `Error: ${i}\n${Array.from({ length: 40 }, (_, j) => `    at https://shop.example/assets/one.js:9:${i * 40 + j + 1}`).join("\n")}` } }));
  putBack(nowhere, { id: "nowhere" }, true);
  repairUnread("nowhere");
  let waits = 0;
  for (; waits < 40 && isRepairing("nowhere"); waits++) await Bun.sleep(250);
  expect(waits).toBeLessThan(40);
  const both = (i: number) => ({ ServiceName: "web", ServiceVersion: "", LogAttributes: { build: "b1", "error.stack": `Error: no\n    at https://shop.example/assets/two.js:1:${i}\n    at https://shop.example/assets/three.js:1:${i}\n    at https://shop.example/assets/four.js:1:${i}` } });
  const rows = Array.from({ length: 30 }, (_, i) => { const row = both(1_500_000 + i * 4); putBack([row], { id: "nowhere" }, true); return row.LogAttributes["error.stack"]; });
  expect(rows.filter((stack) => stack.includes("src/") && stack.includes("assets/"))).toEqual([]);
  expect(rows.some((stack) => stack.includes("assets/"))).toBe(true);
}, 30_000);
