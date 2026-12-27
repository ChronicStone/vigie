import type { AppJson, AskJson, ManifestJson, SelectionJson } from "../../sdk/json/index.ts";
import type { AlertRule, RuleDefinition } from "../../sdk/v1.ts";
import { peopleNow } from "../access/personal.ts";
import { nowReading } from "../access/reading.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { registry } from "../extensions/index.ts";
import { answer } from "../query/index.ts";
import { withItsMetric } from "../query/metric-names.ts";
import { isKnown, recordedFrom } from "../query/vocabulary.ts";
import { db } from "../state/db.ts";
import { halvesOf } from "../lib/two.ts";
import { inUnit } from "../lib/in-unit.ts";
import { vocabularyOf } from "./flow-lines.ts";
import { definitionsOf, type Kept, NO_APP, oldOf } from "./store.ts";
import type { Shown } from "./shown.ts";
import { type Old, understood } from "./understood.ts";
import { askOf } from "./watching.ts";

/**
 * Charts and alerts name things, and an upgrade gives those things other names. A name of before goes on meaning what it
 * meant, so the same chart shows the same figures, its past included. Here is what took its place, for those who ask.
 */
const DAY = 86_400_000;
const HOUR = 3_600_000;

// ── What an objective or a rule of V1 has become ─────────────────────────────────────────────────────────────────────

type Alerts = AppJson["alerts"];
const alertIn = (alerts: Alerts, id: string) => (Object.hasOwn(alerts, id) ? alerts[id] : undefined);
const alertsHere = () => { const what = nowReading(); return definitionsOf(typeof what === "string" ? DEFAULT_PROJECT : what.project.id).app.alerts; };

/** A share to keep: the question, and how much of it. */
export function shareKept(id: string, alerts: Alerts = alertsHere()): { ask: AskJson; keep: number } | undefined {
  const alert = alertIn(alerts, id);
  return alert && "keep" in alert.when ? { ask: askOf(alert), keep: alert.when.keep } : undefined;
}
/** A limit inside each request, or inside each run: the rule it was, so that it is counted as it was. */
export function limitInside(id: string, alerts: Alerts = alertsHere()): RuleDefinition | undefined {
  const alert = alertIn(alerts, id);
  if (!alert || !alert.per || alert.measure !== "count" || !("above" in alert.when) || typeof alert.when.above !== "number") return undefined;
  const { route, job, kind, host, text } = Object.assign({}, alert.on.only, ...[alert.where ?? []].flat()) as Record<string, unknown>;
  const of = job ?? kind;
  const entry = alert.per === "job" ? (typeof of === "string" ? { taskKind: of } : undefined) : typeof route === "string" ? { route } : {};
  const statement = (text as { contains?: string } | undefined)?.contains;
  return entry && { id, name: alert.label ?? id, entry, ...(statement ? { statement } : typeof host === "string" && { host }), atMost: alert.when.above };
}

/** How many times too fast the budget went in the last hour, as V1 counted it. */
export async function burnOf({ ask, keep }: { ask: AskJson; keep: number }, env: string, now = Date.now()): Promise<number> {
  const what = nowReading();
  const answered = await answer(ask, { vocabulary: vocabularyOf(typeof what === "string" ? DEFAULT_PROJECT : what.project.id), environment: env, time: { from: now - HOUR, to: now, now }, reads: what, sees: { people: "shown", sql: true }, kept: true });
  if (answered.state === "failed") throw new Error(answered.problem.says);
  const good = answered.state === "measured" && answered.data.shape === "one" ? answered.data.value : null;
  return good === null || keep >= 100 ? 0 : (100 - good) / (100 - keep);
}

// ── A name that nothing answers to any more ──────────────────────────────────────────────────────────────────────────

const heard = new Map<string, { asked: number; at: Promise<number | null> }>();
/**
 * When something of a name of before was last heard, if that was before the new definitions, and long enough ago to be sure:
 * the app says it another way now. Null for all the others, so whoever asks goes on as usual.
 */
export async function lastHeard({ from }: Pick<SelectionJson, "from">, env: string, now = Date.now(), quiet = HOUR): Promise<number | null> {
  const what = nowReading();
  const project = typeof what === "string" ? DEFAULT_PROJECT : what.project.id;
  const vocabulary = vocabularyOf(project);
  const { old } = vocabulary;
  if (!old || !isOld(old, from) || now - old.until < quiet) return null;
  const key = `${project} ${env} ${from} ${old.until}`;
  const known = heard.get(key);
  if (!known || Date.now() - known.asked > 600_000) {
    const at = answer({ from, rows: [], limit: 1 }, { vocabulary: withItsMetric(vocabulary, { from }), environment: env, time: { from: now - 90 * DAY, to: now, now }, reads: what, sees: peopleNow(env) }).then((told) => {
      const last = told.state === "measured" && told.data.shape === "rows" ? told.data.rows[0]?.at : undefined;
      return last === undefined || last === null ? null : typeof last === "number" ? last : Date.parse(String(last));
    });
    heard.set(key, { asked: Date.now(), at });
    at.catch(() => heard.delete(key));
  }
  const at = await heard.get(key)!.at.catch(() => null);
  return at !== null && at < old.until ? at : null;
}
const isOld = ({ signals, flows }: Old, name: string) => Object.hasOwn(signals, name) || Object.hasOwn(flows, name);
/** A figure in a message: "€391", "1.2 s", "12%". */
export function figureOf(value: number, { kind, unit, currency }: Pick<Shown, "kind" | "unit" | "currency">): string {
  const said = (each: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: Math.abs(each) >= 100 ? 0 : 2 }).format(each);
  if (kind === "money" && currency) return new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol", maximumFractionDigits: Math.abs(value) >= 10_000 ? 0 : 2 }).format(value);
  if (kind === "duration") return value >= 1000 ? `${said(value / 1000)} s` : `${said(value)} ms`;
  return inUnit(said(value), unit);
}
const DAY_OF = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** "No longer sent. Last 12 Dec 14:05 UTC: 391". */
export const noLonger = (at: number, figure?: string) => `No longer sent. Last ${DAY_OF.format(at)} ${new Date(at).toISOString().slice(11, 16)} UTC${figure ? `: ${figure}` : ""}`;

// ── Said once, by whoever applies ────────────────────────────────────────────────────────────────────────────────────

/** `now`: "job:paynest.payment.ingest", or null: it goes on as V1 said it, and nothing new says the same. */
export type Carried = { name: string; now: string | null; charts: string[]; alerts: string[] };
export type LeftBehind = Omit<Carried, "now"> & { /** What its alert said last. */ last?: string };

type Use = { charts: Set<string>; alerts: Set<string>; last?: string };
/** Every name that a chart or an alert of this project asks for, but those of the code: they come with what is applied. */
function named(project: string) {
  const uses = new Map<string, Use>();
  const use = (name: string) => uses.get(name) ?? uses.set(name, { charts: new Set(), alerts: new Set() }).get(name)!;
  for (const { name, definition } of db.query<{ name: string; definition: string }, [string]>("SELECT name, definition FROM dashboards WHERE project_id = ? ORDER BY name").all(project)) {
    const walk = (value: unknown): void => {
      if (typeof value !== "object" || value === null) return;
      if ("from" in value && typeof value.from === "string" && "measure" in value) use(value.from).charts.add(name);
      Object.values(value).forEach(walk);
    };
    walk(JSON.parse(definition));
  }
  for (const { name, rule: text, value } of db.query<{ name: string; rule: string; value: number | null }, [string]>("SELECT name, rule, value FROM alerts WHERE project_id = ? AND managed_in = 'app' ORDER BY name").all(project)) {
    const rule = JSON.parse(text) as AlertRule;
    const { when } = rule;
    const on = when.source === "question" || when.source === "budget" ? halvesOf(when.ask).map(({ from }) => from) : when.source === "late" ? [when.runs.from] : when.source === "slo-burn" ? [`objective ${when.slo}`] : when.source === "rule-violation" ? [`rule ${when.rule}`] : [];
    for (const one of new Set(on)) use(one).alerts.add(name);
    // The figure of A / B is neither that of A nor that of B.
    if (value !== null && on.length === 1) use(on[0]!).last = inUnit(Math.round(value * 10) / 10, rule.unit);
  }
  return uses;
}

/** What these definitions take the place of, and what they leave without any. Only what moves now: the next apply has nothing to say of it. */
export function carriedBy(project: string, app: AppJson, now: Pick<Kept, "app">): { carried: Carried[]; left: LeftBehind[] } {
  const isFirst = now.app === NO_APP;
  const before = isFirst ? oldOf(project) : undefined;
  const next = understood(app);
  const vocabulary = { ...next, ...(before && { old: before }) };
  const [carried, left] = [[] as Carried[], [] as LeftBehind[]];
  for (const [name, { charts, alerts, last }] of named(project)) {
    const used = { name, charts: [...charts], alerts: [...alerts] };
    const [, kind, id] = /^(objective|rule) (.+)$/.exec(name) ?? [];
    if (kind) {
      const stays = kind === "objective" ? (registry.catalog.slos ?? []).some((one) => one.id === id) : (registry.catalog.rules ?? []).some((one) => one.id === id) || db.query("SELECT 1 FROM production_rules WHERE id = ?").get(id!) !== null;
      const holds = (alerts: Alerts) => Boolean(kind === "objective" ? shareKept(id!, alerts) : limitInside(id!, alerts));
      const held = holds(now.app.alerts);
      if (holds(app.alerts) && !held) carried.push({ ...used, now: `alert ${id}` });
      else if (!stays && held && !holds(app.alerts)) left.push({ ...used, ...(last && { last }) });
    } else if (name.startsWith("made:") || name.startsWith("metric:") || isKnown(next, name)) continue;
    else if (before && isOld(before, name)) carried.push({ ...used, now: heir(before, name, vocabulary) });
    else if (isFirst && before) left.push({ ...used, ...(last && { last }) });
  }
  return { carried, left };
}
/** The definition that says the same thing: of the same job, the same route or the same event. */
function heir(old: Old, name: string, vocabulary: Pick<ManifestJson, "signals" | "flows"> & { journeys: object; jobs: object; routes: object }): string | null {
  if (Object.hasOwn(old.flows, name)) return Object.hasOwn(vocabulary.journeys, `flow:${name}`) ? `flow:${name}` : null;
  const key = recordedFrom(old, name);
  if (!key) return null;
  const [is, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  // V1 often named a route without its verb.
  const [route, ...others] = is === "route" ? Object.keys(vocabulary.routes).filter((one) => one === id || one.endsWith(` ${id}`)) : [];
  if (route && !others.length) return `route:${route}`;
  return Object.hasOwn(vocabulary.signals, key) || (is === "job" && Object.hasOwn(vocabulary.jobs, id)) ? key : null;
}
