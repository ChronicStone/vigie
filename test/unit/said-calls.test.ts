import { statementName } from "../../server/api/parts.ts";
import { expect, test } from "bun:test";
import { cacheCallOf, tableOf } from "../../server/lib/said-calls.ts";
import { shortSql } from "../../web/src/services/sql.ts";

/** The same row of the same table, as each library writes it. */
const INSERTS: [by: string, statement: string, short: string][] = [
  ["TypeORM on Postgres", `INSERT INTO "products"("slug", "price") VALUES ($1, $2) RETURNING "id"`, "insert into products"],
  ["by hand", "insert into products(slug, price) values (?, ?)", "insert into products"],
  ["TypeORM on MySQL", "INSERT INTO `products`(`slug`, `price`) VALUES (?, ?)", "insert into products"],
  ["Prisma", `INSERT INTO "public"."products" ("slug") VALUES ($1)`, "insert into public.products"],
  ["Prisma on MySQL", "INSERT INTO `shop`.`products`(`slug`) VALUES (?)", "insert into shop.products"],
  ["Sequelize on SQL Server", "INSERT INTO [shop].[dbo].[products] ([slug]) VALUES (@0)", "insert into shop.dbo.products"],
  ["Drizzle", `insert into "products" ("slug") values ($1)`, "insert into products"],
  ["on two lines", `INSERT INTO products\n  (slug)\nVALUES ($1)`, "insert into products"],
  ["without columns", "INSERT INTO products VALUES (1)", "insert into products"],
];
test.each(INSERTS)("the table of an insert, %s", (_, statement, short) => {
  expect(tableOf(statement)).toBe("products");
  expect(shortSql(statement)).toBe(short);
});
test("the table of the others", () => {
  expect(["SELECT * FROM `shop`.`products` WHERE id = ?", `UPDATE "products" SET price = $1`, "update only products set a = 1", "DELETE FROM [dbo].[products]", "select p.* from (select id from products) p", "INSERT IGNORE INTO `products`(`a`) VALUES (1)"].map(tableOf)).toEqual(Array(6).fill("products"));
  expect(tableOf("BEGIN")).toBe("");
});
test("a list of a statement that is no insert keeps how it finds its rows", () => {
  expect(shortSql(`SELECT "id", "slug" FROM "products" WHERE "slug" = $1`)).toBe("select from products where slug = $1");
});

const SHA = "8f2c1d0b7a6e5f4c3b2a19087f6e5d4c3b2a1908";
test.each([
  [`evalsha ${SHA} 9 bull:receipts:wait bull:receipts:active bull:receipts:events 1766760000000`, "evalsha bull:receipts:wait"],
  [`EVALSHA ${SHA} 1 lock:order_7781 token 30000`, "EVALSHA lock:order_7781"],
  [`evalsha ${SHA} 0 now`, "evalsha"],
  [`evalsha ${SHA}`, "evalsha"],
  [`evalsha ${SHA} [3 other arguments]`, "evalsha"],
  [`evalsha ${SHA} 1`, "evalsha"],
  [`evalsha ${SHA} ?`, "evalsha"],
  [`evalsha ${SHA} 1 [2 other arguments]`, "evalsha"],
  ['eval local n = redis.call("get", KEYS[1]) return n 1 stock:7781', "eval"],
  ["fcall reserve 1 stock:7781 2", "fcall stock:7781"],
  ["GET session:*", "GET session:*"],
  ["set product:12 {\"a\":1} EX 60", "set product:12"],
  ["xreadgroup GROUP mail worker-1 COUNT 10 BLOCK 2000 STREAMS mails:out >", "xreadgroup mails:out"],
  ["bzpopmin bull:receipts:marker 5", "bzpopmin bull:receipts:marker"],
  ["ping", "ping"],
])("%s", (command, said) => expect(cacheCallOf(command)).toBe(said));

test.each([
  ["select * from orders", "SELECT orders"],
  ["with late as (select id from orders where due < now() and (paid or sent)) select * from late", "SELECT orders"],
  ["WITH gone AS MATERIALIZED (SELECT ')' AS mark FROM carts AND x) DELETE FROM carts USING gone", "DELETE carts"],
  ["with a as (select 1 from b), c as (select 2 from a) insert into d select * from c", "INSERT d"],
  ["with paid as (select id from orders) update invoices set sent = true", "UPDATE invoices"],
  ["with cut as (select id from orders where", "WITH orders"],
])("a query is named by what it does: %s", (statement, name) => void expect(statementName(statement)).toBe(name));
