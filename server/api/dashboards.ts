import { type Doer } from "../access/types.ts";
import { query } from "../lib/clickhouse.ts";
import { registry } from "../extensions/index.ts";
import { audit, changed } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import type { PeriodJson } from "../../sdk/json/index.ts";
import type { Block, Widget } from "../../sdk/v1.ts";
import { type Board, boardBefore, boardOf, type Definition, type KeptPanel, NOTHING, readDefinition, type Row, type SqlTile, type Tile, tileOfPanel, tileOfWidget, under, without } from "../boards/board.ts";
import { runConsole } from "./metrics.ts";
import { admit, toChange, toCreate, typingSql } from "./place.ts";
import { HttpError, scopeOf, scopeParams, where, type Actor, type ScopeInput } from "./http.ts";

export type DashboardRecord = Board & { id: string; title: string; source: "code" | "app"; file: string; period?: PeriodJson; /** Who made it on screen. */ by?: string; phone?: string[]; /** How often it was saved. */ version?: number; /** When it was last saved. */ saved?: number };

const isSql = (tile: Tile): tile is SqlTile => "sql" in tile;

function allDashboards(): DashboardRecord[] {
  const code = registry.dashboards.map((d): DashboardRecord => ({ id: d.id, title: d.title, source: "code", file: d.file, ...boardBefore(d) }));
  const app = readable().query<{ id: string; name: string; definition: string; version: number; updated_at: number }, []>("SELECT id, name, definition, version, updated_at FROM dashboards ORDER BY name").all().map((d): DashboardRecord => ({ id: d.id, title: d.name, source: "app", file: "", version: d.version, saved: d.updated_at, ...readDefinition(d.definition) }));
  return [...code, ...app];
}

export const dashboards = () => allDashboards();

export function dashboard(id: string) {
  const found = allDashboards().find((d) => d.id === id);
  if (!found) throw new HttpError(404, "This dashboard does not exist.");
  return found;
}

const sqlIn = (block: Block): string[] => (block.b === "row" ? block.children.flatMap(sqlIn) : block.b === "funnel" ? block.steps.map((step) => step.sql) : "sql" in block ? [block.sql] : []);
const isWrittenDown = (sql: string) => allDashboards().some((d) => Object.values(d.tiles).some((tile) => isSql(tile) && tile.sql === sql)) || registry.pages.some((page) => page.layout.flatMap(sqlIn).includes(sql));

/** Reading a dashboard runs the SQL someone wrote in it. Any other SQL is typed by this person, who needs the right to. */
function mayRun(by: Doer, sql: string, environment?: string) {
  if (!isWrittenDown(sql)) admit(by, "sql:run", environment);
}
export function runWidget(input: ScopeInput & { sql: string }, by: Doer) {
  mayRun(by, input.sql, input.env);
  return isWrittenDown(input.sql) ? runConsole(input) : typingSql(by, () => runConsole(input));
}

/** Changes what is given. The page writes a board; agents write `widgets`, which replace the charts in SQL and leave those someone asked on screen. */
export type Saving = { id?: string; title: string; board?: Board; /** As boards were kept before they were sheets. */ rows?: Row[]; widgets?: Widget[]; period?: PeriodJson; phone?: string[] | null; /** Those whose work is in it. */ agents?: string[]; /** The id is that of a draft. */ isNew?: boolean };
export function saveDashboard({ rows, ...input }: Saving, actor: Actor) {
  const title = input.title.trim();
  if (!title) throw new HttpError(400, "A dashboard needs a name.");
  const written = input.board ?? (rows ? boardOf(rows) : input.widgets && boardBefore(input));
  // What the dashboard already had was allowed by whoever wrote it.
  if (written) admitSql(actor, Object.values(written.tiles), input.id ? allDashboards().find(({ id }) => id === input.id) : undefined);
  const id = input.id ?? crypto.randomUUID();
  if (registry.dashboards.some((d) => d.id === id)) throw new HttpError(409, "This dashboard lives in code. Edit its file.");
  const before = input.id && !input.isNew ? toChange<{ project_id: string; name: string; definition: string; version: number }>(actor, "dashboards:write", "dashboards", input.id) : null;
  if (!before && db.query("SELECT 1 FROM dashboards WHERE id = ?").get(id)) throw new HttpError(409, "Another dashboard has this id.");
  const project = before?.project_id ?? toCreate(actor, "dashboards:write", "dashboards");
  const was: Definition = before ? readDefinition(before.definition) : { ...NOTHING, by: actor.name };
  const { sheet, tiles } = !written ? was : input.widgets ? under(without(was, isSql), written) : written;
  const phone = input.phone === undefined ? was.phone : (input.phone ?? undefined);
  const definition = JSON.stringify({ ...was, sheet, tiles, phone, period: input.period ?? was.period } satisfies Definition);
  const version = before ? before.version + 1 : 1;
  // What changed nothing is no version.
  if (before?.name === title && Bun.deepEquals(was, JSON.parse(definition))) return { id, version: before.version };
  db.transaction(() => {
    const now = Date.now();
    db.query(
      `INSERT INTO dashboards (id, project_id, name, definition, updated_at, version) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, definition = excluded.definition, updated_at = excluded.updated_at, version = excluded.version`,
    ).run(id, project, title, definition, now, version);
    db.query("INSERT INTO dashboard_version (dashboard_id, project_id, version, at, by, agents, name, definition) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, project, version, now, actor.name, JSON.stringify(input.agents ?? []), title, definition);
    db.query("DELETE FROM dashboard_version WHERE dashboard_id = ? AND version <= ?").run(id, version - VERSIONS);
  })();
  audit(actor, before ? "Changed a dashboard" : "Created a dashboard", { target: { type: "dashboard", id, name: title }, permission: "dashboards:write", at: { project }, ...(before && { changes: changed(before, { name: title, definition }) }) });
  return { id, version };
}
const VERSIONS = 200;

/** A chart in SQL takes the right to write it, and SQL inside a question is SQL too. */
export function admitSql(actor: Actor, tiles: readonly Tile[], had: Board | undefined) {
  const known = new Set(Object.values(had?.tiles ?? {}).map((tile) => JSON.stringify("ask" in tile && tile.ask)));
  for (const tile of tiles) {
    if (isSql(tile)) mayRun(actor, tile.sql);
    else if (JSON.stringify(tile.ask).includes('"$sql"') && !known.has(JSON.stringify(tile.ask))) admit(actor, "sql:run", undefined);
  }
}

/** One more question at the end of a dashboard made in the app, or the first one of a new dashboard. */
export function addToDashboard({ dashboard: id, name, ...added }: { dashboard?: string; /** Of a new one. */ name?: string } & ({ panel: KeptPanel } | { widget: Widget }), actor: Actor) {
  const { title, sheet, tiles } = id ? dashboard(id) : { title: name ?? "", ...NOTHING };
  const own = crypto.randomUUID().slice(0, 8);
  const tile = "panel" in added ? tileOfPanel(added.panel, own) : tileOfWidget(added.widget, own);
  return saveDashboard({ id, title, board: under({ sheet, tiles }, boardOf([{ tiles: [tile] }])) }, actor);
}

export function deleteDashboard(id: string, actor: Actor) {
  const { name, project_id: project } = toChange<{ project_id: string; name: string }>(actor, "dashboards:write", "dashboards", id);
  db.query("DELETE FROM dashboards WHERE id = ?").run(id);
  db.query("DELETE FROM dashboard_draft WHERE dashboard_id = ?").run(id);
  audit(actor, "Deleted a dashboard", { target: { type: "dashboard", id, name }, permission: "dashboards:write", at: { project } });
  return { ok: true };
}

export const pageList = () => registry.pages.map((p) => ({ id: p.id, title: p.title, group: p.nav?.group ?? "Flows", order: p.nav?.order ?? 50, file: p.file }));

export async function customPage(input: ScopeInput & { id: string }) {
  const page = registry.pages.find((p) => p.id === input.id);
  if (!page) throw new HttpError(404, "This page is not defined.");
  const { id: _, ...scope } = input;
  const single = async (sql: string) => (await runConsole({ ...scope, sql })).rows[0] ?? {};
  const stateBlock = page.layout.find((b): b is Extract<Block, { b: "state" }> => b.b === "state");
  const state = stateBlock ? stateBlock.text(await single(stateBlock.sql)) : null;
  const funnels = await Promise.all(
    page.layout
      .filter((b): b is Extract<Block, { b: "funnel" }> => b.b === "funnel")
      .map(async (block) => ({
        title: block.title,
        source: block.source ?? "",
        steps: await Promise.all(block.steps.map(async (step) => ({ label: step.label, note: step.note ?? "", bad: step.bad ?? false, value: Number(Object.values(await single(step.sql))[0] ?? 0) }))),
      })),
  );
  const plain = (block: Block): Exclude<Block, { b: "state" }> | null => (block.b === "state" ? null : block.b === "row" ? { b: "row", children: block.children.map(plain).filter((c): c is Exclude<Block, { b: "state" }> => c !== null) } : block);
  return { id: page.id, title: page.title, file: page.file, process: page.process ?? null, state: JSON.stringify(state), funnels, layout: JSON.stringify(page.layout.filter((b) => b.b !== "state" && b.b !== "funnel").map(plain)) };
}

export async function eventsBlock(input: ScopeInput & { match: Record<string, string | number | { gt: number }>; limit?: number }) {
  const scope = scopeOf(input);
  const params: Record<string, string | number | string[] | undefined> = { ...scopeParams(scope) };
  const parts = [where(scope)];
  Object.entries(input.match).forEach(([key, value], index) => {
    params[`k${index}`] = key;
    if (typeof value === "object") {
      params[`v${index}`] = value.gt;
      parts.push(`toFloat64OrZero(LogAttributes[{k${index}:String}]) > {v${index}:Float64}`);
    } else {
      params[`v${index}`] = String(value);
      parts.push(`LogAttributes[{k${index}:String}] = {v${index}:String}`);
    }
  });
  return query<{ id: string; traceId: string; taskId: string; t: number; level: string; kind: string; method: string; route: string; taskKind: string; status: number; duration: number; body: string; why: string }>(`SELECT EventId AS id, TraceId AS traceId, TaskId AS taskId, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, SeverityText AS level, Kind AS kind, Method AS method, Route AS route, TaskKind AS taskKind, Status AS status, DurationMs AS duration, Body AS body, LogAttributes['why'] AS why FROM logs WHERE ${parts.join(" AND ")} ORDER BY Timestamp DESC LIMIT ${Math.min(input.limit ?? 20, 200)}`, { params });
}

