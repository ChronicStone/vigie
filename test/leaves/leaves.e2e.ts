/**
 * All that leaves an app that Vigie follows, field by field, against what left it while OpenTelemetry was installed beside our packages:
 *
 *     bun run test:leaves                 # what is not the same any more, one line for each field
 *     bun run test:leaves -t nest
 *     RECORD=1 bun run test:leaves        # writes down what leaves now, once somebody has read each difference. Then `EXPLAINED` is empty again
 *     PACKED=/folder bun run test:leaves  # of packages that are packed already
 *
 * Needs Postgres and Redis. What is of the run alone, such as an id, a time or a port, is left out in `plain.ts`.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { pack } from "../apps/run/app.ts";
import { readBy } from "./older.ts";
import { type Kept } from "./receiver.ts";
import { against, install, record, run } from "./run.ts";
import { SHOPS } from "./shops.ts";

const { PACKED, RECORD } = process.env;
/** The app itself does one thing before another by chance: a job that begins as the app leaves, a call that is refused later. A field that is lost is lost each time. */
const TRIES = 3;

/** What is not as it was then, on purpose. Each has to be there still: a gain that is lost again is a loss. */
const EXPLAINED: { in: RegExp; is: RegExp[]; why: string }[] = [
  {
    in: /bun|compiled/,
    is: ["size", "available_size", "physical_size"].map((one) => `space.${one}`).concat("used").flatMap((one) => [new RegExp(`runtime-node: v8js.memory.heap.${one}: .* → undefined$`), new RegExp(`@vigiejs/\\w+: v8js.memory.heap.${one}: undefined → .*old_space`)]),
    why: "Bun has one space, and OpenTelemetry walked over every living object to say twelve empty ones too. The one is said by us, without the walk.",
  },
  { in: /adonis, /, is: ["count", "max", "pending_requests"].map((one) => new RegExp(`instrumentation-pg: db.client.connection.${one}: undefined → `)), why: "Whoever gives `pg` gives its pool too, so its connections are counted." },
  {
    in: /^adonis/,
    is: [/^said\[\]: gone .*GET \/does\/:what.*"routine":"parserOpenTable"/, ...["file", "length", "position", "routine", "severity"].map((one) => new RegExp(`\\berror\\.${one}: undefined → `))],
    why: "Adonis writes down each error that it answers for, and the event of the request had it already: it was read twice. What the line alone had of it is on the request.",
  },
  { in: /^adonis(, pg)?$/, is: [/\berror\.line: undefined → /], why: "The same. Its line in the code of Postgres is one of them on Node only." },
];

let folders: Record<string, string> = {};
beforeAll(async () => {
  const packed = PACKED ?? pack();
  const names = [...new Set(Object.values(SHOPS).map(({ folder }) => folder))];
  folders = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await install(name, packed)])));
  if (!PACKED) rmSync(packed, { recursive: true, force: true });
}, 120_000);
afterAll(() => Object.values(folders).forEach((folder) => rmSync(folder, { recursive: true, force: true })), 60_000);

test.concurrent.each(Object.entries(SHOPS).map(([name, way], index) => [name, way, index + 1] as const))("what leaves is what left: %s", async (name, way, database) => {
  const explained = EXPLAINED.filter((one) => one.in.test(name)).flatMap(({ is }) => is);
  let always: string[] | undefined;
  for (let i = 0; i < TRIES && always?.length !== 0; i++) {
    const now = await run(folders[way.folder]!, way, database);
    expect(now.wrong).toEqual([]);
    expect(Object.keys(now.asked).length, "requests that left").toBeGreaterThan(way.asks.length / 3);
    if (RECORD) return record(name, now);
    const all = against(name, now);
    for (const is of explained) expect(all, "a difference that is explained").toContainEqual(expect.stringMatching(is));
    const found = new Set(all.filter((one) => !explained.some((is) => is.test(one))));
    always = always ? always.filter((one) => found.has(one)) : [...found];
  }
  expect(always).toEqual([]);
}, 180_000);

test("a server of 2.3.1 makes the same of it as this one", async () => {
  let sent: Kept["sent"] = [];
  await run(folders.wide!, SHOPS.node!, 15, (kept) => (sent = kept.sent));
  await hasTheSame(sent);
}, 120_000);

test("this server makes the same as one of 2.3.1 of what an app with the SDK of 2.3.1 sends", async () => {
  // The Nest shop and the wide one of this folder, with the packages that npm has, kept as it came: `/v1/events` in JSON, and what OpenTelemetry sends in protobuf.
  const kept = JSON.parse(gunzipSync(await Bun.file(join(import.meta.dir, "sent-by-2.3.1.json.gz")).bytes()).toString()) as (Omit<Kept["sent"][number], "bytes"> & { text: string })[];
  await hasTheSame(kept.map(({ text, ...about }) => ({ ...about, bytes: Uint8Array.fromBase64(text) })));
}, 120_000);

async function hasTheSame(sent: Kept["sent"]) {
  expect(new Set(sent.map(({ signal }) => signal))).toEqual(new Set(["events", "logs", "metrics", "traces"]));
  const { older, now } = await readBy(sent);
  for (const { signal, rows } of now) if (signal === "events") expect(rows).toMatchObject({ refused: [] });
  expect(older).toEqual(now);
}
