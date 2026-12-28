import { describe, expect, test } from "bun:test";
import { readerOf } from "@web/kit/highlighter.ts";
import { readLog } from "@web/kit/log.ts";
import { readStack, sqlLines, type Piece } from "@web/kit/reading.ts";

const inkOf = (pieces: Piece[], text: string) => pieces.find((piece) => piece.text === text)?.ink;
const whole = (pieces: Piece[]) => pieces.map((piece) => piece.text).join("");

describe("a log line", () => {
  test("keeps every character", () => {
    for (const line of ['POST /checkout 402 in 797 ms trace=9f31c2ab77de0142', "it's 3 o'clock, isn't it", 'a="b c" https://shop.test/x?y=1', "", "=== 100% ==="]) expect(whole(readLog(line))).toBe(line);
  });

  test("the verb, the path, the duration and the values stand out", () => {
    const pieces = readLog("POST /checkout 402 in 797 ms order=7802 queue=order.confirm.email");
    expect([inkOf(pieces, "POST"), inkOf(pieces, "checkout"), inkOf(pieces, "797 ms"), inkOf(pieces, "7802"), inkOf(pieces, "email")]).toEqual(["http-post", "path-name", "log-number", "log-number", "job-name"]);
  });

  test("a long id steps back, a number inside a word is not one", () => {
    expect(inkOf(readLog("span 9f31c2ab77de0142 done"), "9f31c2ab77de0142")).toBe("log-quiet");
    expect(readLog("worker-2 stopped").every((piece) => !piece.ink)).toBe(true);
  });
});

test("a log line says what was answered, and reads a payload as one", () => {
  const inks = (line: string) => readLog(line).filter((piece) => piece.ink).map((piece) => `${piece.text} ${piece.ink}`);
  expect(inks("GET /v1/cart 200 in 40ms").slice(3)).toEqual(["200 status-done", "40ms log-number"]);
  expect(inks("POST /cart 500").at(-1)).toBe("500 status-failed");
  expect(inks("GET /cart 200 ms").at(-1)).toBe("200 ms log-number");
  expect(inks("status=404 total=500")).toEqual(["status= log-quiet", "404 status-refused", "total= log-quiet", "500 log-number"]);
  expect(inks('sent { "order": 7862, "country": "FR", "gift": true')).toEqual(["{ json-mark", '"order" json-key', ": json-mark", "7862 json-number", ", json-mark", '"country" json-key', ": json-mark", '"FR" json-string', ", json-mark", '"gift" json-key', ": json-mark", "true json-literal"]);
  expect(inks("Starting tax.declare, attempt 1")).toEqual(["tax job-family", ". job-mark", "declare job-name", "1 log-number"]);
  expect(inks("TypeError: Cannot read 'total' of undefined")).toEqual(["TypeError error", "'total' log-string"]);
});

describe("a stack", () => {
  const lines = readStack(`TypeError [ERR_X]: Cannot read 'sku' of undefined
    at confirm (src/checkout/confirm.ts:50:43)
    at async Cart.load (/srv/shop/src/cart.ts:19:7)
    at src/index.ts:4:1
    at async Object.handler (node_modules/fastify/lib/handleRequest.js:137:22)
    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)
Caused by: Timeout: 5000 ms
`);

  test("tells your frames from those of libraries", () => {
    expect(lines.map((line) => line.foreign)).toEqual([null, false, false, false, true, true, null]);
  });

  test("the file and its line stand out", () => {
    expect(lines.slice(1, 4).map(({ pieces }) => [inkOf(pieces, "confirm.ts") ?? inkOf(pieces, "cart.ts") ?? inkOf(pieces, "index.ts"), pieces.find((piece) => piece.ink === "code-number")?.text])).toEqual([["code-file", "50"], ["code-file", "19"], ["code-file", "4"]]);
    expect(whole(lines[2]!.pieces)).toBe("    at async Cart.load (/srv/shop/src/cart.ts:19:7)");
    expect(whole(lines[3]!.pieces)).toBe("    at src/index.ts:4:1");
  });

  test("the cause is an error too", () => {
    expect(inkOf(lines[6]!.pieces, "Timeout")).toBe("error");
  });
});

describe("a statement", () => {
  test("one clause per line, and text between quotes is left alone", () => {
    expect(sqlLines("select a  from t where b = 'x from  y' and c in (1) order by a")).toBe("select a\nfrom t\nwhere b = 'x from  y'\n  and c in (1)\norder by a");
    expect(sqlLines("select a from t for update")).toBe("select a\nfrom t\nfor update");
  });

  test("reads as in DataGrip, on the seven of the board", async () => {
    const read = await readerOf("sql");
    const says = (sql: string) => read(sql).flat().filter((piece) => piece.text.trim()).map((piece) => `${piece.text.trim()} ${piece.ink?.slice(4)}`).join("|");
    expect(says("select id from stock where sku = any($1) for update")).toBe("select keyword|id column|from keyword|stock table|where keyword|sku column|= operator|any function|( operator|$ param|1 param|) operator|for keyword|update keyword");
    expect(says("insert into mail (to_whom, subject) values ($1, $2)")).toContain("mail table|( operator|to_whom column|, operator|subject column|) operator|values keyword");
    expect(says("delete from session where expires_at < now()")).toContain("session table|where keyword|expires_at column|< operator|now function");
    expect(says("create index concurrently price_lists_shop on price_lists")).toMatch(/concurrently keyword\|price_lists_shop \w+\|on keyword\|price_lists table/);
  });

  test("tables, parameters and unknown functions take their ink", async () => {
    const read = await readerOf("sql");
    const [line] = read("select countIf(ok) from stock where sku = $1 and env = {env:String}");
    expect([inkOf(line!, "select"), inkOf(line!, "countIf"), inkOf(line!, "stock"), inkOf(line!, "1"), inkOf(line!, "{env:String}")]).toEqual(["sql-keyword", "sql-function", "sql-table", "sql-param", "sql-param"]);
    expect(whole(line!)).toBe("select countIf(ok) from stock where sku = $1 and env = {env:String}");
  });
});

test("each language has its own inks and borrows none", async () => {
  const samples = { ts: "const a = await pay('x', 3) // now", bash: "npx vigie start --port 5310 # go", json: '{ "order": 7781, "paid": true, "carrier": "Parcelo" }', sql: `select "id", count(*), 'x' from "stock" where sku = $1 and n > 2 -- now` } as const;
  for (const lang of ["ts", "bash", "json", "sql"] as const) {
    const own = { ts: "code", bash: "shell", json: "json", sql: "sql" }[lang];
    expect([...new Set((await readerOf(lang))(samples[lang]).flat().map(({ ink }) => ink).filter((ink) => ink && !ink.startsWith(`${own}-`)))]).toEqual([]);
  }
  const sql = (await readerOf("sql"))(samples.sql).flat();
  expect(['"id"', "count", "'x'", '"stock"', "sku", "$", "2", "-- now"].map((text) => inkOf(sql, text))).toEqual(["sql-column", "sql-function", "sql-string", "sql-table", "sql-column", "sql-param", "sql-number", "sql-comment"]);
});

describe("code", () => {
  test("each language loads and keeps every character", async () => {
    const samples = { ts: "const a = await pay('x', 3) // now\nthrow new CardDeclined(a)", json: '{ "order": 7781, "paid": true, "carrier": null }', bash: 'npx vigie start --port 5310 # go' } as const;
    for (const lang of ["ts", "json", "bash"] as const) expect((await readerOf(lang))(samples[lang]).map(whole).join("\n")).toBe(samples[lang]);
  });

  test("keywords, strings, numbers and comments of TypeScript", async () => {
    const pieces = (await readerOf("ts"))("const a = pay('x', 3) // now").flat();
    expect([inkOf(pieces, "const"), inkOf(pieces, "pay"), pieces.find((piece) => piece.text.includes("x"))?.ink, inkOf(pieces, "3"), pieces.at(-1)?.ink]).toEqual(["code-keyword", "code-function", "code-string", "code-number", "code-comment"]);
  });
});

test("a file of variables: its names, its signs, its values and what is quoted", async () => {
  const lines = (await readerOf("env"))('OTEL_SERVICE_NAME=shop-api\nVIGIE_URL=https://vigie.shop.example:4000/a=b\nPORT=4000\nHEADERS="authorization=vk_1"\n# kept out of the build');
  expect(lines.map(whole)).toEqual(["OTEL_SERVICE_NAME=shop-api", "VIGIE_URL=https://vigie.shop.example:4000/a=b", "PORT=4000", 'HEADERS="authorization=vk_1"', "# kept out of the build"]);
  expect(lines.map((line) => line.map(({ ink }) => ink))).toEqual([["json-key", "code-mark", "shell-rest"], ["json-key", "code-mark", "shell-rest"], ["json-key", "code-mark", "code-number"], ["json-key", "code-mark", "code-string"], ["code-comment"]]);
});

test("words for an agent: a command is read as one, and a variable that is set too", async () => {
  const read = await readerOf("brief");
  const text = "With AdonisJS, run: node ace add @vigiejs/adonis --url=https://vigie.shop.example\nVIGIE_KEY=$KEY\n\nThen start the app.";
  const lines = read(text);
  expect(lines.map(whole).join("\n")).toBe(text);
  expect(inkOf(lines[0]!, "node")).toBe("shell-command");
  expect(lines[0]![0]).toEqual({ text: "With AdonisJS, run: " });
  expect(inkOf(lines[1]!, "VIGIE_KEY")).toBe("json-key");
  expect(lines[3]!.every(({ ink }) => !ink)).toBe(true);

  const short = "# Its server\nNestJS     npx @vigiejs/nestjs init\nVite     vigie() from '@vigiejs/web/vite', last in vite.config";
  const [part, server, site] = read(short);
  expect([part, server, site].map((line) => whole(line!)).join("\n")).toBe(short);
  expect([part![0]!.ink, server![0]!.ink, inkOf(server!, "npx")]).toEqual(["code-comment", "code-comment", "shell-command"]);
  expect([inkOf(site!, "vigie()"), site!.find(({ text }) => text.startsWith("'"))?.ink]).toEqual(["code-variable", "code-string"]);
});
