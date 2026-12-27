/** `replay()`, as the tests of an app use it: through the `vigie` command that is on its path. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { calls, entity, field, flow, logs, metric, monitor, named, probe, requests, signal, sql, statements, tasks } from "../../server/builder/index.ts";
import { ago, replay } from "../../server/builder/replay.ts";
import { collected, held, late, offTrack, paid, promise, refusals, shipped, shipping } from "../support/shop.ts";

const bin = mkdtempSync(join(tmpdir(), "vigie-bin-"));
const path = process.env.PATH;
beforeAll(() => {
  writeFileSync(join(bin, "vigie"), `#!/bin/sh\nexec "${process.execPath}" "${resolve("cli/vigie.ts")}" "$@"\n`);
  chmodSync(join(bin, "vigie"), 0o755);
  process.env.PATH = `${bin}:${path}`;
});
afterAll(() => {
  process.env.PATH = path;
  rmSync(bin, { recursive: true, force: true });
});

describe.skipIf(!process.env.CLICKHOUSE_URL)("definitions on written events", () => {
  test("each carrier has its own deadline", async () => {
    await using shop = await replay([
      ago("72h", paid, { order: "waiting", carrier: "norpost" }),
      ago("71h", shipped, { order: "waiting", parcel: "p1" }),
      ago("72h", paid, { order: "lost", carrier: "parcelo" }),
      ago("71h", shipped, { order: "lost", parcel: "p2" }),
    ]);
    const rows = await shop.read(shipping.rows("order", "state"));
    expect(rows.map(({ order, state }) => `${order} ${state}`).toSorted()).toEqual(["lost stuck", "waiting running"]);
  });

  test("a parcel is followed through its own id, and a refusal says why", async () => {
    await using shop = await replay([
      ago("3h", paid, { order: 1, total: 40 }),
      ago("2h", shipped, { order: 1, parcel: "p1" }),
      ago("1h", collected, { parcel: "p1", status: "collected" }),
      ago("3h", paid, { order: 2, total: 60 }),
      ago("2h", shipped, { order: 2, outcome: "failed", reason: "ADDRESS_REFUSED" }),
    ]);
    expect(await shop.read(shipping.count().by("state"))).toEqual(expect.arrayContaining([{ state: "done", value: 1 }, { state: "failed", value: 1 }]));
    expect(await shop.read(offTrack.sum("total"))).toBe(60);
    expect(await shop.read(offTrack.rows("order", "why"))).toMatchObject([{ order: "2", why: "ADDRESS_REFUSED" }]);
  });

  test("a monitor speaks past its limit, and not before", async () => {
    const unshipped = (carrier: "parcelo" | "norpost", many: number) => Array.from({ length: many }, (_, i) => ago("20h", paid, { order: `${carrier}-${i}`, carrier, total: 300 }));
    await using shop = await replay([...unshipped("parcelo", 6), ...unshipped("norpost", 2)]);
    expect(await shop.watch(late)).toEqual(expect.arrayContaining([{ carrier: "parcelo", value: 6, is: "firing" }, { carrier: "norpost", value: 2, is: "fine" }]));
    expect(await shop.watch(held)).toContainEqual({ carrier: "parcelo", value: 1800, is: "firing" });
    // Paid 20 hours ago and to be delivered within 24: nobody can say yet.
    expect(await shop.watch(promise)).toEqual([]);
  });

  test("everything Vigie records can be written: queries, calls, metrics, checks, events", async () => {
    const memory = metric("worker.memory");
    const home = probe("home", { url: "https://shop.example" });
    const sent = signal("mail.sent", { fields: { to: field.id("mail.to"), size: field.number("mail.size") } });
    await using app = await replay([
      ago("5m", statements, { route: "/orders", text: "select * from orders", duration: "2s", trace: "a" }),
      ago("5m", statements, { route: "/orders", trace: "a" }),
      ago("5m", calls, { host: "pay.example", status: 503 }),
      ago("4m", memory, { value: 512 }),
      ago("2m", memory, { value: 640 }),
      ago("3m", home, { up: false, status: 502 }),
      ago("1m", home),
      ago("1m", sent, { to: 7, size: 20 }),
      ago("1m", logs, { level: "error", message: "it broke" }),
    ]);
    expect(await app.read(statements.where({ route: "/orders" }).count().per("request"))).toBe(2);
    expect(await app.read(statements.max("duration"))).toBe(2_000);
    expect(await app.read(calls.where({ status: { atLeast: 500 } }).count().by("host"))).toEqual([{ host: "pay.example", value: 1 }]);
    expect(await app.read(memory.max("value"))).toBe(640);
    expect(await app.read(home.share({ up: true }))).toBe(50);
    expect(await app.read(sent.rows("to", "size"))).toMatchObject([{ to: "7", size: 20 }]);
    expect(await app.read(logs.where({ level: "error" }).rows("message"))).toMatchObject([{ message: "it broke" }]);
  });

  test("a question in SQL, and one that nothing answers", async () => {
    await using shop = await replay([ago("1h", paid, { order: 1 }), ago("50m", shipped, { order: 1, outcome: "failed", release: "4.2" })]);
    expect(await shop.read(refusals)).toMatchObject([{ release: "4.2", carrier: null, refused: 1 }]);
    expect(await shop.read(sql<{ n: number }>`SELECT count() AS n FROM ${paid}`)).toEqual([{ n: 1 }]);
    expect(await shop.read(shipping.stuck.count())).toBe(0);
    expect(await shop.read(collected.rows("parcel"))).toEqual([]);
  });

  test("two at once do not see each other", async () => {
    const [one, two] = await Promise.all([replay([ago("1h", paid, { order: 1 })]), replay([ago("1h", paid, { order: 1 }), ago("1h", paid, { order: 2 })])]);
    expect(await Promise.all([one.read(paid.count()), two.read(paid.count())])).toEqual([1, 2]);
    await Promise.all([one.close(), two.close()]);
  });

  test("a flow of jobs is tested by its runs", async () => {
    const [pay, ship] = [named.job("orders.pay"), named.job("orders.ship")];
    const filled = flow("filled", { by: entity("order", { ids: [{ in: "task.key", as: "order:*" }] }), steps: { paid: { on: pay }, label: { on: ship, within: "15m" } } });
    await using shop = await replay([ago("40m", tasks.of(pay), { key: "order:1" }), ago("39m", tasks.of(ship), { key: "order:1" }), ago("30m", tasks.of(pay), { key: "order:2" }), ago("30m", tasks.of(pay), { key: "invoice:2" })]);
    expect(await shop.read(filled.rows("key", "state", "step"))).toMatchObject([{ key: "order:2", state: "stuck", step: "label" }, { key: "order:1", state: "done" }]);
  });

  test("what cannot be true is said, not counted as zero", async () => {
    await expect(replay([ago("1h", paid, { status: 500 })])).rejects.toThrow("The event this test writes is not what this question is about.");
    await using shop = await replay([ago("1h", tasks, { kind: "mail.send" })]);
    await expect(shop.watch(monitor("strange", tasks.count(), { unusual: "very" }))).rejects.toThrow("which a test does not have");
    // @ts-expect-error A carrier the signal does not know.
    ago("1h", paid, { carrier: "swift" });
    // @ts-expect-error No such field.
    ago("1h", requests, { orderId: 1 });
    expect(flow("one", { by: "order", start: paid, steps: {} }).follows).toBe(true);
  });
});
