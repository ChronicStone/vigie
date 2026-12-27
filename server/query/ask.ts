import { type AskJson, type Data, type Labels, type NoData, type Value } from "../../sdk/json/index.ts";
import { halvesOf, otherOf } from "../lib/two.ts";
import { type Bounds } from "./bounds.ts";
import { type Column } from "./column.ts";
import { LABELS, measureOf } from "./measure.ts";
import { type Meter } from "./meter.ts";
import { refuse, Refused } from "./refused.ts";
import { rowsOf } from "./rows.ts";
import { join, raw, sql, type Sql } from "./sql.ts";
import { cut, moments, type Buckets } from "./time.ts";
import { agree } from "./unit.ts";

/** A question that makes sense, ready to be read. */
export type Prepared = (meter: Meter) => Promise<Data | NoData["because"]>;

const MOST_GROUPS = 1_000;
const MOST_LINES = 12;

type Line = { key: string; by: (string | number | boolean | null)[]; at: number; value: Value; of: number; rows: number; /** Of a metric from two: the halves that have no event here. */ lacks?: readonly number[]; /** Of A / B: there is no B here. */ bare?: boolean };
type Shape = { limit?: number; buckets?: Buckets; /** Only these groups. */ keys?: readonly string[] };

/** A number, one per group, or one per moment. */
export function prepareAsk(ask: AskJson, bounds: Bounds): Prepared {
  const { by = [], over, top } = ask;
  const buckets = over && cut(bounds.time, over, "over");
  const most = top ?? (buckets ? MOST_LINES : MOST_GROUPS);
  if (buckets && most * moments(buckets).length > 50_000) refuse("top", `${most} lines of ${moments(buckets).length} points is more than anyone can read.`, "Keep fewer groups, or use a longer step.");

  const halves = splitIn(ask);
  if (halves.length > 1 && ask.per) refuse("per", "This measures inside each request or run, and two metrics are not of the same one.", "Leave `per` out.");
  const measures = halves.map((half, i) => within(i, ask, () => measureOf(half.measure, rowsOf(half, bounds))));
  // Nothing less nothing is nothing. Nothing divided by nothing is no number.
  const countsToZero = !ask.dividedBy && measures.every((one) => one.countsToZero);
  const derived = measures.every((one) => one.derived);
  agree(ask, halves.map((half) => rowsOf(half, bounds).source.fields));
  /** What an answer with no number in it means. */
  const none: NoData["because"] = ask.dividedBy ? "nothing to divide by" : "nothing matched";
  const nothing = (matched: number, lines: readonly Line[] = []): NoData["because"] => (lines.length && lines.every(({ bare }) => bare) ? "nothing to divide by" : matched && !derived ? "not recorded" : none);
  const heardOf = async (meter: Meter, half: AskJson) => bounds.heard === true || (await meter.read(sql`SELECT 1 ${rowsOf(half, bounds).heard().from} LIMIT 1`, 1)).length > 0;
  /** A - B is said only where both were heard. Of A / B, one of them is enough to know that Vigie was there. */
  const isHeard = async (meter: Meter) => { const heard = await Promise.all(halves.map((half) => heardOf(meter, half))); return ask.minus ? heard.every(Boolean) : heard.some(Boolean); };
  const read = async (meter: Meter, shape: Shape, maxRows: number) => {
    if (halves.length === 1) return (await meter.read(write(ask, bounds, shape), maxRows)).map((row) => line(row, by.length));
    const lines = (await meter.read(writeTwo(ask, halves, measures, bounds, shape), maxRows)).map((row) => lineOfTwo(row, by.length, ask));
    // None of a half is a zero only where Vigie was hearing from it.
    const silent = await Promise.all(halves.map(async (half, i) => {
      if (!measures[i]!.countsToZero || !lines.some(({ lacks }) => lacks!.includes(i))) return () => false;
      if (!shape.buckets) { const heard = await heardOf(meter, half); return () => !heard; }
      const heard = await heardAt(meter, shape.buckets, half);
      return ({ at }: Line) => !heard.has(at);
    }));
    return lines.map((one) => (one.lacks!.some((i) => silent[i]!(one)) ? { ...one, value: null } : one));
  };
  const labels = labelsOf(ask, halves, bounds);

  /** Nothing matched. It is a zero only if Vigie was hearing from the app. */
  const absent = async (meter: Meter, zero: Data) => {
    if (!(await isHeard(meter))) return "silent";
    return countsToZero ? zero : none;
  };

  // Written once now, so that a mistake shows before anything is read.
  halves.forEach((half, i) => within(i, ask, () => write(half, bounds, {})));

  if (buckets) return (meter) => overTime(meter, buckets);
  if (by.length) return perGroup;
  return async (meter) => {
    const [found] = await read(meter, {}, 1);
    if (!found?.rows) return absent(meter, { shape: "one", value: 0, of: 0 });
    return found.value === null ? nothing(found.rows, [found]) : { shape: "one", value: found.value, of: found.of };
  };

  async function perGroup(meter: Meter): ReturnType<Prepared> {
    const lines = await read(meter, { limit: most + 1 }, most + 1);
    if (!lines.length) return absent(meter, { shape: "groups", groups: [], more: false });
    if (lines.every(({ value }) => value === null)) return nothing(lines.length, lines);
    return { shape: "groups", groups: lines.slice(0, most).map(({ by, value, of }) => ({ by: labels(by), value, of })), more: lines.length > most };
  }

  async function overTime(meter: Meter, cuts: Buckets): ReturnType<Prepared> {
    // Which lines to keep is decided over the whole period: a group does not come and go from one point to the next.
    const ranked = by.length ? await read(meter, { limit: most + 1 }, most + 1) : [{ key: "", by: [] }];
    const kept = ranked.slice(0, most);
    const more = ranked.length > most;
    const times = moments(cuts);
    const lines = kept.length ? await read(meter, { buckets: cuts, ...(more ? { keys: kept.map(({ key }) => key) } : {}) }, kept.length * times.length) : [];
    const found = new Map(lines.map((each) => [`${each.at} ${each.key}`, each]));

    const complete = kept.length > 0 && found.size === kept.length * times.length;
    const heard = complete ? new Set(times) : await bothHeardAt(meter, cuts);
    if (!heard.size) return "silent";
    if (lines.length ? lines.every(({ value }) => value === null) : !countsToZero) return nothing(lines.length, lines);

    const point = (at: number, key: string) => {
      const there = found.get(`${at} ${key}`);
      // A gap in the data is drawn as a gap. It is a zero only where Vigie was hearing from the app.
      const value = there ? there.value : countsToZero && heard.has(at) ? 0 : null;
      return { at, value, ...(at < bounds.time.from && { cut: true as const }), ...(at + cuts.step > bounds.time.now && { open: true as const }) };
    };
    return { shape: "time", step: cuts.step, series: kept.map(({ key, by }) => ({ by: labels(by), points: times.map((at) => point(at, key)) })), more };
  }

  async function bothHeardAt(meter: Meter, cuts: Buckets) {
    const [first, second] = await Promise.all(halves.map((half) => heardAt(meter, cuts, half)));
    return !second ? first! : ask.minus ? first!.intersection(second) : first!.union(second);
  }
  async function heardAt(meter: Meter, cuts: Buckets, half: AskJson) {
    const { from, at } = rowsOf(half, bounds).heard();
    return new Set((await meter.read(sql`SELECT DISTINCT ${bucket(at, cuts)} AS _t ${from}`, moments(cuts).length)).map(({ _t }) => Number(_t)));
  }
}

/** The halves of a metric from two others, each a question of its own, split alike. */
const splitIn = (ask: AskJson): AskJson[] => { const { from, where, measure, by, per } = ask; return otherOf(ask) ? halvesOf(ask).map((half) => ({ from: half.from, measure: half.measure, ...(half.where && { where: half.where }), ...(by && { by }) })) : [{ from, where, measure, by, per }]; };
/** What is wrong with the second half says that it is there. */
function within<T>(i: number, { dividedBy }: AskJson, run: () => T): T {
  if (!i) return run();
  try {
    return run();
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    const { at, says, fix } = error.problem;
    return refuse([dividedBy ? "dividedBy" : "minus", at].filter(Boolean).join("."), says, fix);
  }
}

const bucket = (at: Sql, { step }: Buckets) => sql`intDiv(${at}, ${raw(String(step))}) * ${raw(String(step))}`;

function write(ask: AskJson, bounds: Bounds, { limit, buckets, keys }: Shape): Sql {
  const rows = rowsOf(ask, bounds);
  const measure = measureOf(ask.measure, rows);
  const groups = (ask.by ?? []).map((field, i) => labelled(rows.column(field, `by[${i}]`), field, `by[${i}]`));
  const key = groups.length ? sql`concatWithSeparator('\u001F', ${join(groups.map(({ value }) => sql`ifNull(toString(${value}), '')`))})` : raw("''");
  const named = groups.map(({ value }, i) => sql`${value} AS ${raw(`_g${i}`)}`);
  const names = [...(buckets ? ["_t"] : []), ...groups.map((_, i) => `_g${i}`)];
  const grouped = names.length ? raw(`GROUP BY ${names.join(", ")}`) : raw("");
  const measured = sql`${measure.value} AS _value, ${measure.of} AS _of, count() AS _rows`;
  const order = limit ? sql`ORDER BY _value DESC NULLS LAST, ${raw(names.join(", "))} LIMIT ${raw(String(limit))}` : raw("");
  const moment = buckets && bucket(rows.at, buckets);

  if (!ask.per) {
    const select = join([...(moment ? [sql`${moment} AS _t`] : []), ...named, ...(groups.length ? [sql`${key} AS _key`] : []), measured]);
    return sql`SELECT ${select} ${rows.from(keys ? [among(key, keys)] : [], buckets?.step ?? 0)} ${grouped} ${order}`;
  }

  const unit = rows.unit?.(ask.per) ?? refuse("per", `What a flow follows is not inside a ${ask.per}.`);
  if (ask.measure !== "count" && ("share" in ask.measure || "min" in ask.measure)) refuse("per", "This keeps the highest one, and for this metric the highest is not the worst.", "Use count, uniq, sum, avg, max, p50, p95 or p99.");
  const inside = join([sql`${unit} AS _unit`, ...(moment ? [sql`min(${moment}) AS _t`] : []), ...named, ...(groups.length ? [sql`any(${key}) AS _key`] : []), measured]);
  const each = sql`SELECT ${inside} ${rows.from(keys ? [among(key, keys)] : [])} ${raw(`GROUP BY ${["_unit", ...groups.map((_, i) => `_g${i}`)].join(", ")}`)}`;
  // An event that is in no request still matched, so it is not a zero either.
  const outside = raw([...names.map((name) => `u.${name} AS ${name}`), ...(groups.length ? ["any(u._key) AS _key"] : []), "maxIf(u._value, u._unit != '') AS _value, sumIf(u._of, u._unit != '') AS _of, sum(u._rows) AS _rows"].join(", "));
  return sql`SELECT ${outside} FROM (${each}) AS u ${grouped} ${order}`;
}

/**
 * Both halves in one statement, side by side, so that the highest of a thousand groups are the highest of A / B and not of A.
 * What a half did not say is a zero when it counts, and nothing otherwise.
 */
function writeTwo({ dividedBy, percent }: AskJson, halves: readonly AskJson[], measures: readonly { countsToZero: boolean }[], bounds: Bounds, { limit, buckets, keys }: Shape): Sql {
  const groups = (halves[0]!.by ?? []).map((_, i) => `_g${i}`);
  const names = [...(buckets ? ["_t"] : []), ...(groups.length ? ["_key"] : [])];
  // A route is written in one way where requests are kept and in another where jobs are.
  const sides = halves.map((half, i) => sql`SELECT ${raw([...names.map((name) => `h.${name} AS ${name}`), ...groups.map((name) => `CAST(h.${name} AS Nullable(String)) AS ${name}`), `CAST(h._value AS Nullable(Float64)) AS _value, toUInt64(h._of) AS _of, h._rows AS _rows, ${i} AS _half`].join(", "))} FROM (${write(half, bounds, { buckets, keys })}) AS h`);
  const half = (i: number) => `if(sumIf(s._rows, s._half = ${i}) = 0, ${measures[i]!.countsToZero ? "0" : "NULL"}, anyIf(s._value, s._half = ${i}))`;
  const value = dividedBy ? `${percent ? "100 * " : ""}${half(0)} / nullIf(${half(1)}, 0)` : `${half(0)} - ${half(1)}`;
  const select = [...names.map((name) => `s.${name} AS ${name}`), ...groups.map((name) => `any(s.${name}) AS ${name}`), `${value} AS _value`, ...[0, 1].flatMap((i) => [`sumIf(s._of, s._half = ${i}) AS _of${i}`, `sumIf(s._rows, s._half = ${i}) AS _rows${i}`]), `${half(1)} AS _second`].join(", ");
  return sql`SELECT ${raw(select)} FROM (${sides[0]!} UNION ALL ${sides[1]!}) AS s ${raw(names.length ? `GROUP BY ${names.map((name) => `s.${name}`).join(", ")}` : "")} ${raw(limit ? `ORDER BY _value DESC NULLS LAST, ${names.join(", ")} LIMIT ${limit}` : "")}`;
}

const among = (key: Sql, keys: readonly string[]) => sql`${key} IN (${join(keys.map((each) => sql`${each}`))})`;

function labelled(column: Column, field: string, at: string) {
  if (!(LABELS as readonly string[]).includes(column.kind)) refuse(at, `"${field}" is a ${column.kind}: nearly every event has its own, so there would be as many groups as events.`, "Group by a text, an id, a choice, a flag or a number.");
  return column;
}

function line(row: Record<string, unknown>, groups: number): Line {
  const of = Number(row._of);
  // Measured on nothing: ClickHouse may still say 0.
  const value = of === 0 || row._value === null ? null : Number(row._value);
  return { key: String(row._key ?? ""), by: Array.from({ length: groups }, (_, i) => row[`_g${i}`] as Line["by"][number]), at: Number(row._t ?? 0), value, of, rows: Number(row._rows) };
}

/** Of A / B, how many were measured is how many B are: three failures of two hundred requests are said of two hundred. Of A - B, those of A. */
function lineOfTwo(row: Record<string, unknown>, groups: number, { dividedBy }: AskJson): Line {
  const [rows, ofs] = [[Number(row._rows0), Number(row._rows1)], [Number(row._of0), Number(row._of1)]];
  const read = line({ ...row, _of: 1, _rows: 0 }, groups);
  return { ...read, of: ofs[dividedBy ? 1 : 0]!, rows: rows[0]! + rows[1]!, lacks: [0, 1].filter((i) => !rows[i]), bare: Boolean(dividedBy) && !Number(row._second ?? 0) };
}

/** What a group is called, by someone who may see that much. It says who someone is when either half says so. */
function labelsOf(ask: AskJson, halves: readonly AskJson[], bounds: Bounds) {
  const { by = [] } = ask;
  const sides = halves.map((half, at) => { const rows = rowsOf(half, bounds); return by.map((field, i) => within(at, ask, () => rows.column(field, `by[${i}]`))); });
  const columns = by.map((_, i) => sides.map((side) => side[i]!).find(({ personal }) => personal) ?? sides[0]![i]!);
  return (values: Line["by"]): Labels => Object.fromEntries(by.map((field, i) => [field, values[i] === null ? null : shown(columns[i]!, String(values[i]), bounds)]));
}

/** An identity, or its alias. */
export const shown = <T>({ personal }: Pick<Column, "personal">, value: T, { sees }: Bounds): T | string => (personal && value !== null && sees.people !== "shown" ? sees.people(String(value), personal) : value);
