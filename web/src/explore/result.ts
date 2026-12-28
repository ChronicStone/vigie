import type { Line } from "@server/api/explore.ts";
import type { ConsoleResult } from "@server/api/metrics.ts";
import { shapeOf } from "../../../server/answers/shape.ts";

type Row = ConsoleResult["rows"][number];
type Column = ConsoleResult["columns"][number];
const CLOCKS = /^(t|at|time|bucket|moment|minute|hour|day)$/i;
export const isNumeric = ({ type }: Column) => /Int|Float|Decimal/.test(type);

const momentOf = (value: unknown): number => {
  if (typeof value === "number") return value > 1e11 ? value : value * 1000;
  const text = String(value);
  if (/^\d{10,}$/.test(text)) return momentOf(Number(text));
  return Date.parse(`${text.replace(" ", "T")}${/Z|T.*[+-]\d\d:?\d\d$/.test(text) ? "" : "Z"}`);
};

/** Which column holds the moments, which ones the numbers, and which one names the line. */
export type Reading = { time: string; numbers: string[]; split: string | null };
/** Null when it is not something over time: then its rows are all there is to see. */
export function readingOf({ columns, rows }: ConsoleResult): Reading | null {
  const first = rows[0];
  const time = first && columns.find(({ name, type }) => (/Date/.test(type) || CLOCKS.test(name)) && Number.isFinite(momentOf(first[name])));
  if (!time || rows.length < 2) return null;
  const numbers = columns.filter((column) => column !== time && isNumeric(column)).map(({ name }) => name);
  const words = columns.filter((column) => column !== time && !isNumeric(column)).map(({ name }) => name);
  return numbers.length && words.length <= 1 ? { time: time.name, numbers: words.length ? numbers.slice(0, 1) : numbers, split: words[0] ?? null } : null;
}

const MOST = 50;
export type Over = { start: number; step: number; lines: Line[]; more: number };
/**
 * One line for each name, or for each number. A moment without a row holds nothing, or zero for what is counted.
 * `per`: how long the numbers of a count are for. So many a minute, every 30 seconds, is half as many in all.
 */
export function linesOf({ rows }: ConsoleResult, { time, numbers, split }: Reading, { to, per, title }: { to: number; per: number | undefined; title: string }): Over {
  const times = [...new Set(rows.map((row) => momentOf(row[time])))].toSorted((a, b) => a - b);
  const step = Math.max(1000, times.slice(1).reduce((least, at, i) => Math.min(least, at - times[i]!), Number.POSITIVE_INFINITY));
  const start = times[0]!;
  const length = Math.min(5000, Math.round((times.at(-1)! - start) / step) + 1);
  const held = new Map<string, (number | null)[]>();
  const put = (name: string, row: Row, value: Row[string]) => {
    let values = held.get(name);
    if (!values) held.set(name, (values = Array.from({ length }, () => (per ? 0 : null))));
    values[Math.round((momentOf(row[time]) - start) / step)] = value === null || value === "" ? null : Number(value);
  };
  for (const row of rows) {
    if (split) put(String(row[split] ?? ""), row, row[numbers[0]!]!);
    else for (const number of numbers) put(number, row, row[number]!);
  }
  const closed = Math.max(1, Math.min(length, Math.floor((to - start) / step)));
  const size = (values: (number | null)[]) => values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const all = [...held].map(([name, values]) => ({ id: name || "none", label: split ? name || "Not said" : numbers.length > 1 ? name : title, values, whole: per ? (size(values) * step) / per : null, trouble: false, ...shapeOf(values, { start, step, closed }) }));
  const lines = split ? all.toSorted((a, b) => size(b.values) - size(a.values)).slice(0, MOST) : all;
  return { start, step, lines, more: all.length - lines.length };
}

const name = (word: string) => `\`${word.replaceAll("`", "")}\``;
const quoted = (value: string) => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const inner = (sql: string) => sql.trim().replace(/;$/, "");

/** The same rows, one column for each line, as a chart of a dashboard reads them. */
export function panelSql(sql: string, { time, numbers, split }: Reading, shown: readonly Line[]): string {
  const value = name(numbers[0]!);
  const columns = split ? shown.map(({ id, label }) => `anyIf(toNullable(${value}), ${name(split)} = ${quoted(id === "none" ? "" : id)}) as ${name(label)}`) : numbers.map((number) => `any(${name(number)}) as ${name(number)}`);
  return `select toUnixTimestamp(${name(time)}) * 1000 as t,\n  ${columns.join(",\n  ")}\nfrom (\n${inner(sql)}\n)\ngroup by t\norder by t`;
}

/**
 * The highest line at each moment, with the period and the environment of the alert in place of those of the page.
 * The highest moment comes last, which is the one an alert reads: the latest is still being filled.
 */
export function alertSql(sql: string, reading: Reading | null, columns: readonly Column[]): string | null {
  const number = reading?.numbers[0] ?? columns.find(isNumeric)?.name;
  if (!number) return null;
  const asked = inner(sql)
    .replace(/\$__timeFilter\(([\w.]+)\)/g, "$1 >= toDateTime64({from:String}, 3) and $1 <= toDateTime64({to:String}, 3)")
    .replace(/\$__bucket\(([\w.]+)\)/g, "toUnixTimestamp(toStartOfInterval($1, toIntervalSecond({step:UInt32}))) * 1000")
    .replace(/\$__env\b/g, "{env:String}");
  return `select ${reading ? `toUnixTimestamp(${name(reading.time)})` : "toUnixTimestamp(now())"} * 1000 as t, max(${name(number)}) as v\nfrom (\n${asked}\n)\ngroup by t\norder by v`;
}
