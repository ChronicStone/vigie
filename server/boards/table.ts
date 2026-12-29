import type { Cell, Drawing, Line } from "./draw.ts";
import type { Look } from "./board.ts";
import { without } from "../lib/asked.ts";

type Row = Record<string, Cell>;
const isNumber = (value: Cell | undefined) => value !== null && value !== undefined && value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value));
/** A column named for trouble is red, wherever it is in the SQL. */
const isTrouble = (name: string) => /^(errors?|failed|failures?|bad|5xx)$/i.test(name);
/** "due_now" is read "Due now". */
export const spoken = (name: string) => { const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_.:\s]+/g, " ").trim(); return words.charAt(0).toUpperCase() + words.slice(1); };

/** What the rows of someone's SQL draw. */
export function ofRows(rows: readonly Row[], columns: readonly string[], as: Look, period: readonly [number, number], failing = false): Drawing {
  if (!rows.length) return { is: "nothing", because: "nothing matched" };
  const at = columns.find((name) => /^(t|at|time|minute|bucket)$/i.test(name) && rows.every((row) => isNumber(row[name]) || !Number.isNaN(Date.parse(String(row[name])))));
  if (as === "number") {
    const value = Object.values(rows[0]!).find(isNumber);
    return { is: "number", value: value === undefined ? null : Number(value), change: null, start: period[0], step: 0, values: [], bad: failing && Number(value) > 0 };
  }
  if (at && (as === "lines" || as === "bars" || as === "area" || as === "spread")) return linesOf(rows, columns, at, period, as === "bars" || as === "area");
  if (as !== "table") {
    const value = columns.find((name) => rows.every((row) => isNumber(row[name]) || row[name] === null));
    const name = columns.find((each) => each !== value);
    if (value && name) return { is: "list", rows: rows.map((row, i) => ({ id: String(i), label: String(row[name] ?? "") || without(spoken(name)), value: isNumber(row[value]) ? Number(row[value]) : null, bad: false })), more: false };
  }
  return { is: "rows", columns: [...columns], rows: [...rows] };
}

/** Moments nobody counted are zeros for what is counted, and nothing for what is measured. */
function linesOf(rows: readonly Row[], columns: readonly string[], at: string, [from, to]: readonly [number, number], counted: boolean): Drawing {
  const timeOf = (row: Row) => (isNumber(row[at]) ? Number(row[at]) : Date.parse(`${String(row[at]).replace(" ", "T")}${/[Zz+]/.test(String(row[at])) ? "" : "Z"}`));
  const times = [...new Set(rows.map(timeOf))].toSorted((a, b) => a - b);
  const gaps = times.slice(1).map((time, i) => time - times[i]!);
  const step = Math.max(1000, gaps.length ? Math.min(...gaps) : (to - from) / 60);
  const start = times[0]! - Math.max(0, Math.floor((times[0]! - from) / step)) * step;
  const length = Math.max(1, Math.min(2000, Math.floor((Math.max(to, times.at(-1)!) - start) / step) + 1));
  const slot = (row: Row) => Math.round((timeOf(row) - start) / step);
  const numbers = columns.filter((name) => name !== at && rows.some((row) => isNumber(row[name])) && rows.every((row) => isNumber(row[name]) || row[name] === null));
  const told = columns.find((name) => name !== at && !numbers.includes(name));
  const empty = () => Array.from({ length }, (): number | null => (counted ? 0 : null));
  const lines: Line[] = [];
  if (told && numbers.length === 1) {
    // One row for each moment and each name: every name is a line.
    const held = new Map<string, (number | null)[]>();
    for (const row of rows) {
      const name = String(row[told] ?? "") || without(spoken(told));
      if (!held.has(name)) held.set(name, empty());
      if (isNumber(row[numbers[0]!])) held.get(name)![slot(row)] = Number(row[numbers[0]!]);
    }
    const sum = (values: readonly (number | null)[]) => values.reduce<number>((all, value) => all + (value ?? 0), 0);
    for (const [name, values] of [...held].toSorted((a, b) => sum(b[1]) - sum(a[1])).slice(0, 8)) lines.push({ id: name, label: name, values, bad: isTrouble(name) });
    return lines.length ? { is: "lines", start, step, adds: counted, whole: false, lines, more: held.size > lines.length } : { is: "nothing", because: "nothing matched" };
  }
  for (const name of numbers.slice(0, 8)) {
    const values = empty();
    for (const row of rows) if (isNumber(row[name])) values[slot(row)] = Number(row[name]);
    lines.push({ id: name, label: spoken(name), values, bad: isTrouble(name) && values.some(Boolean) });
  }
  if (!lines.length) return { is: "nothing", because: "nothing matched" };
  // "ok" and "error" side by side are two parts of one count.
  if (counted && lines.length > 1) return { is: "lines", start, step, adds: true, whole: true, lines: [{ id: "\0all", label: "All", bad: false, values: Array.from({ length }, (_, i) => lines.reduce((all, { values }) => all + (values[i] ?? 0), 0)) }, ...lines.filter(({ bad, id }) => bad || (!isTrouble(id) && lines.length > 2))], more: false };
  return { is: "lines", start, step, adds: counted, whole: false, lines, more: false };
}
