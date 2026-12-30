import { type IdJson, type TextJson } from "../../sdk/json/index.ts";
import { GOES_ON } from "../answers/tries.ts";
import { type Bounds } from "./bounds.ts";
import { number, text, type Column } from "./column.ts";
import { EventRows, type Rows, type Tables } from "./events.ts";
import { condition, isSqlJson } from "./match.ts";
import { refuse } from "./refused.ts";
import { every, join, raw, sql, type Sql } from "./sql.ts";
import { milliseconds, type Period } from "./time.ts";
import { isVisitFact, type VISIT_FACTS, VISIT_SQL } from "./visit-facts.ts";
import { type Events, lookup, type Journey, type JourneyStep } from "./vocabulary.ts";

/** What is worked out of each one. What else it has, such as its service, comes from its first step. */
export const WORKED_OUT: ReadonlySet<string> = new Set(["step", "state", "transition", "waited", "duration", "why", "reached", "next"]);
/** When it began again after something ended it, each time, in milliseconds. For the page of one of them. */
export const AGAIN = "began.again";

/** Above so many lines in the period, those that began again are not looked for: it is all read as if each had one round. */
export const MOST_FOLLOWED_AGAIN = 2_000_000;

const DAY = 86_400_000;
/** What one visit did, in order. Nobody does more of these in a day, and a robot that does says nothing. */
const MOST = 1_000;
/** Somebody who read a page this short a time ago may still be there. */
const STILL = 30 * 60_000;
/** Longer than nearly any visit: one that began before midnight must not be taken for another one after it. */
const LONG = 2 * 3_600_000;
const dayOf = (time: number) => sql`toDate(fromUnixTimestamp64Milli(${time}), 'UTC')`;
/** Where the lines of the days that are over have what is known of a visit. */
const COLUMN = { from: "`From`", campaign: "Campaign", source: "Source", medium: "Medium", country: "Country", device: "Device", browser: "Browser", system: "System", language: "Language", arrived: "Arrived", saw: "Saw" } as const satisfies Record<keyof typeof VISIT_FACTS, string>;
const FACTS = Object.keys(COLUMN) as (keyof typeof COLUMN)[];
const either = (conditions: readonly Sql[]) => (conditions.length ? sql`(${join(conditions, " OR ")})` : raw("false"));
const chosen = (cases: readonly (readonly [Sql, Sql])[], otherwise: Sql) => (cases.length ? sql`multiIf(${join([...cases.flat(), otherwise])})` : otherwise);

/** Somebody stopped it, or chose to leave its failure: it did not go through. */
const LEFT = ["CANCELLED", "IGNORED"];
/** One that is stuck began before the period: this long, for a flow whose steps may take `whole` together. */
export const lookBack = (steps: Journey["journey"]["steps"]) => Math.min(30, Math.max(7, Math.ceil((2 * steps.reduce((sum, { within }) => sum + (within ? milliseconds(within) : 0), 0)) / DAY))) * DAY;

type Part = { of: number; n: number };
/** `w`: which of the ways to do a step it is. The first of each has the number of its step. */
type Step = { n: number; w: number; json: JourneyStep["json"]; rows: EventRows; /** What says which one this is of, when the step says it. */ id?: Sql; good: Sql; when: Sql; light: Sql };

function stepsOf(source: Journey, bounds: Bounds, tables: Tables, during: Period): Step[] {
  let more = Math.max(...source.steps.map(({ n }) => n));
  return source.steps.map(({ n, on, json }, i) => {
    const rows = new EventRows(on, bounds, tables, during);
    const { all, light } = rows.conditions();
    // Whoever asks for those that failed wants them, and to him they are what should happen.
    const judged = [json.on.only, json.where].every((where) => !where || !["outcome", "status", "error"].some((name) => name in where));
    // A run that waits, that will be tried again or that somebody stopped has not done its step, and one that does not say how it went is no proof of it.
    const [type, outcome] = [rows.attribute("taskOutcome.type"), rows.attribute("outcome")];
    const settled = on.store === "tasks" && !source.journey.before ? [sql`${type} NOT IN (${join([...GOES_ON, ...LEFT].map((one) => sql`${one}`))})`, ...(judged ? [sql`(${outcome} != '' OR ${type} IN ('DONE', 'SKIP'))`] : [])] : [];
    return { n, w: source.steps[i - 1]?.n === n ? ++more : n, json, rows, id: json.id ? idOf(json.id, rows) : source.journey.ids && idAmong(source.journey.ids, rows), good: judged ? sql`NOT ${rows.failed}` : raw("true"), when: every([...all, ...settled]), light: every(light) };
  });
}
/** Which visit, or which person, an event says it is of. */
const visitorOf = ({ follow }: Journey["journey"], rows: EventRows) => rows.attribute(follow === "user" ? "user.id" : "page.visit");
/** Whether something that is a step does not say whose it is, and is known by what caused it. */
const isTied = ({ follow }: Journey["journey"], steps: readonly Step[]) =>
  follow === "user" ? false
  : follow === "visit" ? steps.some(({ rows }) => !rows.isOfPage)
  // An order is looked for by the names its id has: one event may carry it, and the next one of the same step may not.
  : steps.some(({ id }) => id) && steps.some(({ json }) => !json.id);

/**
 * Steps that follow one another, one row for each thing or each visit that began.
 *
 * Every event that is a step becomes one narrow line: whose, which step, when, and whether it worked. All of those of one
 * table are found in one reading of it. A line that does not say whose it is, such as a job that a request asked for, is tied
 * to the one that caused it by the first trace: `cause.root_id` is carried from the request to the last job of the chain.
 */
export class JourneyRows implements Rows {
  readonly #steps: Step[];
  readonly #many: boolean;
  readonly #carried = new Set<string>();
  #followed = false;
  #traced = false;
  /** Somebody asks which one it is, or why it failed. Both are texts, which take more place than all the rest. */
  #named = false;
  #explained = false;
  /** Somebody asks which ones got stuck in the period, whenever they began. Each is counted when it did. */
  readonly #turns: boolean;
  /** Somebody asks where a visit went after its last step. */
  #goes = false;
  /** Somebody asks which visit it is, or what is known of it: where it came from, its country. That is said by its own line. */
  #told = false;
  readonly #facts = new Set<keyof typeof VISIT_FACTS>();
  /** Something ends these, so one of them may begin again. */
  readonly #hasRounds: boolean;
  /** One of these may begin again, and there are too many to look for it. */
  readonly isTooLong: boolean;
  /** Somebody asks when it began again, each time. */
  #begun = false;
  get at() { return raw(this.#turns ? "_turned" : "_started"); }

  constructor(
    readonly source: Journey,
    readonly bounds: Bounds,
    readonly tables: Tables,
  ) {
    this.#many = source.journey.follow === "visit" || source.journey.follow === "user";
    this.#turns = source.scopes.some(({ where }) => where.some((one) => !isSqlJson(one) && "transition" in one));
    this.#steps = stepsOf(source, bounds, tables, this.#during());
    this.isTooLong = this.#ends && this.#size() > MOST_FOLLOWED_AGAIN;
    this.#hasRounds = this.#ends && !this.isTooLong;
  }

  get #ends() { return this.#steps.some(({ json }) => json.ends); }
  /** How many lines there are to read, by whole days: they were counted a while ago. */
  #size(): number {
    const { from, to } = this.#during();
    return Object.entries(this.source.journey.lines?.[this.bounds.environment] ?? {}).reduce((sum, [day, n]) => sum + (Number(day) >= Math.floor(from / DAY) && Number(day) * DAY < to ? n : 0), 0);
  }

  get trace() {
    this.#traced = true;
    return raw("_trace");
  }

  /** Which visit each one is, as `cityHash64` of its name. */
  get visit() {
    this.#told = true;
    return raw("_visit");
  }

  column = (field: string, at: string): Column => {
    const spec = lookup(this.source.fields, field, at);
    if (isVisitFact(field) && this.source.journey.follow === "visit") {
      this.#told = true;
      this.#facts.add(field);
      return text(spec, raw(`_is_${field}`));
    }
    if (field === "id") {
      this.#named = true;
      return text(spec, raw("_id"));
    }
    if (field === AGAIN) {
      this.#begun = true;
      // Not looked for is not known, and never "it did not".
      return text(spec, raw(this.#hasRounds ? "_again" : "CAST(NULL, 'Nullable(String)')"));
    }
    if (field === "why" || field === "next") this.#explained = true;
    if (this.#many && this.#explained) this.#goes = true;
    // When it came to one step, for the page of one of them.
    if (field.startsWith("at.")) {
      this.#followed = true;
      const { n } = this.#steps.find(({ json }) => `at.${json.name}` === field)!;
      return number(spec, raw(this.#many ? `nullIf(_came[${n}].2, 0)` : `nullIf(_good${n}, 0)`));
    }
    if (!WORKED_OUT.has(field)) {
      this.#carried.add(field);
      return text(spec, raw(`_${field}`));
    }
    this.#followed = true;
    if (field === "transition") return this.#turns ? text(spec, raw("_transition")) : refuse(at, "`transition` says which ones are counted.", 'Write it in `where`: { transition: "stuck" }.');
    if (spec.kind === "duration") return { ...number(spec, raw(`_${field}`)), ...(field === "duration" && !this.#many ? { soFar: raw("_age") } : {}) };
    return text(spec, raw(`_${field}`));
  };

  from(more: readonly Sql[] = []) {
    const conditions = this.source.scopes.flatMap(({ where, at }) => where.map((item, i) => condition(item, `${at}[${i}]`, { column: this.column, table: this.tables })));
    const { from, to, since = from } = this.bounds.time;
    // Those under way are looked for before the period: they began then, and were not over.
    const began = this.#turns ? [raw("_turned > 0")] : since < from && !this.#many ? [raw("_started > 0"), sql`_until >= ${from}`, sql`_started < ${to}`] : [sql`_started >= ${from}`, sql`_started < ${to}`];
    if (since < from) this.#followed = true;
    // Read from the events themselves, with all that they carry, a month of a big app is more than the store can hold.
    if (!this.source.journey.kept && this.source.journey.filling && this.#followed && to - from > 8 * DAY) refuse("", `The steps of this flow are being gathered: ${this.source.journey.filling}.`, "Ask for the last 7 days, or again in a few minutes.");
    return sql`FROM (${this.#many ? this.#gone() : this.#things()}) WHERE ${every([...began, ...conditions, ...more])}`;
  }

  /** With what is known of each visit, from its line: it may have begun a while before the first step. */
  #known(visits: Sql, { from, to }: Period): Sql {
    if (!this.#facts.size) return visits;
    return sql`SELECT * FROM (${visits}) AS went LEFT ANY JOIN (SELECT cityHash64(Visit) AS _visit, ${raw([...this.#facts].map((fact) => `${VISIT_SQL[fact]} AS _is_${fact}`).join(", "))} FROM visits FINAL PREWHERE Environment = ${this.bounds.environment} AND Day >= ${dayOf(from)} - 1 AND Day <= ${dayOf(to)} WHERE Views > 0) AS facts USING (_visit)`;
  }

  heard() {
    return new EventRows(this.source.steps[0]!.on, this.bounds, this.tables).heard();
  }

  /** Steps are looked for after the period too: one that began in it may have gone on. A visit is over in a day. */
  #during({ from, to }: Period = this.bounds.time): Period {
    const { now, since = from } = this.bounds.time;
    const { follow, within } = this.source.journey;
    if (follow === "visit") return { from, to: Math.max(to, Math.min(now, to + Math.min(DAY, within ? milliseconds(within) : DAY))) };
    if (follow === "user" && within) return { from, to: Math.max(to, Math.min(now, to + milliseconds(within))) };
    return { from: this.#many ? from : Math.min(from, since, ...(this.#turns ? [from - lookBack(this.source.journey.steps)] : [])), to: Math.max(to, now) };
  }

  // ── One line for each event ──────────────────────────────────────────────────────────────────────────────────────────

  /** Only the first step when nothing is asked but how many began, and what ends one: after that it begins again. */
  get #read() { return this.#followed ? this.#steps : this.#steps.filter(({ n, json }) => n === 1 || json.ends); }
  /** Each step once, however many ways there are to do it. */
  get #stages() { return this.#read.filter(({ n, w }) => n === w); }

  /** `whose`: what an event says by itself of whose it is, '' when it does not. */
  #lines(whose: (step: Step) => Sql): Sql {
    const tables = Map.groupBy(this.#read, ({ rows }) => rows.table);
    const lines = [...tables.values()].map((steps) => {
      const { rows } = steps[0]!;
      const start = steps.find(({ n }) => n === 1);
      const fields = ["service", "release"].filter((field) => this.#carried.has(field));
      const kept = fields.map((field) => raw(`toString(${field === "service" ? "ServiceName" : "ServiceVersion"}) AS _the_${field}`));
      const carried = fields.map((field) => (start ? raw(`if(_n = 1, _the_${field}, '') AS _${field}`) : raw(`'' AS _${field}`)));
      const explained = !this.#many || this.#explained;
      // What an event says as each step it is, in one value read once. ClickHouse writes a name out again wherever it is
      // used, then goes over all of it for each expression around it: seconds of work before a row is read.
      const says = steps.map((step) => sql`(toUInt8(${step.w}), toUInt8(${step.n}), toString(${whose(step)}), toBool(${step.good}))`);
      const e = steps.length === 1 ? says[0]! : sql`arrayJoin(arrayFilter(e -> e.1 > 0, [${join(steps.map(({ when }, i) => sql`if(${when}, ${says[i]!}, (toUInt8(0), toUInt8(0), '', false))`))}]))`;
      return sql`SELECT _e.1 AS _w, _e.2 AS _n, _e.3 AS _own, ${this.#tied ? raw("_root, _in,") : raw("")} _t, _e.4 AS _ok, ${raw(explained ? "if(_e.4, '', _said)" : "''")} AS _reason, _from${raw(this.#hasRounds ? ", _chain" : "")}${carried.length ? sql`, ${join(carried)}` : raw("")} FROM (
        SELECT ${e} AS _e, ${this.#tied ? sql`${rooted(rows)} AS _root, ${rows.trace} AS _in,` : raw("")} ${rows.at} AS _t, ${explained ? sql`${rows.reason} AS _said,` : raw("")} ${this.#traced ? rows.trace : raw("''")} AS _from${this.#hasRounds ? sql`, cityHash64(${rooted(rows)}) AS _chain` : raw("")}${kept.length ? sql`, ${join(kept)}` : raw("")}
        ${rows.scan({ light: either(steps.map(({ light }) => light)), when: either(steps.map(({ when }) => when)) })})`;
    });
    return join(lines, " UNION ALL ");
  }

  /** Some lines do not say whose they are, and others do. */
  get #tied() {
    return isTied(this.source.journey, this.#read);
  }

  /** Each line, with whose it is. `more`: other lines that say it, and are no step. */
  #owned(lines: Sql, more?: Sql): Sql {
    if (!this.#tied) return sql`SELECT *, _own AS _id FROM (${lines}) WHERE _own != ''`;
    // A line that says it speaks for its own trace and for the first one of its chain.
    const told = more ? sql`${lines} UNION ALL ${more}` : lines;
    return sql`SELECT *, arrayJoin(if(_own != '', [_own], _known)) AS _id FROM (
      SELECT *, groupUniqArrayIf(100)(_own, _own != '') OVER (PARTITION BY _key) AS _known FROM (
        SELECT *, arrayJoin(if(_own != '', arrayDistinct([_in, _root]), [_root])) AS _key FROM (${told})
      )) WHERE _n > 0 AND (_own = '' OR _key = _in)`;
  }

  /** The ones that the question names, when it names them and nothing else would do. */
  #ones(): string[] | undefined {
    for (const { where } of this.source.scopes) for (const item of where) {
      const named = isSqlJson(item) ? undefined : item.id;
      if (typeof named === "string") return [named];
      if (Array.isArray(named) && named.length) return named.map(String);
    }
    return undefined;
  }

  /** The same lines, written when the events arrived. A name is a number there, which is all it takes to tell two of them apart. */
  #kept({ from, to }: Period, /** Only some of the visits: those whose name is `n` of `of`. */ part?: Part, /** Only the lines of these steps. Who they are of is said by all. */ only?: readonly number[]): Sql {
    const stages = this.#stages.map(({ n }) => n);
    const [steps, tell] = [raw((only ?? stages).join(", ")), raw(stages.join(", "))];
    const read = (flow: Sql, only: Sql) => sql`FROM flow_lines PREWHERE Environment = ${this.bounds.environment} AND Flow = ${flow} AND ${only} AND Timestamp >= fromUnixTimestamp64Milli(${from}) AND Timestamp < fromUnixTimestamp64Milli(${to})`;
    const own = this.source.journey.kept!;
    // One order, or a few: only their lines are read.
    const ones = this.#ones();
    const ofPart = (condition: Sql) => (part && part.of > 1 ? sql`${condition} AND Own % ${part.of} = ${part.n}` : condition);
    const its = (condition: Sql) => ofPart(ones ? sql`${condition} AND Own IN (${join(ones.map((one) => sql`cityHash64(${one})`))})` : condition);
    // A name is said by the first step, which is read without being tied to anything.
    const name = raw("if(Step = 1, Id, '') AS _name,");
    const said = [...["service", "release"].filter((field) => this.#carried.has(field)).map((field) => raw(`toString(${field === "service" ? "ServiceName" : "ServiceVersion"}) AS _${field}`)), ...(this.#traced ? [raw("TraceId AS _from")] : []), ...(this.#explained ? [raw("Reason AS _reason")] : []), ...(this.#hasRounds ? [raw("Root AS _chain")] : [])];
    const columns = join([raw("Step AS _n, toUnixTimestamp64Milli(Timestamp) AS _t, Ok AS _ok"), ...said]);
    if (!this.#tied) return sql`SELECT Own AS _who, ${this.#named ? name : raw("")} ${columns} ${read(sql`${own}`, its(sql`Step IN (${steps}) AND Own != 0`))}`;
    const untold = (columns: Sql) => sql`SELECT ${columns} ${read(sql`${own}`, sql`Step IN (${steps}) AND Own = 0`)}`;
    // Those that say whose they are, by the traces they speak for. A press and a page say it for a visit.
    const tellers = join([sql`SELECT Within, Root, Own ${read(sql`${own}`, its(sql`Step IN (${tell}) AND Own != 0`))}`, ...(this.#many ? [sql`SELECT Within, Root, Own ${read(raw("''"), ofPart(raw("Step = 0")))}`] : [])], " UNION ALL ");
    // Few pages asked for one of these, so the store has only those in memory.
    return sql`SELECT _who, ${this.#named ? raw("_name,") : raw("")} ${raw(["_n", "_t", "_ok", ...["service", "release"].filter((field) => this.#carried.has(field)).map((field) => `_${field}`), ...(this.#traced ? ["_from"] : []), ...(this.#explained ? ["_reason"] : []), ...(this.#hasRounds ? ["_chain"] : [])].join(", "))} FROM (
      SELECT Own AS _who, ${this.#named ? name : raw("")} ${columns} ${read(sql`${own}`, its(sql`Step IN (${steps}) AND Own != 0`))}
      UNION ALL SELECT _known AS _who, ${this.#named ? raw("'' AS _name,") : raw("")} ${columns} FROM (${untold(raw("Root, Step, Timestamp, Ok, ServiceName, ServiceVersion, TraceId, Reason"))}) AS untold
        INNER JOIN (SELECT _key, _known FROM (SELECT arrayJoin(arrayDistinct([Within, Root])) AS _key, Own AS _known FROM (${tellers})) WHERE _key IN (${untold(raw("Root"))})) AS told ON untold.Root = told._key)`;
  }

  // ── Many begin, fewer finish ─────────────────────────────────────────────────────────────────────────────────────────

  /** How far each visit went: read for the days that are over, followed for the others. */
  #gone(): Sql {
    const { closed, kept } = this.source.journey;
    const { from, to } = this.bounds.time;
    const [first, last] = closed && kept ? [Math.max(from, closed.from), Math.min(to, closed.to)] : [0, 0];
    if (first >= last) return this.#known(this.#visits(this.#during()), this.bounds.time);
    const facts = [...this.#facts];
    const read = raw(["_came, _far, _started, _duration, _reached", ...(this.#goes ? ["_next, _why"] : []), ...(this.#told ? ["_visit"] : []), ...["service", "release"].filter((field) => this.#carried.has(field)).map((field) => `_${field}`), ...(this.#traced ? ["_trace"] : []), ...facts.map((fact) => `_is_${fact}`)].join(", "));
    // A visit of the day before is followed too, so that it is known for one.
    const followed = (part: Period) => sql`SELECT ${read} FROM (${this.#known(this.#visits(this.#during({ from: part.from === from ? from : part.from - LONG, to: part.to })), part)}) WHERE _started >= ${part.from} AND _started < ${part.to}`;
    const over = sql`SELECT ${read} FROM (SELECT Came AS _came, Far AS _far, toUnixTimestamp64Milli(Began) AS _started, Came[Far].2 - Came[Far].1 AS _duration, ${this.#names()}[Far] AS _reached, nullIf(toString(Next), '') AS _next, toString(Why) AS _why, Visit AS _visit, toString(ServiceName) AS _service, toString(ServiceVersion) AS _release, TraceId AS _trace${raw(facts.map((fact) => `, toString(${COLUMN[fact]}) AS _is_${fact}`).join(""))}
      FROM flow_days PREWHERE Environment = ${this.bounds.environment} AND Flow = ${kept!} AND Day >= ${dayOf(first)} AND Day <= ${dayOf(last - 1)}) WHERE _started >= ${first} AND _started < ${last}`;
    return join([over, ...(from < first ? [followed({ from, to: first })] : []), ...(last < to ? [followed({ from: last, to })] : [])], " UNION ALL ");
  }
  #names() { return sql`[${join(this.#steps.filter(({ n, w }) => n === w).map(({ json }) => sql`${json.name}`))}]`; }

  /** The visits that began on a day that is over, as `flow_days` keeps them. `flow`: the name they are kept under. */
  day({ project, flow, from }: { project: string; flow: string; from: number }, part: Part): Sql {
    this.#followed = this.#explained = this.#goes = this.#told = this.#traced = true;
    for (const field of ["service", "release"]) this.#carried.add(field);
    for (const fact of FACTS) this.#facts.add(fact);
    const to = from + DAY;
    return sql`INSERT INTO flow_days (Day, Environment, Project, Flow, Visit, Began, Far, Came, Next, Why, ServiceName, ServiceVersion, TraceId, ${raw(FACTS.map((fact) => COLUMN[fact]).join(", "))})
      SELECT ${dayOf(from)}, ${this.bounds.environment}, ${project}, ${flow}, _visit, fromUnixTimestamp64Milli(_started), _far, _came, ifNull(_next, ''), _why, _service, _release, _trace, ${raw(FACTS.map((fact) => `_is_${fact}`).join(", "))}
      FROM (${this.#known(this.#visits(this.#during({ from: from - LONG, to }), part), { from, to })}) WHERE _started >= ${from} AND _started < ${to}`;
  }

  /** The furthest step of each visit, in the order of the steps, each within its time. */
  #visits(during: Period, part?: Part): Sql {
    const { follow, within } = this.source.journey;
    const owned = this.source.journey.kept ? this.#kept(during, part) : this.#owned(this.#lines(({ rows }) => visitorOf(this.source.journey, rows)), this.#tied ? this.#pages() : undefined);
    const steps = this.#stages;
    const whole = within ? milliseconds(within) : follow === "visit" ? DAY : undefined;
    /** The steps one may come from: the last one that has to happen, and those after it that may be left out. */
    const before = (n: number) => { const found: number[] = []; for (let i = n - 1; i >= 1; i--) { found.push(i); if (!steps[i - 1]!.json.optional && !steps[i - 1]!.json.beside) break; } return found; };
    const cases = steps.map(({ n, json }) => {
      if (n === 1) return [sql`i = 1`, raw("(e.1, e.1)")] as const;
      const own = json.within && milliseconds(json.within);
      return [sql`i = ${n}`, chosen(before(n).map((p) => [every([sql`_so[${p}].1 > 0`, ...(whole ? [sql`e.1 <= _so[${p}].1 + ${whole}`] : []), ...(own ? [sql`e.1 <= _so[${p}].2 + ${own}`] : [])]), sql`(_so[${p}].1, e.1)`] as const), raw("s"))] as const;
    });
    const carried = [...["service", "release"].filter((field) => this.#carried.has(field)).map((field) => sql`argMinIf(_${raw(field)}, _t, _n = 1 AND _ok) AS _${raw(field)}`), ...(this.#traced ? [raw("argMinIf(_from, _t, _n = 1 AND _ok) AS _trace")] : [])];
    const who = raw(this.source.journey.kept ? "_who" : "_id");
    // What went wrong at a later step says more than the page that was opened after it.
    const goes = this.#goes ? sql`, arrayLast(e -> e.2 > _far AND e.1 >= _came[_far].2, _else) AS _broke, arrayFirst(e -> e.2 = 0 AND e.1 > _came[_far].2, _else).3 AS _page, _broke.3 AS _why,
        multiIf(_far = ${steps.length}, NULL, ${join(steps.slice(1).flatMap(({ n, json }) => [sql`_broke.2 = ${n}`, sql`${json.on.key}`]))}, _page != '', concat('page:', _page), ${this.bounds.time.now} - _came[_far].2 < ${STILL}, 'here', 'closed') AS _next` : raw("");
    const lines = this.#goes ? sql`SELECT ${who}, _n, _t, _ok, _reason${join([raw(""), ...["service", "release"].filter((field) => this.#carried.has(field)).map((field) => raw(`_${field}`)), ...(this.#traced ? [raw("_from")] : [])])} FROM (${owned}) UNION ALL ${this.#pagesOf(during, part)}` : owned;
    const did = this.#goes ? raw(`arraySort(groupArrayIf(${MOST})((toInt64(_t), _n), _ok AND _n > 0)) AS _did, arraySort(groupArrayIf(${MOST})((toInt64(_t), _n, toString(_reason)), _n = 0 OR NOT _ok)) AS _else`) : raw(`arraySort(groupArray(${MOST})((toInt64(_t), _n))) AS _did`);
    return sql`SELECT *, _came[_far].1 AS _started, _came[_far].2 - _came[_far].1 AS _duration, ${this.#names()}[_far] AS _reached${goes} FROM (
      SELECT *, arrayFold((_so, e) -> arrayMap((s, i) -> multiIf(e.2 != i, s, ${join(cases.flat())}, s), _so, range(1, ${steps.length + 1})), _did, arrayWithConstant(${steps.length}, (toInt64(0), toInt64(0)))) AS _came, arrayLastIndex(s -> s.1 > 0, _came) AS _far
      FROM (SELECT ${did}${this.#told ? sql`, ${this.source.journey.kept ? who : sql`cityHash64(${who})`} AS _visit` : raw("")}${carried.length ? sql`, ${join(carried)}` : raw("")} FROM (${lines}) ${raw(this.#goes ? "" : "WHERE _ok")} GROUP BY ${who} HAVING countIf(_n = 1 AND _ok) > 0)
    ) WHERE _far > 0`;
  }
  /** The pages each visit opened, whether they are a step or not. */
  #pagesOf({ from, to }: Period, part?: Part): Sql {
    const rest = raw([...["service", "release"].filter((field) => this.#carried.has(field)).map(() => ", ''"), ...(this.#traced ? [", ''"] : [])].join(""));
    if (this.source.journey.kept)
      return sql`SELECT Own, toUInt8(0), toUnixTimestamp64Milli(Timestamp), true, toString(Reason)${rest} FROM flow_lines PREWHERE Environment = ${this.bounds.environment} AND Flow = '' AND Step = 0 AND Reason != ''${part && part.of > 1 ? sql` AND Own % ${part.of} = ${part.n}` : raw("")} AND Timestamp >= fromUnixTimestamp64Milli(${from}) AND Timestamp < fromUnixTimestamp64Milli(${to})`;
    const rows = new EventRows({ is: "events", store: "logs", fields: {}, declared: new Set(), personal: new Set(), scopes: [] }, this.bounds, this.tables, { from, to });
    const viewed = raw("Kind = 'operation' AND Operation = 'page.viewed'");
    return sql`SELECT ${rows.attribute("page.visit")}, toUInt8(0), ${rows.at}, true, toString(Route)${rest} ${rows.scan({ light: viewed, when: viewed })}`;
  }
  /** What tells the visit of a request: the page that opened with it, or the press that asked for it. */
  #pages(): Sql {
    const page: Events = { is: "events", store: "logs", fields: {}, declared: new Set(), personal: new Set(), scopes: [] };
    const rows = new EventRows(page, this.bounds, this.tables, this.#during());
    const viewed = raw("Kind = 'operation' AND Operation = 'page.viewed'");
    const carried = ["service", "release"].filter((field) => this.#carried.has(field)).map((field) => raw(`'' AS _${field}`));
    return sql`SELECT toUInt8(0) AS _w, toUInt8(0) AS _n, ${rows.attribute("page.visit")} AS _own, _in AS _root, arrayJoin(arrayFilter(t -> t != '', arrayConcat([TraceId], JSONExtract(LogAttributes['page.clicks'], 'Array(Tuple(trace String))').1))) AS _in, ${rows.at} AS _t, true AS _ok, '' AS _reason, '' AS _from${carried.length ? sql`, ${join(carried)}` : raw("")}
      ${rows.scan({ light: viewed, when: viewed })}`;
  }

  // ── Each should come to the end ──────────────────────────────────────────────────────────────────────────────────────

  /**
   * A first step that comes after an end begins it again: a contract that was refused, corrected and sent once more. What
   * counts is its last round, and it is one thing all the same: the lines of the rounds before are left out, and all that
   * follows reads the others as ever. `owned`: the lines of these steps. Few things end, and only theirs are looked at one by one.
   */
  #rounds(owned: (of?: readonly number[]) => Sql, ends: readonly number[]): { gone: Sql; again: Sql } {
    const who = raw(this.source.journey.kept ? "_who" : "_id");
    const isEnd = `_n IN (${ends.join(", ")})`;
    // A request or a run is written down when it is over, so what it said itself comes before it. When nothing else was under
    // way, an end that a request met is the end of what it began.
    const isLate = this.#steps.some(({ n, rows }) => n === 1 && (rows.source.store === "requests" || rows.source.store === "tasks"));
    // s: when this round began, when something ended it, and the end that came before it; then the last end. And of a request:
    // whose that end is, the one before it of another request, and whose the last start is.
    const next = isLate
      ? `multiIf(m.2, (s.1, if(s.1 > 0 AND s.2 = 0, m.1, s.2), s.3, m.1, m.3, if(m.3 = s.5, s.6, s.4), s.7), s.1 > 0 AND s.2 = 0, s, m.3 = s.5 AND m.3 != s.7 AND (s.1 = 0 OR s.2 < s.4), (m.1, m.1, s.6, m.1, s.5, s.6, m.3), (m.1, toInt64(0), s.4, s.4, s.5, s.6, m.3))`
      : "multiIf(m.2, (s.1, if(s.1 > 0 AND s.2 = 0, m.1, s.2), s.3, m.1), s.1 > 0 AND s.2 = 0, s, (m.1, toInt64(0), s.4, s.4))";
    const none = `(toInt64(0), toInt64(0), toInt64(0), toInt64(0)${isLate ? ", toUInt64(0), toInt64(0), toUInt64(0)" : ""})`;
    const round = (marks: string) => `arrayFold((s, m) -> ${next}, ${marks}, ${none})`;
    // A start before an end of the same moment.
    const read = sql`SELECT ${who}, arraySort(groupArrayIf((toInt64(_t), ${raw(isEnd)}, _chain), _ok AND (_n = 1 OR ${raw(isEnd)}))) AS _marks, groupArray((toInt64(_t), _n, _chain)) AS _lines
      FROM (${owned()}) WHERE ${who} IN (SELECT ${who} FROM (${owned(ends)}) WHERE _ok) GROUP BY ${who} HAVING maxIf(_t, _n = 1 AND _ok) > minIf(_t, ${raw(isEnd)} AND _ok)`;
    const by = isLate ? " OR _line.3 = arrayFirst(m -> m.1 = _round.1 AND NOT m.2, _marks).3" : "";
    return {
      // Apart from the question: read inside it, each level around would go over all of this again, 0.2 s in all.
      gone: sql`SELECT * FROM view(SELECT ${who}, _line.1, _line.2 FROM (SELECT ${who}, _marks, _lines, ${raw(round("_marks"))} AS _round FROM (${read})) ARRAY JOIN _lines AS _line
        WHERE _round.3 > 0 AND NOT (_line.1 > _round.3 AND (_line.1 >= _round.1 OR _line.2 IN (${raw([1, ...ends].join(", "))})${raw(by)})))`,
      // Each time it did: how it stood after each of its marks.
      again: sql`SELECT ${who}, arrayStringConcat(arrayFilter((r, m) -> r.3 > 0 AND r.1 = m.1 AND NOT m.2, arrayMap(i -> ${raw(round("arraySlice(_marks, 1, i)"))}, arrayEnumerate(_marks)), _marks).1, ' ') AS _times FROM (${read})`,
    };
  }

  #things(): Sql {
    const all = this.#steps.filter(({ n, w }) => n === w);
    const [steps, ends] = [all.filter(({ json }) => !json.ends), all.filter(({ json }) => json.ends)];
    const { now } = this.bounds.time;
    const rooted = this.#steps.every(({ id }) => !id);
    const { kept } = this.source.journey;
    const owned = kept ? this.#kept(this.#during()) : this.#owned(this.#lines(({ id, rows }) => (rooted ? rootOf(rows) : (id ?? raw("''")))));
    const has = (n: number) => raw(`_good${n} > 0`);
    const carried = [...["service", "release"].filter((field) => this.#carried.has(field)).map((field) => sql`argMinIf(_${raw(field)}, _t, _n = 1 AND _ok) AS _${raw(field)}`), ...(this.#traced ? [raw("argMinIf(_from, _t, _n = 1 AND _ok) AS _trace")] : [])];
    const progress = this.#followed ? all.map(({ n }) => raw(`minIf(_t, _n = ${n} AND _ok) AS _good${n}, maxIf(_t, _n = ${n} AND NOT _ok) AS _bad${n}, ${this.#explained ? `argMaxIf(_reason, _t, _n = ${n} AND NOT _ok)` : "''"} AS _why${n}`)) : [];
    const id = kept ? (this.#named ? raw("max(_name) AS _id") : raw("toString(_who) AS _id")) : raw("_id");
    const rounds = this.#hasRounds ? this.#rounds((of) => (kept ? this.#kept(this.#during(), undefined, of) : sql`SELECT * FROM (${owned})${of ? sql` WHERE _n IN (${raw(of.join(", "))})` : raw("")}`), ends.map(({ n }) => n)) : undefined;
    const who = raw(kept ? "_who" : "_id");
    const again = rounds && this.#begun ? [sql`transform(${who}, (SELECT groupArray(${who}) FROM (${rounds.again})), (SELECT groupArray(_times) FROM (${rounds.again})), '') AS _again`] : [];
    const gathered = sql`SELECT ${join([id, raw("toInt64(minIf(_t, _n = 1 AND _ok)) AS _started"), ...carried, ...progress, ...again])} FROM (${owned})${rounds ? sql` WHERE (${who}, toInt64(_t), _n) NOT IN (${rounds.gone})` : raw("")} GROUP BY ${who} HAVING _started > 0`;
    if (!this.#followed) return gathered;
    // Once it is over, what comes after changes nothing. The first thing that ended it is the one that did.
    const lasting = ends.length ? sql`SELECT * REPLACE (${join(steps.map(({ n }) => raw(`if(_end > 0 AND _good${n} > _end, 0, _good${n}) AS _good${n}`)))}) FROM (SELECT *, arrayMin(arrayFilter(t -> t > 0, [${raw(ends.map(({ n }) => `_good${n}`).join(", "))}])) AS _end FROM (${gathered}))` : gathered;
    const isOver = raw(ends.length ? "_end > 0" : "false");

    /** Steps beside each other are one stage, in any order. */
    let last = 0;
    const stage = steps.map(({ json }) => (json.beside && last ? last : ++last));
    /** A later step proves the earlier ones, even when nobody heard them. One beside it proves nothing. */
    const reached = (i: number) => either(steps.flatMap(({ n }, j) => (j === i || (stage[j]! > stage[i]!) ? [has(n)] : [])));
    const missing = (i: number) => every([steps[i]!.json.optional ? raw(`_bad${i + 1} > 0`) : raw("true"), sql`NOT ${reached(i)}`]);
    // Of those beside each other that did not come, the one that failed says most, then the one that is late first.
    const limit = (i: number) => (steps[i]!.json.within ? milliseconds(steps[i]!.json.within!) : Infinity);
    const order = steps.map((_, i) => i).slice(1).toSorted((a, b) => stage[a]! - stage[b]! || limit(a) - limit(b) || a - b);
    const alone = (i: number) => stage.indexOf(stage[i]!) === stage.lastIndexOf(stage[i]!);
    const places = [...new Set(stage)].flatMap((one) => { const here = order.filter((i) => stage[i] === one); return [...here.filter((i) => !alone(i)).map((i) => [every([missing(i), raw(`_bad${i + 1} > 0`)]), raw(String(i + 1))] as const), ...here.map((i) => [missing(i), raw(String(i + 1))] as const)]; });
    const atNext = (of: (i: number) => Sql, done: Sql) => chosen(steps.slice(1).map((_, i) => [raw(`_next = ${i + 2}`), of(i + 1)] as const), done);
    /** It waits since the step before it, not since one beside it. */
    const since = (i: number) => raw(`greatest(${["_started", ...steps.flatMap(({ n }, j) => (stage[j]! < stage[i]! ? [`_good${n}`] : []))].join(", ")}, 0)`);
    const latest = raw(`greatest(${steps.map(({ n }) => `_good${n}`).join(", ")}, 0)`);
    // The last one it came to. Two at the same moment: the later one.
    const came = chosen(steps.toReversed().map(({ n, json }) => [every([has(n), raw(`_good${n} = _latest`)]), sql`${json.name}`] as const), sql`${steps[0]!.json.name}`);
    /** When each step was late, if it was the one waited for then: what came since does not undo it. */
    const due: Sql[] = [];
    const turned = this.#turns ? steps.flatMap(({ n, json }, i) => {
      if (!i || json.optional || !Number.isFinite(limit(i))) return [];
      const then = raw(`_by${n}`);
      due.push(raw(`${String(since(i))} + ${limit(i)} AS _by${n}`));
      const by = (k: number) => sql`(${has(steps[k]!.n)} AND ${raw(`_good${steps[k]!.n}`)} <= ${then})`;
      const waitedFor = steps.flatMap((step, j) => (stage[j]! < stage[i]! && !step.json.optional ? [either(steps.flatMap((_, k) => (k === j || (stage[k]! > stage[j]! && stage[k]! < stage[i]!) ? [by(k)] : [])))] : []));
      const gone = either(steps.flatMap((_, k) => (k === i || stage[k]! > stage[i]! ? [by(k)] : [])));
      return [sql`if(${every([sql`${then} >= ${this.bounds.time.from}`, sql`${then} < ${Math.min(this.bounds.time.to, now)}`, ...waitedFor, sql`NOT ${gone}`, sql`NOT (${raw(`_bad${n}`)} > ${since(i)} AND ${raw(`_bad${n}`)} <= ${then})`, ...(ends.length ? [sql`(_end = 0 OR _end > ${then})`] : [])])}, ${then}, 0)`];
    }) : [];
    const turns = this.#turns ? sql`, toInt64(${turned.length ? sql`greatest(${join([...turned, raw("0")])})` : raw("0")}) AS _turned` : raw("");
    const limits = atNext((i) => (Number.isFinite(limit(i)) ? raw(String(limit(i))) : raw("NULL")), raw("NULL"));
    const end = raw(ends.length ? "_end" : "0");
    // What a request met is written down before the request is.
    const took = raw(ends.length ? "greatest(_end - _started, 0)" : "0 - _started");
    // Each value is worked out once, one level under those that use it: see `#lines` for what it costs otherwise.
    return sql`SELECT *, ${this.#turns ? raw("if(_turned > 0, 'stuck', '') AS _transition,") : raw("")}
        if(_next = 0 OR ${isOver}, NULL, ${now} - _since) AS _waited, multiIf(_next = 0, _latest - _started, ${isOver}, ${took}, NULL) AS _duration, ${now} - _started AS _age,
        multiIf(_next = 0, _latest, ${isOver}, ${end}, _state = 'failed', _wrong, ${now}) AS _until,
        multiIf(_state = 'failed', ${atNext((i) => raw(`_why${i + 1}`), raw("''"))}, _state = 'ended', ${chosen(ends.map(({ n, json }) => [raw(`_good${n} = _end`), sql`${json.name}`] as const), raw("''"))}, '') AS _why
      FROM (SELECT *, multiIf(_next = 0, 'done', ${isOver}, 'ended', _wrong > _since, 'failed', ifNull(${now} - _since > ${limits}, false), 'stuck', 'running') AS _state
      FROM (SELECT *, ${came} AS _step, ${atNext(since, raw("_latest"))} AS _since, ${atNext((i) => raw(`_bad${i + 1}`), raw("0"))} AS _wrong${turns}
      FROM (SELECT *, ${chosen(places, raw("0"))} AS _next, toInt64(${latest}) AS _latest${due.length ? sql`, ${join(due)}` : raw("")} FROM (${lasting}))))`;
  }
}

/** What a view writes of each event that is a step of one of these flows, as it arrives. `flow`: the name its lines are kept under. */
export function arriving(flows: readonly { flow: string; project: string; source: Journey }[], bounds: Bounds, tables: Tables, table: "logs" | "spans", /** Only what is stored already of these days. Left out, what a view reads: each batch that arrives. */ stored?: Period): Sql | undefined {
  const all = flows.flatMap(({ flow, project, source }) => {
    const steps = stepsOf(source, bounds, tables, bounds.time);
    const { journey } = source;
    const rooted = steps.every(({ id }) => !id);
    return steps.filter(({ rows }) => rows.table.split(" ")[0] === table).map((step) => {
      const own = typeof journey.follow === "string" ? visitorOf(journey, step.rows) : rooted ? rootOf(step.rows) : (step.id ?? raw("''"));
      return { step, tied: isTied(journey, steps), sql: sql`if(Project = ${project} AND (${step.when}), [(${flow}, toUInt8(${step.n}), ${own}, ${step.good}, ${typeof journey.follow !== "string"})], [])` };
    });
  });
  if (!all.length) return undefined;
  const { rows } = all[0]!.step;
  const attributes = table === "logs" ? "LogAttributes" : "SpanAttributes";
  const pressed = table === "logs" ? raw("arrayJoin(if(Operation = 'page.viewed', arrayConcat([''], JSONExtractArrayRaw(LogAttributes['page.clicks'])), [''])) AS Click") : raw("'' AS Click");
  const columns = raw(`Timestamp, Environment, Project, TraceId, ServiceName, ServiceVersion, ${attributes}, ${table === "logs" ? "Kind, Operation, Outcome, Status, Method, Route, TaskKind, TaskId, UserId, AccountId, DurationMs, DbQueries, SeverityText, Body, Fingerprint" : "TaskKind, TaskId, UserId, AccountId, StatusCode, StatusMessage, Duration, HttpStatus, HttpRoute, PeerHost, DbStatement"}`);
  // A page says of which visit it is, for itself and for each press that asked for something.
  const visits = table === "logs" && flows.some(({ source }) => source.journey.follow === "visit") ? [sql`if(Operation = 'page.viewed' AND LogAttributes['page.visit'] != '' AND (Click = '' OR JSONExtractString(Click, 'trace') != ''), [('', toUInt8(0), LogAttributes['page.visit'], true, false)], [])`] : [];
  // The press itself is what a click step is on, and the page what a page step is on: neither is counted as the other.
  const hits = all.map(({ step, sql: hit }) => (table === "logs" ? sql`if((Click != '') = ${step.rows.table.endsWith(" each")}, ${hit}, [])` : hit));
  return sql`SELECT _at AS Timestamp, Environment, Project, _hit.1 AS Flow, _hit.2 AS Step, if(_hit.3 = '', 0, cityHash64(_hit.3)) AS Own, cityHash64(_root) AS Root, cityHash64(_in) AS Within, _hit.4 AS Ok, if(_hit.5, _hit.3, '') AS Id, multiIf(Step = 0 AND _pressed, '', Step = 0, _page, Ok, '', toString(_why)) AS Reason, TraceId, ServiceName, ServiceVersion FROM (
    SELECT if(Click = '', toDateTime64(Timestamp, 3), toDateTime64(Timestamp + toIntervalMillisecond(JSONExtractUInt(Click, 'at')), 3)) AS _at, Environment, Project, arrayJoin(arrayConcat(${join([...hits, ...visits, raw("[]")])})) AS _hit, ${rootOf(rows)} AS _root, if(JSONExtractString(Click, 'trace') != '', JSONExtractString(Click, 'trace'), TraceId) AS _in, ${rows.reason} AS _why, Click != '' AS _pressed, ${raw(table === "logs" ? "toString(Route)" : "''")} AS _page, TraceId, ServiceName, ServiceVersion
    FROM (SELECT ${columns}, ${pressed} FROM ${raw(table)} ${stored ? sql`PREWHERE Timestamp >= fromUnixTimestamp64Milli(${stored.from}) AND Timestamp < fromUnixTimestamp64Milli(${stored.to}) AND` : raw("WHERE")} ${either([...all.map(({ step }) => step.light), ...(visits.length ? [raw("Operation = 'page.viewed'")] : [])])}))`;
}

/** The first of a chain: a request, when a job that it put in a queue put another one there. */
const rooted = (rows: EventRows) => rootOf(rows);
function rootOf(rows: EventRows): Sql {
  const [root, cause] = [rows.attribute("cause.root_id"), rows.attribute("cause.trace_id")];
  return sql`multiIf(${root} != '', ${root}, ${cause} != '', ${cause}, ${rows.trace})`;
}

/** The first of the names an entity has its id under: "orderId", or a part of "order:7781". What a job or a route was given counts too. */
function idAmong(ids: readonly IdJson[], rows: EventRows): Sql {
  const found = ids.flatMap((id): Sql[] => {
    if (typeof id === "string") return (/^\w+$/.test(id) ? [id, `task.payload.${id}`, `route.params.${id}`, `route.body.${id}`] : [id]).map((name) => rows.attribute(name));
    const [before = "", after = ""] = (id.as ?? "*").split("*");
    const held = rows.attribute(id.in);
    const beside = every(Object.entries(id.when ?? {}).map(([name, value]) => sql`${rows.attribute(name)} = ${value}`));
    return [sql`if(${beside} AND startsWith(${held}, ${before}) AND endsWith(${held}, ${after}) AND length(${held}) > ${before.length + after.length}, substring(${held}, ${before.length + 1}, length(${held}) - ${before.length + after.length}), '')`];
  });
  return chosen(found.map((each) => [sql`${each} != ''`, each] as const), raw("''"));
}

/** "order " and a field: the id, or nothing when the event does not say it. */
function idOf(said: TextJson, rows: EventRows): Sql {
  const parts = said.map((part) => (typeof part === "string" ? sql`${part}` : rows.attribute(part.ref)));
  const [only] = parts;
  if (parts.length === 1) return only!;
  const refs = said.flatMap((part) => (typeof part === "string" ? [] : [sql`${rows.attribute(part.ref)} = ''`]));
  return sql`if(${either(refs)}, '', concat(${join(parts)}))`;
}
