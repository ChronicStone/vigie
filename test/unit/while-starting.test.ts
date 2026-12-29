import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linesApart, type Refusal, type StoreApart } from "../../server/ingest/apart.ts";
import { forgetAside, TakenEarly } from "../../server/ingest/taken-early.ts";
import { whileStarting } from "../../server/ingest/while-starting.ts";

const heard: string[] = [];
const serve = (options: Parameters<typeof whileStarting>[1]) => {
  heard.length = 0;
  const door = whileStarting(async (request) => { heard.push(await request.text()); return new Response("ok"); }, options);
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => door.fetch(request) });
  const send = (body: string, patience = 5000, path = "/hb/one") => fetch(new URL(path, server.url), { method: "POST", body, signal: AbortSignal.timeout(patience) }).then(({ status }) => status, () => "left");
  return { door, server, send };
};

test("what arrives before Vigie can read it waits, and is read once when it can", async () => {
  const { door, server, send } = serve({});
  const sent = [send("one"), send("two")];
  await Bun.sleep(50);
  expect(heard).toEqual([]);
  await door.open();
  expect(await Promise.all(sent)).toEqual([200, 200]);
  expect(await send("three")).toBe(200);
  expect(heard.toSorted()).toEqual(["one", "three", "two"]);
  await server.stop(true);
});

test("an app that stopped waiting sends the same again: only that one is read", async () => {
  const { door, server, send } = serve({});
  expect(await send("same", 60)).toBe("left");
  const again = send("same");
  await Bun.sleep(50);
  await door.open();
  expect(await again).toBe(200);
  expect(heard).toEqual(["same"]);
  await server.stop(true);
});

test("nobody waits for ever, nor in any number, and whoever asks how it is is told at once", async () => {
  const { server, send } = serve({ patience: 150, soon: 20, most: 1 });
  const first = send("first");
  await Bun.sleep(30);
  expect(await send("second")).toBe(503);
  expect((await fetch(new URL("/health", server.url))).status).toBe(503);
  expect(await first).toBe(503);
  expect(heard).toEqual([]);
  await server.stop(true);
});

test("an app that gives up early is answered early, and what it sent is read first of all, once", async () => {
  const { door, server, send } = serve({ soon: 40, mostBytes: 10, disk: new TakenEarly(mkdtempSync(join(tmpdir(), "vigie-early-")), "sent") });
  expect(await send("early", 2000, "/v1/logs")).toBe(200);
  expect(heard).toEqual([]);
  // No place for this one: it waits.
  const late = send("too large", 5000, "/v1/logs");
  await Bun.sleep(100);
  await door.open();
  expect(await late).toBe(200);
  expect(heard).toEqual(["early", "too large"]);
  await server.stop(true);
});

const folder = () => mkdtempSync(join(tmpdir(), "vigie-early-"));
const filesOf = (dir: string) => readdirSync(join(dir, "taken-early", "sent"));

test("what was answered 200 outlives a start that is stopped: the next one reads it, once, with the key it came with", async () => {
  const dir = folder();
  const first = serve({ soon: 20, disk: new TakenEarly(dir, "sent") });
  const answers = await Promise.all(Array.from({ length: 30 }, (_, i) => fetch(new URL("/v1/logs", first.server.url), { method: "POST", body: `row ${i}`, headers: { authorization: "Bearer vk_secret" } }).then(({ status }) => status)));
  expect(new Set(answers)).toEqual(new Set([200]));
  // Stopped before it opened: what was in its memory is gone.
  await first.server.stop(true);
  expect(filesOf(dir)).toHaveLength(30);
  expect(filesOf(dir).map((name) => readFileSync(join(dir, "taken-early", "sent", name), "utf8")).join()).not.toContain("vk_secret");

  const read: string[] = [];
  const door = whileStarting(async (request) => { read.push(`${await request.text()} ${request.headers.get("authorization")}`); return new Response("ok"); }, { disk: new TakenEarly(dir, "sent") });
  await door.open();
  expect(read.toSorted()).toEqual(Array.from({ length: 30 }, (_, i) => `row ${i} Bearer vk_secret`).toSorted());
  expect(filesOf(dir)).toEqual([]);
});

test("what cannot be written is not answered 200, nor is what finds no place", async () => {
  const dir = folder();
  // A file where its folder should be.
  writeFileSync(join(dir, "taken-early"), "");
  const broken = serve({ soon: 20, patience: 60, disk: new TakenEarly(dir, "sent") });
  expect(await broken.send("one", 2000, "/v1/logs")).toBe(503);
  await broken.server.stop(true);
  const small = serve({ soon: 20, patience: 60, mostKept: { files: 1, bytes: 1000 }, disk: new TakenEarly(folder(), "sent") });
  expect([await small.send("one", 2000, "/v1/logs"), await small.send("two", 2000, "/v1/logs")]).toEqual([200, 503]);
  await small.server.stop(true);
});

test("a reader with no room for now gets the rest later, and nothing is dropped nor read twice", async () => {
  const dir = folder();
  const disk = new TakenEarly(dir, "sent");
  for (const text of ["a", "b", "c"]) disk.keep(new Request("http://vigie/v1/logs", { method: "POST" }), new TextEncoder().encode(text).buffer);
  const read: string[] = [];
  let room = 1;
  const door = whileStarting(async (request) => { if (room-- <= 0) return new Response("Queue full", { status: 429 }); read.push(await request.text()); return new Response("ok"); }, { disk, forRoom: 20, again: 20 });
  await door.open();
  expect(read).toEqual(["a"]);
  room = 10;
  for (let i = 0; i < 50 && read.length < 3; i++) await Bun.sleep(10);
  expect(read.toSorted()).toEqual(["a", "b", "c"]);
  expect(filesOf(dir)).toEqual([]);
});

test("a full disk keeps Vigie from nothing: it opens, and what no one can read yet stays where it is", async () => {
  const dir = folder();
  const disk = new TakenEarly(dir, "sent");
  for (const text of ["a", "b", "c"]) disk.keep(new Request("http://vigie/v1/logs", { method: "POST" }), new TextEncoder().encode(text).buffer);
  const full = spyOn(fs, "writeFileSync").mockImplementation(() => { throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); });
  const read: string[] = [];
  let hasRoom = false;
  const door = whileStarting(async (request) => { if (!hasRoom) return new Response("Queue full", { status: 429 }); read.push(await request.text()); return new Response("ok"); }, { disk, forRoom: 20, again: 20 });
  try {
    await door.open();
    expect(filesOf(dir)).toHaveLength(3);
    hasRoom = true;
    for (let i = 0; i < 50 && read.length < 3; i++) await Bun.sleep(10);
  } finally {
    full.mockRestore();
  }
  expect(read.toSorted()).toEqual(["a", "b", "c"]);
  expect(filesOf(dir)).toEqual([]);
});

test("a body that ends after the open is read then, and not at the next start", async () => {
  const dir = folder();
  const { door, server } = serve({ soon: 20, disk: new TakenEarly(dir, "sent") });
  let answer = "";
  const socket = await Bun.connect({ hostname: "127.0.0.1", port: server.port!, socket: { data: (_, data) => void (answer += data.toString()) } });
  socket.write("POST /v1/logs HTTP/1.1\r\nhost: x\r\ncontent-length: 10\r\n\r\nfirst");
  await Bun.sleep(80);
  await door.open();
  socket.write("-rest");
  for (let i = 0; i < 100 && !answer; i++) await Bun.sleep(10);
  expect(answer).toStartWith("HTTP/1.1 200");
  expect([heard, readdirSync(dir)]).toEqual([["first-rest"], []]);
  socket.end();
  await server.stop(true);
});

/** Six payloads on disk, and a door that hands them to `store`. */
function six(dir: string) {
  const disk = new TakenEarly(dir, "sent");
  for (const text of ["a", "b", "c", "d", "e", "f"]) disk.keep(new Request("http://vigie/v1/logs", { method: "POST" }), new TextEncoder().encode(text).buffer);
  return { disk, names: filesOf(dir).toSorted() };
}
const reader = async (request: Request) => { linesApart("logs")!.push(await request.text()); return new Response("ok"); };

test("a payload the store refuses for good is put aside and told, and holds up neither its neighbours nor the next start", async () => {
  const dir = folder();
  const { disk, names } = six(dir);
  const stored: string[] = [];
  const told: [Refusal, string][] = [];
  const store: StoreApart = async (payloads) => {
    const bad = payloads.filter(({ lines }) => lines.get("logs")!.includes("a"));
    stored.push(...payloads.filter((one) => !bad.includes(one)).flatMap(({ lines }) => lines.get("logs")!));
    return bad.map(({ of }) => ({ of, table: "logs", rows: 1, why: "Code: 252" }));
  };
  const options = { store, aside: (one: Refusal, path: string) => void told.push([one, path]), forRoom: 500, again: 20 };
  await whileStarting(reader, { disk, ...options }).open();
  expect(stored).toEqual(["b", "c", "d", "e", "f"]);
  const kept = names[0]!.replace("taken", "refused");
  expect(filesOf(dir)).toEqual([kept]);
  expect(told).toEqual([[{ of: names[0]!, table: "logs", rows: 1, why: "Code: 252" }, join(dir, "taken-early", "sent", kept)]]);
  const next = new TakenEarly(dir, "sent");
  next.keep(new Request("http://vigie/v1/logs", { method: "POST" }), new TextEncoder().encode("g").buffer);
  await whileStarting(reader, { disk: next, ...options }).open();
  expect(stored.at(-1)).toBe("g");
  expect([filesOf(dir), told.length]).toEqual([[kept], 1]);
});

test("what was put aside goes after its days, and nothing that still waits goes with it", async () => {
  const dir = folder();
  const { disk, names } = six(dir);
  await whileStarting(reader, { disk, store: async (payloads) => payloads.map(({ of }) => ({ of, table: "logs", rows: 1, why: "Code: 252" })), forRoom: 500, again: 20 }).open();
  disk.keep(new Request("http://vigie/v1/logs", { method: "POST" }), new TextEncoder().encode("g").buffer);
  const day = 86_400_000;
  forgetAside(dir, 30 * day, Date.now() + 29 * day);
  expect(filesOf(dir)).toHaveLength(names.length + 1);
  forgetAside(dir, 30 * day, Date.now() + 31 * day);
  expect(filesOf(dir)).toEqual([expect.stringMatching(/taken$/)]);
  forgetAside(folder(), 30 * day);
});

test("a file that cannot be opened is put aside and told, and the others are read", async () => {
  const dir = folder();
  const { disk, names } = six(dir);
  // Nobody can read a folder as a file, also not whoever may read everything.
  const path = join(dir, "taken-early", "sent", names[2]!);
  rmSync(path);
  mkdirSync(path);
  // Spoilt, as by a disk that filled up.
  writeFileSync(join(dir, "taken-early", "sent", names[4]!), "");
  const stored: string[] = [];
  const told: Refusal[] = [];
  await whileStarting(reader, { disk, store: async (payloads) => (stored.push(...payloads.flatMap(({ lines }) => lines.get("logs")!)), []), aside: (one) => void told.push(one), forRoom: 500, again: 20 }).open();
  expect(stored).toEqual(["a", "b", "d", "f"]);
  expect(filesOf(dir).toSorted()).toEqual([names[2]!, names[4]!].map((name) => name.replace("taken", "refused")));
  expect(told).toEqual([{ of: names[2]!, rows: 1, why: expect.stringContaining("EISDIR") }, { of: names[4]!, rows: 1, why: expect.stringContaining("spoilt") }]);
});

test("a store that is away puts nothing aside: all of it is sent again, as it was", async () => {
  const dir = folder();
  const { disk } = six(dir);
  const sendings: string[][] = [];
  const told: Refusal[] = [];
  await whileStarting(reader, { disk, store: async (payloads) => (sendings.push(payloads.flatMap(({ lines }) => lines.get("logs")!)), sendings.length < 3 ? null : []), aside: (one) => void told.push(one), forRoom: 60, again: 20 }).open();
  for (let i = 0; i < 100 && filesOf(dir).length; i++) await Bun.sleep(10);
  expect(sendings).toEqual(Array.from({ length: 3 }, () => ["a", "b", "c", "d", "e", "f"]));
  expect([filesOf(dir), told]).toEqual([[], []]);
});
