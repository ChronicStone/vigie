import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, isBehind, upgrade, type Migration } from "../../server/state/migrations/run.ts";
import { VIGIE_MIGRATIONS } from "../../server/state/migrations/vigie.ts";

let folder: string;
let db: Database;
beforeEach(() => {
  spyOn(console, "warn").mockImplementation(() => {});
  folder = mkdtempSync(join(tmpdir(), "vigie-migrations-"));
  db = new Database(join(folder, "vigie.db"));
});
afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true });
});

const copyOf = (file: string) => join(folder, "backups/before-upgrade", file);
const one: Migration = { name: "one", up: (d) => d.exec("CREATE TABLE a (x)") };
const two: Migration = { name: "two", up: (d) => d.exec("INSERT INTO a VALUES (1)") };
const broken: Migration = { name: "three", up: (d) => d.exec("INSERT INTO a VALUES (2); INSERT INTO nowhere VALUES (1)") };
const rows = () => db.query<{ x: number }, []>("SELECT x FROM a").all().map(({ x }) => x);

test("each step runs once, in order, and is recorded", () => {
  upgrade(db, [one]);
  upgrade(db, [one, two]);
  upgrade(db, [one, two]);
  expect(rows()).toEqual([1]);
  expect(db.query("SELECT id, name FROM migration").all()).toEqual([{ id: 1, name: "one" }, { id: 2, name: "two" }]);
});

test("a step that fails takes back the ones before it", () => {
  upgrade(db, [one]);
  expect(() => upgrade(db, [one, two, broken])).toThrow("vigie.db could not be upgraded, and its data was left as it was: no such table: nowhere");
  expect(rows()).toEqual([]);
  expect(isBehind(db, [one, two])).toBe(true);
  upgrade(db, [one, two]);
  expect(rows()).toEqual([1]);
});

test("each upgrade keeps a copy of its own, and a new file needs none", () => {
  const inCopy = (file: string, sql: string) => {
    const copy = new Database(copyOf(file), { readonly: true });
    try {
      return copy.query(sql).all();
    } finally {
      copy.close();
    }
  };
  upgrade(db, [one]);
  expect(existsSync(join(folder, "backups"))).toBe(false);

  const v1 = new Database(join(folder, "old.db"));
  v1.exec("CREATE TABLE a (x); INSERT INTO a VALUES (7)");
  const more: Migration = { name: "more", up: (d) => d.exec("INSERT INTO a VALUES (3)") };
  upgrade(v1, [two]);
  upgrade(v1, [two, more]);
  expect(inCopy("old.step-0.db", "SELECT x FROM a")).toEqual([{ x: 7 }]);
  expect(inCopy("old.step-1.db", "SELECT x FROM a")).toEqual([{ x: 7 }, { x: 1 }]);
  v1.close();
});

test("without a copy there is no upgrade", async () => {
  upgrade(db, [one]);
  await Bun.write(join(folder, "backups"), "a file where the folder should go");
  expect(() => upgrade(db, [one, two])).toThrow();
  expect(rows()).toEqual([]);
});

test("a file written by a newer version is refused", () => {
  upgrade(db, [one, two]);
  expect(() => upgrade(db, [one])).toThrow("newer Vigie");
});

test("another process that upgraded first is noticed", () => {
  upgrade(db, [one, two]);
  apply(db, [one, two], undefined);
  expect(rows()).toEqual([1]);
});

test("an early V1 file gets the columns V1 added later", () => {
  db.exec("CREATE TABLE incidents (id INTEGER PRIMARY KEY, alert_id TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER, peak REAL, note TEXT); INSERT INTO incidents (alert_id, started) VALUES ('a', 1)");
  upgrade(db, VIGIE_MIGRATIONS);
  expect(db.query("SELECT alert_id, headline, notified FROM incidents").all()).toEqual([{ alert_id: "a", headline: null, notified: 0 }]);
});

test("a snapshot always ends, and one for anyone never shows who people are", () => {
  upgrade(db, VIGIE_MIGRATIONS);
  const keep = db.query("INSERT INTO snapshots (id, environment, kind, title, query, from_at, to_at, audience, shows_people, bytes, owner, created_by, created_at, expires_at) VALUES (?, 'PRD', 'trace', 'Slow checkout', '{}', 1, 2, ?, ?, 10, 'ada', 'Ada', 3, ?)");
  expect(() => keep.run("s1", "team", 0, null)).toThrow("NOT NULL");
  expect(() => keep.run("s1", "anyone", 1, 9)).toThrow("CHECK");
  keep.run("s1", "team", 1, 9);
});

test("a marker never ends before it starts", () => {
  upgrade(db, VIGIE_MIGRATIONS);
  const mark = db.query("INSERT INTO markers (id, kind, title, at, until, created_by, created_at) VALUES (?, 'incident', 'Payments down', 10, ?, 'ada', 1)");
  mark.run("open", null);
  mark.run("closed", 20);
  expect(() => mark.run("backwards", 5)).toThrow("CHECK");
});
