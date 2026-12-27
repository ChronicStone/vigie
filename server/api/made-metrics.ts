import type { AskJson } from "../../sdk/json/index.ts";
import type { AlertRule } from "../../sdk/v1.ts";
import { halvesOf, narrowed, otherOf, twoOf, withOther } from "../lib/two.ts";
import { closest } from "../contract/suggest.ts";
import { check } from "../contract/check.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { definitionsOf } from "../definitions/store.ts";
import { audit } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { type Actor, HttpError } from "./http.ts";
import { projectHere, toChange, toCreate } from "./place.ts";

/**
 * A metric made on screen: a question with a name. What shows it keeps the name, so changing it here changes it
 * everywhere, and it is asked as the question it stands for.
 */
export type MadeMetric = { id: string; label: string; description: string | null; ask: Pick<AskJson, "from" | "where" | "measure" | "dividedBy" | "percent" | "minus">; by: string; at: number };
type Row = { project_id: string; id: string; label: string; description: string | null; ask: string; by: string; at: number };
const MADE = "made:";
export const isMade = (from: string) => from.startsWith(MADE);
const project = () => projectHere() ?? DEFAULT_PROJECT;

const all = db.query<Row, [string]>("SELECT * FROM made_metric WHERE project_id = ? ORDER BY label");
const one = db.query<Row, [string, string]>("SELECT * FROM made_metric WHERE project_id = ? AND id = ?");
const read = ({ id, label, description, ask, by, at }: Row): MadeMetric => ({ id: MADE + id, label, description, ask: JSON.parse(ask) as MadeMetric["ask"], by, at });
export const madeMetrics = (): MadeMetric[] => all.all(project()).map(read);
export const madeMetric = (id: string) => { const row = isMade(id) ? one.get(project(), id.slice(MADE.length)) : null; return row ? read(row) : null; };

/** The question behind the name. One that is gone stays as it is: nothing answers to it, and whatever shows it says so. */
export const expanded = <A extends MadeMetric["ask"]>(ask: A, metric: (id: string) => Pick<MadeMetric, "ask"> | null | undefined = madeMetric): A => standsFor(withOther(ask, (other) => standsFor(other, metric)), metric);
function standsFor<A extends MadeMetric["ask"]>(ask: A, metric: (id: string) => Pick<MadeMetric, "ask"> | null | undefined): A {
  const made = metric(ask.from);
  // One from two others is not half of a third: its name stays, and whoever reads is told that nothing is called so.
  if (!made || (otherOf(made.ask) && otherOf(ask))) return ask;
  return inPlace(ask, made.ask);
}
/** What a question adds to a metric, a filter or a split, is said of the two it is made from. */
const inPlace = <A extends MadeMetric["ask"]>({ where = [], from: _, measure: __, ...ask }: A, made: MadeMetric["ask"]): A => narrowed({ ...ask, ...made } as unknown as A, where);

/** An alert keeps the question itself, and not the name: whoever changes the metric later does not change who is woken. */
export const inFull = (rule: AlertRule): AlertRule => ("ask" in rule.when ? { ...rule, when: { ...rule.when, ask: expanded(rule.when.ask) } } : rule);

const slug = (label: string) => label.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "metric";

export type Making = { /** Of one that is changed. */ id?: string; label: string; description?: string; ask?: unknown };
export function saveMetric({ id, label: typed, description: said, ask }: Making, by: Actor): MadeMetric {
  const label = typed.trim();
  if (!label) throw new HttpError(400, "Give it a name.");
  const was = id ? toChange<Row>(by, "dashboards:write", "made_metric", id.slice(MADE.length)) : null;
  const where = was?.project_id ?? toCreate(by, "dashboards:write", "made_metric");
  if (all.all(where).some((other) => other.id !== was?.id && other.label.toLowerCase() === label.toLowerCase())) throw new HttpError(409, "Another metric has this name.");
  const given = ask as AskJson | undefined;
  if (given && otherOf(given) && halvesOf(given).some(({ from }) => { const made = madeMetric(from); return made && otherOf(made.ask); })) throw new HttpError(400, "A metric is made from two others. One of these is made from two already.");
  const asked = given === undefined ? null : check.query(expanded(given));
  if (asked && !asked.ok) throw new HttpError(400, asked.problems[0]!.says);
  if (asked && !("measure" in asked.value)) throw new HttpError(400, "A metric measures something.");
  if (!asked && !was) throw new HttpError(400, "Say what it measures.");
  const question = asked ? (({ from, where: only, measure, ...more }) => ({ from, ...(only?.length && { where: only }), measure, ...twoOf(more) }))(asked.value as AskJson) : (JSON.parse(was!.ask) as MadeMetric["ask"]);
  if (JSON.stringify(question).includes('"$sql"')) throw new HttpError(400, "A metric made on screen holds no SQL.");
  const free = () => { const base = slug(label); const taken = new Set(all.all(where).map((other) => other.id)); for (let n = 1; ; n++) { const name = n === 1 ? base : `${base}-${n}`; if (!taken.has(name)) return name; } };
  const kept = was?.id ?? free();
  const description = said === undefined ? (was?.description ?? null) : said.trim() || null;
  db.query("INSERT INTO made_metric (project_id, id, label, description, ask, by, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, id) DO UPDATE SET label = excluded.label, description = excluded.description, ask = excluded.ask").run(where, kept, label, description, JSON.stringify(question), was?.by ?? by.name, was?.at ?? Date.now());
  audit(by, was ? "Changed a metric" : "Made a metric", { target: { type: "metric", id: MADE + kept, name: label }, permission: "dashboards:write", at: { project: where } });
  return read(one.get(where, kept)!);
}

// ── In code, later ───────────────────────────────────────────────────────────────────────────────────────────────────

const plain = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^A-Za-z0-9]+/g, " ").trim().toLowerCase();
export type Twin = { /** What a question names. */ from: string; /** Where it is written: "vigie.ts:24". */ at: string | null };
/** What the code defines under the same name. Nothing changes by itself: somebody looks at both, and says which. */
export function twinOf({ id, label }: MadeMetric): Twin | null {
  const { manifest, places } = definitionsOf(project());
  const names = new Set([plain(label), plain(id.slice(MADE.length))]);
  const found = Object.entries(manifest.signals).find(([name, { title }]) => !/^(metric|probe):/.test(name) && (names.has(plain(name)) || (title !== undefined && names.has(plain(title)))));
  return found ? { from: found[0], at: places[`signals/${found[0]}`] ?? null } : null;
}
/** The way the made one is measured, on what the code names. A field it does not have cannot be measured: they are counted then. */
export function inCode(made: MadeMetric, twin: Twin): Pick<AskJson, "from" | "measure"> {
  const [field] = typeof made.ask.measure === "object" ? Object.values(made.ask.measure) : [];
  const has = Object.keys(definitionsOf(project()).manifest.signals[twin.from]?.fields ?? {});
  const near = typeof field === "string" ? (has.includes(field) ? field : closest(field, has)) : undefined;
  return { from: twin.from, measure: typeof made.ask.measure === "object" && near ? ({ [Object.keys(made.ask.measure)[0]!]: near } as AskJson["measure"]) : "count" };
}

/** Everything that shows a metric, asked another way from now on. */
function replaced(id: string, where: string, next: (ask: AskJson) => AskJson): number {
  let times = 0;
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;
    const inside = Object.fromEntries(Object.entries(value).map(([key, held]) => [key, walk(held)]));
    if (inside.from !== id || !("measure" in inside)) return inside;
    times++;
    return next(inside as AskJson);
  };
  const say = `%${JSON.stringify(id).slice(1, -1)}%`;
  for (const [table, column] of [["dashboards", "definition"], ["dashboard_version", "definition"], ["dashboard_draft", "steps"]] as const)
    for (const row of db.query<{ row: string; text: string }, [string, string]>(`SELECT json_array(${table === "dashboards" ? "id" : table === "dashboard_version" ? "dashboard_id, version" : "dashboard_id, owner"}) AS row, ${column} AS text FROM ${table} WHERE project_id = ? AND ${column} LIKE ?`).all(where, say)) {
      const before = times;
      const text = JSON.stringify(walk(JSON.parse(row.text)));
      // How often it is shown is said of the dashboards as they are now.
      if (table !== "dashboards") times = before;
      const keys = JSON.parse(row.row) as (string | number)[];
      db.query(`UPDATE ${table} SET ${column} = ? WHERE ${table === "dashboards" ? "id = ?" : table === "dashboard_version" ? "dashboard_id = ? AND version = ?" : "dashboard_id = ? AND owner = ?"}`).run(text, ...keys);
    }
  return times;
}
/** How many charts show it now. */
export const shownIn = (id: string) => db.query<{ definition: string }, [string, string]>("SELECT definition FROM dashboards WHERE project_id = ? AND definition LIKE ?").all(project(), `%${id}%`).reduce((sum, { definition }) => sum + (definition.split(JSON.stringify(id)).length - 1), 0);

/** The charts that show it keep the same line: they ask the question itself, or the one that the code names. */
export const dropMetric = ({ id, use }: { id: string; use?: "code" }, by: Actor) => db.transaction(() => {
  const row = toChange<Row>(by, "dashboards:write", "made_metric", id.slice(MADE.length));
  const made = read(row);
  const twin = use && twinOf(made);
  if (use && !twin) throw new HttpError(409, "The code names no such metric any more.");
  const charts = replaced(made.id, row.project_id, (ask) => (twin ? { ...ask, ...inCode(made, twin) } : inPlace(ask, made.ask)));
  db.query("DELETE FROM made_metric WHERE project_id = ? AND id = ?").run(row.project_id, row.id);
  audit(by, use ? "Took the metric of the code" : "Deleted a metric", { target: { type: "metric", id: made.id, name: row.label }, permission: "dashboards:write", at: { project: row.project_id } });
  return { charts };
})();
