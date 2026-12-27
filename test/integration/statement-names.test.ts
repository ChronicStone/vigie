import { expect, test } from "bun:test";
import { Store } from "../support/store.ts";

const all = { maxRows: 100, params: {}, settings: {} };

test.skipIf(!process.env.CLICKHOUSE_URL)("a table with digits in its name keeps it, and is not taken for another one", async () => {
  await using store = await Store.open();
  const asks = (text: string) => ({ at: "5m", ms: 3, "db.system": "postgresql", "db.query.text": text }) as const;
  await store.spans([
    asks('select * from "parcels_2024" where "id" = 7'),
    asks('select * from "parcels_2024" where "id" = 8'),
    asks('select * from "parcels_2025" where "id" = 7'),
    asks("select * from orders where id = 12 and name = 'Ada'"),
  ]);
  const { rows } = await store.read({ ...all, typed: false, sql: "SELECT says, calls, Hash = cityHash64(normalizeQuery(says)) AS before FROM (SELECT Hash, any(Statement) AS says, sum(Calls) AS calls FROM query_1m GROUP BY Hash) ORDER BY says" });
  expect(rows).toEqual([
    { says: 'select * from "parcels_2024" where "id" = ?', calls: 2, before: 0 },
    { says: 'select * from "parcels_2025" where "id" = ?', calls: 1, before: 0 },
    // One without digits has the number it had, so its history goes on.
    { says: "select * from orders where id = ? and name = ?", calls: 1, before: 1 },
  ]);
});
