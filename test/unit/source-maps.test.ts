// Some of these come from Loglane (MIT), see THIRD_PARTY_NOTICES.md.
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { senderTo } from "../../cli/commands/receipt.ts";
import { debugIdFor, sendReleaseMaps, sendSourceMaps, withDebugId } from "../../cli/commands/sourcemaps.ts";
import { config } from "../../server/config.ts";
import { type Json } from "../../server/ingest/sentry/envelope.ts";
import { forgetFrames, resolveFrames } from "../../server/ingest/sentry/frames.ts";
import { stacktraceOf } from "../../server/ingest/sentry/stack.ts";
import { findOriginals, type FlatSourceMap, type SourceMap } from "../../server/lib/source-map.ts";
import { forgetMaps, readMap, saveMap } from "../../server/state/source-maps.ts";

type Segment = [column: number] | [column: number, source: number, line: number, originalColumn: number, name?: number];
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function vlq(value: number): string {
  let rest = value < 0 ? -value * 2 + 1 : value * 2;
  let out = "";
  do {
    const digit = rest % 32;
    rest = Math.floor(rest / 32);
    out += DIGITS[rest ? digit + 32 : digit];
  } while (rest);
  return out;
}
function encode(lines: Segment[][]): string {
  const last = [0, 0, 0, 0, 0];
  const part = (segment: Segment) =>
    segment
      .map((value, field) => {
        const delta = value! - last[field]!;
        last[field] = value!;
        return vlq(delta);
      })
      .join("");
  return lines
    .map((segments) => {
      last[0] = 0;
      return segments.map(part).join(",");
    })
    .join(";");
}

const ID = "7d0f3c1e-52c4-4d0e-9a51-0c6f2f3b8a11";
const FILE = "https://shop.example.com/assets/index-BK3f9a1c.js";
// Line 1 is the ID's own. On line 2, main calls submitOrder at column 100, which calls chargeCard at 5000, which fails at 90000.
const map: FlatSourceMap = {
  version: 3,
  sources: ["webpack://shop/./src/main.ts", "../../src/cart.ts", "../node_modules/lib/index.js"],
  names: ["submitOrder", "chargeCard", "apply"],
  mappings: encode([[], [[0, 0, 0, 0], [100, 0, 11, 4, 0], [120, 0, 12, 0], [4990, 1, 20, 2], [5000, 1, 20, 9, 1], [5010], [60000, 2, 3, 1, 2], [90000, 1, 4, 16], [90100, 1, 5, 0]]]),
};
const at = (column: number, line = 1) => ({ line, column });

describe("a position", () => {
  test("belongs to the segment that starts at or before it", () => {
    expect(findOriginals(map, [at(90050), at(100), at(110), at(5005), at(5010), at(1_000_000), at(3, 0), at(0, 9)])).toEqual([
      { source: "src/cart.ts", line: 4, column: 16, name: undefined },
      { source: "src/main.ts", line: 11, column: 4, name: "submitOrder" },
      { source: "src/main.ts", line: 11, column: 4, name: undefined },
      { source: "src/cart.ts", line: 20, column: 9, name: undefined },
      null,
      { source: "src/cart.ts", line: 5, column: 0, name: undefined },
      null,
      null,
    ]);
  });

  test("counts from the offset of its section", () => {
    const section = (source: string): FlatSourceMap => ({ version: 3, sources: [source], names: [], mappings: encode([[[0, 0, 0, 0]], [[0, 0, 7, 0]]]) });
    const sections: SourceMap = { version: 3, sections: [{ offset: { line: 1, column: 0 }, map: section("a.ts") }, { offset: { line: 1, column: 50 }, map: section("b.ts") }] };
    expect(findOriginals(sections, [at(49), at(50), at(3, 2), at(0, 0)]).map((found) => found && [found.source, found.line])).toEqual([["a.ts", 0], ["b.ts", 0], ["b.ts", 7], null]);
  });

  test("goes under the root of its sources, and a broken map says so", () => {
    const rooted = { ...map, sourceRoot: "app/", sources: ["main.ts", "/abs/cart.ts", null] };
    expect(findOriginals(rooted, [at(0), at(5000), at(60000)]).map((found) => found?.source)).toEqual(["app/main.ts", "/abs/cart.ts", undefined]);
    expect(() => findOriginals({ ...map, mappings: "A!" }, [at(0, 0)])).toThrow("malformed");
  });
});

const frame = (name: string, colno: number, file = FILE) => ({ filename: file, function: name, lineno: 2, colno, in_app: true });
const eventWith = (frames: Json[], id = ID): Json => ({ platform: "javascript", exception: { values: [{ type: "TypeError", value: "no card", stacktrace: { frames } }] }, debug_meta: { images: [{ type: "sourcemap", code_file: FILE, debug_id: id }] } });
const minified = () => eventWith([frame("HTMLButtonElement.<anonymous>", 101), frame("t", 5001), frame("n", 90001)]);
const stackIn = async (project: string, event: Json) => {
  await resolveFrames(project, [{ type: "event", payload: event }]);
  return stacktraceOf(event);
};

describe("a minified stack", () => {
  test("becomes the original one, and a function is named where it was called", async () => {
    await saveMap("shop", ID, { ...map, sourcesContent: ["const key = 'secret'"] });
    expect(await stackIn("shop", minified())).toBe("TypeError: no card\n    at chargeCard (src/cart.ts:5:17)\n    at submitOrder (src/cart.ts:21:10)\n    at src/main.ts:12:5");
    expect(JSON.stringify(readMap("shop", ID))).not.toContain("secret");
  });

  test("keeps a name the bundler kept, and a call through apply names nothing", async () => {
    const event = eventWith([frame("a", 60001), frame("r.onclick", 90001), frame("Array.map", 1, "<anonymous>"), frame("e", 90001)]);
    expect((await stackIn("shop", event))?.split("\n").slice(1)).toEqual(["    at src/cart.ts:5:17", "    at Array.map (<anonymous>:2:1)", "    at onclick (src/cart.ts:5:17)", "    at node_modules/lib/index.js:4:2"]);
  });

  test("stays as it came without a usable map, and one project never reads another's", async () => {
    const before = stacktraceOf(minified());
    expect(await stackIn("till", minified())).toBe(before);
    expect(await saveMap("till", ID, { version: 3 })).toBeNull();
    expect(await saveMap("till", "../../auth", map)).toBeNull();
    await saveMap("till", ID, { ...map, mappings: "!" });
    expect(await stackIn("till", minified())).toBe(before);
  });

  test("reads a map that arrives after the first error", async () => {
    const before = stacktraceOf(minified());
    expect(await stackIn("late", minified())).toBe(before);
    await saveMap("late", ID, map);
    forgetFrames();
    expect(await stackIn("late", minified())).toContain("chargeCard (src/cart.ts:5:17)");
  });

  test("names a map by its debug ID and by nothing else", async () => {
    for (const debug_meta of [null, { images: null }, { images: [null, "x", { type: "sourcemap" }] }, { images: [{ type: "sourcemap", code_file: FILE, debug_id: "../../auth" }] }]) await stackIn("shop", { ...minified(), debug_meta });
  });
});

test("maps are forgotten after half a year", async () => {
  await saveMap("old", ID, map);
  await saveMap("old", ID.replace("7", "8"), map);
  const folder = join(config.dataDir, "source-maps", "old");
  const long = Date.now() / 1000 - 181 * 86_400;
  utimesSync(join(folder, `${ID}.json.gz`), long, long);
  await forgetMaps();
  expect(readdirSync(folder)).toEqual([`${ID.replace("7", "8")}.json.gz`]);
});

describe("vigie sourcemaps", () => {
  test("puts the ID at the top of a bundle, where a directive still counts, and moves its map", () => {
    const { code, map: moved } = withDebugId('#!/usr/bin/env node\n"use strict";run()', map, ID);
    const [first, second, third] = code.split("\n");
    expect(first).toBe("#!/usr/bin/env node");
    expect(second).toStartWith('"use strict";!function(){');
    expect(second).toContain(`sentry-dbid-${ID}`);
    expect(third).toBe('"use strict";run()');
    expect(moved).toMatchObject({ mappings: `;${map.mappings}`, debug_id: ID });
  });

  test("names the files of a server from the highest folder with a lock file, where an image has no .git", async () => {
    const image = mkdtempSync(join(tmpdir(), "vigie-image-"));
    const dist = join(image, "apps/api/dist");
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, "main.js"), "run()\n//# sourceMappingURL=main.js.map");
    writeFileSync(join(dist, "main.js.map"), JSON.stringify({ ...map, sources: ["../src/main.ts", "../src/cart.ts", "../../../packages/kit/index.ts"] }));
    const got: (string | null)[][] = [];
    const vigie = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => (got.push((JSON.parse(new TextDecoder().decode(Bun.gunzipSync(await request.bytes()))) as FlatSourceMap).sources), Response.json({})) });
    try {
      writeFileSync(join(image, "pnpm-lock.yaml"), "");
      await sendReleaseMaps(senderTo({ url: `http://localhost:${vigie.port}`, token: "vd_1" }), dist, { service: "api", version: "c".repeat(40) });
      expect(got).toEqual([["apps/api/src/main.ts", "apps/api/src/cart.ts", "packages/kit/index.ts"]]);
    } finally {
      void vigie.stop(true);
    }
  });

  test("sends each map without the code, and changes a bundle once", async () => {
    const folder = mkdtempSync(join(tmpdir(), "vigie-build-"));
    writeFileSync(join(folder, "app.js"), "run()\n//# sourceMappingURL=app.js.map");
    writeFileSync(join(folder, "app.js.map"), JSON.stringify({ ...map, sourcesContent: ["const key = 'secret'"] }));
    writeFileSync(join(folder, "plain.js"), "run()");
    const got: { path: string; token: string | null; body: string }[] = [];
    const vigie = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => (got.push({ path: new URL(request.url).search, token: request.headers.get("authorization"), body: new TextDecoder().decode(Bun.gunzipSync(await request.bytes())) }), Response.json({})) });
    const to = senderTo({ url: `http://localhost:${vigie.port}`, token: "vd_1" });
    try {
      const { sent, without } = await sendSourceMaps(to, folder);
      const id = debugIdFor("run()\n//# sourceMappingURL=app.js.map", JSON.stringify({ ...map, sourcesContent: ["const key = 'secret'"] }));
      expect({ sent, without }).toEqual({ sent: [{ file: "app.js", id }], without: 1 });
      expect(got[0]).toMatchObject({ path: `?id=${id}`, token: "Bearer vd_1" });
      expect(got[0]!.body).not.toContain("secret");
      const changed = readFileSync(join(folder, "app.js"), "utf8");
      expect((await sendSourceMaps(to, folder, { deleteMaps: true })).sent).toEqual(sent);
      expect(readFileSync(join(folder, "app.js"), "utf8")).toBe(changed);
      expect(readdirSync(folder).toSorted()).toEqual(["app.js", "plain.js"]);
    } finally {
      void vigie.stop(true);
    }
    await expect(sendSourceMaps(to, folder)).rejects.toThrow("has a source map");
  });
});
