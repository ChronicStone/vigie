/** Source maps sent while Vigie, or the relay in front of it, takes only so many at once. */
import { afterAll, beforeEach, expect, test } from "bun:test";
import { gunzipSync } from "node:zlib";
import { type Built, sendMaps } from "../src/plugin/maps.ts";

const PLACES = 8;
let busy: () => Response | undefined;
let inside = 0;
let refused = 0;
const got = new Set<string>();
const asked: number[] = [];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    asked.push(performance.now());
    const no = busy();
    if (no) return refused++, no;
    inside++;
    try {
      const { sources } = JSON.parse(gunzipSync(await request.bytes()).toString()) as { sources: string[] };
      await Bun.sleep(10);
      got.add(sources[0]!);
      return Response.json({});
    } finally {
      inside--;
    }
  },
});
beforeEach(() => {
  got.clear();
  asked.length = refused = 0;
  busy = () => (inside >= PLACES ? new Response("Too many at once", { status: 503 }) : undefined);
});
afterAll(() => server.stop(true));

const maps = (build: string, count: number): Built[] => Array.from({ length: count }, (_, i) => ({ file: `${build}-${i}.js`, map: JSON.stringify({ version: 3, sources: [`https://shop.test/${build}/${i}.ts`], names: [], mappings: "" }), folder: import.meta.dir }));
const send = (build: string, count: number, more: { patience?: number } = {}) => sendMaps(maps(build, count), { url: `http://127.0.0.1:${server.port}`, build, root: import.meta.dir, ...more });

test("two builds at once send more than there is room for, and every map arrives", async () => {
  const both = await Promise.all([send("page", 200), send("server", 200)]);
  expect(refused).toBeGreaterThan(0);
  expect(both).toEqual([{ sent: 200 }, { sent: 200 }]);
  expect(got.size).toBe(400);
});

test("it comes back when it is told to", async () => {
  busy = () => (asked.length === 1 ? new Response(null, { status: 429, headers: { "retry-after": "1" } }) : undefined);
  expect(await send("page", 1)).toEqual({ sent: 1 });
  expect(asked[1]! - asked[0]!).toBeGreaterThan(950);
});

test("one that stays busy does not hold the build, which says how many it left behind", async () => {
  busy = () => (got.size >= 3 ? new Response("Too many at once", { status: 503 }) : undefined);
  const began = performance.now();
  const { sent, left, problem } = await send("page", 40, { patience: 700 });
  expect(performance.now() - began).toBeLessThan(2_000);
  expect({ left, problem }).toEqual({ left: `${40 - sent} of 40 source maps`, problem: "503 Too many at once" });
  // Told to come back after the build would have given up, it does not wait at all.
  busy = () => new Response("Later", { status: 503, headers: { "retry-after": "3600" } });
  expect(await send("page", 40)).toEqual({ sent: 0, left: "the source maps", problem: "503 Later" });
});

test("what is no matter of waiting is not asked again", async () => {
  busy = () => new Response("This token may not do that.", { status: 403 });
  expect(await send("page", 40)).toMatchObject({ sent: 0, problem: "403 This token may not do that." });
  expect(asked.length).toBeLessThanOrEqual(6);
});
