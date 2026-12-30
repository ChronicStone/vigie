import { afterEach, beforeEach, expect, test } from "bun:test";
import { choice, vigie } from "../../sdk/index.ts";
import { hear, openLog, type Seen } from "../../sdk/recorder.ts";
import { connect, type Wire } from "../../sdk/runtime.ts";

const customer = vigie.context({ tier: choice(["free", "team"]) });
let lines: Record<string, any>[] = [];
let calls: Extract<Seen, { call: unknown }>["call"][] = [];
let stops: (() => void)[] = [];
const unhandled: unknown[] = [];
const note = (reason: unknown) => void unhandled.push(reason);
beforeEach(() => {
  [lines, calls] = [[], []];
  stops = [
    connect({ version: "test", side: "server", emit() {}, begin: () => ({ within: (work) => work(), step: (_, work) => work(), end() {} }), measure() {}, record: (event: Wire) => void lines.push(event) }, true),
    hear((seen) => void ("call" in seen && calls.push(seen.call))),
  ];
  process.on("unhandledRejection", note);
});
afterEach(async () => {
  await Bun.sleep(1);
  process.off("unhandledRejection", note);
  for (const stop of stops) stop();
  expect(unhandled.splice(0)).toEqual([]);
});
const ended = () => lines.filter(({ action, span }) => action !== "task.started" && !span).map(({ outcome, reason, durationMs }) => ({ outcome, reason, durationMs }));
const broken = () => Object.assign(new Error("cut"), { code: "CUT" });

/** The words of a model, as they come. */
async function* words(many: number, error?: Error) {
  for (let i = 0; i < many; i++) { await Bun.sleep(15); yield i; }
  if (error) throw error;
  return "all";
}
function* rows(many: number, error?: Error) {
  for (let i = 0; i < many; i++) yield i;
  if (error) throw error;
  return "all";
}
async function read(all: AsyncIterable<number> | Iterable<number>, most = Infinity) {
  const got: number[] = [];
  for await (const one of all) if (got.push(one) >= most) break;
  return got;
}

test("a run and a call that give their values one by one end with the last one", async () => {
  expect(await read(vigie.run("words.write", () => words(4)))).toEqual([0, 1, 2, 3]);
  expect(await read(vigie.call("Wordsmith", { operation: "write" }, () => words(4)))).toEqual([0, 1, 2, 3]);
  expect(await read(await vigie.call("Wordsmith", { operation: "later", outcome: () => "ok" }, async () => words(4)))).toEqual([0, 1, 2, 3]);
  expect([...vigie.run("rows.read", () => rows(3))]).toEqual([0, 1, 2]);
  expect(ended().map(({ outcome }) => outcome)).toEqual(["succeeded", "succeeded"]);
  expect(calls.map(({ operation, outcome }) => [operation, outcome])).toEqual([["write", "answered"], ["later", "ok"]]);
  for (const { durationMs } of [ended()[0]!, ...calls]) expect(durationMs).toBeWithin(50, 1_000);
});

test("one that breaks on its way has failed, and whoever reads it gets that very error", async () => {
  const error = broken();
  await expect(read(vigie.run("words.write", () => words(2, error)))).rejects.toBe(error);
  await expect(read(vigie.call("Wordsmith", { operation: "write" }, () => words(2, error)))).rejects.toBe(error);
  expect(() => [...vigie.run("rows.read", () => rows(2, error))]).toThrow(error);
  expect(ended()).toMatchObject([{ outcome: "failed", reason: "CUT" }, { outcome: "failed", reason: "CUT" }]);
  expect(ended()[0]!.durationMs).toBeWithin(25, 1_000);
  expect(calls).toMatchObject([{ outcome: "failed", reason: "CUT" }]);
});

test("whoever stops reading before the end is no failure, unless closing it fails", async () => {
  let isClosed = false;
  async function* open() { try { yield* words(100); } finally { isClosed = true; } }
  expect(await read(vigie.run("words.write", open), 2)).toEqual([0, 1]);
  expect(await read(vigie.call("Wordsmith", { operation: "write" }, open), 2)).toEqual([0, 1]);
  expect(isClosed).toBe(true);
  expect(ended()).toMatchObject([{ outcome: "succeeded" }]);
  expect(calls).toMatchObject([{ outcome: "answered" }]);
  const error = broken();
  const close = () => { throw error; };
  async function* stuck() { try { yield 1; } finally { close(); } }
  await expect(read(vigie.run("words.write", stuck), 1)).rejects.toBe(error);
  expect(ended()[1]).toMatchObject({ outcome: "failed", reason: "CUT" });
});

test("what it does between two values is of this run, and what its reader does is not", async () => {
  const seen: unknown[] = [];
  const isIn = () => (openLog()?.getContext() as { operation?: string } | undefined)?.operation;
  const all = vigie.run("words.write", async function* () { seen.push(isIn()); customer.set({ tier: "team" }); await Bun.sleep(1); seen.push(isIn()); yield 1; seen.push(isIn()); });
  for await (const _ of all) seen.push(isIn());
  expect(seen).toEqual(["words.write", "words.write", undefined, "words.write"]);
  expect(lines.at(-1)).toMatchObject({ tier: "team", outcome: "succeeded" });
});

test("it is the one that the work gave, asked for as slowly as its reader wants, and holds none of its values", async () => {
  let made = 0;
  async function* many(): AsyncGenerator<{ nth: number }, void> { while (true) yield { nth: made++ }; }
  const own = many();
  const all = vigie.run("words.write", () => own);
  expect(all).toBe(own);
  await all.next();
  await Bun.sleep(5);
  expect(made).toBe(1);
  const refs: WeakRef<object>[] = [];
  for (let i = 0; i < 200; i++) refs.push(new WeakRef((await all.next()).value as object));
  await Bun.sleep(1);
  Bun.gc(true);
  expect(refs.filter((ref) => ref.deref()).length).toBeLessThan(20);
  expect(ended()).toEqual([]);
  await all.return();
  // It has ended once, whatever is asked of it after.
  expect(await all.next()).toEqual({ value: undefined, done: true });
  await all.return();
  expect(ended()).toHaveLength(1);
});

test("several values asked for at once come in their order, and it fails once", async () => {
  const error = broken();
  const all = vigie.run("words.write", () => words(2, error));
  const asked = await Promise.allSettled([all.next(), all.next(), all.next(), all.next()]);
  expect<unknown>(asked).toEqual([{ status: "fulfilled", value: { value: 0, done: false } }, { status: "fulfilled", value: { value: 1, done: false } }, { status: "rejected", reason: error }, { status: "fulfilled", value: { value: undefined, done: true } }]);
  expect(ended()).toMatchObject([{ outcome: "failed" }]);
});

test("what it skips or refuses on its way is what is said of it", async () => {
  await read(vigie.run("words.write", async function* (run) { yield 1; run.skip("ENOUGH"); }));
  expect(ended()).toMatchObject([{ outcome: "skipped" }]);
});

test("a list, its iterator and a body are values like any other", async () => {
  const list = [1, 2];
  expect(vigie.run("a", () => list)).toBe(list);
  expect([...vigie.run("b", () => list.values())]).toEqual([1, 2]);
  const body = new ReadableStream({ start: (to) => (to.enqueue(new Uint8Array(1)), to.close()) });
  expect(vigie.run("c", () => body)).toBe(body);
  expect(await new Response(body).bytes()).toHaveLength(1);
  // One that nobody may write on is followed to where it was given, and given as it is.
  const still = Object.freeze(rows(2));
  expect(vigie.run("d", () => still)).toBe(still);
  expect(ended().map(({ outcome }) => outcome)).toEqual(Array(4).fill("succeeded"));
});
