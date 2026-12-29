import { shortRelease } from "../../server/lib/short-release.ts";
import { describe, expect, test } from "bun:test";
import { kept, readerOf } from "../../web/src/kit/highlighter.ts";
import { asOf, cutAt, langOf, readName, said, statusInk, type NameOf } from "../../web/src/kit/names.ts";
import { endOf, hasEnd, partsOf } from "../../web/src/kit/ident.tsx";
import { shapeOf } from "../../web/src/kit/name.tsx";
import { readLog, readSearch, readShape } from "../../web/src/kit/log.ts";
import { readStatement, written, type Piece } from "../../web/src/kit/reading.ts";

/** `POST writes|/v1/orders/ quiet|:id varies|/checkout lit` */
const told = (pieces: Piece[] | null) => pieces?.map(({ text, ink }) => (ink ? `${text}<${ink}>` : text)).join("|") ?? null;
const read = (text: string, of?: NameOf) => told(readName(text, of));

describe("a route", () => {
  test.each([
    ["POST /v1/admin/products/:id/text", "POST<http-post>| |/v1/admin/products/<path-part>|:id<path-param>|/text<path-name>"],
    ["GET /v1/search", "GET<http-get>| |/v1/<path-part>|search<path-name>"],
    ["PATCH /v1/customers/:id", "PATCH<http-patch>| |/v1/customers/<path-part>|:id<path-param>"],
    ["DELETE /v1/carts/:id/items", "DELETE<http-delete>| |/v1/carts/<path-part>|:id<path-param>|/items<path-name>"],
    ["/products/[slug]", "/products/<path-part>|[slug]<path-param>"],
    ["/v1/a/{id}/b/:other/c", "/v1/a/<path-part>|{id}<path-param>|/b/<path-part>|:other<path-param>|/c<path-name>"],
    ["/", "/<path-name>"],
    ["/cart", "/<path-part>|cart<path-name>"],
    ["/v1/orders/7862/pay?again=1", "/v1/orders/<path-part>|7862<path-param>|/pay<path-name>|?again=1<path-part>"],
    ["GET ready", "GET<http-get>| |ready<path-name>"],
  ])("%s", (text, wanted) => expect(read(text)).toBe(wanted));
});

describe("a job, and what is named like one", () => {
  test.each([
    ["receipts.email", "receipts<job-family>|.<job-mark>|email<job-name>"],
    ["paynest.payment.ingest", "paynest.payment<job-family>|.<job-mark>|ingest<job-name>"],
    ["stock.forProduct", "stock<job-family>|.<job-mark>|forProduct<job-name>"],
    ["OrdersController.pay()", "OrdersController<code-type>|.<code-mark>|pay<code-function>|()<code-mark>"],
  ])("%s", (text, wanted) => expect(read(text)).toBe(wanted));
});

describe("the others", () => {
  test.each<[string, NameOf | undefined, string | null]>([
    ["total.ts", undefined, "total.ts<code-file>"],
    ["hero.webp", undefined, "hero.webp<code-file>"],
    ["src/cart/total.ts:13", undefined, "src/cart/<code-comment>|total.ts<code-file>|:<code-mark>|13<code-number>"],
    ["app/orders/[id]/page.tsx", undefined, "app/orders/<code-comment>|[id]<path-param>|/<code-comment>|page.tsx<code-file>"],
    ["https://api.paynest.example/v2/charges", undefined, "https://api.<host-part>|paynest.example<host-name>|/v2/<path-part>|charges<path-name>"],
    ["api.paynest.example", "address", "api.<host-part>|paynest.example<host-name>"],
    ["api.paynest.example", undefined, "api.<host-part>|paynest.example<host-name>"],
    ["mail.shop.co.uk", "address", "mail.<host-part>|shop.co.uk<host-name>"],
    ["2.31.0 8d1e07f", undefined, "2.31.0<release-version>| 8d1e07f<release-build>"],
    ["2026.12.25-a41c7de", undefined, "2026.12.25<release-version>|-a41c7de<release-build>"],
    ["8d1e07f", "release", "8d1e07f<release-version>"],
    ["0 3 * * *", undefined, "0<log-number>| <log-quiet>|3<log-number>| * * *<log-quiet>"],
    ["*/5 * * * MON-FRI", undefined, "*/<log-quiet>|5<log-number>| * * * <log-quiet>|MON-FRI<log-number>"],
    ["TypeError: Cannot read 'total' of undefined", "error", "TypeError<error>|: <code-mark>|Cannot read |'total'<code-string>| of undefined"],
    ["ECONNREFUSED", "error", "ECONNREFUSED<error>"],
    ["connect ECONNREFUSED 127.0.0.1:5432", "error", "connect |ECONNREFUSED<error>| 127.0.0.1:5432"],
    ["The bank answered 502 after 3 tries", "error", "The bank answered |502<status-failed>| after |3<code-number>| tries"],
    ["Message <01-a@mail.example> not found", "error", "Message |<01-a@mail.example><code-string>| not found"],
    ["paynest.example /v1/charges", "address", "paynest.example<host-name>| |/v1/<path-part>|charges<path-name>"],
    ["Postwing /v2/email", "address", "Postwing<host-name>| |/v2/<path-part>|email<path-name>"],
    ["api.paynest.example/ready", undefined, "api.<host-part>|paynest.example<host-name>|/<path-part>|ready<path-name>"],
    ["db.client.connection.count, used", undefined, "db.client.connection<job-family>|.<job-mark>|count<job-name>|, used<job-mark>"],
    // Beside `cart_line` in the list of tables, it is one of them.
    ["receipt", "sql", "receipt<sql-table>"],
    ["cart_line", "sql", "cart_line<sql-table>"],
    ["Orders", "sql", null],
    ["GET / that fail", undefined, "GET<http-get>| |/<path-name>| that fail"],
    ["OTEL_SERVICE_NAME=shop-api", undefined, "OTEL_SERVICE_NAME<shell-option>|=shop-api<shell-rest>"],
    ["request_id", undefined, "request_id<job-name>"],
    ["durationMs", undefined, "durationMs<job-name>"],
    ["CARD_DECLINED", undefined, "CARD_DECLINED<job-name>"],
    ["CARD_DECLINED", "error", "CARD_DECLINED<error>"],
    ["PaymentDeclinedException", undefined, "PaymentDeclinedException<error>"],
    ["CARD_DECLINED: 'insufficient_funds' from api.paynest.example", undefined, "CARD_DECLINED<error>|: <code-mark>|'insufficient_funds'<code-string>| from |api.<host-part>|paynest.example<host-name>"],
    ["request to https://hooks.tallio.example/v3 failed", "error", "request to |https://hooks.<host-part>|tallio.example<host-name>|/<path-part>|v3<path-name>| failed"],
    ["429 POSTWING_THROTTLED", undefined, "429<status-refused>| |POSTWING_THROTTLED<job-name>"],
    // A size, not a status and its reason.
    ["282 KB", undefined, null],
    ["version:1ed5c2dc route:/v1/orders/:id", undefined, "version:1ed5c2dc route:|/v1/orders/<path-part>|:id<path-param>"],
    ["Total of total_cents, by customerId", undefined, "Total of |total_cents<job-name>|, by |customerId<job-name>"],
    ["SELECT cart_line", "sql", "select from<sql-keyword>| |cart_line<sql-table>"],
    ["UPDATE order", undefined, "update<sql-keyword>| |order<sql-table>"],
    ["DELETE cart", "sql", "delete from<sql-keyword>| |cart<sql-table>"],
    ["Taxbox createQuote", "address", "Taxbox<call-company>| |createQuote<call-operation>"],
    ["Taxbox is slow", "address", null],
    ["GET session:*", undefined, "GET<cache-command>| |session<cache-key>|:<cache-mark>|*<cache-param>"],
    ["HGETALL cart:7862:lines", "cache", "HGETALL<cache-command>| |cart<cache-key>|:<cache-mark>|7862<cache-param>|:<cache-mark>|lines<cache-key>"],
    ["get session:*", "cache", "get<cache-command>| |session<cache-key>|:<cache-mark>|*<cache-param>"],
    ["get up", undefined, null],
    ["Release", "release", null],
    ["GET localhost:3000", undefined, "GET<http-get>| |localhost<host-name>|:3000<host-part>"],
    ["load /products/:slug", undefined, "load<path-name>| |/products/<path-part>|:slug<path-param>"],
  ])("%s", (text, of, wanted) => expect(read(text, of)).toBe(wanted));
});

// In mono, and in no ink: the table of the owner has no kind for them. An e-mail is a person's.
describe("who and which one", () => {
  test.each([
    ["GET /reset 404", "GET<http-get>| |/<path-part>|reset<path-name>| 404<status-refused>"],
    ["POST /v1/orders/:id runs at most 20 queries", "POST<http-post>| |/v1/orders/<path-part>|:id<path-param>| runs at most 20 queries"],
    ["parcelo.ship calls Parcelo exactly once", "parcelo<job-family>|.<job-mark>|ship<job-name>| calls Parcelo exactly once"],
    ['There is no "order.paid" here.', 'There is no "|order<job-family>|.<job-mark>|paid<job-name>|" here.'],
    ["No answer from GET /v1/cart, or from api.paynest.example.", "No answer from |GET<http-get>| |/v1/<path-part>|cart<path-name>|, or from |api.<host-part>|paynest.example<host-name>|."],
    ["Connect it, at http://localhost:4000.", "Connect it, at |http://<host-part>|localhost<host-name>|:4000<host-part>|."],
    ["paynest.example /v1/charges", "paynest.example<host-name>| |/v1/<path-part>|charges<path-name>"],
    ["zoe@comptoirlune.example", null],
    ["Write to zoe@comptoirlune.example, e.g. on/off 24/7", null],
    ["order_7862", "order_7862"],
    ["run_01JG4QZ", "run_01JG4QZ"],
    ["usr_louisetanguy", "usr_louisetanguy"],
    ["8d1e07f", "8d1e07f"],
    ["4bf92f3577b34da6a3ce929d0e0e4736", "4bf92f3577b34da6a3ce929d0e0e4736"],
    ["01938f7c-1a2b-7c3d-8e4f-5a6b7c8d9e0f", "01938f7c-1a2b-7c3d-8e4f-5a6b7c8d9e0f"],
  ])("%s", (text, wanted) => expect(read(text)).toBe(wanted));
});

test("what people wrote stays as it is", () => {
  for (const text of ["Zoé Moreau", "Select a carrier first", "Update of the stock", "shop-api", "web-3", "42", "1,063", "722.9K", "3.4M", "10.2.0.14", "10:59:59", "409 ms", "Payments, late", "A. Moreau", "iPhone", "eBay", "macOS", "GitHub", "JavaScript", "timeout", "TIMEOUT", ""]) expect([text, read(text)]).toEqual([text, null]);
  expect(read("receipts.email", "text")).toBeNull();
  // Somebody without a name is an id, in mono and in no ink.
  expect(read("cus_1004", "text")).toBe("cus_1004");
  for (const one of ["gpt-5.5", "gemini-2.5-pro", "python3.12"]) expect(read(one)).toBeNull();
});

test("Node.js is a product, checkout.js a file", () => {
  expect(["Node.js", "Next.js", "Vue.js"].map((name) => read(name))).toEqual([null, null, null]);
  expect(read("checkout.js")).toBe("checkout.js<code-file>");
  expect(read("src/Cart.js")).toContain("Cart.js<code-file>");
});

test("a statement is read before its grammar is here: the same letters, so that nothing slides when it comes", async () => {
  const read = await readerOf("sql");
  const letters = (lines: Piece[][]) => lines.map((line) => line.map(written).join(""));
  for (const text of ['SELECT "amount" FROM "price" WHERE "list_id" = $1 ORDER BY "valid_from" DESC LIMIT 1', "select count(*), sum(o.total)\nfrom orders o\nwhere o.at > now() - interval '30 days' -- note", "INSERT INTO mail (subject) VALUES ('it''s late')"]) expect(letters(readStatement(text))).toEqual(letters(read(text)));
});

test("a statement in capitals needs nobody to say that it is one, and a level is read where it is said", () => {
  expect(langOf('SELECT "amount" FROM "price" WHERE "list_id" = $1')).toBe("sql");
  expect(langOf("Select a carrier from the list first")).toBeNull();
  expect([read("warn", "level"), read("warn"), read("wrong", "level")]).toEqual(["warn<level-warn>", null, null]);
});

test("a statement in two words is said as the statement it stands for", () => {
  expect([said("SELECT price"), said("INSERT mail"), said("UPDATE order"), said("DELETE cart"), said("DELETE cart", "sql"), said("GET ready"), said("Select a carrier")]).toEqual(["select from price", "insert into mail", "update order", "DELETE cart", "delete from cart", "GET ready", "Select a carrier"]);
  expect(told(readName("select from price", "sql"))).toBe("select from<sql-keyword>| |price<sql-table>");
  expect([{ text: "SELECT", ink: "sql-keyword" as const }, { text: "COUNT", ink: "sql-function" as const }, { text: "countIf", ink: "sql-function" as const }, { text: "GET", ink: "cache-command" as const }, { text: "GET", ink: "http-get" as const }].map(written)).toEqual(["select", "count", "countIf", "get", "GET"]);
});

test("what was answered has the ink of its hundred", () => expect(["200", 301, "404", 500, "600", "42"].map(statusInk)).toEqual(["status-done", "status-moved", "status-refused", "status-failed", undefined, undefined]));

test("no character is added or lost, wherever it is cut", () => {
  for (const text of ["POST /v1/orders/:id/checkout", "GET  /a//b/", "at totalOf (src/cart/total.ts:13:5)", "a.b.c.d", "//", "?", "/?", "https://x.example:8080/a?b=c#d", "v7", "* * * * *", "vigie/web/src/kit/ident.tsx:12:4", "a..b", ".hidden", "x:", "🙂.é"]) {
    const pieces = readName(text) ?? [{ text }];
    expect(pieces.map((piece) => piece.text).join("")).toBe(text);
    for (let at = 0; at <= text.length; at++) expect(cutAt(pieces, at).map((side) => side.map((piece) => piece.text).join(""))).toEqual([text.slice(0, at), text.slice(at)]);
  }
});

describe("what many lines have in common is read as the lines themselves, and its blanks by their names", () => {
  test.each([
    ["mail.<id> failed", "mail<job-family>|.<job-mark>|id<log-varies>| failed"],
    ["dropped in v7.<n>", "dropped in |v7.<release-version>|n<log-varies>"],
    ["GET /v1/orders/<id> in <num> ms", "GET<http-get>| |/v1/orders/<path-part>|id<log-varies>| in |num<log-varies>| ms"],
    ["<any> paid by {who}", "*<log-varies>| paid by |who<log-varies>"],
    ["no blank here", "no blank here"],
  ])("%s", (shape, wanted) => expect(told(readShape(shape))).toBe(wanted));
});
test("a file in a sentence is a name", () => expect(told(readName("Changed in src/main.ts")!)).toBe("Changed in |src/<code-comment>|main.ts<code-file>"));

test("a log line reads its route as a list does", () => expect(told(readLog("POST /v1/orders/:id/pay 402"))).toStartWith("POST<http-post>| |/v1/orders/<path-part>|:id<path-param>|/pay<path-name>| |402<status-refused>"));

describe("a log line says each thing as the rest of the product does", () => {
  test.each([
    ["route=/v1/orders/:id took=12ms", "route=<log-quiet>|/v1/orders/<path-part>|:id<path-param>| |took=<log-quiet>|12ms<log-number>"],
    ["state=timed_out status=503 user=\"Inès\"", 'state=<log-quiet>|timed_out<log-string>| |status=<log-quiet>|503<status-failed>| |user=<log-quiet>|"Inès"<log-string>'],
    ["length content-length 1482", "length |content-length<log-field>| |1482<log-number>"],
    ["the authorization failed", "the authorization failed"],
    ["content-type: text/plain", "content-type<log-field>|: text/plain"],
    ["asked orders_by_day in 12.4 ms", "asked |orders_by_day<job-name>| in |12.4 ms<log-number>"],
    ["at src/orders/total.ts:88", "at |src/orders/<code-comment>|total.ts<code-file>|:<code-mark>|88<code-number>"],
    [`SELECT "id" FROM "orders" WHERE state = 'open'`, `SELECT<sql-keyword>| |"id"<sql-column>`],
    ["Printing the label, please wait", "Printing the label, please wait"],
  ])("%s", (text, wanted) => expect(told(readLog(text))).toStartWith(wanted));
  test("a statement in a line has the inks of a block of code", () => {
    const pieces = readLog(`slow: SELECT "id" FROM "orders" WHERE state = 'open' LIMIT $1`);
    const inkOf = (text: string) => pieces.find((piece) => piece.text.trim() === text)?.ink;
    expect([inkOf("SELECT"), inkOf('"id"'), inkOf("FROM"), inkOf('"orders"'), inkOf("state"), inkOf("'open'"), inkOf("$1")]).toEqual(["sql-keyword", "sql-column", "sql-keyword", "sql-table", "sql-column", "sql-string", "sql-param"]);
    expect(pieces.map(({ text }) => text).join("")).toBe(`slow: SELECT "id" FROM "orders" WHERE state = 'open' LIMIT $1`);
  });
});

test("the search says a path as a path, and a word as a value", () => {
  expect(told(readSearch("route:/v1/orders/:id level:error took:>120ms version:1ed5c2dc"))).toBe("route<log-field>|:<log-quiet>|/v1/orders/<path-part>|:id<path-param>| |level<log-field>|:<log-quiet>|error<level-error>| |took<log-field>|:<log-quiet>|>120ms<log-number>| |version<log-field>|:<log-quiet>|1ed5c2dc<release-version>");
});

describe("a language goes through its grammar", () => {
  test("JSON says so itself, a statement is said to be one", () => {
    expect([langOf('{ "order": 7862 }'), langOf('[{"sku":"A"}]'), langOf("[slug]"), langOf("{id}"), langOf("select 1"), langOf("select 1", "sql")]).toEqual(["json", "json", null, null, null, "sql"]);
  });
  test("what people named beside a database is no statement", () => {
    expect(["Orders moved to the new table", "Connections run out", "15 more", "Update of the stock", "price"].map((text) => langOf(text, "sql"))).toEqual([null, null, null, null, null]);
    expect(["SELECT receipt from a", "-- again\nselect 1", "with a as (select 1) select * from a", "(select 1)"].map((text) => langOf(text, "sql"))).toEqual(["sql", "sql", "sql", "sql"]);
  });
  test("a statement on one line has the inks of a block of code", async () => {
    const sql = (await readerOf("sql"))("update stock set reserved = reserved + 1 where sku = $1").flat();
    expect(sql.find(({ text }) => text.trim() === "update")?.ink).toBe("sql-keyword");
    expect(sql.find(({ text }) => text.trim() === "stock")?.ink).toBe("sql-table");
    expect(sql.find(({ text }) => text.trim() === "reserved")?.ink).toBe("sql-column");
  });
  test("each text is read once, and the oldest is forgotten first", () => {
    let times = 0;
    const reader = kept((code) => { times++; return [[{ text: code }]]; });
    for (let i = 0; i < 50; i++) for (let row = 0; row < 200; row++) reader(`select ${row}`);
    expect(times).toBe(200);
    for (let row = 200; row < 2_200; row++) reader(`select ${row}`);
    reader("select 2199");
    expect(times).toBe(2_200);
    reader("select 0");
    expect(times).toBe(2_201);
  });
});

test("a query is read as the statement it is, wherever it is named", () => {
  expect(asOf(shapeOf({ is: "query", hash: "ab12" }))).toBe("sql");
  // Cut where the row ends, never in its middle: its verb and its table tell it from another.
  for (const text of ["select from price where product_id = any($1) and list_id = $2 limit ?", "update task set state = $1 where id = $2", "delete from cart where id = $1"]) expect(langOf(text, "sql")).toBe("sql");
});

test("a name that is cut goes on at its last word", () => {
  const ends = (name: string) => name.slice(endOf(name));
  expect(["/v1/orders/:id/checkout", "postwing.example /v2/email/outbound-emails", "paynest.payment.ingest", "/v1/orders/:id", "tallio.customer.sync", "/v1/warehouses/reservation-adjustments", "tsk_2b6a9482720d11aa4"].map(ends)).toEqual(["/checkout", "/outbound-emails", ".ingest", "/orders/:id", ".customer.sync", "-adjustments", "2720d11aa4"]);
  // A short word at the end is whole when nothing longer stands before it.
  expect(["parcelo.ship", "invoices.sync", "tax.declare"].map(ends)).toEqual([".ship", ".sync", ".declare"]);
  expect(["parcelo.ship", "invoices.sync", "connections", "worker-2"].map(hasEnd)).toEqual([true, true, false, false]);
});

test("what is left of a cut path is never the name of another one: two letters of its start, or its last part alone", () => {
  expect(partsOf("/products/:slug")).toEqual({ start: "/products", between: "/", end: ":slug", least: 3 });
  expect(partsOf("accounts.company.refresh")).toEqual({ start: "accounts.company", between: ".", end: "refresh", least: 3 });
  // All of a short start is there, or none of it.
  expect(partsOf("/a/orders-of-today")).toMatchObject({ start: "/a", end: "orders-of-today", least: 2 });
  // No word begins there.
  expect(partsOf("tsk_2b6a9482720d11aa4")).toMatchObject({ between: "", end: "2720d11aa4" });
});

test("a release that is a commit is said in seven letters, and any other as it is", () => {
  const commit = "9f3c2a7be04d15c86f7a90b3d2e41c5867fa0b12";
  expect(said(commit, "release")).toBe("9f3c2a7");
  // Only where it is known to be one: a trace of as many letters is no release.
  expect(said(commit)).toBe(commit);
  expect([commit.toUpperCase(), `2.4.0-${commit}`, `main@${commit.slice(0, 12)}`].map(shortRelease)).toEqual(["9F3C2A7", "2.4.0-9f3c2a7", "main@9f3c2a7"]);
  for (const kept of ["2.4.0", "1ed5c2dc", "202612251430", "2026.12.25-a41c7de", "v11", "release-candidate"]) expect(shortRelease(kept)).toBe(kept);
});

test("what Vigie fills in a statement is read as a function, in one piece", () => {
  const inks = readStatement("select a from requests where $__timeFilter(at) and env = $__env and id = $1")[0]!.filter(({ text }) => text.includes("$")).map(({ text, ink }) => [text, ink]);
  expect(inks).toEqual([["$__timeFilter", "sql-function"], ["$__env", "sql-function"], ["$1", "sql-param"]]);
});
