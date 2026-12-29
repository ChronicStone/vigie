/** What a trace says about itself, from its spans and from the others like it. Everything here is invented. */
import { describe, expect, test } from "bun:test";
import { type Sample, stepsOf, type StepSpan } from "../../server/answers/trace-steps.ts";
import { among, atOnce, diffOf, mainStep, pathOf, saidOn, scaleOf, sharesOf, shownSteps, writtenOn } from "../../web/src/traces/reading.ts";
import { tookOf } from "../../web/src/lib/steps.ts";

const span = (id: string, parent: string, start: number, duration: number, more: Partial<StepSpan> = {}): StepSpan => ({ id, parent, name: id, kind: "Internal", service: "shop-api", version: "r2", start, duration, status: "Unset", message: "", attrs: {}, statement: "", hash: "0", peer: "", httpStatus: 0, taskKind: "", ...more });
const sql = (id: string, parent: string, start: number, statement: string, duration = 2) => span(id, parent, start, duration, { statement, hash: statement, kind: "Client" });
const PRICE = `SELECT "amount" FROM "price" WHERE "product_id" = $1`;
const PRICES = `SELECT "product_id", "amount" FROM "price" WHERE "product_id" = ANY($1)`;

const checkout = [
  span("POST /checkout", "", 1000, 300, { kind: "Server", status: "Error", httpStatus: 500 }),
  span("total", "POST /checkout", 1010, 90),
  ...Array.from({ length: 12 }, (_, i) => sql(`p${i}`, "total", 1012 + i * 7, PRICE, 6)),
  span("charge", "POST /checkout", 1105, 180, { kind: "Client", peer: "api.paynest.example", httpStatus: 402, status: "Error", message: "402 card_declined", attrs: { "url.full": "https://api.paynest.example/v1/charges" } }),
];

describe("the steps of a trace", () => {
  const { steps, lasted: whole } = stepsOf(checkout, [{ id: "l1", spanId: "charge", kind: "log", attrs: {} }]);
  const step = (name: string) => steps.find((one) => one.name === name)!;
  test("the same statement asked again and again is one step", () => {
    expect(steps.map(({ name, depth }) => `${depth} ${name}`)).toEqual(["0 POST /checkout", "1 total", "2 SELECT price", "1 paynest.example /v1/charges"]);
    expect(step("SELECT price").calls).toHaveLength(12);
    // Its bar goes from the first call to the last. What it took is what the calls took, as in the shares and in what is usual.
    expect(step("SELECT price").duration).toBe(83);
    expect([tookOf(step("SELECT price")), sharesOf(steps).find(({ kind }) => kind === "database")!.ms]).toEqual([72, 72]);
  });
  test("what failed says why, what holds it only carries it", () => {
    expect(step("paynest.example /v1/charges")).toMatchObject({ bad: true, carried: false, why: "402 card_declined", logs: ["l1"] });
    expect(step("POST /checkout")).toMatchObject({ bad: true, carried: true, why: "" });
    expect(step("total").bad).toBe(false);
  });
  test("it opens on what broke it, and the path leads there", () => {
    expect(mainStep(steps)?.name).toBe("paynest.example /v1/charges");
    expect([...pathOf(steps, whole)].toSorted()).toEqual(["POST /checkout", "charge"]);
  });
  test("time is counted once, where it was spent", () => {
    const parts = sharesOf(steps);
    expect(parts[0]).toEqual({ kind: "provider", ms: 180 });
    expect(Math.round(parts.reduce((sum, { ms }) => sum + ms, 0))).toBe(whole);
  });
  test("a folded step hides what it holds, a search still finds it", () => {
    const all = { shut: new Set(["total"]), kind: null, only: null };
    expect(shownSteps(steps, { ...all, text: "" }).map(({ name }) => name)).not.toContain("SELECT price");
    expect(shownSteps(steps, { ...all, text: "price" }).map(({ name }) => name)).toEqual(["SELECT price"]);
  });
});

test("the pause between a call that failed and the next try is a step, and no time of the code", () => {
  const model = (id: string, start: number, duration: number, more: Partial<StepSpan> = {}) => span(id, "ask", start, duration, { name: "chat gpt", kind: "Client", attrs: { "vigie.ai.kind": "model", "vigie.ai.model": "gpt", "vigie.ai.stop": more.status ? "" : "done" }, ...more });
  const { steps } = stepsOf([span("ask", "", 0, 1510), model("busy", 0, 200, { status: "Error", message: "529 overloaded" }), model("then", 1200, 300)]);
  expect(steps.map(({ name, kind, start, duration }) => [name, kind, start, duration])).toEqual([["ask", "code", 0, 1510], ["gpt", "model", 0, 200], ["Pause before trying again", "queue", 200, 1000], ["gpt answers", "model", 1200, 300]]);
  expect(sharesOf(steps)).toEqual([{ kind: "queue", ms: 1000 }, { kind: "model", ms: 500 }, { kind: "code", ms: 10 }]);
});

describe("against the others", () => {
  const others = (version: string, from: number, many: number, statement: string): Sample[] =>
    Array.from({ length: 6 }, (_, i) => `${version}-${i}`).flatMap((trace, i) =>
      [span("root", "", from + i, 40, { name: "POST /checkout", version }), span("t", "root", from + i, 20, { name: "total", version }), ...Array.from({ length: many }, (_, n) => sql(`q${n}`, "t", from + i + n, statement)), sql("save", "root", from + i + 30, `UPDATE "order" SET "paid_at" = $1`)].map((one) => ({ ...one, trace, version })),
    );
  const samples = [...others("r1", 100, 1, PRICES), ...others("r2", 500, 12, PRICE)];
  const { steps } = stepsOf(checkout, [], samples);
  test("a query for each price, where the release before asked once", () => {
    const price = steps.find(({ name }) => name === "SELECT price")!;
    expect(price.before).toEqual({ version: "r1", times: 1, ms: 2, statement: PRICES });
    expect(price.usual).toMatchObject({ times: 12, ms: 24 });
  });
  test("a step that always comes and did not is named, on a trace that failed only", () => {
    expect(steps.filter(({ missing }) => missing).map(({ name }) => name)).toEqual(["UPDATE order"]);
    expect(stepsOf(checkout.map((one) => ({ ...one, status: "Unset", httpStatus: 0 })), [], samples).steps.some(({ missing }) => missing)).toBe(false);
  });
  test("two others are not enough to call anything usual", () => expect(stepsOf(checkout, [], samples.filter(({ trace }) => trace === "r2-0")).steps.every(({ usual, before }) => !usual && !before)).toBe(true));
});

test("the wait in the queue comes before the job, and what it queued after", () => {
  const { steps, lasted: whole, waited } = stepsOf([span("root", "", 5000, 100, { name: "task mail.send", attrs: { "task.kind": "mail.send" } })], [{ id: "l", spanId: "root", kind: "task", attrs: { "task.waitMs": "400" } }], [], [{ id: "tsk_1", kind: "mail.check", by: "root", at: 5090, trace: "", began: null, duration: 0, failed: false }]);
  expect(steps.map(({ name, start }) => [name, start])).toEqual([["In the queue", 0], ["mail.send", 400], ["mail.check", 490]]);
  expect([whole, waited, steps[2]!.run?.state]).toEqual([500, 400, "waiting"]);
});

describe("read by a person", () => {
  test("the scale holds the whole trace in three to five round parts, and says its unit once", () => {
    const whole = (ms: number) => { const { ticks, step } = scaleOf(ms, null, 480); return saidOn(ticks, step); };
    expect(whole(115.3)).toEqual(["0", "40", "80", "120 ms"]);
    expect(whole(313)).toEqual(["0", "80", "160", "240", "320 ms"]);
    expect(whole(1450)).toEqual(["0", "0.5", "1", "1.5 s"]);
    expect(whole(0.7)).toEqual(["0", "0.25", "0.5", "0.75 ms"]);
    expect(whole(175_000)).toEqual(["0", "1", "2", "3 min"]);
    expect(whole(5 * 3_600_000)).toEqual(["0", "1", "2", "3", "4", "5 h"]);
    for (const ms of [0.02, 3, 17, 99, 641, 9_999, 61_000, 7_300_000, 200_000_000]) { const { to, ticks } = scaleOf(ms, null, 480); expect(to).toBeGreaterThanOrEqual(ms * 0.99); expect(to).toBeLessThan(ms * 1.6); expect(ticks.length).toBeLessThan(7); }
  });
  test("a moment that would touch the next one is not written, and the last one always is", () => {
    const written = (room: number) => writtenOn(["0", "40", "80", "120", "160 ms"], [0, 0.25, 0.5, 0.75, 1].map((part) => part * room), room);
    expect(written(480)).toEqual(["0", "40", "80", "120", "160 ms"]);
    expect(written(240)).toEqual(["0", "40", "80", "", "160 ms"]);
    expect(written(80)).toEqual(["0", "", "", "", "160 ms"]);
  });
  test("a closer look keeps its own edges, more moments when there is room", () => {
    expect(scaleOf(319, [100, 200], 480)).toMatchObject({ from: 100, to: 200, ticks: [100, 120, 140, 160, 180] });
    expect(scaleOf(319, [100, 200], 160).ticks.length).toBeLessThan(4);
  });
  test("what the others took: half of them, all but one in twenty, and the longest", () => {
    expect(among([12, 10, 90, 11])).toEqual({ p50: 11, p95: 90, most: 90 });
    expect(among(Array.from({ length: 100 }, (_, i) => 100 - i))).toEqual({ p50: 50, p95: 95, most: 100 });
    expect(among([])).toEqual({ p50: 0, p95: 0, most: 0 });
  });
  test("one question for all, only when one value tells them apart", () => {
    expect(atOnce("SELECT * FROM account WHERE id = $1 LIMIT 1")).toBe("SELECT * FROM account WHERE id = ANY($1)");
    expect(atOnce("SELECT * FROM price WHERE product_id = $1 AND list_id = $2")).toBeNull();
    expect(atOnce("UPDATE account SET seen = now() WHERE id = $1")).toBeNull();
  });
  test("a diff keeps the lines they share", () => expect(diffOf("a\nb\nc", "a\nB\nc\nd")).toBe(" a\n-b\n+B\n c\n+d"));
});
