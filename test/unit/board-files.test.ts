/** A dashboard that leaves its page: as a file, to another project, and from code to the screen. */
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { personAccess } from "../../server/access/can.ts";
import { copyTo, copyToEdit, exported, imported } from "../../server/api/board-files.ts";
import { asCaller } from "../../server/api/caller.ts";
import { dashboard, dashboards, saveDashboard } from "../../server/api/dashboards.ts";
import type { Actor } from "../../server/api/http.ts";
import { madeMetrics, saveMetric } from "../../server/api/made-metrics.ts";
import { equally, order } from "../../server/boards/sheet.ts";
import { registry } from "../../server/extensions/index.ts";
import { db } from "../../server/state/db.ts";
import { addProject, startAccounts } from "../support/new-server.ts";

const allowance = (project: string) => ({ project, environments: null, permissions: new Set(["telemetry:read", "dashboards:write"] as const) });
const ines: Actor = { id: "ines", name: "Inès Roche", through: "app", access: personAccess({ userId: "ines" }, [allowance("default"), allowance("warehouse")]) };
const tom: Actor = { id: "tom", name: "Tom Vidal", through: "app", access: personAccess({ userId: "tom" }, [allowance("default")]) };
const as = <T>(run: () => T, project?: string, by = ines) => asCaller(by, project, run);

beforeAll(async () => { await startAccounts(); addProject("warehouse"); });
beforeEach(() => { db.exec("DELETE FROM dashboards; DELETE FROM made_metric"); registry.dashboards = []; });

const shop = () => {
  as(() => saveMetric({ label: "Slow checkout", description: "Slowest 5%", ask: { from: "requests", measure: { p95: "duration" } } }, ines));
  return as(() => saveDashboard({ title: "Shop", period: "6h", phone: ["b", "a"], board: { sheet: [{ id: "one", h: 300, node: equally(["a", "b"]) }], tiles: { a: { id: "a", title: "Slow", as: "lines", ask: { from: "made:slow-checkout", measure: "count" } }, b: { id: "b", title: "Requests", as: "bars", limit: 40, ask: { from: "requests", measure: "count" } } } } }, ines)).id;
};
const kept = (id: string, project?: string) => { const { title, sheet, tiles, period, phone } = as(() => dashboard(id), project); return { title, sheet, tiles, period, phone }; };

describe("a dashboard as a file", () => {
  test("comes back the same, with the metrics it needs", () => {
    const id = shop();
    const file = JSON.parse(JSON.stringify(as(() => exported(id)))) as ReturnType<typeof exported>;
    expect(file).toMatchObject({ vigie: "dashboard", title: "Shop", metrics: [{ id: "made:slow-checkout", label: "Slow checkout", description: "Slowest 5%" }] });
    const again = as(() => imported(file, ines)).id;
    expect(kept(again)).toEqual(kept(id));
    expect(as(madeMetrics)).toHaveLength(1);
  });
  test("brings its metric beside another one of the same name", () => {
    const file = as(() => exported(shop()));
    const mine = as(madeMetrics)[0]!;
    as(() => saveMetric({ id: mine.id, label: mine.label, ask: { from: "tasks", measure: "count" } }, ines));
    const { id } = as(() => imported(file, ines));
    expect(as(madeMetrics).map(({ label, ask }) => [label, ask.from])).toEqual([["Slow checkout", "tasks"], ["Slow checkout 2", "requests"]]);
    expect(as(() => dashboard(id)).tiles.a).toMatchObject({ ask: { from: "made:slow-checkout-2" } });
  });
  test("goes to another project, for someone who may write there", () => {
    const id = shop();
    const { id: there } = as(() => copyTo({ id, project: "warehouse" }, ines));
    expect(kept(there, "warehouse")).toEqual(kept(id));
    expect(as(() => madeMetrics(), "warehouse").map(({ label }) => label)).toEqual(["Slow checkout"]);
    expect(as(() => dashboards().map((one) => one.id))).toEqual([id]);
    expect(() => as(() => copyTo({ id, project: "warehouse" }, tom), undefined, tom)).toThrow("This project does not exist.");
  });
});

test("one from code is changed in a copy, with charts of its own", async () => {
  registry.dashboards = [{ kind: "dashboard", id: "sales", title: "Sales", file: "sales.ts", widgets: [{ type: "stat", title: "Orders", sql: "SELECT 1 AS n" }, { type: "lines", title: "By hour", sql: "SELECT 2 AS n" }] }];
  const { id } = await as(() => copyToEdit({ to: "/dashboards/sales" }, ines));
  const { sheet, tiles, title, source } = as(() => dashboard(id));
  expect([title, source, order(sheet).map((one) => tiles[one]!.title)]).toEqual(["Sales", "app", ["Orders", "By hour"]]);
  expect(order(sheet)).not.toContain("w0");
  expect(as(() => dashboard("sales")).source).toBe("code");
  await expect(as(() => copyToEdit({ to: "/dashboards/none" }, ines))).rejects.toThrow("does not exist");
});
