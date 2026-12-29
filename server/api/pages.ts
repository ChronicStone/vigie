import { issueSql } from "../state/grouping.ts";
import { query } from "../lib/clickhouse.ts";
import { readable } from "../state/readable.ts";
import { bucketOf, bucketTimes, HttpError, MS, type ScopeInput, scopeOf, scopeParams, where } from "./http.ts";
import { titleOf } from "./issues.ts";
import { type IssueDb } from "./reliability.ts";
import { FEWEST, linedOn, momentsFor } from "./routes.ts";

/** What people saw, from the browser part of @vigiejs/web. A figure is what three people in four have or better, as Google counts it. */
const fact = (name: string) => `toFloat64OrNull(LogAttributes['${name}'])`;
const VIEW = `Operation = 'page.viewed'`;
const VIEW_ID = "LogAttributes['page.view']";
/** What is an issue, and no more: a file of somebody else that a blocker held back is said, and is no error of the page. */
const BROKE = "Operation IN ('page.failed', 'page.asset_failed') AND Fingerprint != ''";
const PRESS = fact("vitals.inp");
const PAINT = fact("vitals.lcp");
const SHIFT = fact("vitals.cls");
const three = (value: string) => `quantileTDigest(0.75)(${value})`;

/** Beyond these, people notice: the limits of Google for the same three. */
export const LIMITS = { press: 200, paint: 2_500, shift: 0.1 } as const;
export type Vital = keyof typeof LIMITS;
type Side = { version: string; at: number; views: number; failed: number; press: number | null; paint: number | null; shift: number | null };
/** What the verdict was read from, where that is not the whole period: `failed` is a share of its views. */
export type Lately = Pick<Side, "version" | "failed" | "press" | "paint" | "shift">;
export type PageFault = "errors" | Vital;
const RANK: readonly PageFault[] = ["errors", "press", "paint", "shift"];

const hasFault = (side: Side, fault: PageFault) => (fault === "errors" ? side.failed >= 3 && side.failed / side.views >= 0.01 : (side[fault] ?? 0) > LIMITS[fault]);
/**
 * What is wrong with a page now, and the release it came with. Now is its newest version, when enough people saw that one:
 * what it did this morning must not hide it.
 */
export function pageFault(versions: readonly Side[], all: Side) {
  const [newest, ...older] = versions.filter(({ views }) => views >= FEWEST).toSorted((a, b) => b.at - a.at);
  const now = newest ?? all;
  if (now.views < FEWEST) return { fault: null, since: null, now: all, before: null };
  const fault = RANK.find((one) => hasFault(now, one)) ?? null;
  const before = older[0] ?? null;
  return { fault, since: fault && before && !hasFault(before, fault) ? { version: now.version, at: now.at } : null, now, before };
}
/** Every figure is of the whole period, as its chart is. Only what is wrong is of the newest release: `now` is that one, named. */
function figuresOf(all: Side, { fault, now }: Pick<ReturnType<typeof pageFault>, "fault" | "now">) {
  const of = ({ views, failed, press, paint, shift }: Side) => ({ failed: failed / views, press, paint, shift });
  return { views: all.views, ...of(all), fault, now: fault && now.version !== "" && now.views < all.views ? { version: now.version, ...of(now) } satisfies Lately : null };
}

const SIDE = `count() AS views, countIf(broken) AS failed, ${three("press")} AS press, ${three("paint")} AS paint, ${three("shift")} AS shift`;
/** The views, with whether something broke in each. */
/** What only a page says of its version is not believed, and is still what it said. */
const VERSION = "if(ServiceVersion != '', ServiceVersion, LogAttributes['page.version'])";
const viewsIn = (scope: ReturnType<typeof scopeOf>, only = "") => `SELECT Timestamp, ServiceName, ${VERSION} AS Version, Route, TraceId, LogAttributes, ${PRESS} AS press, ${PAINT} AS paint, ${SHIFT} AS shift, ${VIEW_ID} IN (SELECT ${VIEW_ID} FROM logs WHERE ${where(scope)} AND ${BROKE}) AS broken FROM logs WHERE ${where(scope)} AND ${VIEW}${only}`;

export async function pageList(input: ScopeInput) {
  const scope = scopeOf(input);
  const rows = await query<Side & { service: string; page: string }>(`SELECT ServiceName AS service, Route AS page, Version AS version, ${MS("min(Timestamp)")} AS at, ${SIDE} FROM (${viewsIn(scope)}) GROUP BY GROUPING SETS ((service, page, version), (service, page))`, { params: scopeParams(scope) });
  // The line without a version is all of them. An app that says no version has two of those, which are the same.
  const pages = [...Map.groupBy(rows, ({ service, page }) => `${service} ${page}`)].map(([id, sides]) => {
    const all = sides.toSorted((a, b) => b.views - a.views || a.version.length - b.version.length)[0]!;
    const versions = sides.filter(({ version }) => version !== "");
    const verdict = pageFault(versions, all);
    return { id, service: all.service, page: all.page, ...figuresOf(all, verdict), since: verdict.since };
  });
  const rank = (fault: PageFault | null) => (fault ? RANK.length - RANK.indexOf(fault) : 0);
  return { rows: pages.toSorted((a, b) => rank(b.fault) - rank(a.fault) || b.views - a.views), services: new Set(pages.map(({ service }) => service)).size };
}
export type PageRow = Awaited<ReturnType<typeof pageList>>["rows"][number];

/** Two of them are the same words for every app, so they are called by what they are, and by where. */
function brokeNamed(issue: IssueDb) {
  if (issue.name === "FileNotLoaded") return "Missing file";
  if (issue.name !== "HydrationMismatch") return titleOf(issue);
  const component = /^\s*at ([\w$]+) \(/m.exec(issue.stack ?? "")?.[1];
  return component ? `Hydration, <${component}>` : "Hydration";
}

const MOST_ROWS = 5;
type Named = { name: string; n: number; value: number | null; version: string };

const MINE = " AND ServiceName = {service:String} AND Route = {page:String}";
/** How often one page was seen, and when it was last. Nobody at all is a 404. */
export async function pageSeen({ service, page, ...input }: ScopeInput & { service: string; page: string }) {
  const scope = scopeOf(input, 60);
  const [{ seen, last } = { seen: 0, last: 0 }] = await query<{ seen: number; last: number }>(`SELECT count() AS seen, ${MS("max(Timestamp)")} AS last FROM logs WHERE ${where(scope)} AND ${VIEW}${MINE}`, { params: { ...scopeParams(scope), service, page } });
  if (!seen) throw new HttpError(404, "Nobody saw this page in this period.");
  return { seen, last };
}

export async function onePage(input: ScopeInput & { service: string; page: string }) {
  const { service, page } = input;
  const { seen, last } = await pageSeen(input);
  const scope = scopeOf(input, momentsFor(seen));
  const params = { ...scopeParams(scope), service, page };
  const views = viewsIn(scope, MINE);
  const sides = await query<Side>(`SELECT Version AS version, ${MS("min(Timestamp)")} AS at, ${SIDE} FROM (${views}) GROUP BY GROUPING SETS ((version), ())`, { params });
  const all = sides.toSorted((a, b) => b.views - a.views || a.version.length - b.version.length)[0]!;
  const verdict = pageFault(sides.filter(({ version }) => version !== ""), all);
  const { fault, since, before } = verdict;
  const was = (side: Side | null) => side && { press: side.press, paint: side.paint, shift: side.shift, failed: side.failed / side.views };

  /** The names of one kind, those that weigh most first. `value`: what the figure is for them. */
  const named = (name: string, value: string, order = "n DESC", which = "1") => query<Named>(`SELECT LogAttributes['${name}'] AS name, countIf(${which}) AS n, ${three(value)} AS value, argMin(Version, Timestamp) AS version FROM (${views}) WHERE name != '' GROUP BY name HAVING n > 0 ORDER BY ${order} LIMIT ${MOST_ROWS}`, { params });
  const half = (name: string) => `quantile(0.5)(${fact(name)})`;
  const [series, releases, pressed, scripts, largest, moved, came, visitors, ignored, issues, [load], [server], [example]] = await Promise.all([
    query<{ t: number } & Omit<Side, "version" | "at">>(`SELECT ${bucketOf("Timestamp")} AS t, ${SIDE} FROM (${views}) GROUP BY t`, { params }),
    query<{ version: string; at: number }>(`SELECT ${VERSION} AS version, ${MS("min(Timestamp)")} AS at FROM logs WHERE ${where(scope)} AND ServiceName = {service:String} AND version != '' GROUP BY version ORDER BY at`, { params }),
    named("vitals.inpElement", "press", "n DESC, value DESC", fault === "press" ? `press > ${LIMITS.press}` : "1"),
    named("vitals.inpScript", fact("vitals.inpScriptMs"), "value DESC"),
    named("vitals.lcpElement", "paint"),
    named("vitals.clsElement", "shift"),
    named("page.from", "paint"),
    query<{ name: string; n: number; press: number | null; paint: number | null; shift: number | null; failed: number }>(`SELECT LogAttributes['page.device'] AS name, ${SIDE.replace("count() AS views", "count() AS n")} FROM (${views}) WHERE name != '' GROUP BY name ORDER BY n DESC`, { params }),
    query<{ name: string; reason: string; n: number }>(`SELECT LogAttributes['click.on'] AS name, LogAttributes['reason'] AS reason, count() AS n FROM logs WHERE ${where(scope)} AND Operation = 'page.click_ignored'${MINE} AND name != '' GROUP BY name, reason ORDER BY n DESC LIMIT ${MOST_ROWS}`, { params }),
    // The views of the chart, each under what broke it first: so they add up to it, however much broke in one view.
    query<{ fp: string; n: number }>(`SELECT arrayJoin(met) AS fp, countIf(fp = first) AS n FROM (${views}) AS seen INNER JOIN (SELECT ${VIEW_ID} AS view, argMin(${issueSql(scope.env)}, Timestamp) AS first, groupUniqArray(${issueSql(scope.env)}) AS met FROM logs WHERE ${where(scope)} AND ${BROKE} GROUP BY view) AS broke ON seen.${VIEW_ID} = broke.view GROUP BY fp ORDER BY n DESC, count() DESC`, { params }),
    query<Record<"first" | "ttfb" | "html" | "scriptsStart" | "scriptsEnd" | "fileStart" | "fileEnd" | "hydrationStart" | "hydration" | "largest" | "firstPaint", number | null> & { n: number; file: string }>(
      `SELECT count() AS n, ${half("vitals.ttfb")} AS ttfb, ${half("load.htmlEnd")} AS html, ${half("load.scriptsStart")} AS scriptsStart, ${half("load.scriptsEnd")} AS scriptsEnd, topKIf(1)(LogAttributes['load.largestFile'], LogAttributes['load.largestFile'] != '')[1] AS file, ${half("load.largestStart")} AS fileStart, ${half("load.largestEnd")} AS fileEnd, ${half("hydration.start")} AS hydrationStart, ${half("hydration.ms")} AS hydration, ${half("vitals.fcp")} AS firstPaint, quantile(0.5)(paint) AS largest FROM (${views}) WHERE paint IS NOT NULL`,
      { params },
    ),
    query<{ n: number; data: number | null; render: number | null; stream: number | null; cached: number; loader: string; loaderMs: number | null }>(`SELECT count() AS n, ${half("ssr.loadMs")} AS data, ${half("ssr.renderMs")} AS render, ${half("ssr.streamMs")} AS stream, countIf(LogAttributes['ssr.cache'] = 'hit') / count() AS cached, topKIf(1)(LogAttributes['ssr.slowestLoader'], LogAttributes['ssr.slowestLoader'] != '')[1] AS loader, ${half("ssr.slowestLoaderMs")} AS loaderMs FROM logs WHERE ${where(scope)} AND Kind = 'request' AND Method = 'GET'${MINE} AND (mapContains(LogAttributes, 'ssr.renderMs') OR mapContains(LogAttributes, 'ssr.cache'))`, { params }),
    // One real load: the one in the middle, so that it looks like most.
    query<{ trace: string; at: number }>(`SELECT TraceId AS trace, ${MS("Timestamp")} AS at FROM (${views}) WHERE paint IS NOT NULL AND TraceId != '' ORDER BY abs(paint - (SELECT quantile(0.5)(paint) FROM (${views}))) LIMIT 1`, { params }),
  ]);

  const times = bucketTimes(scope);
  const lined = linedOn(times);
  const line = (read: (row: (typeof series)[number]) => number | null) => lined(series, read, null as number | null);
  const shown = issues.slice(0, MOST_ROWS);
  const known = new Map(shown.map(({ fp }) => [fp, readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE fingerprint = ?").get(fp)]));
  const share = (rows: Named[]) => {
    const total = rows.reduce((sum, { n }) => sum + n, 0);
    // A version is worth saying when the thing came with it, and is no news when it was always there.
    return rows.map(({ version, ...row }) => ({ ...row, share: row.n / total, since: since && version === since.version && before ? version : null }));
  };
  return {
    service, page, ...figuresOf(all, verdict), since,
    /** When it was seen last. */
    last,
    before: since && was(before),
    /** The release that is judged, when it came and how the one before it did, whether it brought what is wrong or not. */
    release: verdict.now.version !== "" && before ? { version: verdict.now.version, at: verdict.now.at, ...was(verdict.now)!, before: was(before)! } : null,
    start: times[0] ?? scope.from, step: scope.bucket * 1000,
    series: { views: lined(series, (row) => row.views, 0), failed: lined(series, (row) => row.failed, 0), press: line((row) => row.press), paint: line((row) => row.paint), shift: line((row) => row.shift) },
    releases: releases.filter(({ at }) => at > scope.from + scope.bucket * 1000),
    clicks: share(pressed), scripts: share(scripts), largest: share(largest), moved: share(moved), from: share(came), visitors, ignored,
    issues: shown.flatMap(({ fp, n }) => { const issue = known.get(fp); return issue ? [{ fp, n, title: brokeNamed(issue) }] : []; }),
    otherIssues: issues.length > MOST_ROWS ? { count: issues.length - MOST_ROWS, n: issues.slice(MOST_ROWS).reduce((sum, { n }) => sum + n, 0) } : null,
    load: load && load.n > 0 && load.largest !== null ? { ...load, largest: load.largest } : null,
    server: server && server.n > 0 ? server : null,
    trace: example?.trace ?? null, loadedAt: example?.at ?? null,
  };
}
export type OnePage = Awaited<ReturnType<typeof onePage>>;
