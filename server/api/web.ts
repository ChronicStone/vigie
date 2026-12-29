import { type AppStepJson, type FilterJson } from "../../sdk/json/index.ts";
import { identity } from "../access/personal.ts";
import { nowReading } from "../access/reading.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { boundsOf } from "../definitions/show.ts";
import { isOneAddress, PAUSE, whoIsHere, type Here } from "../ingest/visit.ts";
import { loadPeople, peopleLike, personName } from "../lib/appdb.ts";
import { type Params, query } from "../lib/clickhouse.ts";
import { early } from "../lib/lost-read.ts";
import { wordsOn } from "../query/keys.ts";
import { FOLLOWING } from "../query/meter.ts";
import { type Sql } from "../query/sql.ts";
import { BY_DAY, VISIT_SQL } from "../query/visit-facts.ts";
import { cameToTheEnd, howFar } from "../query/went.ts";
import { issueSql } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { type Clock, clockOf, DAY, line } from "./clock.ts";
import { type Actor, dt, HttpError } from "./http.ts";
import { titleOf } from "./issues.ts";
import { projectHere } from "./place.ts";
import { type IssueDb } from "./reliability.ts";
import { comings, flowsHere, headOf, labelOf, type Visited } from "./visits.ts";
import { type OneVisit, type VisitDid, type VisitLine, type VisitList, type VisitOnly, type VisitsInput, type WebFigure, type WebFigureName, type WebInput, type WebOverview, type WebPageRow, type WebRows } from "./web-types.ts";
export type * from "./web-types.ts";

/** Steps of the chart: three hours of a week. */
const POINTS = 36;
const MOST_ROWS = 50;
const MOST_PAGES = 100;
const MS = (column: string) => `toUnixTimestamp64Milli(${column})`;
const listed = (services = "") => services.split(",").filter(Boolean);

// ── Which visits ─────────────────────────────────────────────────────────────────────────────────────────────────────

const FACTS = ["from", "campaign", "country", "device", "browser", "system", "language", "release"] as const;
const given = (only: VisitOnly = {}) => FACTS.flatMap((fact) => (only[fact] === undefined ? [] : [[fact, only[fact]!] as const]));
/**
 * The visits that began in a period, one line each: what is put together is what its day has in several parts. Until a page
 * is left nothing is known of its visit but what broke, so it is not one of them yet.
 */
function visitsIn({ env, from, to, services, only }: Pick<WebInput, "env" | "from" | "to" | "services" | "only">) {
  const sites = listed(services);
  const facts = given(only);
  const params: Params = { env, from: dt(from), to: dt(to), sites: sites.length ? sites : undefined, page: only?.page, ...Object.fromEntries(facts.map(([fact, value]) => [`is_${fact}`, value])) };
  const parts = [
    "Environment = {env:String}", "Day >= toDate(toDateTime64({from:String}, 3)) - 1", "Day <= toDate(toDateTime64({to:String}, 3))", "Began >= toDateTime64({from:String}, 3)", "Began < toDateTime64({to:String}, 3)", "Views > 0",
    ...(sites.length ? ["ServiceName IN {sites:Array(String)}"] : []), ...facts.map(([fact]) => `${VISIT_SQL[fact]} = {is_${fact}:String}`), ...(only?.page === undefined ? [] : ["has(arrayMap(p -> p.2, Pages), {page:String})"]),
  ];
  return { from: `FROM visits FINAL WHERE ${parts.join(" AND ")}`, params };
}
type Visits = ReturnType<typeof visitsIn>;
const read = <Row>(sql: string, params: Params, settings: Record<string, string> = {}) => query<Row>(sql, { params, settings: { ...BY_DAY, ...settings }, timeout: 20 });

/** The same, for a question on a flow. */
function filterOf({ services, only }: Pick<WebInput, "services" | "only">): FilterJson[] {
  const sites = listed(services);
  return [
    ...(sites.length ? [{ service: sites }] : []),
    ...given(only).map(([fact, value]) => ({ [fact]: value === "" ? { missing: true } : value })),
    ...(only?.page === undefined ? [] : [{ saw: { contains: `\n${only.page}\n` } }]),
  ] as FilterJson[];
}

// ── The flow whose end is a column ───────────────────────────────────────────────────────────────────────────────────

const visited = () => flowsHere().filter(([, { follow }]) => follow === "visit");
const endOf = ({ steps }: Visited) => labelOf(steps.at(-1)!);
/** SQL of the visits that came to its end, with its values beside it. */
function finished([key]: readonly [string, Visited], { env, from, to }: Pick<WebInput, "env" | "from" | "to">, by: Actor) {
  const { filling } = flowsHere().find(([one]) => one === key)![1];
  if (filling && to - from > 7 * DAY) return null;
  // It may begin a while after the visit did.
  return sent(cameToTheEnd(key, boundsOf(projectHere() ?? DEFAULT_PROJECT, { env, from, to: Math.min(Math.max(to, Date.now()), to + DAY) }, by)));
}
const sent = (sql: Sql) => { const { text, params } = sql.render(); return { sql: text, params }; };
type Finished = ReturnType<typeof finished>;
const DONE = (end: Finished | undefined) => (end ? `cityHash64(Visit) IN (SELECT visit FROM (${end.sql}))` : "0");

type Way = { key: string; flow: Visited; went: Awaited<ReturnType<typeof comings>>; drop: AppStepJson | undefined };
/** The one that was asked for, or the one with a drop, then the most followed. */
async function wayOf(input: WebInput, by: Actor): Promise<{ way: Way | null; /** Why there is none, though one is written. */ unread: string | null }> {
  const all = visited();
  const asked = all.find(([key]) => key === `flow:${input.flow}`);
  const ways: Way[] = [];
  let unread: string | null = null;
  // One after the other: a small store answers two questions at a time, and the page has others.
  for (const [key, flow] of asked ? [asked] : all) {
    // While its lines are gathered for the first time, a long period cannot be asked of it. The rest of the page can.
    const went = await comings(key, flow, input, by, filterOf(input)).catch((error: unknown) => { if (error instanceof HttpError && error.status === 422) { unread = error.message; return null; } throw error; });
    if (went) ways.push({ key, flow, went, drop: flow.steps[went.drops.indexOf(true)] });
  }
  const [way = null] = ways.toSorted((a, b) => Number(b.drop !== undefined) - Number(a.drop !== undefined) || b.went.reached[0]! - a.went.reached[0]!);
  return { way, unread: way ? null : unread };
}

// ── What both screens say ────────────────────────────────────────────────────────────────────────────────────────────

const placeOf = (env: string) => { const what = nowReading(); return { project: typeof what === "string" ? "" : what.project.dataKey, environment: env }; };
const hereIn = ({ env, services }: Pick<WebInput, "env" | "services">) => whoIsHere({ ...placeOf(env), services: listed(services) });

const LONG_AGO = 30 * DAY;
async function sitesIn({ env, services, from, to }: WebInput) {
  const sites = listed(services);
  const params = { env, from: dt(Math.min(from, to - LONG_AGO)), to: dt(to), sites: sites.length ? sites : undefined };
  const last = (since: string) => query<{ at: number; page: string; service: string }>(`SELECT ${MS("seen.1.1")} AS at, seen.1.2 AS page, toString(seen.2) AS service FROM (SELECT max((arrayMax(Pages), ServiceName)) AS seen FROM visits WHERE Environment = {env:String}${since}${sites.length ? " AND ServiceName IN {sites:Array(String)}" : ""} AND Views > 0) WHERE page != ''`, { params });
  const [found, [lately]] = await Promise.all([
    query<{ service: string }>("SELECT ServiceName AS service, count() AS n FROM visits WHERE Environment = {env:String} AND Day >= toDate(toDateTime64({from:String}, 3)) AND Day <= toDate(toDateTime64({to:String}, 3)) GROUP BY service ORDER BY n DESC LIMIT 100", { params }),
    last(" AND Day >= today() - 1"),
  ]);
  return { sites: found.map(({ service }) => service), last: lately ?? (await last(""))[0] ?? null };
}
/** A part of the loads is heard: which share. */
const sampleOf = (said: number | undefined) => (said && said > 0 && said < 1 ? Math.round(said * 1e4) / 1e4 : null);

// ── Overview ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type Sum = { visits: number; signedIn: number; onePage: number; time: number; failed: number; sample: number };
const SUMS = `count() AS visits, countIf(UserId != '') AS signedIn, countIf(Views = 1) AS onePage, quantileTDigest(0.5)(StayedMs) AS time, countIf(Errors > 0) AS failed, maxIf(Sample, Sample < 1) AS sample`;

/** Fewer say nothing. */
const [FEWEST, FEWEST_BAD] = [30, 3];
/** Half as much again as before, and more than chance would do. */
export function isWorse(bad: number, of: number, badBefore: number, ofBefore: number) {
  if (of < FEWEST || ofBefore < FEWEST || bad < FEWEST_BAD) return false;
  const [now, usual] = [bad / of, Math.max(badBefore, 1) / ofBefore];
  return now - usual >= 0.005 && now > usual * 1.5 && (now - usual) / Math.sqrt((usual * (1 - usual)) / of || 1e-9) > 4;
}

type Seen = { old: number; slot: number; whole: number; views: number };
/** The pages seen in the period and in the one before, as the list of pages counts them: also those of a visit that began earlier. `both`: the visits it is narrowed to, of the two periods. */
function viewsIn({ services, only }: WebInput, clock: Clock, back: number, both: Visits) {
  const sites = listed(services);
  const ofVisits = given(only).length || only?.page !== undefined ? ` AND LogAttributes['page.visit'] IN (SELECT Visit ${both.from})` : "";
  return read<Seen>(
    `SELECT Timestamp < toDateTime64({since:String}, 3) AS old, intDiv(${MS("Timestamp")} - {start:Int64} + if(old, {back:Int64}, 0), {step:Int64}) AS slot, grouping(slot) AS whole, count() AS views
     FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({before:String}, 3) AND Timestamp < toDateTime64({to:String}, 3) AND Operation = 'page.viewed'${sites.length ? " AND ServiceName IN {sites:Array(String)}" : ""}${ofVisits} GROUP BY GROUPING SETS ((old, slot), (old))`,
    { ...both.params, since: dt(clock.scope.from), before: dt(clock.scope.from - back), start: clock.start, back, step: clock.step },
  );
}

function figuresOf(clock: Clock, now: (Sum & { slot: number })[], old: (Sum & { slot: number })[], all: Sum | undefined, before: Sum | undefined, seen: readonly Seen[], isPart: boolean): Record<WebFigureName, WebFigure> {
  const counted = (read: (one: Sum) => number): WebFigure => ({ value: all ? read(all) : 0, before: before ? read(before) : null, bad: false, line: line(clock, now, read, 0), beforeLine: before ? line(clock, old, read, 0) : [] });
  const level = (read: (one: Sum) => number, isKnown = true): WebFigure => ({ value: all && isKnown ? read(all) : null, before: before && isKnown ? read(before) : null, bad: false, line: isKnown ? line(clock, now, read, null) : [], beforeLine: before && isKnown ? line(clock, old, read, null) : [] });
  const views = (of: number) => seen.find((row) => row.whole && row.old === of)?.views ?? 0;
  const seenAt = (of: number) => line(clock, seen.filter((row) => !row.whole && row.old === of), (row) => row.views, 0);
  return {
    visits: counted(({ visits }) => visits),
    views: { value: views(0), before: before ? views(1) : null, bad: false, line: seenAt(0), beforeLine: before ? seenAt(1) : [] },
    signedIn: level(({ signedIn, visits }) => signedIn / visits),
    onePage: level(({ onePage, visits }) => onePage / visits, !isPart),
    time: level(({ time }) => Math.round(time), !isPart),
    error: { ...level(({ failed, visits }) => failed / visits), bad: Boolean(all && before && isWorse(all.failed, all.visits, before.failed, before.visits)) },
  };
}

type Fact = "from" | "campaign" | "country" | "device" | "browser";
const SPLITS = ["from", "campaign", "country", "device", "browser"] as const satisfies readonly Fact[];
type FactRow = { of: number; value: string; visits: number; done: number; values: number };
/** By where they came from, with what and from where, in one reading. `of`: the place of the fact in `SPLITS`. */
async function splits({ from, params }: Visits, end: Finished | undefined) {
  const names = SPLITS.map((fact) => `is_${fact}`);
  const rows = await read<FactRow>(
    `SELECT *, count() OVER (PARTITION BY of) AS values FROM (
      SELECT multiIf(${names.slice(0, -1).map((name, i) => `grouping(${name}) = 0, ${i}`).join(", ")}, ${names.length - 1}) AS of, concat(${names.map((name) => `ifNull(${name}, '')`).join(", ")}) AS value, count() AS visits, countIf(done) AS done
      FROM (SELECT ${SPLITS.map((fact) => `${VISIT_SQL[fact]} AS is_${fact}`).join(", ")}, ${DONE(end)} AS done ${from})
      GROUP BY GROUPING SETS (${names.map((name) => `(${name})`).join(", ")})
    ) ORDER BY visits DESC, value LIMIT ${MOST_ROWS} BY of`,
    { ...params, ...end?.params }, end ? FOLLOWING : {},
  );
  return (fact: Fact) => rows.filter(({ of }) => of === SPLITS.indexOf(fact));
}
const rowsOf = (all: readonly FactRow[], visits: number, done: number | null): WebRows => {
  const [first] = all;
  const others = (first?.values ?? 0) - all.length;
  return {
    rows: all.map((row) => ({ value: row.value, visits: row.visits, done: done === null ? null : row.done })),
    others: others > 0 ? { count: others, visits: visits - all.reduce((sum, row) => sum + row.visits, 0), done: done === null ? null : done - all.reduce((sum, row) => sum + row.done, 0) } : null,
  };
};

const LISTS = ["seen", "arrived", "left"] as const;
type List = (typeof LISTS)[number];
type PageSum = { page: string; service: string } & Record<`${"n" | "one" | "bad" | "views"}_${List}` | `more_${List}`, number> & Record<`time_${List}`, number | null>;
/** A page counts once in a visit, however often it was opened. The time is of each time it was. */
const WHICH: Record<List, string> = { seen: "nth = 1", arrived: "i = 1", left: "i = many" };
const pagesIn = ({ from }: Visits, figures: string) => `SELECT service, seen.2 AS page, ${figures}
  FROM (SELECT ServiceName AS service, arraySort(Pages) AS all, length(Pages) AS many, arrayConcat(arrayMap(p -> p.2, Failed), arrayMap(p -> p.2, arrayFilter(p -> p.4, Pages))) AS broke ${from})
  ARRAY JOIN all AS seen, arrayEnumerate(all) AS i, arrayEnumerateUniq(arrayMap(p -> p.2, all)) AS nth GROUP BY service, page`;
async function pageLists(visits: Visits, before: Visits, isPart: boolean): Promise<WebOverview["pages"]> {
  const figures = LISTS.map((list) => `countIf(${WHICH[list]}) AS n_${list}, countIf(${WHICH[list]} AND many = 1) AS one_${list}, countIf(${WHICH[list]} AND has(broke, seen.2)) AS bad_${list}, countIf(${list === "seen" ? "1" : WHICH[list]}) AS views_${list}, quantileTDigestIf(0.5)(seen.3, ${list === "seen" ? "1" : WHICH[list]}) AS time_${list}`);
  const rows = await read<PageSum>(
    `SELECT *, ${LISTS.map((list) => `countIf(n_${list} > 0) OVER () AS more_${list}`).join(", ")} FROM (${pagesIn(visits, figures.join(", "))}) QUALIFY least(${LISTS.map((list) => `row_number() OVER (ORDER BY n_${list} DESC, page, service)`).join(", ")}) <= ${MOST_PAGES}`,
    visits.params,
  );
  // Only for those where something breaks now, which is few or none.
  const broken = rows.filter((row) => row.bad_seen >= FEWEST_BAD && row.n_seen >= FEWEST).map(({ page }) => page);
  const old = broken.length ? await read<{ page: string; service: string; n: number; bad: number }>(`SELECT * FROM (${pagesIn(before, "countIf(nth = 1) AS n, countIf(nth = 1 AND has(broke, seen.2)) AS bad")}) WHERE page IN {broken:Array(String)}`, { ...before.params, broken }) : [];
  const usual = new Map(old.map((one) => [`${one.service} ${one.page}`, one]));
  const listOf = (list: List): { rows: WebPageRow[]; more: number } => {
    const its = rows.filter((row) => row[`n_${list}`] > 0).toSorted((a, b) => b[`n_${list}`] - a[`n_${list}`] || a.page.localeCompare(b.page)).slice(0, MOST_PAGES);
    return {
      rows: its.map((row) => {
        const { page, service } = row;
        const [visits, one, bad, time] = [row[`n_${list}`], row[`one_${list}`], row[`bad_${list}`], row[`time_${list}`]];
        const was = usual.get(`${service} ${page}`);
        return { page, service, visits, views: row[`views_${list}`], onePage: isPart ? null : one / visits, time: isPart || time === null ? null : Math.round(time), error: bad / visits, bad: was !== undefined && isWorse(row.bad_seen, row.n_seen, was.bad, was.n) };
      }),
      more: Math.max(0, (rows[0]?.[`more_${list}`] ?? 0) - its.length),
    };
  };
  return { seen: listOf("seen"), arrived: listOf("arrived"), left: listOf("left") };
}

export async function webOverview(input: WebInput, by: Actor): Promise<WebOverview> {
  const { env, services, only } = input;
  const clock = clockOf(input, POINTS);
  const { start, step } = clock;
  // As many whole steps before it, so that a night is under a night.
  const back = Math.ceil((input.to - input.from) / step) * step;
  const both = visitsIn({ env, services, only, from: input.from - back, to: input.to });
  const now = visitsIn(input);
  const before = visitsIn({ env, services, only, from: input.from - back, to: input.to - back });
  const known = early(sitesIn(input));
  const [figures, { way, unread }, [bots], seen] = await Promise.all([
    read<Sum & { old: number; slot: number; whole: number }>(
      `SELECT Began < toDateTime64({since:String}, 3) AS old, intDiv(${MS("Began")} - {start:Int64} + if(old, {back:Int64}, 0), {step:Int64}) AS slot, grouping(slot) AS whole, ${SUMS} ${both.from} GROUP BY GROUPING SETS ((old, slot), (old))`,
      { ...both.params, since: dt(input.from), start, back, step },
    ),
    wayOf(input, by),
    query<{ views: number }>(`SELECT sum(Views) AS views FROM bots WHERE Environment = {env:String} AND Hour >= toStartOfHour(toDateTime64({from:String}, 3)) AND Hour < toDateTime64({to:String}, 3)${listed(services).length ? " AND ServiceName IN {sites:Array(String)}" : ""}`, { params: { env, from: dt(input.from), to: dt(input.to), sites: listed(services).length ? listed(services) : undefined } }),
    viewsIn(input, clock, back, both),
  ]);
  const [all, was] = [0, 1].map((old) => figures.find((row) => row.whole && row.old === old));
  const sample = sampleOf(all?.sample);
  const isPart = sample !== null;
  const end = way && !isPart ? finished([way.key, way.flow], input, by) : undefined;
  const [factOf, pages] = await Promise.all([all ? splits(now, end) : () => [], pageLists(now, before, isPart)]);
  const total = all?.visits ?? 0;
  const done = end ? factOf("device").reduce((sum, row) => sum + row.done, 0) : null;
  const shown = (fact: Fact) => rowsOf(factOf(fact), total, done);
  const slots = (old: number) => figures.filter((row) => !row.whole && row.old === old);
  return {
    ...(await known),
    here: hereIn(input).length, sample, isOneAddress: isOneAddress(placeOf(env), listed(services)), bots: Number(bots?.views ?? 0),
    start, step, figures: figuresOf(clock, slots(0), slots(1), all, was, seen, isPart),
    // One that was there as the period began came before it.
    pages,
    flow: way && !isPart ? flowOf(way) : null, unread,
    flows: visited().map(([key, flow]) => { const { id, title } = headOf(key, flow); return { id, title }; }).filter(({ id }) => `flow:${id}` !== way?.key),
    from: shown("from"), campaign: shown("campaign"), country: shown("country"), device: shown("device"), browser: shown("browser"),
  };
}
function flowOf({ key, flow, went: { reached, shares, drops, passed, start, step }, drop }: Way): NonNullable<WebOverview["flow"]> {
  const { id, title } = headOf(key, flow);
  const share = shares(reached);
  return { id, title, end: endOf(flow), clock: { start, step }, steps: flow.steps.map((one, i) => ({ name: one.name, label: labelOf(one), key: one.on.key, reached: reached[i]!, passed: passed[i]!, share: share[i]!, drop: drops[i]! })), drop: drop ? labelOf(drop) : null };
}

// ── Visits ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const [LINES, MOST_BLOCKS] = [50, 40];
type Stored = { visit: string; service: string; country: string; browser: string; began: number; ended: number; user: string; from: string; pages: { at: number; page: string; ms: number; broke: boolean }[]; many: number; failed: { at: number; page: string }[]; stayed: number; errors: number };
const LINE = `Visit AS visit, ServiceName AS service, ${MS("Began")} AS began, ${MS("Ended")} AS ended, UserId AS user, ${VISIT_SQL.country} AS country, ${VISIT_SQL.browser} AS browser, ${VISIT_SQL.from} AS from, arrayMap(p -> CAST((${MS("p.1")}, p.2, p.3, p.4), 'Tuple(at Int64, page String, ms UInt32, broke Bool)'), arraySlice(arraySort(Pages), 1, ${MOST_BLOCKS})) AS pages, length(Pages) AS many, arrayMap(p -> CAST((${MS("p.1")}, p.2), 'Tuple(at Int64, page String)'), Failed) AS failed, StayedMs AS stayed, Errors AS errors`;

/** Its page, its name or the words of what they pressed. */
function searched(q: string | undefined): { sql: string; params: Params } {
  const text = q?.trim();
  if (!text) return { sql: "", params: {} };
  return { sql: " AND (arrayExists(p -> positionCaseInsensitiveUTF8(p.2, {q:String}) > 0, Pages) OR arrayExists(name -> positionCaseInsensitiveUTF8(name, {q:String}) > 0, Pressed) OR UserId IN {people:Array(String)})", params: { q: text, people: [text, ...peopleLike(text)] } };
}
const whoIs = (id: string) => (id ? { id, name: personName(id) || id } : null);
const idOf = ({ visit, service }: { visit: string; service: string }) => `${visit}~${service}`;

/** `done`: when it came to the end of the flow. */
function lineOf(one: Stored, here: Here | undefined, done: number | undefined): VisitLine {
  const isAt = (i: number, at: number) => at >= one.pages[i]!.at && at < (one.pages[i + 1]?.at ?? (one.many > MOST_BLOCKS ? one.pages[i]!.at : Infinity));
  // Said a moment before the page itself began: it is of the first one.
  const ended = done === undefined ? -1 : Math.max(0, one.pages.findLastIndex(({ at }) => at <= done));
  const pages: VisitLine["pages"] = one.pages.map(({ page, ms, broke }, i) => ({ page, ms, bad: broke || one.failed.some((it) => it.page === page && isAt(i, it.at)), done: i === ended && one.many <= MOST_BLOCKS }));
  if (here?.page !== undefined && here.service === one.service) pages.push({ page: here.page, ms: null, bad: one.failed.some(({ at, page }) => page === here.page && at >= here.since!), done: false });
  return {
    id: idOf(one), service: one.service, began: one.began, who: whoIs(one.user), country: one.country, browser: one.browser, from: one.from, pages: pages.slice(0, MOST_BLOCKS), more: Math.max(0, one.many - MOST_BLOCKS) + Math.max(0, pages.length - MOST_BLOCKS),
    time: one.stayed, error: one.errors > 0, done: done !== undefined, here: here !== undefined,
  };
}
/** They are on their first page: it says nothing before it is left. */
const arriving = (one: Here, env: string): VisitLine => ({ id: idOf(one), service: one.service, began: one.began, who: whoIs(one.user ? identity("person", one.user, env) : ""), country: "", browser: "", from: null, pages: one.page === undefined ? [] : [{ page: one.page, ms: null, bad: false, done: false }], more: 0, time: null, error: false, done: false, here: true });

/** When each of these came to the end of the flow. */
async function endsOf(rows: readonly Stored[], flow: readonly [string, Visited] | undefined, env: string, by: Actor) {
  if (!flow || !rows.length) return new Map<string, number>();
  const began = rows.map((one) => one.began);
  const end = finished(flow, { env, from: Math.min(...began), to: Math.max(...rows.map(({ ended }) => ended)) }, by);
  if (!end) return new Map<string, number>();
  const found = await read<{ visit: string; at: number }>(`SELECT ids.visit AS visit, min(ends.at) AS at FROM (${end.sql}) AS ends INNER JOIN (SELECT arrayJoin({ids:Array(String)}) AS visit, cityHash64(visit) AS hash) AS ids ON ends.visit = ids.hash GROUP BY visit`, { ...end.params, ids: [...new Set(rows.map(({ visit }) => visit))] }, FOLLOWING);
  return new Map(found.map(({ visit, at }) => [visit, at]));
}

/** The flow of the last column: the one that was asked for, or the only one, or the one the overview would show. */
async function flowFor(input: WebInput, by: Actor) {
  const all = visited();
  if (all.length < 2 || input.flow) return all.find(([key]) => key === `flow:${input.flow}`) ?? all[0];
  const { way } = await wayOf({ ...input, only: undefined }, by);
  return way ? ([way.key, way.flow] as const) : all[0];
}

export async function visitList(input: VisitsInput, by: Actor): Promise<VisitList> {
  const { env, which, after } = input;
  await loadPeople();
  const [now, find] = [visitsIn(input), searched(input.q)];
  const here = hereIn(input);
  const hereBy = new Map(here.map((one) => [one.visit, one]));
  const flow = await flowFor(input, by);
  const [counts] = await read<{ all: number; error: number; done: number; sample: number }>(...countOf(flow));
  function countOf(flow: Awaited<ReturnType<typeof flowFor>>): [string, Params, Record<string, string>?] {
    const end = flow && finished(flow, input, by);
    return [`SELECT count() AS all, countIf(Errors > 0) AS error, countIf(${DONE(end)}) AS done, maxIf(Sample, Sample < 1) AS sample ${now.from}${find.sql}`, { ...now.params, ...find.params, ...end?.params }, end ? FOLLOWING : {}];
  }
  const sample = sampleOf(counts?.sample);
  const rows = which === "here" ? await hereNow() : await latest();
  const ends = sample === null ? await endsOf(rows.slice(0, LINES), flow, env, by) : new Map<string, number>();
  const lines = rows.slice(0, LINES).map((one) => lineOf(one, hereBy.get(one.visit), ends.get(one.visit)));
  const known = new Set(rows.map(({ visit }) => visit));
  // Those on their first page, unless one looks for what nobody can say of them yet.
  const first = which === "here" && !given(input.only).length ? here.filter(({ visit, page }) => !known.has(visit) && (!input.q || page?.toLowerCase().includes(input.q.trim().toLowerCase())) && (input.only?.page === undefined || page === input.only.page)).map((one) => arriving(one, env)) : [];
  const last = rows[LINES - 1];
  return {
    ...(await sitesIn(input)),
    here: here.length, sample, isOneAddress: isOneAddress(placeOf(env), listed(input.services)),
    counts: { all: counts?.all ?? 0, error: counts?.error ?? 0, done: flow && sample === null ? (counts?.done ?? 0) : null },
    end: flow && sample === null ? endOf(flow[1]) : null,
    rows: [...first, ...lines].toSorted((a, b) => b.began - a.began), next: rows.length > LINES && last ? `${last.began}~${idOf(last)}` : null,
  };

  function hereNow() {
    const visits = here.map(({ visit }) => visit);
    if (!visits.length) return [];
    const lately = visitsIn({ ...input, from: Math.min(...here.map(({ began }) => began)) - PAUSE, to: Date.now() });
    return read<Stored>(`SELECT ${LINE} ${lately.from}${find.sql} AND Visit IN {visits:Array(String)} ORDER BY Began DESC LIMIT 1000`, { ...lately.params, ...find.params, visits }).then((all) => all.slice(0, LINES));
  }
  /** Day by day from the last one: a list has 50 lines, and a month has a million. */
  async function latest(): Promise<Stored[]> {
    const [, at, ...name] = /^(\d+)~(.*)$/.exec(after ?? "") ?? [];
    const cursor = at ? { sql: " AND (Began, concat(Visit, '~', toString(ServiceName))) < (fromUnixTimestamp64Milli({at:Int64}), {name:String})", params: { at: Number(at), name: name[0]! } } : { sql: "", params: {} };
    const found: Stored[] = [];
    let to = at ? Math.min(Number(at), input.to) : input.to;
    for (let days = 1; to >= input.from && found.length <= LINES; days *= 4) {
      const from = Math.max(input.from, to - days * DAY);
      const part = visitsIn({ ...input, from, to });
      const end = which === "done" && flow ? finished(flow, { env, from, to }, by) : undefined;
      const only = which === "error" ? " AND Errors > 0" : which === "done" ? ` AND ${DONE(end)}` : "";
      found.push(...(await read<Stored>(`SELECT ${LINE} ${part.from}${find.sql}${only}${cursor.sql} ORDER BY Began DESC, concat(Visit, '~', toString(ServiceName)) DESC LIMIT ${LINES + 1 - found.length}`, { ...part.params, ...find.params, ...cursor.params, ...end?.params }, end ? FOLLOWING : {})));
      to = from - 1;
    }
    return found;
  }
}

// ── One visit ────────────────────────────────────────────────────────────────────────────────────────────────────────

const MOST_SEEN = 200;
type Pressed = { name?: string; testId?: string; at?: number; trace?: string };
type Said = { at: number; operation: string; page: string; view: string; service: string; trace: string; ms: number; clicks: string; issue: string; message: string; broken: number };
type Called = { trace: string; span: string; at: number; method: string; route: string; status: number; ms: number; failed: number };
const clicksOf = (said: string): Pressed[] => { try { const found: unknown = JSON.parse(said || "[]"); return Array.isArray(found) ? (found as Pressed[]) : []; } catch { return []; } };

export async function oneVisit(input: WebInput & { id: string }, by: Actor): Promise<OneVisit> {
  const { env, from, to } = input;
  const [visit = ""] = input.id.split("~");
  await loadPeople();
  const here = hereIn({ env }).find((one) => one.visit === visit);
  const around = { env, visit, from: dt(from - DAY), to: dt(to + DAY) };
  const stored = await read<Stored & Record<"campaign" | "device" | "system" | "language" | "release", string>>(
    `SELECT ${LINE}, ${(["campaign", "device", "system", "language", "release"] as const).map((fact) => `${VISIT_SQL[fact]} AS ${fact}`).join(", ")} FROM visits FINAL WHERE Environment = {env:String} AND Day >= toDate(toDateTime64({from:String}, 3)) AND Day <= toDate(toDateTime64({to:String}, 3)) AND Visit = {visit:String} ORDER BY Began`,
    around,
  );
  const [first] = stored;
  if (!first && !here) throw new HttpError(404, "This visit is not in this period.");
  const began = Math.min(first?.began ?? Infinity, here?.began ?? Infinity);
  const ended = Math.max(began, ...stored.map((one) => one.ended));
  const during = { env, visit, from: dt(began - 1_000), to: dt(ended + PAUSE) };
  const said = await query<Said>(
    `SELECT ${MS("Timestamp")} AS at, Operation AS operation, Route AS page, LogAttributes['page.view'] AS view, ServiceName AS service, TraceId AS trace, toUInt32OrZero(LogAttributes['page.stayedMs']) AS ms, LogAttributes['page.clicks'] AS clicks, if(Fingerprint = '', '', ${issueSql(env)}) AS issue, LogAttributes['error.message'] AS message, toUInt32OrZero(LogAttributes['calls.broken']) AS broken
     FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Operation IN ('page.viewed', 'page.failed') AND LogAttributes['page.visit'] = {visit:String} ORDER BY at LIMIT 2000`,
    { params: during },
  );
  const views = said.filter(({ operation }) => operation === "page.viewed");
  const shown = views.slice(0, MOST_SEEN);
  const pressed = new Map(shown.map((one) => [one, clicksOf(one.clicks)]));
  const traces = [...new Set(shown.flatMap((one) => [one.trace, ...pressed.get(one)!.map(({ trace }) => trace ?? "")]).filter(Boolean))];
  const sites = [...new Set(said.map(({ service }) => service))];
  const [calls, broke] = traces.length ? await Promise.all([
    // What a page called is a step of its own trace.
    query<Called>(
      `SELECT TraceId AS trace, SpanId AS span, ${MS("Timestamp")} AS at, SpanAttributes['http.request.method'] AS method, if(SpanAttributes['url.template'] != '', SpanAttributes['url.template'], substring(SpanName, position(SpanName, ' ') + 1)) AS route, HttpStatus AS status, Duration / 1e6 AS ms, (StatusCode = 'Error' OR HttpStatus >= 500) AS failed
       FROM spans WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND TraceId IN {traces:Array(String)} AND ServiceName IN {sites:Array(String)} AND SpanAttributes['http.request.method'] != '' AND SpanKind = 'Client' ORDER BY at LIMIT 2000`,
      { params: { ...during, traces, sites } },
    ),
    // And what went wrong behind it, wherever that was.
    query<{ trace: string; issue: string }>(`SELECT TraceId AS trace, argMin(${issueSql(env)}, Timestamp) AS issue FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND TraceId IN {traces:Array(String)} AND Fingerprint != '' AND NOT startsWith(Operation, 'page.') GROUP BY trace`, { params: { ...during, traces } }),
  ]) : [[], []];
  const issues = new Map([...new Set([...said, ...broke].map(({ issue }) => issue).filter(Boolean))].flatMap((fp) => { const issue = readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE fingerprint = ?").get(fp); return issue ? [[fp, titleOf(issue)] as const] : []; }));
  const known = (fp: string | undefined) => (fp && issues.has(fp) ? fp : null);
  const behind = new Map(broke.map(({ trace, issue }) => [trace, known(issue)]));
  const callsOf = Map.groupBy(calls, ({ trace }) => trace);
  const callOf = ({ method, route, status, ms, failed }: Called): VisitDid["call"] => ({ method, route, status, ms, failed: Boolean(failed) });

  const pages: OneVisit["pages"] = shown.map((one, i) => {
    const next = views[i + 1]?.at ?? Infinity;
    const taken = new Set<string>();
    const presses = pressed.get(one)!.map(({ name, testId, at = 0, trace }): VisitDid => {
      // The call that says most of a press: the one that failed, else the one that changed something.
      const its = (trace && trace !== one.trace && callsOf.get(trace)) || [];
      const call = its.find(({ failed }) => failed) ?? its.find(({ method }) => method !== "GET") ?? its[0];
      if (call) taken.add(call.span);
      return { at: one.at - began + at, kind: "pressed", says: wordsOn(name ?? "") || testId || "", call: call ? callOf(call) : null, trace: call?.trace ?? null, issue: call?.failed ? (behind.get(call.trace) ?? null) : null };
    });
    const alone = [one.trace, ...pressed.get(one)!.map(({ trace }) => trace ?? "")].flatMap((trace) => callsOf.get(trace) ?? []).filter(({ failed, span }, i, all) => failed && !taken.has(span) && all.findIndex((other) => other.span === span) === i);
    const errors = said.filter(({ operation, view, page, at }) => operation === "page.failed" && (view ? view === one.view : page === one.page && at >= one.at && at < next));
    const did = [
      ...presses,
      ...alone.map((call): VisitDid => ({ at: call.at - began, kind: "called", says: "", call: callOf(call), trace: call.trace, issue: behind.get(call.trace) ?? null })),
      ...errors.map(({ at, issue, message, trace }): VisitDid => ({ at: at - began, kind: "failed", says: issues.get(issue) ?? titleOf({ name: "", message }), call: null, trace: trace || null, issue: known(issue) })),
    ].toSorted((a, b) => a.at - b.at);
    return { page: one.page, service: one.service, at: one.at - began, ms: one.ms, bad: one.broken > 0 || errors.length > 0 || did.some(({ call }) => call?.failed), trace: one.trace || null, issue: did.find(({ issue }) => issue)?.issue ?? null, did };
  });
  // What broke on the page they are still on is known before the page is.
  if (here?.page !== undefined) pages.push({ page: here.page, service: here.service, at: Math.max(0, here.since! - began), ms: null, bad: false, trace: null, issue: null, did: said.filter(({ operation, at }) => operation === "page.failed" && at >= here.since! && !views.some((view) => view.at + view.ms >= at)).map(({ at, issue, message, trace }) => ({ at: at - began, kind: "failed", says: issues.get(issue) ?? titleOf({ name: "", message }), call: null, trace: trace || null, issue: known(issue) })) });
  const last = pages.at(-1);
  if (last?.ms === null && last.did.length) Object.assign(last, { bad: true, issue: last.did.find(({ issue }) => issue)?.issue ?? null });

  const flow = await flowFor(input, by);
  const far = flow && (await wentTo(flow, visit, { env, from: began - 1_000, to: ended + 1_000 }, by));
  return {
    id: input.id, who: whoIs(stored.find(({ user }) => user)?.user ?? (here?.user ? identity("person", here.user, env) : "")), failedAt: far?.failedAt ?? null, error: stored.some(({ errors }) => errors > 0), done: far?.done ?? false, here: here !== undefined,
    from: first?.from ?? null, campaign: first?.campaign ?? "", device: first?.device ?? "", browser: first?.browser ?? "", system: first?.system ?? "", country: first?.country ?? "", language: first?.language ?? "", release: first?.release ?? "",
    began, closed: here ? null : ended - began, issue: pages.find(({ issue }) => issue)?.issue ?? null, pages, more: Math.max(0, views.length - MOST_SEEN),
  };
}
/** Whether it came to the end, and the step that failed for it. */
async function wentTo([key, flow]: readonly [string, Visited], visit: string, { env, from, to }: { env: string; from: number; to: number }, by: Actor) {
  const bounds = boundsOf(projectHere() ?? DEFAULT_PROJECT, { env, from, to }, by);
  const { sql, params } = sent(howFar(key, visit, bounds));
  const [row] = await query<{ reached: string; next: string | null }>(sql, { params, settings: FOLLOWING });
  if (!row) return { done: false, failedAt: null };
  const failed = flow.steps.find(({ on }) => on.key === row.next);
  return { done: row.reached === flow.steps.at(-1)!.name, failedAt: failed ? labelOf(failed) : null };
}
