import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { upgrade } from "../../server/state/migrations/run.ts";
import { VIGIE_MIGRATIONS } from "../../server/state/migrations/vigie.ts";

const at = (name: string) => VIGIE_MIGRATIONS.findIndex((each) => each.name === name) + 1;
const shape = (db: Database) => db.query<{ sql: string }, []>("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type, name").all().map(({ sql }) => sql);
const opened = (steps: number, before?: (db: Database) => void) => {
  const db = new Database(":memory:");
  if (steps) upgrade(db, VIGIE_MIGRATIONS.slice(0, steps));
  before?.(db);
  upgrade(db, VIGIE_MIGRATIONS);
  return db;
};

test("a store of V1, one with metrics made on screen but nothing told, and a new one end up the same", () => {
  const made = at("metrics made on screen");
  expect(made).toBeWithin(1, VIGIE_MIGRATIONS.length);
  const fresh = shape(opened(0));
  const from = opened(made, (db) => db.exec("INSERT INTO made_metric (project_id, id, label, ask, by, at) VALUES ('default', 'checkout', 'Checkout time', '{}', 'Inès Roche', 1)"));
  expect(shape(opened(at("V1")))).toEqual(fresh);
  expect(shape(from)).toEqual(fresh);
  expect(from.query("SELECT label FROM made_metric").all()).toEqual([{ label: "Checkout time" }]);
  expect(from.query("SELECT count(*) AS n FROM told").get()).toEqual({ n: 0 });
});
