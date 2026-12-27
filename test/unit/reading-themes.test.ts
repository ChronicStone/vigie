/**
 * THE LOCK of the reading colours, set by the owner on 26 December 2026: "ok all good. Lock, enforce".
 * People already know these themes from the tools they read code in all day: Postman, DataGrip, VS Code. So a word is known for what it is before it is read.
 * A colour, a kind or a rule changes here and in tokens.css together, and only when the owner says so.
 */
import { describe, expect, test } from "bun:test";
import { readerOf, type Lang } from "../../web/src/kit/highlighter.ts";
import { readLog } from "../../web/src/kit/log.ts";
import { readName, said, statusInk, type NameOf } from "../../web/src/kit/names.ts";
import { readStack, written, type Ink, type Piece } from "../../web/src/kit/reading.ts";

/** In the dark, as the owner approved them. In the light each is the same hue, dark enough to read. */
const TABLE: Record<string, Record<string, string>> = {
  "HTTP method, as in Postman": { "http-get": "6BDD9A", "http-post": "FFE47E", "http-put": "74AEF6", "http-patch": "C0A8E1", "http-delete": "F79A8E", "http-other": "C4C4C4" },
  Path: { "path-part": "C4C4C4", "path-param": "F0A875", "path-name": "FFFFFF" },
  "Status code": { "status-done": "6BDD9A", "status-moved": "74AEF6", "status-refused": "FFCF70", "status-failed": "FF8A98" },
  "Log level": { "level-error": "FF8A98", "level-warn": "FFCF70", "level-info": "74AEF6", "level-debug": "8A8A8A" },
  "SQL, as in DataGrip": { "sql-keyword": "E0936A", "sql-table": "F0C674", "sql-column": "E4E4E4", "sql-function": "56A8F5", "sql-string": "7FBF7F", "sql-number": "6FB8D9", "sql-param": "6FB8D9", "sql-operator": "9A9A9A", "sql-comment": "8A8A8A" },
  "JSON, as in VS Code": { "json-key": "9CDCFE", "json-string": "CE9178", "json-number": "B5CEA8", "json-literal": "569CD6", "json-mark": "8A8A8A" },
  "Code and stack, as in VS Code": { "code-function": "DCDCAA", "code-type": "4EC9B0", "code-keyword": "C586C0", "code-string": "CE9178", "code-number": "B5CEA8", "code-file": "FFFFFF", "code-comment": "8A8A8A", "code-mark": "8A8A8A", "code-variable": "D4D4D4" },
  "Call to a company, as in VS Code": { "call-company": "FFFFFF", "call-operation": "DCDCAA" },
  Cache: { "cache-command": "E59AD0", "cache-key": "EDEDED", "cache-param": "E59AD0", "cache-mark": "8A8A8A" },
  Shell: { "shell-command": "98C379", "shell-option": "61AFEF", "shell-rest": "EDEDED" },
  "Job, queue, dotted name": { "job-family": "8FC1FF", "job-mark": "8A8A8A", "job-name": "FFFFFF" },
  Host: { "host-part": "8A8A8A", "host-name": "FFFFFF" },
  Release: { "release-version": "8FC1FF", "release-build": "8A8A8A" },
  "Inside a line of log": { "log-number": "B5CEA8", "log-string": "CE9178", "log-field": "9CDCFE", "log-quiet": "8A8A8A", "log-varies": "F0A875" },
};
const LOCKED = Object.assign({}, ...Object.values(TABLE)) as Record<string, string>;

// ── 1. The table is what tokens.css says ─────────────────────────────────────────────────────────────────────────────

const TOKENS = await Bun.file(`${import.meta.dir}/../../web/src/kit/tokens.css`).text();
type Rgb = [number, number, number];
const hex = (text: string): [...Rgb, number] => { const [r, g, b, a = 255] = text.slice(1).match(/../g)!.map((pair) => Number.parseInt(pair, 16)); return [r!, g!, b!, a / 255]; };
const side = (name: string, dark: boolean) => { const [, light, night] = new RegExp(`${name}: light-dark\\((#[0-9a-f]+), ?(#[0-9a-f]+)`).exec(TOKENS)!; return hex(dark ? night! : light!); };
const over = ([r, g, b, a]: [...Rgb, number], ground: Rgb): Rgb => [r, g, b].map((one, i) => one! * a + ground[i]! * (1 - a)) as Rgb;
const line = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const back = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);
const lab = (c: Rgb) => { const [r, g, b] = c.map(line) as Rgb; const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt) as Rgb; return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s] as Rgb; };
const unlab = ([L, a, b]: Rgb): Rgb => { const [l, m, s] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3) as Rgb; return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(back) as Rgb; };
const mixed = (ink: Rgb, part: number, ground: Rgb) => { const [a, b] = [lab(ink), lab(ground)]; return unlab(a.map((one, i) => one * part + b[i]! * (1 - part)) as Rgb); };
const light = (c: Rgb) => { const [r, g, b] = c.map(line) as Rgb; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [light(a), light(b)].toSorted((m, n) => n - m) as [number, number]; return (x + 0.05) / (y + 0.05); };

const WRITTEN = [...TOKENS.matchAll(/^  --((?!k-)[a-z]+-[a-z]+): light-dark\((#[\da-f]{6}), (#[\da-f]{6})\);$/gm)].map(([, name, day, night]) => ({ name: name!, day: day!, night: night! }));

test("tokens.css has these colours and no other", () => expect(Object.fromEntries(WRITTEN.map(({ name, night }) => [name, night.slice(1).toUpperCase()]))).toEqual(LOCKED));

test("in the light each keeps its hue", () => {
  const hueOf = (colour: string) => { const [, a, b] = lab(hex(colour).slice(0, 3) as Rgb); return Math.hypot(a, b) < 0.02 ? null : (Math.atan2(b, a) * 180) / Math.PI; };
  const off = WRITTEN.flatMap(({ name, day, night }) => { const [a, b] = [hueOf(day), hueOf(night)]; const far = a === null || b === null ? (a === b ? 0 : 360) : Math.abs(((a - b + 540) % 360) - 180); return far > 6 ? [`${name}: ${far.toFixed(0)}° away`] : []; });
  expect(off).toEqual([]);
});

/** The grey of what steps back is the one the owner chose in the dark, #8a8a8a: 4.36 on the row one stands on, 4.48 on a red header, more everywhere else. */
const STEPS_BACK = new Set(Object.entries(LOCKED).filter(([, colour]) => colour === "8A8A8A").map(([name]) => name));

test.each([["dark", true], ["light", false]] as const)("each can be read on every ground a name stands on, %s", (theme, dark) => {
  const plain = (name: string): Rgb => side(name, dark).slice(0, 3) as Rgb;
  const ground = plain("--k-ground");
  const tint = Number(new RegExp(`data-kit="${theme}"\\] \\{[^}]*--k-tint: (\\d+)%`).exec(TOKENS)![1]) / 100;
  const selected = mixed(plain("--k-blue"), tint, ground);
  const bad = dark ? mixed(plain("--k-bad"), 0.18, [10, 10, 10]) : hex(/--k-bad-ground: light-dark\((#[0-9a-f]+)/.exec(TOKENS)![1]!).slice(0, 3) as Rgb;
  // The header of a block goes from one ground to another: its farthest end is the one to read on.
  const head = hex(new RegExp(`--k-head: linear-gradient\\(${dark ? "light-dark\\(#[0-9a-f]+, " : "[^)]*\\), light-dark\\("}(#[0-9a-f]+)`).exec(TOKENS)![1]!).slice(0, 3) as Rgb;
  const badHead = dark ? mixed(plain("--k-bad"), 0.14, [18, 18, 18]) : hex(/--k-bad-head: linear-gradient\(light-dark\((#[0-9a-f]+)/.exec(TOKENS)![1]!).slice(0, 3) as Rgb;
  const grounds: Record<string, Rgb> = { ground, band: plain("--k-band"), float: plain("--k-float"), hover: over(side("--k-hover", dark), ground), here: over(side("--k-here", dark), plain("--k-float")), selected, bad, head, badHead };
  const inks = { error: "--k-bad-ink", act: "--k-blue-ink", ...Object.fromEntries(WRITTEN.map(({ name }) => [name, `--${name}`])) };
  const faint = Object.entries(grounds).flatMap(([where, under]) => Object.entries(inks).flatMap(([ink, token]) => { const has = contrast(plain(token), under); return has < (dark && STEPS_BACK.has(ink) ? 4.35 : 4.5) ? [`${ink} on ${where}: ${has.toFixed(2)}`] : []; }));
  expect(faint).toEqual([]);
});

/** Settings is on its own greys, and the row one points at there is the darkest a button of words stands on. */
test("a word in blue is read on the greys of Settings too, and is the blue of the drawings", () => {
  const flat = TOKENS.slice(TOKENS.indexOf("[data-flat]"));
  for (const token of ["--k-ground", "--k-here", "--k-selected"]) for (const [at, dark] of [[1, false], [2, true]] as const) {
    const under = hex(new RegExp(`${token}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`).exec(flat)![at]!).slice(0, 3) as Rgb;
    expect([token, contrast(side("--k-blue-ink", dark).slice(0, 3) as Rgb, under) >= 4.5]).toEqual([token, true]);
  }
  const hue = (name: string) => { const [, a, b] = lab(side(name, false).slice(0, 3) as Rgb); return (Math.atan2(b, a) * 180) / Math.PI; };
  expect(Math.abs(hue("--k-blue-ink") - hue("--k-blue"))).toBeLessThan(2);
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
