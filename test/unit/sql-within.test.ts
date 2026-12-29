import { expect, test } from "bun:test";
import { sqlWithin } from "../../web/src/services/sql.ts";

const PRICE = 'SELECT "amount" FROM "price" WHERE "product_id" = $1 AND "list_id" = $2 ORDER BY "valid_from" DESC LIMIT ?';

test("a statement that fits is whole, without its columns", () => {
  expect(sqlWithin('SELECT "id", "state" FROM "parcel" WHERE "order_id" = $1', 47)).toBe("select from parcel where order_id = $1");
  expect(sqlWithin('INSERT INTO "mail" ("order_id", "template") VALUES ($1, $2)', 47)).toBe("insert into mail");
});

test("a long one gives way in its middle, and ends on what tells it from the others", () => {
  expect(sqlWithin(PRICE, 38)).toBe("select from price … list_id = $2");
  expect(sqlWithin(PRICE, 47)).toBe("select from price … list_id = $2");
  expect(sqlWithin('UPDATE "task" SET "state" = $1, "updated_at" = $2 WHERE "id" = $3', 47)).toBe("update task set state … where id = $3");
  expect(sqlWithin('SELECT * FROM "session" LEFT JOIN "account" ON "account"."id" = "session"."account_id" ORDER BY 1', 47)).toBe("select from session … join account");
  expect(sqlWithin('WITH "flags" AS (SELECT 1 FROM "rule" WHERE "rule"."user" = $1) SELECT * FROM "flags" WHERE "a" = $1 AND "b" = $2', 47)).toBe("with flags … from rule");
});

test("it is never longer than its room, and never ends on half a condition", () => {
  for (const letters of [24, 30, 38, 47, 60]) for (const statement of [PRICE, 'UPDATE "order" SET "paid_at" = $1, "payment_id" = $2 WHERE "id" = $3', 'SELECT * FROM "notification" WHERE "user_id" = $1 AND "read_at" IS NULL ORDER BY "created_at" DESC LIMIT $2', 'ALTER TABLE "deliveries" ADD COLUMN "retry_at" timestamptz']) {
    const said = sqlWithin(statement, letters);
    expect(said.length).toBeLessThanOrEqual(Math.max(letters, 27));
    expect(said).not.toMatch(/(?:=|,| and| where| set| by) …| {2}/);
  }
});
