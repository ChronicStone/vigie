import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { oldRules } from "../../server/definitions/drift.ts";
import { differing, marksOf } from "../../server/definitions/files.ts";

const running = { "alerts.ts": "a1", "shipping.ts": "s1" };
const fresh = { running, onDisk: running, broken: [] };
const at = Date.UTC(2026, 11, 24, 9, 30);

test("nothing is said when the rules that run are the ones that were written", () => {
  expect(oldRules(fresh)).toEqual([]);
  expect(oldRules({ ...fresh, pushed: { files: running, commit: "4be94fa1", at } })).toEqual([]);
});

test("a fix that never reached the server is said, with what is missing", () => {
  expect(oldRules({ ...fresh, pushed: { files: { ...running, "alerts.ts": "a2" }, commit: "4be94fa1", at } })).toEqual(["Vigie runs other definitions than those pushed at 2026-12-24T09:30Z (4be94fa): alerts.ts. The server needs the new files."]);
  // The files are there and only wait to be read. Pushing again would change nothing.
  expect(oldRules({ ...fresh, onDisk: { ...running, "refunds.ts": "r1" }, pushed: { files: { ...running, "refunds.ts": "r1" }, commit: "", at } })).toEqual(["Vigie runs older definitions than those on its disk: refunds.ts. Reload them in Settings."]);
});

test("a file that does not load runs nothing, which is said", () => {
  expect(oldRules({ ...fresh, broken: [{ file: "shipping.ts", error: "steps is missing" }] })).toEqual(["shipping.ts did not load, so nothing in it runs: steps is missing"]);
});

test("a mark is about what a file says, wherever it was checked out", () => {
  const [here, there] = ["\n", "\r\n"].map((end) => {
    const dir = mkdtempSync(join(tmpdir(), "vigie-marks-"));
    mkdirSync(join(dir, "alerts"));
    writeFileSync(join(dir, "alerts/late.ts"), ["export const a = 1;", ""].join(end));
    writeFileSync(join(dir, "README.md"), "Not a rule");
    return marksOf(dir);
  });
  expect(Object.keys(here!)).toEqual(["alerts/late.ts"]);
  expect(differing(here!, there!)).toEqual([]);
  expect(marksOf("/nowhere/at/all")).toEqual({});
});
