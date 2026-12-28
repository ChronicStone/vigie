import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { defineProcess, step } from "@vigiejs/sdk/v1";
import { limitOf, stagesOf } from "../../server/answers/road.ts";
import { forVigie } from "../../server/access/reading.ts";
import { clockOf } from "../../server/api/clock.ts";
import { customerList } from "../../server/api/customers.ts";
import { scopeOf } from "../../server/api/http.ts";
import { openRuns } from "../../server/api/open-runs.ts";
import { processBoard, processFile } from "../../server/api/process-board.ts";
import { type Thing, thingOfKey, thingsOf } from "../../server/api/things.ts";
import { config } from "../../server/config.ts";
import { registry } from "../../server/extensions/index.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { numbers } from "../support/fuzz.ts";
import { owner } from "../support/new-server.ts";

/**
 * The store counts the things that went straight through, and Vigie walks the others one by one. Here every thing is
 * walked, and the page has to say the same: its counts, its curves, and who is where.
 */
const CH = process.env.CLICKHOUSE_URL;
const [SECOND, MINUTE, HOUR, DAY] = [1_000, 60_000, 3_600_000, 86_400_000];
const NOW = Math.floor(Date.now() / 1000) * 1000;
const ENV = "THINGS";
const flow = defineProcess({ id: "parcels", title: "Parcels", subject: "parcel", keyPrefix: "parcel:", steps: [step.task("p.pay", { label: "Pay" }), step.parallel([step.task("p.pack", { label: "Pack", expectWithin: "10m" }), step.task("p.gift", { label: "Gift", optional: true })]), step.task("p.ship", { label: "Ship", expectWithin: "30m" }), step.task("p.thank", { label: "Thank", optional: true })] });
const parcels: (typeof registry.processes)[number] = { ...flow, file: "flows.ts" };
const actor = { ...owner, id: "ada", through: "app" } as const;
const before = registry.processes;
const input = { env: ENV, from: NOW - 7 * DAY, to: NOW };
const keys: string[] = [];

beforeAll(async () => {
  if (!CH) return;
  registry.processes = [parcels];
  await migrate();
  const [logs, spans]: [object[], object[]] = [[], []];
  const below = numbers(1);
  const [chance, between] = [(share: number) => below(1000) < share * 1000, (from: number, to: number) => from + below(to - from)];
  const iso = (at: number) => new Date(at).toISOString();
  let ids = 0;
  /** Its account is only said by some of the steps. */
  const tried = (key: string, kind: string, at: number, id: string, type = "DONE", took = between(5, 90 * SECOND)) => void logs.push({ Timestamp: iso(at), ServiceName: "worker", Environment: ENV, SeverityText: "info", TraceId: `t-${id}`, LogAttributes: { "task.id": id, "task.key": key, "task.kind": kind, action: "task.attempt", outcome: type === "DONE" ? "succeeded" : type === "SKIP" ? "skipped" : "failed", "taskOutcome.type": type, durationMs: String(took), ...(type !== "DONE" && { "taskOutcome.code": `WHY_${type}` }), ...(kind !== "p.gift" && { "workspace.accountId": `acc-${key.length + (Number(key.slice(7)) % 9)}` }) } });
  const recorded = (key: string, kind: string, at: number, id: string) => void spans.push({ Timestamp: iso(at), ServiceName: "api", Environment: ENV, TraceId: `r-${id}`, SpanId: id, SpanName: "record", EventsTimestamp: [iso(at)], EventsName: ["task.recorded"], EventsAttributes: [{ "task.id": id, "task.kind": kind, "task.key": key }] });
  for (let i = 0; i < 700; i++) {
    const key = `parcel:${1000 + i}`;
    keys.push(key);
    let at = NOW - between(0, 8 * DAY);
    for (const { kind, optional } of stagesOf(flow).flat()) {
      if (optional && chance(0.5)) continue;
      at += between(0, chance(0.1) ? 90 * MINUTE : 5 * MINUTE);
      if (at > NOW) break;
      const id = `run-${ids++}`;
      if (chance(0.04)) { recorded(key, kind, at, id); if (chance(0.5)) break; }
      // Some are asked again and again before they work.
      if (chance(0.08)) for (let n = between(1, chance(0.1) ? 150 : 4); n > 0; n--) { tried(key, kind, at, id, chance(0.5) ? "RETRY" : "WAIT"); at += between(1, 20 * SECOND); }
      if (at > NOW) break;
      const type = chance(0.92) ? "DONE" : chance(0.3) ? "SKIP" : chance(0.3) ? "CANCELLED" : chance(0.2) ? "RETRY" : "FAIL";
      tried(key, kind, at, id, type);
      // One that gave up is run again by hand, some that worked too, and some start over.
      if (chance(type === "FAIL" ? 0.5 : 0.02)) tried(key, kind, (at += between(1, 40 * MINUTE)), `run-${ids++}`, chance(0.8) ? "DONE" : "FAIL");
      if (chance(0.01)) tried(key, "p.pay", at + between(1, HOUR), `run-${ids++}`);
      if (chance(0.05)) break;
    }
  }
  const past = (row: object) => Date.parse((row as { Timestamp: string }).Timestamp) <= NOW;
  // One step of something else, that no flow is about.
  tried("clock:nightly", "p.pay", NOW - HOUR, "other");
  for (const [table, rows] of [["logs", logs.filter(past)], ["spans", spans]] as const) await insert(table, rows.map((row) => JSON.stringify(row)).join("\n"));
}, 120_000);
afterAll(async () => {
  registry.processes = before;
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

const clock = clockOf(input, 60);
const everyRoad = async () => {
  const runs = await openRuns(clock.scope, { most: 20_000 });
  const things: Thing[] = [];
  for (let i = 0; i < keys.length; i += 5) things.push(...(await Promise.all(keys.slice(i, i + 5).map((key) => thingOfKey(parcels, clock.scope, runs, key)))).filter((thing) => thing !== undefined));
  return things;
};
const inPeriod = ({ road }: Thing) => (road.ended ? road.ended >= clock.scope.from : road.at.some(({ failed, since }) => !failed || since >= clock.scope.from));
const sumOf = (values: readonly number[]) => values.reduce((all, one) => all + one, 0);

describe.skipIf(!CH)("the things of a flow", () => {
  test("what the store counts is what a walk of each thing says", async () => {
    const things = (await forVigie(everyRoad)).filter(inPeriod);
    const [over, open] = [things.filter(({ road }) => road.ended), things.filter(({ road }) => !road.ended)];
    const { processes } = await forVigie(() => processBoard(input, actor));
    const said = processes.find(({ id }) => id === "parcels")!;
    const slots = Array.from({ length: clock.count }, (_, i) => clock.start + i * clock.step);
    const during = (spans: { from: number; to: number }[]) => slots.map((at) => spans.filter(({ from, to }) => from <= at && at < to).length);
    const within = (times: number[]) => slots.map((from) => times.filter((at) => at >= from && at < from + clock.step).length);
    expect(over.length).toBeGreaterThan(300);
    expect(open.length).toBeGreaterThan(50);
    const { began, finished, underWay, failed, late: tooLong } = said;
    expect({ began, finished, underWay, failed, late: tooLong }).toEqual({ began: things.length, finished: over.length, underWay: open.length, failed: open.filter(({ road }) => road.at.some(({ failed }) => failed)).length, late: open.filter(({ road }) => road.at.some(({ late }) => late)).length });
    expect(said.usual).toBe(over.map(({ road }) => road.ended - road.began).toSorted((a, b) => a - b)[Math.floor(over.length / 2)]!);
    expect(said.trend!.finished).toEqual(within(over.map(({ road }) => road.ended)));
    expect(said.trend!.underWay).toEqual(during(things.map(({ road }) => ({ from: road.began, to: road.ended || Infinity }))));
    const limits = new Map(stagesOf(flow).flat().map((one) => [one.kind, limitOf(one)]));
    const late = things.flatMap(({ road }) => [...road.passed.flatMap(({ kind, from, to }) => (limits.get(kind) && to - from > limits.get(kind)! ? [{ from: from + limits.get(kind)!, to }] : [])), ...road.at.filter((place) => place.late).slice(0, 1).map(({ kind, since }) => ({ from: since + limits.get(kind)!, to: Infinity }))]);
    expect(sumOf(during(late))).toBeGreaterThan(0);
    expect(said.trend!.late).toEqual(during(late));
    for (const step of said.steps) {
      const passed = things.flatMap(({ road }) => road.passed.filter(({ kind }) => kind === step.kind).map(({ to }) => to));
      expect(step).toMatchObject({ through: passed.length, passed: within(passed) });
    }
  });

  test("most of them never leave the store", async () => {
    const { straight, others } = await forVigie(() => thingsOf(parcels, scopeOf(input), [], clock));
    const walked = (await forVigie(() => Array.fromAsync(others))).flat();
    expect(straight.count).toBeGreaterThan(200);
    expect(walked.length).toBeLessThan(keys.length - straight.count + 1);
    // Nothing is counted there and walked here too.
    expect(new Set(walked.map(({ key }) => key)).size).toBe(walked.length);
  });

  test("those that are listed as over are those that are counted", async () => {
    const lately = { ...input, from: input.to! - (input.to! - input.from!) / 12 };
    const { process, finished } = await forVigie(() => processFile({ ...lately, id: "parcels", over: true }, actor));
    expect(finished.length).toBeWithin(5, 60);
    expect(finished).toHaveLength(process.finished);
  });

  test("one that is over is found by its number, on the board, in its flow and by its customer", async () => {
    const { straight } = await forVigie(() => thingsOf(parcels, scopeOf(input), [], clock, "parcel"));
    const [ended, key, account] = straight.found[0]!;
    const number = key.slice(7);
    const { found } = await forVigie(() => processBoard({ ...input, q: number }, actor));
    expect(found).toMatchObject([{ process: "parcels", key, name: number, step: "", at: ended }]);
    expect((await forVigie(() => processFile({ ...input, id: "parcels", q: number }, actor))).finished).toMatchObject([{ key, at: ended }]);
    for (const q of [number, `parcel ${number}`]) expect((await forVigie(() => customerList({ ...input, q }))).rows.map(({ id }) => id)).toEqual([account]);
  });
});
