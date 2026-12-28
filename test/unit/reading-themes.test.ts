/**
 * THE LOCK of the reading colours, set by the owner on 26 December 2026: "ok all good. Lock, enforce". Its colours are those of the Optical boards, chosen on 28 December.
 * Each kind of thing has a theme of its own, so a word is known for what it is before it is read.
 * A colour, a kind or a rule changes here and in tokens.css together, and only when the owner says so.
 */
import { describe, expect, test } from "bun:test";
import { readerOf, type Lang } from "../../web/src/kit/highlighter.ts";
import { readLog } from "../../web/src/kit/log.ts";
import { readName, said, statusInk, type NameOf } from "../../web/src/kit/names.ts";
import { readStack, written, type Ink, type Piece } from "../../web/src/kit/reading.ts";

/** In the dark, as the owner approved them. In the light each is the same hue, dark enough to read. */
const TABLE: Record<string, Record<string, string>> = {
  "HTTP method": { "http-get": "3DDC97", "http-post": "F5B84C", "http-put": "58AFFF", "http-patch": "C084FC", "http-delete": "FFFFFF", "http-other": "A1A1AA" },
  Path: { "path-part": "909199", "path-param": "5FE3F0", "path-name": "FFFFFF" },
  "Status code": { "status-done": "3DDC97", "status-moved": "58AFFF", "status-refused": "F5B84C", "status-failed": "FF8597" },
  "Log level": { "level-error": "FF8597", "level-warn": "F5B84C", "level-info": "7DD3FC", "level-debug": "909199" },
  "SQL": { "sql-keyword": "F472B6", "sql-table": "7DD3FC", "sql-column": "F4F4F5", "sql-function": "C084FC", "sql-string": "4ADE80", "sql-number": "FBBF24", "sql-param": "FBBF24", "sql-operator": "A1A1AA", "sql-comment": "909199" },
  "JSON": { "json-key": "7DD3FC", "json-string": "4ADE80", "json-number": "FBBF24", "json-literal": "C084FC", "json-mark": "909199" },
  "Code and stack": { "code-function": "C084FC", "code-type": "5FE3F0", "code-keyword": "F472B6", "code-string": "4ADE80", "code-number": "FBBF24", "code-file": "FFFFFF", "code-comment": "909199", "code-mark": "909199", "code-variable": "7DD3FC" },
  "Call to a company": { "call-company": "FFFFFF", "call-operation": "C084FC" },
  Cache: { "cache-command": "7DD3FC", "cache-key": "F4F4F5", "cache-param": "7DD3FC", "cache-mark": "909199" },
  Shell: { "shell-command": "4ADE80", "shell-option": "7DD3FC", "shell-rest": "E4E4E7" },
  "Job, queue, dotted name": { "job-family": "7DD3FC", "job-mark": "909199", "job-name": "FFFFFF" },
  Host: { "host-part": "909199", "host-name": "FFFFFF" },
  Release: { "release-version": "58AFFF", "release-build": "909199" },
  "Inside a line of log": { "log-number": "FBBF24", "log-string": "4ADE80", "log-field": "7DD3FC", "log-quiet": "909199", "log-varies": "5FE3F0" },
};
const LOCKED = Object.assign({}, ...Object.values(TABLE)) as Record<string, string>;

// ── 1. The table is what tokens.css says ─────────────────────────────────────────────────────────────────────────────

const TOKENS = await Bun.file(`${import.meta.dir}/../../web/src/kit/tokens.css`).text();
type Rgb = [number, number, number];
const hex = (text: string): [...Rgb, number] => { const [r, g, b, a = 255] = text.slice(1).match(/../g)!.map((pair) => Number.parseInt(pair, 16)); return [r!, g!, b!, a / 255]; };
const side = (name: string, dark: boolean) => { const [, light, night] = new RegExp(`${name}: light-dark\\((#[0-9a-f]+), ?(#[0-9a-f]+)`).exec(TOKENS)!; return hex(dark ? night! : light!); };
const over = ([r, g, b, a]: [...Rgb, number], ground: Rgb): Rgb => [r, g, b].map((one, i) => one! * a + ground[i]! * (1 - a)) as Rgb;
const line = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const lab = (c: Rgb) => { const [r, g, b] = c.map(line) as Rgb; const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt) as Rgb; return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s] as Rgb; };
const light = (c: Rgb) => { const [r, g, b] = c.map(line) as Rgb; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [light(a), light(b)].toSorted((m, n) => n - m) as [number, number]; return (x + 0.05) / (y + 0.05); };

const WRITTEN = [...TOKENS.matchAll(/^  --((?!k-)[a-z]+-[a-z]+): light-dark\((#[\da-f]{6}), (#[\da-f]{6})\);$/gm)].map(([, name, day, night]) => ({ name: name!, day: day!, night: night! }));

test("tokens.css has these colours and no other", () => expect(Object.fromEntries(WRITTEN.map(({ name, night }) => [name, night.slice(1).toUpperCase()]))).toEqual(LOCKED));

test("in the light each keeps its hue", () => {
  const hueOf = (colour: string) => { const [, a, b] = lab(hex(colour).slice(0, 3) as Rgb); return Math.hypot(a, b) < 0.02 ? null : (Math.atan2(b, a) * 180) / Math.PI; };
  const off = WRITTEN.flatMap(({ name, day, night }) => { const [a, b] = [hueOf(day), hueOf(night)]; const far = a === null || b === null ? (a === b ? 0 : 360) : Math.abs(((a - b + 540) % 360) - 180); return far > 6 ? [`${name}: ${far.toFixed(0)}° away`] : []; });
  expect(off).toEqual([]);
});

/** Every ground a name stands on: the page, a block and its header, a group of rows, a menu, a row pointed at, picked or wrong, and the header of what is wrong. */
const GROUNDS = ["--k-canvas", "--k-ground", "--k-head", "--k-band", "--k-float", "--k-here", "--k-selected", "--k-chip", "--k-bad-ground", "--k-bad-head"];

test.each([["dark", true], ["light", false]] as const)("each can be read on every ground a name stands on, %s", (_, dark) => {
  const plain = (name: string): Rgb => side(name, dark).slice(0, 3) as Rgb;
  const grounds: Record<string, Rgb> = { hover: over(side("--k-hover", dark), plain("--k-ground")), ...Object.fromEntries(GROUNDS.map((name) => [name, plain(name)])) };
  const inks = { error: "--k-bad-ink", act: "--k-blue-ink", muted: "--k-muted", ...Object.fromEntries(WRITTEN.map(({ name }) => [name, `--${name}`])) };
  const faint = Object.entries(grounds).flatMap(([where, under]) => Object.entries(inks).flatMap(([ink, token]) => { const has = contrast(plain(token), under); return has < 4.5 ? [`${ink} on ${where}: ${has.toFixed(2)}`] : []; }));
  expect(faint).toEqual([]);
});

/** A tag is read on its own ground, and the ground says the same as its word. */
test.each(["ok", "warn", "bad", "blue"])("the words of a tag are read on its ground, %s", (tone) => {
  for (const dark of [true, false]) expect(contrast(side(`--k-${tone}-ink`, dark).slice(0, 3) as Rgb, side(`--k-${tone}-tag`, dark).slice(0, 3) as Rgb)).toBeGreaterThanOrEqual(4.5);
});

test("a word in blue is the blue of the drawings", () => {
  const hue = (name: string) => { const [, a, b] = lab(side(name, false).slice(0, 3) as Rgb); return (Math.atan2(b, a) * 180) / Math.PI; };
  expect(Math.abs(hue("--k-blue-ink") - hue("--k-blue"))).toBeLessThan(4);
});

test("reading.module.css gives each ink its own token", async () => {
  const css = await Bun.file(`${import.meta.dir}/../../web/src/kit/reading.module.css`).text();
  const rules = [...css.matchAll(/^\[data-ink\]\[data-ink="([\w-]+)"\] \{ color: var\(--([\w-]+)\); \}$/gm)].map(([, ink, token]) => [ink!, token!]);
  expect(Object.fromEntries(rules)).toEqual({ error: "k-bad-ink", ...Object.fromEntries(Object.keys(LOCKED).map((name) => [name, name])) });
  expect(rules).toHaveLength(Object.keys(LOCKED).length + 1);
});

// ── 2. Each kind reads in its own theme ──────────────────────────────────────────────────────────────────────────────

/** What is seen, word by word: `GET http-get`. A space has no ink. */
const seen = (pieces: readonly Piece[] | null) => (pieces ?? []).filter(({ text }) => text.trim()).map((piece) => `${written(piece).trim()} ${piece.ink ?? "plain"}`);
const name = (text: string, of?: NameOf) => seen(readName(said(text, of), of));
const spoken = async (lang: Lang, text: string) => seen((await readerOf(lang))(text).flat());

const SAMPLES: Record<string, { of: string; read: () => string[] | Promise<string[]>; is: string[] }> = {
  "GET and a path": { of: "http path", read: () => name("GET /v1/orders/:id/lines"), is: ["GET http-get", "/v1/orders/ path-part", ":id path-param", "/lines path-name"] },
  POST: { of: "http path", read: () => name("POST /v1/search"), is: ["POST http-post", "/v1/ path-part", "search path-name"] },
  PUT: { of: "http path", read: () => name("PUT /v1/carts/:id"), is: ["PUT http-put", "/v1/carts/ path-part", ":id path-param"] },
  PATCH: { of: "http path", read: () => name("PATCH /cart"), is: ["PATCH http-patch", "/ path-part", "cart path-name"] },
  DELETE: { of: "http path", read: () => name("DELETE /v1/session"), is: ["DELETE http-delete", "/v1/ path-part", "session path-name"] },
  "HEAD and OPTIONS": { of: "http path", read: () => [...name("HEAD /ready"), ...name("OPTIONS")], is: ["HEAD http-other", "/ path-part", "ready path-name", "OPTIONS http-other"] },
  "a path by itself": { of: "path", read: () => name("/products/[slug]"), is: ["/products/ path-part", "[slug] path-param"] },
  "a status": { of: "status", read: () => ["204", "301", "404", "500"].map((code) => `${code} ${statusInk(code)}`), is: ["204 status-done", "301 status-moved", "404 status-refused", "500 status-failed"] },
  "a statement": { of: "sql", read: () => spoken("sql", "SELECT id, COUNT(*) FROM orders WHERE country = 'FR' AND total > 10 AND shop = $1"), is: ["select sql-keyword", "id sql-column", ", sql-operator", "count sql-function", "( sql-operator", "* sql-operator", ") sql-operator", "from sql-keyword", "orders sql-table", "where sql-keyword", "country sql-column", "= sql-operator", "'FR' sql-string", "and sql-keyword", "total sql-column", "> sql-operator", "10 sql-number", "and sql-keyword", "shop sql-column", "= sql-operator", "$ sql-param", "1 sql-param"] },
  "a statement in short, as a trace names it": { of: "sql", read: () => [...name("SELECT cart_line", "sql"), ...name("UPDATE order", "sql"), ...name("DELETE cart", "sql")], is: ["select from sql-keyword", "cart_line sql-table", "update sql-keyword", "order sql-table", "delete from sql-keyword", "cart sql-table"] },
  "a payload": { of: "json", read: () => spoken("json", '{ "order": 7862, "country": "FR", "gift": true }'), is: ["{ json-mark", '"order" json-key', ": json-mark", "7862 json-number", ", json-mark", '"country" json-key', ": json-mark", '"FR" json-string', ", json-mark", '"gift" json-key', ": json-mark", "true json-literal", "} json-mark"] },
  code: { of: "code", read: () => spoken("ts", "const a: Cart = pay('x', 3)"), is: ["const code-keyword", "a code-variable", ": code-mark", "Cart code-type", "= code-mark", "pay code-function", "( code-mark", "'x' code-string", ", code-mark", "3 code-number", ") code-mark"] },
  "a file and its line": { of: "code", read: () => name("src/cart/total.ts:13"), is: ["src/cart/ code-comment", "total.ts code-file", ": code-mark", "13 code-number"] },
  "a frame of a stack": { of: "code", read: () => seen(readStack("Error: x\n    at Payment.charge (src/pay.ts:51:9)")[1]!.pieces), is: ["at code-comment", "Payment code-type", ". code-mark", "charge code-function", "( code-mark", "src/ code-comment", "pay.ts code-file", ": code-mark", "51 code-number", ":9 code-comment", ") code-mark"] },
  "a class and what it does": { of: "code", read: () => name("PriceList.total"), is: ["PriceList code-type", ". code-mark", "total code-function"] },
  "a call to a company": { of: "call", read: () => name("Paynest createCharge", "address"), is: ["Paynest call-company", "createCharge call-operation"] },
  "a command of a cache": { of: "cache", read: () => name("GET session:*", "cache"), is: ["get cache-command", "session cache-key", ": cache-mark", "* cache-param"] },
  "a shell command": { of: "shell", read: () => spoken("bash", "npx vigie deploy --maps dist"), is: ["npx shell-command", "vigie shell-rest", "deploy shell-rest", "--maps shell-option", "dist shell-rest"] },
  "a job": { of: "job", read: () => name("paynest.payment.refund"), is: ["paynest.payment job-family", ". job-mark", "refund job-name"] },
  "a host": { of: "host", read: () => name("api.paynest.example"), is: ["api. host-part", "paynest.example host-name"] },
  "an address": { of: "host path", read: () => name("https://api.paynest.example:8080/v1/charges"), is: ["https://api. host-part", "paynest.example host-name", ":8080 host-part", "/v1/ path-part", "charges path-name"] },
  "a release": { of: "release", read: () => name("2.31.0 8d1e07f"), is: ["2.31.0 release-version", "8d1e07f release-build"] },
  "a line of log": { of: "http path status log", read: () => seen(readLog("GET /v1/cart 200 in 40ms")), is: ["GET http-get", "/v1/ path-part", "cart path-name", "200 status-done", "in plain", "40ms log-number"] },
  "a job in a line of log": { of: "job log", read: () => seen(readLog("Starting tax.declare, attempt 1")), is: ["Starting plain", "tax job-family", ". job-mark", "declare job-name", ", attempt plain", "1 log-number"] },
  "a payload in a line of log": { of: "json", read: () => seen(readLog('{ "order": 7862 }')), is: ["{ json-mark", '"order" json-key', ": json-mark", "7862 json-number", "} json-mark"] },
};

describe("each kind reads in its own theme, and borrows from no other", () => {
  test.each(Object.entries(SAMPLES))("%s", async (_, { of, read, is }) => {
    const words = await read();
    expect(words).toEqual(is);
    const kinds = words.map((word) => word.split(" ").at(-1)!).filter((ink) => ink !== "plain").map((ink) => ink.split("-")[0]!);
    expect([...new Set(kinds)].filter((kind) => !of.split(" ").includes(kind))).toEqual([]);
  });
  test("every kind of the table has a sample", () => {
    const shown = new Set(Object.values(SAMPLES).flatMap(({ is }) => is.map((word) => word.split(" ").at(-1)!)));
    // A level is written by <Level>, a comment and the blanks of a pattern have tests of their own.
    expect((Object.keys(LOCKED) as Ink[]).filter((ink) => !shown.has(ink) && !/^level-|^sql-comment$|^log-(string|field|quiet|varies)$/.test(ink))).toEqual([]);
  });
});
