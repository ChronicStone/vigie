/** What a stranger, or whoever read the key in a page, can make Vigie hold: little, and never the place of what servers say. */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { whileAsked } from "../../server/access/asking.ts";
import { type ToldByJson } from "../../sdk/json/index.ts";
import { hear, toldIn } from "../../server/definitions/told.ts";
import { keepApart } from "../../server/ingest/apart.ts";
import { bytesOnTheirWay, fromSomeone, fromStranger, readBody } from "../../server/ingest/body.ts";
import { alsoCounts, waitBefore } from "../../server/ingest/browser.ts";
import { letIn } from "../../server/ingest/door.ts";
import { normalizeLogs, normalizeTraces } from "../../server/ingest/normalize.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { mustHaveRoom } from "../../server/ingest/pipeline.ts";
import { lookAtStoreDisk } from "../../server/ingest/store-disk.ts";
import { TakenEarly } from "../../server/ingest/taken-early.ts";
import { mustNotUnfold } from "../../server/ingest/unfold.ts";
import { arrived, type Open } from "../../server/ingest/visit.ts";
import { whileStarting } from "../../server/ingest/while-starting.ts";
import { visitorAt } from "../../server/lib/address.ts";
import { db } from "../../server/state/db.ts";
import { noteIssues } from "../../server/state/issues.ts";

const from = <T>(ip: string, run: () => T) => whileAsked({ id: "1", ip, userAgent: null }, run);
const MB = 1024 * 1024;

describe("a body", () => {
  /** Sends some, and then nothing. */
  const stalled = (size: number) => {
    let stop = () => {};
    const body = new ReadableStream({ start(stream) { stream.enqueue(new Uint8Array(size)); stop = () => stream.close(); } });
    return { request: new Request("http://vigie.example/api/link", { method: "POST", body }), stop: () => stop() };
  };

  test("of a stranger is small, and is refused before it is read when it says that it is not", async () => {
    await expect(fromStranger(new Request("http://vigie.example/api/link", { method: "POST", body: "{}", headers: { "content-length": String(8 * MB) } }))).rejects.toMatchObject({ status: 413 });
    await expect(fromStranger(stalled(300 * 1024).request)).rejects.toMatchObject({ status: 413 });
    const whole = await fromStranger(new Request("http://vigie.example/api/link", { method: "POST", body: "{\"service\":\"shop\"}", headers: { "x-kept": "yes" } }));
    expect([await whole.json(), whole.headers.get("x-kept")]).toEqual([{ service: "shop" }, "yes"]);
    expect(bytesOnTheirWay("stranger")).toBe(0);
  });

  test("that never ends takes the place of its own kind only, and one address never takes all of it", async () => {
    const [slow, quick] = [Array.from({ length: 4 }, () => stalled(MB - 1)), () => new Request("http://vigie.example", { method: "POST", body: "hello" })];
    const waiting = from("192.0.2.1", () => slow.map(({ request }) => readBody(request, MB, "page")));
    await Bun.sleep(20);
    expect(bytesOnTheirWay("page")).toBe(4 * (MB - 1));
    await expect(from("192.0.2.1", () => readBody(quick(), MB, "page"))).rejects.toMatchObject({ status: 429 });
    expect(new TextDecoder().decode(await from("192.0.2.2", () => readBody(quick(), MB, "page")))).toBe("hello");
    expect(new TextDecoder().decode(await from("192.0.2.1", () => readBody(quick(), MB, "server")))).toBe("hello");
    for (const { stop } of slow) stop();
    await Promise.all(waiting);
    expect(bytesOnTheirWay("page")).toBe(0);
  });

  test("of a server is 16 MB unpacked at most, and the sender is told so. What was answered for before that could be known is read", async () => {
    const [fits, over] = [16 * MB, 16 * MB + 1].map((size) => new Uint8Array(size).fill(120));
    const sent = (body: Uint8Array<ArrayBuffer>, headers = {}) => new Request("http://vigie.test/v1/events", { method: "POST", body, headers });
    expect((await readBody(sent(fits!))).byteLength).toBe(16 * MB);
    const packed = sent(new Uint8Array(Bun.gzipSync(Buffer.concat([crypto.getRandomValues(new Uint8Array(1024 * 1024)), over!]))), { "content-encoding": "gzip" });
    for (const request of [sent(over!), packed]) await expect(letIn(request, "").body()).rejects.toMatchObject({ status: 413, message: "This is over 16 MB. Send it in smaller parts." });
    expect((await keepApart("one", new Map(), () => letIn(sent(over!), "").body())).byteLength).toBe(16 * MB + 1);
  });

  test("of someone who signed in has an end too, also when it does not say its length", async () => {
    const endless = () => new Request("http://vigie.test/_serverFn/a", { method: "POST", body: new ReadableStream({ pull: (stream) => stream.enqueue(new Uint8Array(MB)) }) });
    await expect(fromSomeone(endless())).rejects.toMatchObject({ status: 413, message: "This is over 8 MB." });
    const small = new Request("http://vigie.test/_serverFn/a", { method: "POST", body: "hello", headers: { "content-length": "5" } });
    expect(await (await fromSomeone(small)).text()).toBe("hello");
  });

  test("of a page counts for what it weighs, and an address of IPv6 is all those of its home", () => {
    const [key, at] = [{ perMinute: 1000 }, 1_000_000];
    expect(waitBefore("heavy", key, "192.0.2.1", at)).toBe(0);
    alsoCounts("heavy", key, "192.0.2.1", 7 * MB, at);
    expect(waitBefore("heavy", key, "192.0.2.1", at)).toBeGreaterThan(0);
    expect(waitBefore("heavy", key, "192.0.2.2", at)).toBe(0);
    const homes = Array.from({ length: 300 }, (_, i) => waitBefore("home", key, `2001:db8:1:2::${i.toString(16)}`, at));
    expect(homes.filter(Boolean)).toHaveLength(100);
    expect(["2001:db8::1", "2001:0db8:0:0:1:2:3:4", "::1", "192.0.2.1"].map(visitorAt)).toEqual(["2001:db8:0:0::/64", "2001:db8:0:0::/64", "0:0:0:0::/64", "192.0.2.1"]);
  });
});

describe("a payload", () => {
  const fact = [{ key: "a", value: { stringValue: "x".repeat(300_000) } }];
  const lines = (many: number, attributes: unknown[] = []) => ({ resourceLogs: [{ resource: { attributes }, scopeLogs: [{ logRecords: Array.from({ length: many }, () => ({})) }] }] });
  test("is refused when each of its lines repeats a long fact, or when it is nothing but lines", () => {
    for (const isPage of [true, false]) expect(() => mustNotUnfold("logs", lines(5_000, fact), 300_000, isPage)).toThrow("Send it in smaller parts");
    expect(() => mustNotUnfold("logs", lines(330_000), 1_000_000, false)).toThrow();
    expect(() => mustNotUnfold("traces", { resourceSpans: [{ resource: { attributes: fact }, scopeSpans: [{ spans: Array.from({ length: 500 }, () => ({})) }] }] }, 300_000, false)).toThrow();
    expect(() => mustNotUnfold("metrics", { resourceMetrics: [{ scopeMetrics: [{ metrics: [{ name: "a", description: "x".repeat(300_000), gauge: { dataPoints: Array.from({ length: 500 }, () => ({})) } }] }] }] }, 300_000, false)).toThrow();
  });
  test("is taken as exporters send it, and as they never do", () => {
    expect(() => mustNotUnfold("logs", lines(10_000, [{ key: "process.command_args", value: { stringValue: "x".repeat(2_000) } }]), 10 * MB, false)).not.toThrow();
    expect(() => mustNotUnfold("logs", lines(10_000), MB, true)).not.toThrow();
    for (const odd of [null, {}, { resourceLogs: {} }, { resourceLogs: [{ scopeLogs: 3 }] }]) expect(() => mustNotUnfold("logs", odd, 0, false)).not.toThrow();
  });
  test("with names inside names writes none of them a thousand times", () => {
    let nested: object = { stringValue: "end" };
    for (let i = 0; i < 1_000; i++) nested = { kvlistValue: { values: [{ key: "k".repeat(500), value: nested }, { key: "b", value: { stringValue: "c" } }] } };
    const [row] = normalizeLogs({ resourceLogs: [{ scopeLogs: [{ logRecords: [{ attributes: [{ key: "a", value: nested }] }] }] }] });
    expect(JSON.stringify(row).length).toBeLessThan(2 * MB);
  });
});

describe("what a page says", () => {
  const page = { ...HERE, page: true as const };
  const nano = (ms: number) => `${ms}000000`;
  const timeOf = (row: { Timestamp: string }) => Date.parse(`${row.Timestamp.slice(0, 23).replace(" ", "T")}Z`);
  test("is of now: neither of a past that was told, nor of what is ahead", () => {
    const now = Date.now();
    const HOUR = 3_600_000;
    const at = (origin: typeof HERE, ms: number) => timeOf(normalizeLogs({ resourceLogs: [{ scopeLogs: [{ logRecords: [{ timeUnixNano: nano(ms) }] }] }] }, origin)[0]);
    expect(at(page, now - 20 * HOUR)).toBe(now - 20 * HOUR);
    for (const ms of [now - 72 * HOUR, now + HOUR, 1]) expect(Math.abs(at(page, ms) - now)).toBeLessThan(5_000);
    expect(at(HERE, now - 72 * HOUR)).toBe(now - 72 * HOUR);
  });
  test("does not touch the issue of a server that says the same, nor bring it back", () => {
    const broke = (service: string, more = {}) => ({ Project: "", Environment: "PRD", ServiceName: service, ServiceVersion: "", TraceId: "", SeverityText: "error", Timestamp: new Date().toISOString(), Body: "", LogAttributes: { "error.name": "PaymentRefused", "error.message": "The bank said no", ...more } });
    const all = () => db.query<{ service: string; status: string; events: number; stack: string | null }, []>("SELECT service, status, events, stack FROM issues WHERE name = 'PaymentRefused' ORDER BY first_seen, service").all();
    noteIssues([broke("bank-api")], "log", { id: "bank" });
    db.query("UPDATE issues SET status = 'resolved', resolved_at = 1 WHERE name = 'PaymentRefused'").run();
    const page = { id: "bank", page: true };
    for (let i = 0; i < 2; i++) noteIssues([broke("bank-site")], "log", page);
    expect(all()).toEqual([{ service: "bank-api", status: "resolved", events: 1, stack: null }, { service: "bank-site", status: "open", events: 2, stack: null }]);
    noteIssues([broke("bank-api")], "log", { id: "bank" });
    expect(all().map(({ events }) => events)).toEqual([2, 2]);
  });
  test("is remembered by a short name, since every browser of the day is", () => {
    const visit = { visit: "v", began: 1, heard: 1 } as Open;
    arrived(visit, { project: "p", environment: "PRD", service: "web" }, `/${"p".repeat(50_000)}`, 1_000);
    expect(visit.page).toHaveLength(300);
  });
  test("has no id as long as a book: thousands of them are remembered", () => {
    const [span] = normalizeTraces({ resourceSpans: [{ scopeSpans: [{ spans: [{ traceId: "a".repeat(100_000), spanId: "b1" }] }] }] }, page);
    expect([span.TraceId, span.SpanId]).toEqual(["", "b1"]);
  });
  test("makes a few new issues a minute, and never uses up those of the servers", () => {
    const broke = (i: number, who: string) => ({ Project: "", Environment: "PRD", ServiceName: who, ServiceVersion: "", TraceId: "", SeverityText: "error", Timestamp: new Date().toISOString(), Body: "", LogAttributes: { "error.name": `Kind${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${"abcdefghijklmnopqrstuvwxyz"[Math.floor(i / 26)]}`, "error.message": who } });
    const count = (service: string) => db.query<{ n: number }, [string]>("SELECT count(*) AS n FROM issues WHERE service = ?").get(service)!.n;
    noteIssues(Array.from({ length: 150 }, (_, i) => broke(i, "a page")), "log", { id: "default", page: true });
    noteIssues(Array.from({ length: 150 }, (_, i) => broke(i, "a server")), "log", { id: "default" });
    // The last one holds all the others.
    expect([count("a page"), count("a server")]).toEqual([21, 150]);
    noteIssues([{ ...broke(700, "long"), LogAttributes: { "error.name": "N".repeat(50_000), "error.message": "m" } }], "log", { id: "default" });
    expect(db.query<{ n: number }, []>("SELECT max(length(name)) AS n FROM issues").get()!.n).toBeLessThan(1_000);
  });
});

test("what apps declare has an end, in text and in values", () => {
  const long = "w".repeat(1_000);
  const choice = (from: number) => ({ kind: "choice" as const, values: Array.from({ length: 1_000 }, (_, i) => `${from + i}`) });
  for (let k = 0; k < 3; k++) hear("greedy", { service: "s", definitions: [{ is: "event", id: "a", fields: { f: choice(k * 1_000) } }] } as ToldByJson);
  expect(toldIn("greedy").met["event:a"]!.f).toHaveLength(1_000);
  const around = Object.fromEntries(Array.from({ length: 5_000 }, (_, i) => [`field ${i}`, { kind: "text", about: long }])) as unknown as ToldByJson["around"];
  const left = Array.from({ length: 10 }, (_, i) => hear("greedy", { service: `s${i}`, definitions: [], around }));
  expect(left).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
  // One that says the same again is not refused, and one that says a little is heard.
  expect(hear("greedy", { service: "s0", definitions: [], around })).toBe(0);
  expect(hear("other", { service: "s0", definitions: [], around })).toBe(0);
});

test("pages stop before the disk is full, and servers go on", async () => {
  const GB = 1024 ** 3;
  const disk = (total: number, free: number) => lookAtStoreDisk(async () => [{ total: total * GB, free: free * GB }]);
  for (const [total, free] of [[20, 1.1], [1000, 6]] as const) {
    await disk(total, free);
    expect(() => mustHaveRoom(true)).not.toThrow();
  }
  for (const [total, free] of [[20, 0.9], [1000, 4]] as const) {
    await disk(total, free);
    expect(() => mustHaveRoom(true)).toThrow("almost no place left");
    expect(() => mustHaveRoom()).not.toThrow();
  }
  await lookAtStoreDisk(() => Promise.reject(new Error("away")));
  expect(() => mustHaveRoom(true)).toThrow("almost no place left");
  await disk(20, 10);
  expect(() => mustHaveRoom(true)).not.toThrow();
});

describe("somebody with no key", () => {
  test("writes nothing on the disk while Vigie starts, and leaves the place of those who have one", async () => {
    const folder = mkdtempSync(join(tmpdir(), "vigie-doors-"));
    const door = whileStarting(async () => new Response("ok"), { soon: 20, patience: 400, most: 2, disk: new TakenEarly(folder, "sent"), from: (request) => (request.headers.has("authorization") ? "server" : "stranger") });
    const send = (body: string, headers: Record<string, string> = {}) => door.fetch(new Request("http://vigie.example/v1/logs", { method: "POST", body, headers: { "content-length": String(body.length), ...headers } })).then(({ status }) => status);
    const strangers = [send("one"), send("two")];
    expect(await send("three")).toBe(503);
    expect(await send("x".repeat(MB))).toBe(503);
    expect(await send("real", { authorization: "vk" })).toBe(200);
    expect(await Promise.all(strangers)).toEqual([503, 503]);
    expect(readdirSync(join(folder, "taken-early", "sent"))).toHaveLength(1);
  });
});
