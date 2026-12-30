import { reading } from "../access/reading.ts";
import { projectNamed } from "../access/store.ts";
import { exec, onTheDisk, query, whenFree } from "../lib/clickhouse.ts";
import { type Bounds } from "../query/index.ts";
import { FOLLOWING } from "../query/meter.ts";
import { arriving, JourneyRows } from "../query/journey.ts";
import { tablesIn } from "../query/rows.ts";
import { milliseconds } from "../query/time.ts";
import { named, type Journey } from "../query/vocabulary.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { definitionsOf, projectsWithDefinitions } from "./store.ts";
import { type Understood } from "./understood.ts";

/**
 * The steps of flows, written down as events arrive. One view does it for all of them, written again when a flow changes, and
 * what is stored already is gone through once, a day at a time, the last one first. Until then a flow is read from the events
 * themselves, which is right and slower.
 */
const [HOUR, DAY] = [3_600_000, 86_400_000];
/** How far back a flow is worked out. */
const DAYS = 90;
const TABLES = ["logs", "spans"] as const;
const SLOWLY = { max_threads: 2, max_insert_threads: 1, max_block_size: 8192, min_insert_block_size_rows: 65_536, min_insert_block_size_bytes: 33_554_432 };

type Kept = { name: string; flow: string; project: string; id: string; source: Journey; bounds: Bounds };
const bounds = (vocabulary: Understood): Bounds => ({ vocabulary, environment: "", time: { from: 0, to: 0, now: 0 }, reads: "everything", sees: { people: "shown", sql: true } });
/** Every flow of every project, under a name that says what its steps are: one that is changed has another. */
function wanted(): Kept[] {
  return projectsWithDefinitions().flatMap((id) => {
    const project = projectNamed(authDb, id)?.dataKey;
    if (project === undefined) return [];
    const { manifest } = definitionsOf(id);
    return Object.keys(manifest.journeys).flatMap((flow): Kept[] => {
      const source = named(manifest, flow, "") as Journey;
      const its = bounds(manifest);
      const says = TABLES.map((table) => arriving([{ flow, project, source }], its, tablesIn(its), table)?.toString()).join("\n");
      return [{ name: `${flow}#${Bun.hash(says).toString(36)}`, flow, project, id, source, bounds: its }];
    });
  });
}
const text = (value: string) => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const written = (flows: readonly Kept[], table: (typeof TABLES)[number], stored?: { from: number; to: number }) => {
  // Each flow is written with what the names mean in its own project.
  const parts = flows.map(({ name, project, source, bounds: its }) => ({ flow: name, project, source, its }));
  return parts.length ? arriving(parts, parts[0]!.its, tablesIn(parts[0]!.its), table, stored)?.toString() : undefined;
};

const VIEW = "view of flows";
const setting = db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?");
const set = db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
/** It is changed in one step: no batch arrives between two of them. */
async function view(table: (typeof TABLES)[number], flows: readonly Kept[]) {
  const sql = written(flows, table);
  const name = `flow_lines_${table}_mv`;
  const [now] = await whenFree(() => query<{ there: number }>("SELECT count() AS there FROM system.tables WHERE database = currentDatabase() AND name = {name:String}", { params: { name } }), 12);
  const says = sql ? Bun.hash(sql).toString(36) : "";
  if ((setting.get(`${VIEW} ${table}`)?.value ?? "") === says && Boolean(now!.there) === Boolean(sql)) return;
  if (!sql) await exec(`DROP VIEW IF EXISTS ${name}`);
  else if (now!.there) await exec(`ALTER TABLE ${name} MODIFY QUERY ${sql}`);
  else await exec(`CREATE MATERIALIZED VIEW ${name} TO flow_lines AS ${sql}`);
  set.run(`${VIEW} ${table}`, says);
}

/** By project: what its names mean, with the flows that are written down. For the definitions it was made of, and no others. */
const known = new Map<string, { of: Understood; is: Understood }>();
export function vocabularyOf(project: string): Understood {
  const { manifest } = definitionsOf(project);
  const now = known.get(project);
  return now?.of === manifest ? now.is : manifest;
}
function know(flows: readonly Kept[], filling: ReadonlyMap<string, string>) {
  for (const [project, its] of Map.groupBy(flows, ({ id }) => id)) {
    const { manifest } = definitionsOf(project);
    const journeys = Object.fromEntries(its.map(({ flow, name }) => [flow, { ...manifest.journeys[flow]!, ...(filling.has(name) ? { filling: filling.get(name)! } : { kept: name, ...closedOf(name) }), ...(sizes.has(name) && { lines: sizes.get(name)! }) }]));
    known.set(project, { of: manifest, is: { ...manifest, journeys: { ...manifest.journeys, ...journeys } } });
  }
}

/** How many lines each flow that something ends has, by environment and day. Too many, and nobody looks for those that began again. */
let sizes = new Map<string, NonNullable<Journey["journey"]["lines"]>>();
let sized = 0;
async function size(flows: readonly Kept[]) {
  const its = flows.filter(({ source }) => source.journey.ends);
  if (its.every(({ name }) => sizes.has(name)) && Date.now() - sized < HOUR) return;
  const counted = its.length ? await query<{ flow: string; env: string; day: number; n: number }>(`SELECT toString(Flow) AS flow, toString(Environment) AS env, toUInt32(toDate(Timestamp, 'UTC')) AS day, toUInt32(count()) AS n FROM flow_lines WHERE Flow IN (${its.map(({ name }) => text(name)).join(", ")}) GROUP BY flow, env, day`, { settings: { max_threads: 2 } }) : [];
  const byFlow = Map.groupBy(counted, ({ flow }) => flow);
  sizes = new Map(its.map(({ name }) => [name, Object.fromEntries(Map.groupBy(byFlow.get(name) ?? [], ({ env }) => env).entries().map(([env, days]) => [env, Object.fromEntries(days.map(({ day, n }) => [day, n]))]))]));
  sized = Date.now();
}

let running: Promise<void> | undefined;
let again = false;
/** Brings the view, and the days behind, to the flows that are defined now. One at a time; asked meanwhile, it looks once more. */
export function keepFlows(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => { do { again = false; await reading("everything", bring); } while (again); })().finally(() => (running = undefined));
  return running;
}
async function bring() {
  const flows = wanted();
  for (const table of TABLES) await view(table, flows);
  const rows = new Map(db.query<{ name: string; since: number; whole: number }, []>("SELECT name, since, whole FROM flow_kept").all().map((row) => [row.name, row]));
  const missing = flows.filter(({ name }) => !rows.get(name)?.whole);
  const gone = [...rows.keys()].filter((name) => !flows.some((flow) => flow.name === name));
  const filling = new Map(missing.map(({ name }) => [name, "not begun"]));
  await size(flows);
  know(flows, filling);
  if (gone.length) {
    const its = `(${gone.map(text).join(", ")})`;
    await exec(`ALTER TABLE flow_lines DELETE WHERE Flow IN ${its}`);
    await exec(`ALTER TABLE flow_days DELETE WHERE Flow IN ${its}`);
    for (const name of gone) for (const table of ["flow_kept", "flow_day"]) db.query(`DELETE FROM ${table} WHERE name = ?`).run(name);
  }
  if (missing.length) await gather(flows, missing, rows, filling, () => know(flows, filling));
  if (!again) await closeDays(flows, () => know(flows, filling));
}
async function gather(flows: readonly Kept[], missing: readonly Kept[], rows: ReadonlyMap<string, { since: number }>, filling: Map<string, string>, tell: () => void) {
  const [oldest] = await query<{ first: number }>(`SELECT toUnixTimestamp(min(day)) * 1000 AS first FROM (SELECT min(toDate(Timestamp)) AS day FROM logs WHERE Timestamp > now() - INTERVAL ${DAYS} DAY HAVING count() > 0)`);
  const end = (Math.floor(Date.now() / DAY) + 1) * DAY;
  const first = Math.max(oldest?.first || end - DAY, end - DAYS * DAY);
  // Those that wait are gone through together: a day is read once, for all of them.
  const days = Math.round((end - first) / DAY);
  const start = Math.max(...missing.map(({ name }) => rows.get(name)?.since ?? end));
  for (let to = start; to > first; to -= DAY) {
    // Somebody changed a flow meanwhile. What is done stays, and the rest goes on from the new ones.
    if (again) return;
    for (const table of TABLES) {
      const sql = written(missing, table, { from: to - DAY, to });
      // The same event twice says the same: a day that was cut short is gone through again.
      if (sql) await exec(`INSERT INTO flow_lines ${sql}`, { settings: SLOWLY });
    }
    await onTheDisk();
    sized = 0;
    await size(flows);
    const done = Math.round((end - to) / DAY) + 1;
    for (const { name } of missing) {
      db.query("INSERT INTO flow_kept (name, since) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET since = excluded.since").run(name, to - DAY);
      filling.set(name, `${done} of ${days} days`);
    }
    tell();
  }
  for (const { name } of missing) {
    db.query("INSERT INTO flow_kept (name, since, whole) VALUES (?, ?, 1) ON CONFLICT(name) DO UPDATE SET whole = 1").run(name, first);
    filling.delete(name);
  }
  tell();
}

// ── The days that are over ───────────────────────────────────────────────────────────────────────────────────────────

/** What an app sends late: it was away, or a page stayed open. After that a day is worked out again when more came, for a week. */
const [LATE, AGAIN] = [HOUR, 8 * DAY];
/** As many lines at a time as a small server follows. */
const MOST_LINES = 400_000;
const daysOf = db.query<{ day: number; lines: number }, [string]>("SELECT day, lines FROM flow_day WHERE name = ? ORDER BY day DESC");

/** The longest run of days that are worked out: a question reads them, and follows what is before and after. */
function closedOf(name: string): Pick<Journey["journey"], "closed"> {
  let best: { from: number; to: number } | undefined;
  let run: { from: number; to: number } | undefined;
  for (const { day } of daysOf.all(name)) {
    run = run?.from === day + DAY ? { from: day, to: run.to } : { from: day, to: day + DAY };
    if (!best || run.to - run.from > best.to - best.from) best = run;
  }
  return best ? { closed: best } : {};
}
/** How long after midnight somebody may go on with what they began before it. */
const reachOf = ({ source: { journey: { within } } }: Kept) => Math.min(DAY, within ? milliseconds(within) : DAY);
/** Not one that somebody may still be going through. */
const overUntil = (flow: Kept) => Math.floor((Date.now() - LATE - reachOf(flow)) / DAY) * DAY;

let looked = 0;
/** Works out how far each visit went, for each day that is over and was not worked out, or that more was heard of since. */
async function closeDays(all: readonly Kept[], tell: () => void) {
  const since = new Map(db.query<{ name: string; since: number }, []>("SELECT name, since FROM flow_kept WHERE whole = 1").all().map((row) => [row.name, row.since]));
  const flows = all.filter(({ name, source }) => source.journey.follow === "visit" && since.has(name)).map((flow) => {
    const known = new Map(daysOf.all(flow.name).map(({ day, lines }) => [day, lines]));
    const days: number[] = [];
    for (let day = overUntil(flow) - DAY; day >= since.get(flow.name)!; day -= DAY) days.push(day);
    return { flow, known, days };
  });
  const isDue = Date.now() - looked > HOUR;
  const wanted = flows.flatMap(({ known, days }) => days.filter((day) => !known.has(day) || (isDue && day >= Date.now() - AGAIN)));
  if (!wanted.length) return;
  const names = `(${["", ...flows.map(({ flow }) => flow.name)].map(text).join(", ")})`;
  const [first, last] = [Math.min(...wanted), Math.max(...wanted)];
  // What came after midnight is of the day before too, for as long as a visit of it may go on.
  const reaches = [...new Set(flows.map(({ flow }) => reachOf(flow)))];
  const heard = await query<{ flow: string; day: number; env: string; n: number; early: number[] }>(`SELECT toString(Flow) AS flow, toUInt32(toDate(Timestamp, 'UTC')) AS day, toString(Environment) AS env, count() AS n, [${reaches.map((reach) => `countIf(toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) % ${DAY} < ${reach})`).join(", ")}] AS early FROM flow_lines WHERE Flow IN ${names} AND Timestamp >= fromUnixTimestamp64Milli(${first}) AND Timestamp < fromUnixTimestamp64Milli(${last + 2 * DAY}) GROUP BY flow, day, env`);
  const before = await query<{ flow: string; day: number }>(`SELECT DISTINCT toString(Flow) AS flow, toUInt32(Day) AS day FROM flow_days WHERE Flow IN ${names} AND Day BETWEEN toDate(${first / DAY}) AND toDate(${last / DAY})`);
  const nameOf = ({ flow, day }: { flow: string; day: number }) => `${flow} ${day}`;
  const [there, own] = [new Set(before.map(nameOf)), Map.groupBy(heard, nameOf)];
  if (isDue) looked = Date.now();

  for (const { flow, known, days } of flows) for (const day of days) {
    // Somebody changed a flow meanwhile, or it is asked for sooner: what is done stays.
    if (again) return;
    const linesOf = (at: number) => [flow.name, ""].flatMap((name) => own.get(nameOf({ flow: name, day: at / DAY })) ?? []);
    const lines = linesOf(day);
    const n = lines.reduce((sum, one) => sum + one.n, 0) + linesOf(day + DAY).reduce((sum, { early }) => sum + Number(early[reaches.indexOf(reachOf(flow))]), 0);
    if (known.get(day) === n || (known.has(day) && !(isDue && day >= Date.now() - AGAIN))) continue;
    if (known.has(day)) { db.query("DELETE FROM flow_day WHERE name = ? AND day = ?").run(flow.name, day); tell(); }
    // Also what was left by one that was cut short.
    if (there.has(nameOf({ flow: flow.name, day: day / DAY }))) await exec(`ALTER TABLE flow_days DELETE IN PARTITION '${new Date(day).toISOString().slice(0, 10)}' WHERE Flow = ${text(flow.name)} SETTINGS mutations_sync = 1`);
    for (const environment of new Set(lines.filter((one) => one.flow).map(({ env }) => env))) {
      const of = Math.ceil(lines.reduce((sum, one) => sum + (one.env === environment ? one.n : 0), 0) / MOST_LINES);
      const its: Bounds = { ...flow.bounds, environment, time: { from: day, to: day + DAY, now: Date.now() } };
      const rows = () => new JourneyRows({ ...flow.source, journey: { ...flow.source.journey, kept: flow.name } }, its, tablesIn(its));
      for (let part = 0; part < of; part++) await exec(rows().day({ project: flow.project, flow: flow.name, from: day }, { of, n: part }).toString(), { settings: { ...FOLLOWING, ...SLOWLY } });
    }
    await onTheDisk();
    db.query("INSERT INTO flow_day (name, day, lines) VALUES (?, ?, ?)").run(flow.name, day, n);
    tell();
  }
}
