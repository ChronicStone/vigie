/** What waits to leave goes every two seconds, and at once when there is a lot of it: at half of what may wait, long before anything is left out. */
import { afterAll, beforeEach, expect, test } from "bun:test";
import { linesOf, openLines, printed } from "../../sdk/lines.ts";
import { standIn } from "../fixtures/traces.ts";
import { shared } from "../../sdk/runtime.ts";
import { open } from "../../sdk/start.ts";

const PLACE = Symbol.for("vigie@1.lines");
const here = globalThis as Record<symbol, unknown>;
const before = here[PLACE];
beforeEach(() => void delete here[PLACE]);
afterAll(() => void (here[PLACE] = before));
const say = (many: number, text = "Parcel weighed") => { for (let i = 0; i < many; i++) printed({ text, size: text.length }, { at: 1 }); };
const answers = (status: number) => ({ url: "http://vigie", post: async () => ({ status }), size: { now: 1_000, most: 1_000 } });

test("lines leave now at half of the most that waits, once, and by their size too", async () => {
  const asked = { soon: 0, now: 0 };
  const lines = linesOf({ "service.name": "shop" }, () => asked.soon++, () => asked.now++);
  openLines();
  say(4_999);
  expect(asked).toEqual({ soon: 4_999, now: 0 });
  say(1);
  expect(asked.now).toBe(1);
  // It is on its way, or Vigie is away: more lines ask for nothing more.
  say(12_000);
  expect(asked.now).toBe(1);
  expect(await lines.send(answers(503))).toBe(503);
  say(100);
  expect(asked.now).toBe(1);
  expect(await lines.send(answers(200))).toBeUndefined();
  say(100, "x".repeat(99_999));
  expect(asked.now).toBe(1);
  say(1, "x".repeat(100));
  expect(asked.now).toBe(2);
});

test("what was written while the others left goes at once if it is a lot, and at its turn if not", async () => {
  const asked = { soon: 0, now: 0 };
  const lines = linesOf({}, () => asked.soon++, () => asked.now++);
  openLines();
  for (const [many, now] of [[100, 0], [6_000, 1]] as const) {
    say(1);
    let isFirst = true;
    const meanwhile = async () => { if (isFirst) say(many); isFirst = false; return { status: 200 }; };
    asked.soon = asked.now = 0;
    await lines.send({ ...answers(200), post: meanwhile });
    // The last of them, once all that it began with has left.
    expect(asked.now >= now && asked.soon >= 1).toBe(true);
    if (now) expect(asked.now).toBe(2);
    await lines.send(answers(200));
  }
});

test("events too", async () => {
  const vigie = standIn();
  const { stop } = open({ service: "shop", url: vigie.url }, undefined, () => 1);
  const put = shared().runtime!.record as (event: object, time: number) => void;
  for (let i = 0; i < 4_999; i++) put({ order: i }, 1);
  await Bun.sleep(50);
  expect(vigie.events).toHaveLength(0);
  put({ order: 4_999 }, 1);
  for (let i = 0; i < 100 && vigie.events.length < 5_000; i++) await Bun.sleep(20);
  expect(vigie.events).toHaveLength(5_000);
  stop();
  await vigie.stop();
});

test("an app that writes faster than its turn comes loses nothing while Vigie answers", async () => {
  const vigie = standIn();
  // Its turn never comes: only what is a lot leaves.
  const { stop, flush } = open({ service: "shop", url: vigie.url }, undefined, () => 1);
  let wrote = 0;
  while (wrote < 30_000) {
    for (let i = 0; i < 100; i++) {
      const text = JSON.stringify({ level: 30, line: wrote++, msg: "Parcel weighed" });
      printed({ text, size: text.length }, { at: 1 });
    }
    // As far ahead as a second of it.
    for (let i = 0; i < 1_000 && wrote - vigie.events.length > 9_000; i++) await Bun.sleep(1);
  }
  await flush();
  expect(new Set(vigie.events.map(({ line }) => line)).size).toBe(30_000);
  expect(vigie.events).toHaveLength(30_000);
  stop();
  await vigie.stop();
});
