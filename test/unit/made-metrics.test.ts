/** Metrics made on screen: a question with a name, what shows it, and the day the code names the same one. */
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { personAccess } from "../../server/access/can.ts";
import { asCaller } from "../../server/api/caller.ts";
import { dashboard, saveDashboard } from "../../server/api/dashboards.ts";
import type { Actor } from "../../server/api/http.ts";
import { dropMetric, expanded, inCode, inFull, madeMetrics, saveMetric, shownIn, twinOf } from "../../server/api/made-metrics.ts";
import type { AskTile } from "../../server/boards/board.ts";
import { keep, NOTHING } from "../../server/definitions/store.ts";
import type { AskJson, SignalJson } from "../../sdk/json/index.ts";
import { db } from "../../server/state/db.ts";
import { startAccounts } from "../support/new-server.ts";

const person = (...permissions: ("telemetry:read" | "dashboards:write")[]): Actor => ({ id: "ines", name: "Inès Roche", through: "app", access: personAccess({ userId: "ines" }, [{ project: "default", environments: null, permissions: new Set(permissions) }]) });
const ines = person("telemetry:read", "dashboards:write");
const as = <T>(run: () => T) => asCaller(ines, undefined, run);
const SLOW: AskJson = { from: "requests", where: [{ route: "/checkout" }], measure: { p95: "duration" } };
beforeAll(async () => { await startAccounts(); });
beforeEach(() => { db.exec("DELETE FROM made_metric; DELETE FROM dashboards; DELETE FROM definitions"); });

const shown = () => as(() => saveDashboard({ title: "Shop", board: { sheet: [{ id: "one", h: 272, node: "a" }], tiles: { a: { id: "a", title: "Slow", as: "lines", ask: { from: "made:slow-checkout", measure: { p95: "duration" }, where: [{ service: "api" }], by: ["release"] } } } } }, ines)).id;
const askIn = (id: string) => (as(() => dashboard(id)).tiles.a as AskTile).ask;

describe("a metric made on screen", () => {
  test("is asked as the question it stands for, with what its chart adds", () => {
    const made = as(() => saveMetric({ label: "Slow checkout", ask: { ...SLOW, by: ["route"], over: "1h" } }, ines));
    expect(made).toMatchObject({ id: "made:slow-checkout", by: "Inès Roche", ask: SLOW });
    expect(as(() => expanded({ from: made.id, measure: "count", where: [{ service: "api" }], by: ["release"] } as AskJson))).toEqual({ from: "requests", where: [{ route: "/checkout" }, { service: "api" }], measure: { p95: "duration" }, by: ["release"] });
    expect(as(() => expanded(SLOW))).toEqual(SLOW);
  });
  test("keeps its id when it is renamed, and no two have one name", () => {
    const { id } = as(() => saveMetric({ label: "Été à Nîmes", ask: SLOW }, ines));
    expect(id).toBe("made:ete-a-nimes");
    expect(as(() => saveMetric({ id, label: "Summer", description: "Of the south" }, ines))).toMatchObject({ id, label: "Summer", description: "Of the south", ask: SLOW });
    expect(() => as(() => saveMetric({ label: "summer", ask: SLOW }, ines))).toThrow("Another metric has this name.");
    expect(() => as(() => saveMetric({ label: "SQL", ask: { from: "requests", measure: "count", where: [{ $sql: { texts: ["1"], holes: [] } }] } }, ines))).toThrow("holds no SQL");
    expect(() => as(() => saveMetric({ label: "Mine", ask: SLOW }, person("telemetry:read")))).toThrow();
  });
  test("is made from two others, and what a chart adds is said of both", () => {
    const two: AskJson = { from: "requests", where: [{ status: { atLeast: 500 } }], measure: "count", dividedBy: { from: "requests", measure: "count" }, percent: true };
    const made = as(() => saveMetric({ label: "Broken", ask: { ...two, over: "1h" } }, ines));
    expect(made.ask).toEqual(two);
    expect(as(() => expanded({ from: made.id, measure: "count", where: [{ service: "api" }], by: ["release"] } as AskJson))).toEqual({ ...two, where: [...two.where!, { service: "api" }], dividedBy: { from: "requests", measure: "count", where: [{ service: "api" }] }, by: ["release"] });
    // Each half may be one made on screen, and none of two may be half of a third.
    const slow = as(() => saveMetric({ label: "Slow", ask: SLOW }, ines));
    expect(as(() => saveMetric({ label: "Slow against all", ask: { from: slow.id, measure: "count", dividedBy: { from: "requests", measure: { p95: "duration" } } } }, ines)).ask).toEqual({ ...SLOW, dividedBy: { from: "requests", measure: { p95: "duration" } } });
    expect(() => as(() => saveMetric({ label: "Three", ask: { from: "requests", measure: "count", dividedBy: { from: made.id, measure: "count" } } }, ines))).toThrow();
  });
  test("deleted, leaves the charts that show it with the same line", () => {
    const { id } = as(() => saveMetric({ label: "Slow checkout", ask: SLOW }, ines));
    const board = shown();
    expect(as(() => shownIn(id))).toBe(1);
    expect(as(() => dropMetric({ id }, ines))).toEqual({ charts: 1 });
    expect(askIn(board)).toEqual({ from: "requests", measure: { p95: "duration" }, where: [{ route: "/checkout" }, { service: "api" }], by: ["release"] });
    expect(as(madeMetrics)).toEqual([]);
  });
});

describe("the same metric, later in the code", () => {
  const define = (signals: Record<string, SignalJson>) => keep("default", { manifest: { ...NOTHING, signals }, places: { "signals/checkout.slow": "vigie.ts:12" }, by: "CI", note: "" });
  const signal = (title: string | undefined, fields: SignalJson["fields"] = {}): SignalJson => ({ from: "requests", ...(title && { title }), fields });

  test("changes nothing by itself, and is found by its name", () => {
    const made = as(() => saveMetric({ label: "Slow checkout", ask: SLOW }, ines));
    expect(as(() => twinOf(made))).toBeNull();
    define({ "checkout.slow": signal("Slow Checkout", { took: { kind: "duration", attribute: "took" }, durationMs: { kind: "duration", attribute: "ms" } }) });
    expect(as(() => twinOf(made))).toEqual({ from: "checkout.slow", at: "vigie.ts:12" });
    expect(as(() => expanded({ from: made.id, measure: "count" } as AskJson)).from).toBe("requests");
    expect(as(() => inCode(made, twinOf(made)!))).toEqual({ from: "checkout.slow", measure: { p95: "durationMs" } });
    define({ slowCheckout: signal(undefined) });
    expect(as(() => inCode(made, twinOf(made)!))).toEqual({ from: "slowCheckout", measure: "count" });
  });
  test("takes its place in every chart once somebody says so", () => {
    const made = as(() => saveMetric({ label: "Slow checkout", ask: SLOW }, ines));
    const board = shown();
    expect(() => as(() => dropMetric({ id: made.id, use: "code" }, ines))).toThrow("no such metric");
    define({ "checkout.slow": signal("Slow checkout", { duration: { kind: "duration", attribute: "ms" } }) });
    expect(as(() => dropMetric({ id: made.id, use: "code" }, ines))).toEqual({ charts: 1 });
    expect(askIn(board)).toEqual({ from: "checkout.slow", measure: { p95: "duration" }, where: [{ service: "api" }], by: ["release"] });
  });
});

test("an alert on a metric made of two keeps the question, whatever becomes of the metric", () => {
  const two: AskJson = { ...SLOW, dividedBy: { from: "requests", measure: "count" } };
  const { id } = as(() => saveMetric({ label: "Slow for each", ask: two }, ines));
  const rule = as(() => inFull({ when: { source: "question", ask: { from: id, measure: SLOW.measure, where: [{ service: "api" }] } }, above: 5, window: "300s", condition: "Over 5" }));
  as(() => dropMetric({ id }, ines));
  expect(rule.when).toEqual({ source: "question", ask: { from: "requests", where: [{ route: "/checkout" }, { service: "api" }], measure: { p95: "duration" }, dividedBy: { from: "requests", measure: "count", where: [{ service: "api" }] } } });
});
