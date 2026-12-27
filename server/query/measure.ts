import { type FieldKind, type FilterJson, type MeasureJson } from "../../sdk/json/index.ts";
import { type Spread } from "./column.ts";
import { type Rows } from "./events.ts";
import { DERIVED } from "./flow.ts";
import { WORKED_OUT } from "./journey.ts";
import { known } from "./match.ts";
import { refuse } from "./refused.ts";
import { every, raw, sql, type Sql } from "./sql.ts";

type Measure = {
  value: Sql;
  /** On how many events. The others did not send what is measured. */
  of: Sql;
  /** Measured on no event at all, it is 0. An average of nothing is not. */
  countsToZero: boolean;
  /** Vigie works it out, so the app cannot have forgotten to send it. */
  derived: boolean;
};

export const LABELS = ["text", "id", "choice", "flag", "number"] satisfies FieldKind[];
const NUMBERS = ["number", "money", "duration", "reading"] satisfies FieldKind[];

/** A t-digest holds a summary of the values, not the values: a few kilobytes per group, to seven digits. The minute summaries of Vigie use it too, so both give the same number. */
const quantile = (rank: number) => ({ write: ({ value }: Read, many?: Sql) => (many ? sql`${raw(`quantileTDigestWeighted(${rank})`)}(${value}, ${many})` : sql`${raw(`quantileTDigest(${rank})`)}(${value})`), on: NUMBERS, countsToZero: false });
/** What is measured, and what is truer of a row that stands for many. */
type Read = { value: Sql } & Spread;
const FUNCTIONS: Record<Exclude<Name, "share">, { write(read: Read, /** How many a row stands for. */ many?: Sql): Sql; on: readonly FieldKind[]; countsToZero: boolean }> = {
  uniq: { write: ({ value }) => sql`uniqExact(${value})`, on: LABELS, countsToZero: true },
  sum: { write: ({ added }) => sql`sum(${added})`, on: ["number", "money", "duration"], countsToZero: true },
  avg: { write: ({ mean }, many) => (many ? sql`sum(${mean} * ${many}) / nullIf(sumIf(${many}, isNotNull(${mean})), 0)` : sql`avg(${mean})`), on: NUMBERS, countsToZero: false },
  min: { write: ({ least }) => sql`min(${least})`, on: NUMBERS, countsToZero: false },
  max: { write: ({ most }) => sql`max(${most})`, on: NUMBERS, countsToZero: false },
  p50: quantile(0.5),
  p75: quantile(0.75),
  p95: quantile(0.95),
  p99: quantile(0.99),
};
type Name = Extract<MeasureJson, object> extends infer M ? (M extends M ? keyof M : never) : never;

export function measureOf(measure: MeasureJson, rows: Rows): Measure {
  const many = rows.weight?.();
  const counted = many ? sql`sum(${many})` : raw("count()");
  const countedIf = (condition: Sql) => (many ? sql`sumIf(${many}, ${condition})` : sql`countIf(${condition})`);
  const { counts } = rows.source.is === "events" ? rows.source : {};
  if (measure === "count" && counts === null) refuse("measure", "This is a level: it is read now and then, and nothing of it is counted.", "Use avg, max or p95 of one of its fields.");
  if (measure === "count" && counts) return measureOf({ sum: counts }, rows);
  if (measure === "count") return { value: counted, of: counted, countsToZero: true, derived: false };
  if ("share" in measure) return share(measure.share, rows, countedIf);
  const [[name, field]] = Object.entries(measure) as [[Exclude<Name, "share">, string]];
  const { write, on, countsToZero } = FUNCTIONS[name];
  const at = `measure.${name}`;
  const { kind, value, spread } = rows.column(field, at);
  if (!on.includes(kind)) {
    if (kind === "reading") refuse(at, `"${field}" is a level read now and then. Adding two readings means nothing.`, "Use avg, max or p95.");
    refuse(at, `"${field}" is a ${kind}, which has no ${name}.`, `Use a field that is a ${on.join(", a ")}.`);
  }
  const read = (each: Sql) => (name === "uniq" ? each : sql`toFloat64(${each})`);
  const { mean = value, least = value, most = value, added = many ? sql`${value} * ${many}` : value } = spread ?? {};
  // A level adds nothing, so its sum is measured on nothing: "not recorded", never a number that means nothing.
  const measured = name === "sum" ? added : value;
  return { value: write({ value: read(value), mean: read(mean), least: read(least), most: read(most), added: read(added) }, many), of: many ? countedIf(sql`isNotNull(${measured})`) : sql`count(${measured})`, countsToZero, derived: worksOut(rows, field) };
}

const worksOut = ({ source: { is } }: Rows, field: string) => (is === "flow" && DERIVED.has(field)) || (is === "journey" && WORKED_OUT.has(field));

/** An event that does not say is on neither side of a percentage. */
function share(filter: FilterJson, rows: Rows, countedIf: (condition: Sql) => Sql): Measure {
  const fields = Object.entries(filter);
  if (!fields.length) refuse("measure.share", "A percentage of what? This filter is empty.");
  const holds = sql`(${every(fields.map(([field, match]) => known(rows.column(field, `measure.share.${field}`), match, `measure.share.${field}`)))})`;
  const said = countedIf(sql`isNotNull(${holds})`);
  return { value: sql`100 * ${countedIf(holds)} / nullIf(${said}, 0)`, of: said, countsToZero: false, derived: fields.some(([field]) => worksOut(rows, field)) };
}
