import { type DeadlineJson, type FilterJson } from "../../sdk/json/index.ts";
import { type Bounds } from "./bounds.ts";
import { number, text, type Column } from "./column.ts";
import { EventRows, type Rows, type Tables } from "./events.ts";
import { condition } from "./match.ts";
import { refuse } from "./refused.ts";
import { every, join, name, raw, sql, type Sql } from "./sql.ts";
import { milliseconds, type Period } from "./time.ts";
import { lookup, type Events, type Field, type Flow, type Step } from "./vocabulary.ts";

const WHOLE = raw("ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING");

/** What is worked out for each thing, next to the fields of its start. */
export const DERIVED: ReadonlySet<string> = new Set(["state", "step", "waited", "took", "why"]);

/**
 * The things a flow follows, one row each.
 *
 * Every event of the flow, whatever its step, becomes one narrow line: which thing, which step, and when it worked or
 * failed (0 when it did not). The lines are sorted by thing, then read once from top to bottom. A join or a grouping
 * would hold every thing in memory. A sorted list holds the one being read, and ClickHouse can sort on disk.
 */
export class FlowRows implements Rows {
  readonly at = raw("_started");
  /** Fields of the start that somebody asked for. The others are never read. */
  readonly #carried = new Set<string>();
  #traced = false;
  /** Counting what started needs the start only. */
  #followed = false;

  constructor(
    readonly source: Flow,
    readonly bounds: Bounds,
    readonly tables: Tables,
  ) {}

  get trace() {
    this.#traced = true;
    return raw("_trace");
  }

  column = (field: string, at: string): Column => {
    if (!DERIVED.has(field)) return this.#ofStart(field, at);
    this.#followed = true;
    const spec = lookup(this.source.fields, field, at);
    const worked = raw(`_${field}`);
    if (isText(spec)) return text(spec, worked);
    return { ...number(spec, worked), ...(field === "took" ? { soFar: raw("_age") } : {}) };
  };

  #ofStart = (field: string, at: string): Column => {
    const spec = lookup(this.source.start.fields, field, at);
    if (field === this.source.by) return text(spec, raw("_id"));
    this.#carried.add(field);
    return isText(spec) ? text(spec, name(field)) : number(spec, name(field));
  };

  from(more: readonly Sql[] = []) {
    const conditions = this.source.scopes.flatMap(({ where, at }) => where.map((item, i) => condition(item, `${at}[${i}]`, { column: this.column, table: this.tables })));
    const { from, since = from } = this.bounds.time;
    const within = since < from ? [sql`_until >= ${from}`] : [];
    if (within.length) this.#followed = true;
    return sql`FROM (${this.#things()}) WHERE ${every([...within, ...conditions, ...more])}`;
  }

  heard() {
    return this.#events(this.source.start).heard();
  }

  /** What the definition says about the start: which steps to expect, and how long to wait. */
  #startIs = (filter: FilterJson, at: string) => condition(filter, at, { column: this.#ofStart, table: this.tables });
  #events = (source: Events, during: Period = this.bounds.time) => new EventRows(source, this.bounds, this.tables, during);

  // ── One line per event ───────────────────────────────────────────────────────────────────────────────────────────

  /** Where the starts are looked for. */
  get #starting() {
    const { from, to, since = from } = this.bounds.time;
    return { from: Math.min(from, since), to };
  }
  /** Steps are looked for until now: a thing that started in this period may have moved on after it. */
  get #sinceThen() {
    const { from, to } = this.#starting;
    return { from, to: Math.max(to, this.bounds.time.now) };
  }

  #started() {
    const start = this.#events(this.source.start, this.#starting);
    const id = start.column(this.source.by, "by").text!;
    const carried = [...this.#carried].map((field) => {
      const { text, value } = start.column(field, field);
      return sql`${text ?? value} AS ${name(`_${field}`)}`;
    });
    return sql`SELECT ${id} AS _id, 0 AS _n, ${start.at} AS _good, 0 AS _bad, '' AS _reason, ${join([sql`${start.trace} AS _from`, ...carried])} ${start.from([sql`${id} != ''`])}`;
  }

  /** The events of a step. Those that do not carry the id are found through one that an earlier signal carries too. */
  #happened({ name: step, on, at }: Step, n: number) {
    const events = this.#events(on, this.#sinceThen);
    const said = sql`if(${events.failed}, 0, ${events.at}) AS _good, if(${events.failed}, ${events.at}, 0) AS _bad, if(${events.failed}, ${events.reason}, '') AS _reason`;
    /** The fields of the start, empty on the lines of a step. */
    const nothing = join([raw("'' AS _from"), ...[...this.#carried].map((field) => sql`${raw(isText(lookup(this.source.start.fields, field, at)) ? "''" : "NULL")} AS ${name(`_${field}`)}`)]);
    const direct = sameId(this.source.start, this.source.by, on);
    if (direct) {
      const id = events.column(direct, at).text!;
      return sql`SELECT ${id} AS _id, ${raw(`${n}`)} AS _n, ${said}, ${nothing} ${events.from([sql`${id} != ''`])}`;
    }
    const link = linkTo(this.source, on, n - 1) ?? refuse(at, `"${step}" does not carry "${this.source.by}", and shares no id with an earlier step that does.`, "Give both a `field.id()` for the same one, such as the parcel an order was sent in.");
    const linking = this.#events(link.through, this.#sinceThen);
    const [here, there, id] = [events.column(link.here, at).text!, linking.column(link.there, at).text!, linking.column(link.id, at).text!];
    return sql`SELECT arrayJoin(_ids) AS _id, ${raw(`${n}`)} AS _n, _good, _bad, _reason, ${nothing} FROM (
      SELECT groupArrayIf(e._id, e._id != '') OVER same AS _ids, minIf(e._good, e._good > 0) OVER same AS _good, max(e._bad) OVER same AS _bad, argMax(e._reason, e._bad) OVER same AS _reason, row_number() OVER same AS _line FROM (
        SELECT ${here} AS _other, '' AS _id, ${said} ${events.from([sql`${here} != ''`])}
        UNION ALL SELECT ${there}, ${id}, 0, 0, '' ${linking.from([sql`${there} != ''`, sql`${id} != ''`])}
      ) AS e WINDOW same AS (PARTITION BY e._other ${WHOLE})) WHERE _line = 1 AND (_good > 0 OR _bad > 0)`;
  }

  // ── One row per thing ────────────────────────────────────────────────────────────────────────────────────────────

  #things(): Sql {
    if (!this.#followed) return this.#gathered([this.#started()], []);
    const { steps } = this.source;
    const { now } = this.bounds.time;
    // Knowing the state takes more fields of the start, so these are written before the start is.
    const expected = steps.map(({ when, at, optional }, i) => every([...(when ? [this.#startIs(when, `${at}.when`)] : []), raw(optional ? `_bad${i + 1} > 0` : "true")]));
    const deadlines = steps.map(({ within, at }) => (within ? this.#deadline(within, `${at}.within`) : raw("NULL")));
    /** One value per step, for the step a thing is at. */
    const atNext = (of: (i: number) => Sql, done: string) => sql`multiIf(${join([...steps.flatMap((_, i) => [raw(`_next = ${i + 1}`), of(i)]), raw(done)])})`;
    /** Steps beside each other are one stage. */
    let last = 0;
    const stage = steps.map(({ beside }) => (beside ? last : ++last));
    /** A later step that worked proves the earlier ones did, even when Vigie did not hear them. One beside it proves nothing. */
    const reached = (i: number) => raw(`(${steps.flatMap((_, j) => (j === i || stage[j]! > stage[i]! ? [`_good${j + 1} > 0`] : [])).join(" OR ")})`);
    // Of those beside each other that did not come, the one that failed says most, then the one that is late first.
    const soonest = (i: number) => { const { within } = steps[i]!; return within ? milliseconds(typeof within === "string" ? within : within.default) : Infinity; };
    const order = steps.map((_, i) => i).toSorted((a, b) => stage[a]! - stage[b]! || soonest(a) - soonest(b) || a - b);
    const alone = (i: number) => stage.indexOf(stage[i]!) === stage.lastIndexOf(stage[i]!);
    const missing = (i: number) => sql`${expected[i]!} AND NOT ${reached(i)}`;
    const places = [...new Set(stage)].flatMap((one) => { const here = order.filter((i) => stage[i] === one); return [...here.filter((i) => !alone(i)).flatMap((i) => [sql`${missing(i)} AND ${raw(`_bad${i + 1} > 0`)}`, raw(`${i + 1}`)]), ...here.flatMap((i) => [missing(i), raw(`${i + 1}`)])]; });

    const gathered = this.#gathered([this.#started(), ...steps.map((step, i) => this.#happened(step, i + 1))], steps.map((_, i) => raw(`minIf(e._good, e._n = ${i + 1} AND e._good > 0) OVER same AS _good${i + 1}, maxIf(e._bad, e._n = ${i + 1}) OVER same AS _bad${i + 1}, argMaxIf(e._reason, e._bad, e._n = ${i + 1}) OVER same AS _why${i + 1}`)));
    const next = sql`multiIf(${join([...places, raw("0")])})`;
    const latest = raw(`greatest(_started, ${steps.map((_, i) => `_good${i + 1}`).join(", ")})`);
    /** It waits since the step before it, not since one beside it. */
    const since = (i: number) => raw(`greatest(${["_started", ...steps.flatMap((_, j) => (stage[j]! < stage[i]! ? [`_good${j + 1}`] : []))].join(", ")}, 0)`);
    const waited = steps.some(({ beside }) => beside) ? sql`${now} - ${atNext(since, "_latest")}` : sql`${now} - _latest`;
    return sql`SELECT *,
        ${atNext((i) => sql`${steps[i]!.name}`, "''")} AS _step,
        multiIf(_next = 0, 'done', ${atNext((i) => raw(`_bad${i + 1} > 0`), "false")}, 'failed', ifNull(${waited} > ${atNext((i) => deadlines[i]!, "NULL")}, false), 'stuck', 'running') AS _state,
        if(_next = 0, NULL, ${waited}) AS _waited, if(_next = 0, _latest - _started, NULL) AS _took, ${now} - _started AS _age,
        multiIf(_next = 0, _latest, _state = 'failed', ${atNext((i) => raw(`_bad${i + 1}`), "0")}, ${now}) AS _until,
        if(_state = 'failed', ${atNext((i) => raw(`_why${i + 1}`), "''")}, '') AS _why
      FROM (SELECT *, ${next} AS _next, ${latest} AS _latest FROM (${gathered}))`;
  }

  /** One row per thing, out of its lines. A thing whose start is not in the period is left out. */
  #gathered(lines: readonly Sql[], progress: readonly Sql[]) {
    const kept = [...(this.#traced ? [["_from", "_trace"]] : []), ...[...this.#carried].map((field) => [`_${field}`, field])] as [string, string][];
    const columns = [raw("minIf(e._good, e._n = 0) OVER same AS _started"), ...kept.map(([from, to]) => sql`argMinIf(e.${name(from)}, e._good, e._n = 0) OVER same AS ${name(to)}`), ...progress];
    return sql`SELECT * FROM (SELECT e._id AS _id, ${join(columns)}, row_number() OVER same AS _line FROM (${join(lines, " UNION ALL ")}) AS e WINDOW same AS (PARTITION BY e._id ${WHOLE})) WHERE _line = 1 AND _started > 0`;
  }

  #deadline(within: DeadlineJson, at: string): Sql {
    if (typeof within === "string") return raw(String(milliseconds(within)));
    const cases = Object.entries(within.is).flatMap(([value, limit]) => [this.#startIs({ [within.by]: value }, `${at}.is`), raw(String(milliseconds(limit)))]);
    return cases.length ? sql`multiIf(${join([...cases, raw(String(milliseconds(within.default)))])})` : raw(String(milliseconds(within.default)));
  }
}

const isText = ({ kind }: Field) => kind === "text" || kind === "id" || kind === "choice";

/** The field of a signal that is the same id: the same name, or the same attribute under another name. */
function sameId(one: Events, id: string, other: Events): string | undefined {
  const { attribute } = lookup(one.fields, id, id);
  return other.fields[id]?.kind === "id" ? id : Object.keys(other.fields).find((field) => other.fields[field]!.kind === "id" && other.fields[field]!.attribute === attribute);
}

/** Only ids that signals declared count: what everything carries, such as the user, says nothing of being the same thing. */
function linkTo({ by, start, steps }: Flow, on: Events, before: number) {
  for (const through of [...steps.slice(0, before).map((step) => step.on).reverse(), start]) {
    const id = sameId(start, by, through);
    if (!id) continue;
    for (const here of on.declared) {
      const there = on.fields[here]!.kind === "id" && sameId(on, here, through);
      if (there && there !== id && through.declared.has(there)) return { through, here, there, id };
    }
  }
  return undefined;
}
