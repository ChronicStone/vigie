import { shortRelease } from "../../../server/lib/short-release.ts";
import type { LogPattern } from "@server/api/log-page.ts";
import { count } from "@web/lib/say.ts";
import { columnsOf, Level, LogShape, MiniBars, Tag, type Columns } from "../kit/index.ts";

export const patternId = ({ level, pattern }: LogPattern) => `${level} ${pattern}`;
/** How much more there is of everything than the day before: a busier day is no news. */
export function usualIn(rows: readonly LogPattern[] = []) {
  const [now, then] = rows.reduce(([a, b], { lines, before }) => [a + lines, b + (before ?? 0)], [0, 0]);
  return then ? Math.max(1, now / then) : 1;
}

/** A shape that was not there before, or far more often than in the same hours of the day before. */
function newsOf({ since, release, lines, before }: LogPattern, usual: number) {
  if (since !== null) return release ? `New in ${shortRelease(release)}` : "New";
  return before && lines >= 20 && lines >= 10 * before * usual ? `×${count(Math.round(lines / before))}` : undefined;
}

/** Whether any shape is news: a column with nothing in it says nothing. */
export const hasNews = (rows: readonly LogPattern[], usual: number) => rows.some((one) => newsOf(one, usual));

const row = columnsOf<LogPattern>();
/** The lines by shape: what is logged, how often, what is new. */
export const patternColumns = (usual: number, news: boolean): Columns<LogPattern> => [
  row.accessor("level", { header: "Level", enableSorting: false, cell: (cell) => <Level>{cell.getValue()}</Level>, meta: { width: "80px", phone: "72px" } }),
  row.accessor("pattern", { header: "Pattern", enableSorting: false, cell: (cell) => <LogShape>{cell.getValue()}</LogShape>, meta: { width: "minmax(220px, 1fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
  ...(news ? [row.accessor((one) => newsOf(one, usual) ?? "", { id: "change", header: "Change", enableSorting: false, cell: (cell) => cell.getValue() && <Tag tone="quiet">{cell.getValue()}</Tag>, meta: { width: "156px", phone: false, waits: "nothing" } })] : []),
  row.accessor((one) => one.curve.join(), { id: "curve", header: "Over the period", enableSorting: false, cell: ({ row: { original } }) => <MiniBars whole values={original.curve} bad={original.level === "error"} warn={original.level === "warn"} height={24} />, meta: { width: "236px", phone: false, waits: "bar" } }),
  row.accessor("lines", { header: "Lines", cell: (cell) => count(cell.getValue()), meta: { width: "92px", align: "end", phone: "64px" } }),
];
