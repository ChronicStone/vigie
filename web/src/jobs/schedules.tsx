import { type ReactNode, useMemo } from "react";
import type { DayRuns, Schedule } from "@server/api/schedules.ts";
import { useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { type Asked, Block, columnsOf, type Columns, DayHours, DayStrip, Named, Squares, Table, usePlan } from "../kit/index.ts";
import css from "./list.module.css";
import { nextAt, whenOf } from "./schedule.tsx";

const DAY = 86_400_000;
const isWrong = ({ state }: Schedule) => state === "late" || state === "failed";
const minutes = (times: readonly number[], day: number) => times.map((at) => (at - day) / 60_000);
const nextOf = ({ next, state }: Schedule, day: number) => (next ? nextAt(next, day, true) : state === "off" ? "Off" : "Not yet");

/** A day with a run missed is not a whole one, however often it runs. */
const dayOf = (one: DayRuns) => (!one || !one.planned ? "off" : one.ran < one.planned * 0.9 ? "bad" : "good");
function Weeks({ days }: { days: readonly DayRuns[] }) {
  const of = days.map(dayOf);
  return <Squares of={of} says={`${say.times(of.filter((one) => one === "bad").length, "day")} with a run missed`} />;
}

/** As wide as the longest of these, so that the days get all that is left. */
const widthOf = (texts: readonly string[], letter: number, around: number, most: number) => Math.min(most, Math.ceil(Math.max(5, ...texts.map(({ length }) => length)) * letter) + around);
type Widths = { name: number; when: number; next: number };
const FIRST: Widths = { name: 300, when: 128, next: 104 };

const row = columnsOf<Schedule>();
const columnsFor = ({ name, when, next }: Widths, now: number, day: number, weeks: boolean): Columns<Schedule> => [
  row.accessor("name", { header: "Schedule", enableSorting: false, cell: ({ row: { original } }) => <Named kind="clock" bad={isWrong(original)}>{original.name}</Named>, meta: { width: `minmax(196px, ${name}px)`, phone: "minmax(0, 1fr)", waits: "name" } }),
  row.accessor(whenOf, { id: "when", header: "Runs", enableSorting: false, cell: (cell) => <span className={css.quiet}>{cell.getValue()}</span>, meta: { width: `${when}px`, phone: false } }),
  weeks
    ? row.accessor((one) => one.days.length, { id: "days", header: `${say.day(day - 13 * DAY)} to today`, enableSorting: false, cell: ({ row: { original } }) => <Weeks days={original.days} />, meta: { width: "minmax(136px, 1fr)", phone: false, waits: "bar" } })
    : row.accessor((one) => one.ran.length, { id: "day", header: () => <span className={css.across}><DayHours /></span>, enableSorting: false, cell: ({ row: { original } }) => <DayStrip runs={minutes([...original.ran, ...original.ahead], day)} missed={minutes(original.missed, day)} now={(now - day) / 60_000} />, meta: { width: "minmax(136px, 1fr)", phone: false, waits: "bar" } }),
  row.accessor((one) => one.next ?? 0, { id: "next", header: "Next", enableSorting: false, cell: ({ row: { original } }) => <span className={css.quiet}>{nextOf(original, day)}</span>, meta: { width: `${next}px`, align: "end", phone: "104px" } }),
];

/** What starts on a clock, what is late first: its day, or its two weeks. Without rows, as many wait as last time, in the same columns. */
export function Schedules({ asked, rows, now, day, weeks, selected, onSelect, empty }: { asked: Asked<unknown>; rows?: Schedule[]; now: number; day: number; weeks: boolean; selected?: string; onSelect: (id: string) => void; empty: ReactNode }) {
  const open = useOpen();
  const { name, when, next } = usePlan("schedules", rows?.length ? { name: widthOf(rows.map((one) => one.name), 7.9, 64, 420), when: widthOf(rows.map(whenOf), 7.1, 34, 220), next: widthOf(rows.map((one) => nextOf(one, day)), 7.1, 44, 180) } : undefined, FIRST);
  const columns = useMemo(() => columnsFor({ name, when, next }, now, day, weeks), [name, when, next, now, day, weeks]);
  return <Block list title="Schedules"><Table tall label="Schedules" of={asked} columns={columns} rows={rows} rowId={({ id }) => id} selected={selected} onSelect={onSelect} onOpen={(id) => { if (!id.startsWith("beat:")) open({ is: "job", name: id }); }} isBad={isWrong} empty={empty} /></Block>;
}
