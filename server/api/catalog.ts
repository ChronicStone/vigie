import { type AppJson, type Thing, type ThingKind, type ToldJson } from "../../sdk/json/index.ts";
import { metricWords } from "../answers/metric-words.ts";
import { allow } from "../access/door.ts";
import { nowReading } from "../access/reading.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { definitionsOf, type Kept } from "../definitions/store.ts";
import { call, toldIn } from "../definitions/told.ts";
import { fieldShown, RECORDED, shown } from "../definitions/words.ts";
import { query } from "../lib/clickhouse.ts";
import { CLICK_NAME } from "../query/store.ts";
import { audit } from "../state/audit.ts";
import { type Actor, HttpError, route } from "./http.ts";
import { projectHere } from "./place.ts";

/** All that a question can be asked on: what Vigie collects, what the app defines, and each route, job, page and call that was heard. */
export type Catalog = {
  things: Thing[];
  /** How many match, beyond those given. */
  total: number;
  more: boolean;
  /** The headings, with how many match under each. */
  groups: { id: string; label: string; count: number }[];
};
export type Wanted = { q?: string; is?: readonly string[]; group?: string; keys?: readonly string[]; limit?: number };

const USUAL = 200;
const MOST = 1_000;

// ── What was heard ───────────────────────────────────────────────────────────────────────────────────────────────────

/** `n`: how often, to have the busiest first. `also`: the name the app gave it. */
type Heard = { is: Exclude<ThingKind, "all" | "flow">; id: string; n: number; unit?: string };
const MANY = 20_000;
const FRESH = 60_000;

/** What is summed up by the minute is read over a week: a job of every Sunday is a job. The rest over a day. */
const HEARD = `SELECT * FROM (
  SELECT 'route' AS is, concat(Method, ' ', Route) AS id, sum(Requests) AS n, '' AS unit FROM req_1m WHERE Environment = {env:String} AND Minute >= now() - INTERVAL 7 DAY AND Route != '' GROUP BY id
  UNION ALL SELECT 'job', toString(TaskKind), sum(Attempts), '' FROM task_1m WHERE Environment = {env:String} AND Minute >= now() - INTERVAL 7 DAY AND TaskKind != '' GROUP BY TaskKind
  UNION ALL SELECT 'call', toString(Callee), sum(Calls), '' FROM edges_5m WHERE Environment = {env:String} AND Bucket >= now() - INTERVAL 7 DAY AND CalleeKind = 'external' GROUP BY Callee
  UNION ALL SELECT 'page', toString(Route), count(), '' FROM logs WHERE Environment = {env:String} AND Timestamp >= now() - INTERVAL 1 DAY AND Kind = 'operation' AND Operation = 'page.viewed' AND Route != '' GROUP BY Route
  UNION ALL SELECT 'event', toString(Operation), count(), '' FROM logs WHERE Environment = {env:String} AND Timestamp >= now() - INTERVAL 1 DAY AND Kind = 'operation' AND NOT startsWith(Operation, 'page.') GROUP BY Operation
  UNION ALL SELECT 'gauge', toString(MetricName), count(), any(toString(MetricUnit)) FROM metrics_gauge WHERE Environment = {env:String} AND TimeUnix >= now() - INTERVAL 1 DAY GROUP BY MetricName
  UNION ALL SELECT if(max(AggregationTemporality = 2 AND NOT IsMonotonic), 'gauge', 'counter'), toString(MetricName), count(), any(toString(MetricUnit)) FROM metrics_sum WHERE Environment = {env:String} AND TimeUnix >= now() - INTERVAL 1 DAY GROUP BY MetricName
  UNION ALL SELECT 'histogram', toString(MetricName), count(), any(toString(MetricUnit)) FROM metrics_histogram WHERE Environment = {env:String} AND TimeUnix >= now() - INTERVAL 1 DAY GROUP BY MetricName
  UNION ALL SELECT 'click', ${CLICK_NAME} AS id, count(), '' FROM logs ARRAY JOIN JSONExtractArrayRaw(LogAttributes['page.clicks']) AS Click WHERE Environment = {env:String} AND Timestamp >= now() - INTERVAL 1 DAY AND Kind = 'operation' AND Operation = 'page.viewed' AND id != '' GROUP BY id ORDER BY count() DESC LIMIT 1000
) ORDER BY n DESC LIMIT ${MANY}`;
/** The names an app gave to its routes. The minutes only know their address. */
const NAMES = `SELECT LogAttributes['route.name'] AS name, groupUniqArray(20)(concat(Method, ' ', Route)) AS at FROM logs WHERE Environment = {env:String} AND Timestamp >= now() - INTERVAL 1 DAY AND Kind = 'request' AND LogAttributes['route.name'] IN {names:Array(String)} GROUP BY name`;

type Known = { at: number; heard: readonly Heard[]; named: ReadonlySet<string>; reading?: Promise<void> };
const known = new Map<string, Known>();
/** What was heard is read again behind the answer: whoever opens a menu does not wait for the store. Only the first time. */
async function heardIn(project: string, env: string, names: readonly string[]): Promise<Known> {
  const key = `${project} ${env}`;
  const now = known.get(key) ?? { at: 0, heard: [], named: new Set() };
  known.set(key, now);
  if (Date.now() - now.at < FRESH) return now;
  now.reading ??= (async () => {
    try {
      const [heard, named] = await Promise.all([query<Heard>(HEARD, { params: { env }, timeout: 20 }), names.length ? query<{ at: string[] }>(NAMES, { params: { env, names: [...names] }, timeout: 10 }) : []]);
      known.set(key, { at: Date.now(), heard, named: new Set(named.flatMap(({ at }) => at)) });
    } finally {
      now.reading = undefined;
    }
  })();
  if (!now.at) await now.reading;
  // The next one says what is wrong with the store. This one has what was known.
  else now.reading.catch(() => {});
  return known.get(key)!;
}

// ── The list ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `text`: all it can be found by, in small letters. `first`: what is looked at before the rest. */
type Entry = { thing: Thing; first: string; text: string };
const KINDS = { ms: "ms", s: "ms", us: "ms", ns: "ms", "%": "percent", "1": "percent", By: "bytes" } as const;

/** What an app defined, in the order it did. */
function defined({ app, places }: Pick<Kept, "app" | "places">, told: ReturnType<typeof toldIn>): Thing[] {
  const around = Object.entries({ ...app.around, ...told.around }).map(([name, meaning]) => fieldShown(name, meaning, told.met.around?.[name]));
  const say = (section: keyof AppJson, is: ThingKind, id: string) => ({ yours: true, screen: told.words[`${is}:${id}`], met: told.met[`${is}:${id}`], comment: app.comments[`${section}/${id}`], at: places[`${section}/${id}`] });
  const events = new Map<string, ToldJson>([...Object.values(app.events), ...told.events].map((one) => [`${one.is}:${one.id}`, one]));
  return [
    ...[...events.values()].map(({ is, id, client: _, ...one }) => { const { title: _title, columns: _columns, actions: _actions, show: _show, notify: _notify, ...words } = one as typeof one & AppJson["events"][string]; return shown(is, id, { ...words, ...say("events", is, id) }); }),
    ...Object.entries(app.flows).map(([id, { steps, follow, ...words }]) => shown("flow", id, { ...words, steps, many: typeof follow === "string" ? follow : undefined, ...say("flows", "flow", id) })),
    ...Object.entries(app.jobs).map(([id, words]) => shown("job", id, { ...words, ...say("jobs", "job", id), around })),
    ...Object.entries(app.routes).map(([id, words]) => shown("route", id, { ...words, ...say("routes", "route", id), around })),
  ];
}

function collected(heard: Known, mine: readonly Thing[], { app }: Pick<Kept, "app">, told: ReturnType<typeof toldIn>): Thing[] {
  const around = Object.entries({ ...app.around, ...told.around }).map(([name, meaning]) => fieldShown(name, meaning, told.met.around?.[name]));
  const taken = new Set(mine.map(({ key }) => key));
  // The metrics of a counter are "orders.paid.total", one for each of its amounts.
  for (const { is, id, fields } of mine) if (is === "gauge" || is === "counter" || is === "histogram") for (const { id: field } of fields) taken.add(`${is}:${id}.${field}`);
  for (const one of heard.named) taken.add(`route:${one}`);
  const spans = new Set(mine.filter(({ is }) => is === "span").map(({ id }) => id));
  const names = app.project?.names ?? {};
  const words = metricWords(heard.heard.flatMap(({ is, id }) => (is === "gauge" || is === "counter" || is === "histogram" ? [{ name: id }] : [])));
  return heard.heard.flatMap(({ is, id, unit }) => {
    const key = `${is}:${id}`;
    if (taken.has(key) || (is === "event" && spans.has(id))) return [];
    const kind = KINDS[unit as keyof typeof KINDS];
    const one = shown(is, id, { screen: told.words[key], ...(is === "call" && Object.hasOwn(names, id) && { label: names[id] }), ...((is === "job" || is === "route" || is === "page" || is === "click") && { around }) });
    if (is !== "gauge" && is !== "counter" && is !== "histogram") return [one];
    const [value, ...rest] = one.fields;
    return [{ ...one, label: one.said.label === "name" ? (words(id) ?? id) : one.label, fields: [{ ...value!, kind: kind ?? value!.kind, use: kind === "ms" || kind === "percent" ? "spread" as const : value!.use, unit: kind || !unit || unit.startsWith("{") ? null : unit }, ...rest] }];
  });
}

const lower = (...texts: (string | null | undefined)[]) => texts.filter(Boolean).join("\n").toLowerCase();
const wordsOf = ({ fields }: Thing) => fields.flatMap(({ id, label, values }) => [id, label, ...(values ?? []).flatMap((one) => [one.id, one.label])]);
const lists = new Map<string, { of: readonly unknown[]; all: Entry[]; byKey: ReadonlyMap<string, Thing> }>();
async function listOf(project: string, env: string) {
  const kept = definitionsOf(project);
  const told = toldIn(project);
  const heard = await heardIn(project, env, Object.keys(kept.app.routes).filter((name) => !name.includes("/")));
  const key = `${project} ${env}`;
  const now = lists.get(key);
  if (now && [kept, told, heard.heard].every((one, i) => one === now.of[i])) return now;
  const mine = defined(kept, told);
  const around = Object.entries({ ...kept.app.around, ...told.around }).map(([name, meaning]) => fieldShown(name, meaning, told.met.around?.[name]));
  const recorded = RECORDED.map((one) => (["all:requests", "all:jobs", "all:pages", "all:clicks"].includes(one.key) ? { ...one, fields: [...one.fields, ...around.filter(({ id }) => !one.fields.some((has) => has.id === id))] } : one));
  // What every route has is no way to find one of them.
  const entry = (thing: Thing, whole: boolean): Entry => ({ thing, first: lower(thing.label, thing.id), text: lower(thing.key, thing.label, thing.group.label, thing.owner, thing.description, ...(whole ? wordsOf(thing) : [])) });
  const all = [...mine.map((one) => entry(one, true)), ...recorded.map((one) => entry(one, true)), ...collected(heard, mine, kept, told).map((one) => entry(one, false))];
  const made = { of: [kept, told, heard.heard], all, byKey: new Map(all.map(({ thing }) => [thing.key, thing])) };
  lists.set(key, made);
  return made;
}

/** Whoever may read one environment learns nothing of what another one calls. */
function mayRead(env: string) {
  const what = nowReading();
  if (what === "nothing" || (typeof what === "object" && what.environments && !what.environments.has(env))) throw new HttpError(403, "You may not read this environment.");
}

export async function catalog(env: string, { q = "", is, group, keys, limit = USUAL }: Wanted = {}): Promise<Catalog> {
  mayRead(env);
  const { all, byKey } = await listOf(projectHere() ?? DEFAULT_PROJECT, env);
  if (keys) {
    const things = keys.slice(0, MOST).flatMap((key) => byKey.get(key) ?? []);
    return { things, total: things.length, more: false, groups: [] };
  }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = all.filter(({ thing, text }) => (!is?.length || is.includes(thing.is)) && words.every((word) => text.includes(word)));
  const groups = new Map<string, Catalog["groups"][number]>();
  for (const { thing: { group: { id, label } } } of matching) { const one = groups.get(id); if (one) one.count++; else groups.set(id, { id, label, count: 1 }); }
  const within = group === undefined ? matching : matching.filter(({ thing }) => thing.group.id === group);
  // Its name before what is only said of it.
  const best = words.length ? [...within.filter(({ first }) => words.every((word) => first.includes(word))), ...within.filter(({ first }) => !words.every((word) => first.includes(word)))] : within;
  const most = Math.min(MOST, Math.max(1, Math.trunc(limit) || USUAL));
  return { things: best.slice(0, most).map(({ thing }) => thing), total: within.length, more: within.length > most, groups: [...groups.values()] };
}
/** What one is called now, for a screen that holds its key. Undefined: it is gone, or was never heard. */
export const thingNamed = async (env: string, key: string) => (await catalog(env, { keys: [key] })).things[0];

const LONGEST = { label: 80, description: 300 };
/** A person gives a thing its words, for everybody. What the code says stays with the code. */
export async function name(env: string, { key, label, description }: { key?: unknown; label?: unknown; description?: unknown }, by: Actor): Promise<Thing> {
  const project = projectHere() ?? DEFAULT_PROJECT;
  allow(by.access, "project:manage", { project });
  if (typeof key !== "string") throw new HttpError(400, "Say which one: its key.");
  const one = await thingNamed(env, key);
  if (!one || one.is === "all") throw new HttpError(404, one ? "Vigie names these itself." : `Nothing here is "${key}".`);
  const text = (which: "label" | "description", given: unknown) => {
    if (given === undefined) return undefined;
    if (typeof given !== "string" || given.length > LONGEST[which] || /[\r\n]/.test(given)) throw new HttpError(400, `A ${which} is one line of ${LONGEST[which]} characters at most.`);
    if (one.said[which] === "code") throw new HttpError(409, `The ${which} is written in the code${one.at ? `, at ${one.at}` : ""}. Change it there.`);
    return given;
  };
  const words = { label: text("label", label), description: text("description", description) };
  if (words.label === undefined && words.description === undefined) throw new HttpError(400, "Give a label or a description.");
  call(project, { key, ...words, by: by.name });
  const now = (await thingNamed(env, key))!;
  audit(by, "Named a metric", { target: { type: "metric", id: key, name: now.label }, permission: "project:manage", at: { project }, changes: { ...(one.label !== now.label && { label: { before: one.label, after: now.label } }), ...(one.description !== now.description && { description: { before: one.description, after: now.description } }) } });
  return now;
}

const list = (text: string | null) => text?.split(",").filter(Boolean);
const environmentIn = (url: URL) => url.searchParams.get("env") || (() => { throw new HttpError(400, "Say which environment: ?env=PRD."); })();
route("GET", "/api/metrics/catalog", "telemetry:read", ({ url }) => {
  const { searchParams: asked } = url;
  return catalog(environmentIn(url), { q: asked.get("q") ?? undefined, is: list(asked.get("is")), group: asked.get("group") ?? undefined, keys: asked.getAll("key").length ? asked.getAll("key") : list(asked.get("keys")), limit: Number(asked.get("limit")) || undefined });
});
route("POST", "/api/metrics/words", "project:manage", async ({ url, request, actor }) => name(environmentIn(url), (await request.json()) as object, actor));
