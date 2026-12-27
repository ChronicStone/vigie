import type { AskJson } from "../sdk/json/index.ts";
import { GAVE_UP_JOBS } from "./answers/measures.ts";
import { DEFAULT_PROJECT } from "./access/store.ts";
import { type AskTile, boardOf, type Definition, type InRow } from "./boards/board.ts";
import { db } from "./state/db.ts";

/** Four dashboards that the people of the demo shop made on screen. */
const ROUTE = ["method", "route"];
const requests = (more: Partial<AskJson> = {}): AskJson => ({ from: "requests", measure: "count", ...more });
const jobs = (more: Partial<AskJson> = {}): AskJson => ({ from: "tasks", measure: "count", ...more });
/** An order whose amount is refused is not paid. */
const paid = (more: Pick<AskJson, "measure">): AskJson => ({ from: "job:paynest.payment.ingest", where: [{ outcome: "succeeded" }], ...more });
type Chart = [title: string, as: AskTile["as"], span: number, ask: AskJson, limit?: number];
const row = (height: number, ...charts: Chart[]): { height: number; charts: Chart[] } => ({ height, charts });

const BOARDS: { id: string; name: string; by: string; period: Definition["period"]; rows: ReturnType<typeof row>[] }[] = [
  { id: "storefront", name: "Storefront", by: "Inès Roche", period: "6h", rows: [
    row(132, ["Paid orders", "number", 3, paid({ measure: "count" })], ["Revenue", "number", 3, paid({ measure: { sum: "order.total" } })], ["Failed requests", "number", 3, requests({ measure: { share: { status: { atLeast: 500 } } } })], ["Response time", "number", 3, requests({ measure: { p95: "duration" } })]),
    row(300, ["Orders", "bars", 8, paid({ measure: "count" })], ["Busiest routes", "top", 4, requests({ by: ROUTE, top: 6 })]),
    row(272, ["Requests", "lines", 6, requests({ by: ROUTE, top: 4 })], ["Duration by provider", "lines", 6, { from: "calls", measure: { p95: "duration" }, by: ["host"], top: 4 }]),
    row(256, ["Duration", "spread", 7, requests({ measure: { p95: "duration" } })], ["Slowest routes", "top", 5, requests({ measure: { p95: "duration" }, by: ROUTE, top: 5 })]),
    row(256, ["Postgres connections", "lines", 4, { from: "metric:db.client.connection.count", measure: { avg: "value" } }, 20], ["Queries", "table", 8, { from: "statements", measure: "count", by: ["text"], top: 5 }]),
  ] },
  { id: "warehouse-morning", name: "Warehouse morning", by: "Tomas Reyes", period: "24h", rows: [
    row(272, ["Jobs that waited", "lines", 5, jobs({ measure: { p95: "waited" }, by: ["kind"], top: 4 })], ["Jobs finished", "bars", 7, jobs({ by: ["outcome"] })]),
    row(256, ["Jobs by kind", "top", 4, jobs({ by: ["kind"], top: 6 })], ["Parcels shipped", "bars", 4, { from: "job:parcelo.ship", measure: "count" }], ["Failed jobs", "lines", 4, jobs({ where: [GAVE_UP_JOBS] })]),
    row(256, ["Every job", "table", 12, jobs({ measure: { p95: "duration" }, by: ["kind"], top: 6 })]),
  ] },
  { id: "money", name: "Money", by: "Inès Roche", period: "24h", rows: [
    row(300, ["Revenue", "bars", 9, paid({ measure: { sum: "order.total" } })], ["Receipts made", "number", 3, { from: "job:receipts.render", measure: "count" }]),
    row(256, ["Paynest", "lines", 6, { from: "calls", measure: { p95: "duration" }, where: [{ host: "api.paynest.example" }] }], ["Cost of models", "bars", 6, { from: "modelCalls", measure: { sum: "cost" }, by: ["model"] }]),
  ] },
  { id: "postgres", name: "Postgres", by: "Tom Vidal", period: "6h", rows: [
    row(132, ["Queries", "number", 4, { from: "statements", measure: "count" }], ["Slowest 5%", "number", 4, { from: "statements", measure: { p95: "duration" } }], ["Queries in a request", "number", 4, requests({ measure: { avg: "queries" } })]),
    row(272, ["Time of queries", "spread", 6, { from: "statements", measure: { p95: "duration" } }], ["Queries by route", "lines", 6, { from: "statements", measure: "count", by: ["route"], top: 4 }]),
    row(300, ["Slowest statements", "table", 12, { from: "statements", measure: { p95: "duration" }, by: ["text"], top: 7 }]),
  ] },
];

export function seedBoards(now = Date.now()) {
  const write = db.query("INSERT INTO dashboards (id, project_id, name, definition, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, definition = excluded.definition, updated_at = excluded.updated_at");
  const first = db.query("INSERT INTO dashboard_version (dashboard_id, project_id, version, at, by, name, definition) VALUES (?, ?, 1, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at, by = excluded.by, name = excluded.name, definition = excluded.definition");
  for (const { id, name, by, period, rows } of BOARDS) {
    const definition: Definition = { by, period, ...boardOf(rows.map(({ height, charts }, r) => ({ height, tiles: charts.map(([title, as, span, ask, limit], i): InRow => ({ id: `${r}${i}`, title, as, span, ask, ...(limit && { limit }) })) }))) };
    write.run(id, DEFAULT_PROJECT, name, JSON.stringify(definition), now);
    first.run(id, DEFAULT_PROJECT, now, by, name, JSON.stringify(definition));
  }
}

if (import.meta.main) seedBoards();
