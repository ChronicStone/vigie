import { expect, test } from "bun:test";
import { statementFault } from "../../server/api/statements.ts";
import { shortSql, tidySql, titleOfStatement } from "../../web/src/services/sql.ts";

const quiet = { calls: 400, failed: 0, each: 12, usual: 9, lateCalls: 80, lateFailed: 0, lateUsual: 9, beforeUsual: 9, times: 1, longest: 0, held: 0 };

test("a statement is wrong for what it does now", () => {
  expect(statementFault(quiet)).toBeNull();
  expect(statementFault({ ...quiet, failed: 12 })).toBeNull();
  expect(statementFault({ ...quiet, failed: 12, lateFailed: 4 })).toEqual({ kind: "failing", n: 12 });
  expect(statementFault({ ...quiet, each: 1.4, times: 44 })).toEqual({ kind: "queries", n: 44 });
  // Forty runs of a tenth of a millisecond cost nobody anything.
  expect(statementFault({ ...quiet, each: 0.1, times: 44 })).toBeNull();
});

test("one long wait is said as one long wait, never as a slower query", () => {
  // Its average is twelve times higher, its usual run did not move.
  expect(statementFault({ ...quiet, each: 180, longest: 38_661, held: 4 })).toEqual({ kind: "stuck", took: 38_661, n: 4 });
  expect(statementFault({ ...quiet, lateUsual: 90 })).toEqual({ kind: "slower", times: 10 });
  // A report that always takes two seconds is not stuck.
  expect(statementFault({ ...quiet, usual: 1900, beforeUsual: 1900, lateUsual: 1900, longest: 2600, held: 400 })).toBeNull();
});

test("a statement is read without its quotes, and what stands between quotes is left alone", () => {
  expect(tidySql(`SELECT "id" FROM "order" WHERE "state" = 'FROM Paris' AND "Total" > $1`)).toBe(`select id from order where state = 'FROM Paris' and "Total" > $1`);
  expect(shortSql('SELECT "id", "rank" FROM "product_index" WHERE "document" @@ websearch_to_tsquery($1)')).toBe("select from product_index where document @@ websearch_to_tsquery($1)");
  expect(shortSql('INSERT INTO "mail" ("order_id", "template") VALUES ($1, $2)')).toBe("insert into mail");
  expect(shortSql('UPDATE "order" SET "status" = $1 WHERE "id" = $2')).toBe("update order set status = $1 where id = $2");
  expect(titleOfStatement({ statement: '\n  SELECT 1 FROM "price"', table: "price" })).toBe("SELECT price");
});
