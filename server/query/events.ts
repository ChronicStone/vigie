import { type SelectionJson } from "../../sdk/json/index.ts";
import { IS_LINE } from "../lib/counted.ts";
import { type Bounds } from "./bounds.ts";
import { type Column } from "./column.ts";
import { condition, isSqlJson } from "./match.ts";
import { name, raw, sql, type Sql } from "./sql.ts";
import { columnOf, isOfCaller, readFrom, storeOf } from "./store.ts";
import { type Period } from "./time.ts";
import { lookup, type Events, type Field, type Scope, type Source } from "./vocabulary.ts";

/** What questions are asked on: events, or the things a flow follows. One row each. */
export interface Rows {
  readonly source: Source;
  column(name: string, at: string): Column;
  /** Milliseconds since 1970. */
  readonly at: Sql;
  readonly trace: Sql;
  /** What an event belongs to. A flow's rows belong to nothing. */
  unit?(per: "request" | "task"): Sql;
  /** How many values each row stands for, when that is not one. Asked for, a histogram is opened. */
  weight?(): Sql | undefined;
  /** "FROM … WHERE …". Written last: only the columns asked for by then are read. `cell`: how long each moment of the answer is, 0 for one answer over the whole period. */
  from(more?: readonly Sql[], cell?: number): Sql;
  /** The same period, for anything at all from where these come from. Nothing there means Vigie was not hearing from the app. */
  heard(): { from: Sql; at: Sql };
}
/** A signal or a flow as a table, for SQL written by hand. */
export type Tables = (selection: SelectionJson, at: string) => Sql;

export class EventRows implements Rows {
  readonly #store;
  /** Whether anything asked for the route or the job around these. */
  #asksCaller = false;
  #weighs = false;
  /** The attributes that anything asked for, but those that have a column of their own. */
  readonly #reads = new Set<string>();
  /** Something is said of the number itself, so a row is no longer all of what was sent. */
  readonly #cut: boolean;
  readonly at;
  readonly trace;
  /** The event says that it did not work, and why. */
  readonly failed;
  readonly reason;

  constructor(
    readonly source: Events,
    readonly bounds: Bounds,
    readonly tables: Tables,
    readonly during: Period = bounds.time,
  ) {
    this.#store = storeOf(source.store);
    const { histograms = {} } = this.#store;
    this.#cut = source.scopes.some(({ fields, where }) => where.some((item) => isSqlJson(item) || Object.keys(item).some((name) => Object.hasOwn(histograms, fields[name]?.attribute.split("@")[0] ?? ""))));
    this.at = sql`toUnixTimestamp64Milli(${this.#store.time})`;
    this.trace = this.#store.trace;
    this.failed = this.#store.failed;
    this.reason = this.#store.reason;
  }

  unit(per: "request" | "task") {
    const { trace, task, caller } = this.#store;
    if (per === "request" || !caller) return per === "request" ? trace : task;
    this.#asksCaller = true;
    // Each try of a job is a trace of its own.
    return sql`if(${caller["task.kind"]!} != '', ${trace}, '')`;
  }

  weight() {
    if (!this.#store.histograms) return undefined;
    this.#weighs = true;
    return raw("Weight");
  }

  #column(field: Field): Column {
    if (!Object.hasOwn(this.#store.texts, field.attribute) && !Object.hasOwn(this.#store.numbers, field.attribute)) this.#reads.add(field.attribute);
    this.#asksCaller ||= isOfCaller(this.#store, field.attribute);
    const column = columnOf(this.#store, field);
    return this.#cut ? { ...column, spread: undefined } : column;
  }
  column(name: string, at: string) {
    return this.#column(lookup(this.source.fields, name, at));
  }

  from(more: readonly Sql[] = [], cell?: number) {
    const conditions = [...(this.#isLines ? [raw(IS_LINE)] : []), ...this.source.scopes.flatMap((scope) => this.#conditions(scope)), ...more];
    return readFrom(this.#store, this.bounds, this.during, conditions, { asksCaller: this.#asksCaller, weighs: this.#weighs, cell, reads: [...this.#reads].sort() });
  }

  /** Lines, whatever they say. Those of one name are events, and one that is counted without its line did happen. */
  get #isLines() { return this.source.store === "logs" && !this.source.scopes.some(({ where }) => where.some((item) => !isSqlJson(item) && "event" in item)); }

  // ── As one step of a flow, read with the others of its table ─────────────────────────────────────────────────────────

  get table() { return this.#store.each ? `${this.#store.tables[0]!} each` : this.#store.tables[0]!; }
  /** A page says of which visit it is. */
  get isOfPage() { return this.#store.each !== undefined || this.source.scopes.some(({ where }) => where.some((item) => !isSqlJson(item) && item.event === "page.viewed")); }
  /** An attribute as it was sent, '' when it was not. */
  attribute = (attribute: string): Sql => this.#column({ kind: "text", attribute }).text!;
  /** All that makes an event this one, and the part of it that small columns can tell. */
  conditions(): { all: Sql[]; light: Sql[] } {
    const all = [...(this.#store.only ? [this.#store.only] : []), ...this.source.scopes.flatMap((scope) => this.#conditions(scope))];
    const heavy = [String(this.#store.attributes), "Click"];
    return { all, light: all.filter(({ typed, texts }) => !typed && !texts.some((text) => heavy.some((one) => text.includes(one)))) };
  }
  /** The table of this one, read once for several. */
  scan({ light, when }: { light: Sql; when: Sql }): Sql {
    const { tables: [table], each } = this.#store;
    const { from, to } = this.during;
    return sql`FROM ${name(table!)}${each ? sql` ARRAY JOIN ${each}` : raw("")} PREWHERE Environment = ${this.bounds.environment} AND Timestamp >= fromUnixTimestamp64Milli(${each ? from - 3_600_000 : from}) AND Timestamp < fromUnixTimestamp64Milli(${to}) AND ${light} WHERE ${when}`;
  }

  heard(): { from: Sql; at: Sql } {
    // Asked about one service: the others being alive says nothing about it.
    const service = this.source.scopes.flatMap(({ fields, where, at }) => {
      const named = where.flatMap((item) => (isSqlJson(item) ? [] : Object.entries(item).filter(([name]) => fields[name]?.attribute === "service.name")));
      return this.#conditions({ fields, where: named.map(([name, match]) => ({ [name]: match })), at });
    });
    const { heardOn } = this.#store;
    if (heardOn) return new EventRows({ ...this.source, store: heardOn, scopes: this.source.scopes.map((scope) => ({ ...scope, where: scope.where.flatMap((item) => (isSqlJson(item) ? [] : [Object.fromEntries(Object.entries(item).filter(([name]) => scope.fields[name]?.attribute === "service.name"))])) })) }, this.bounds, this.tables, this.during).heard();
    return { from: readFrom({ ...this.#store, only: undefined, among: undefined }, this.bounds, this.during, service), at: this.at };
  }

  #conditions({ fields, where, at }: Scope): Sql[] {
    const meaning = { column: (name: string, place: string) => this.#column(lookup(fields, name, place)), table: this.tables };
    return where.map((item, i) => condition(item, `${at}[${i}]`, meaning));
  }
}
