import { type ReactNode, useMemo } from "react";
import type { DayRuns, Schedule } from "@server/api/schedules.ts";
import { useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { type Asked, Block, columnsOf, type Columns, DayHours, DayStrip, Ends, type GroupHead, Squares, Table, usePlan } from "../kit/index.ts";
import css from "./list.module.css";
import { nextAt, whenOf } from "./schedule.tsx";

const DAY = 86_400_000;
const minutes = (times: readonly number[], day: number) => times.map((at) => (at - day) / 60_000);
const nextOf = ({ next, state }: Schedule, day: number) => (next ? nextAt(next, day, true) : state === "off" ? "Off" : "Not yet");

const HOUR = 3_600_000;
/** What is wrong, then how often the others run, then what somebody turned off. */
const GROUPS: readonly (readonly [string, (one: Schedule) => boolean, GroupHead])[] = [
  ["Late", ({ state }) => state === "late", { tone: "bad" }],
  ["Failed", ({ state }) => state === "failed", { tone: "bad" }],
  ["Off", ({ state }) => state === "off", { tone: "quiet", isFolded: true }],
  ["Every hour or less", ({ pace }) => pace > 0 && pace <= HOUR, { tone: "new" }],
  ["Several times a day", ({ pace }) => pace > 0 && pace < DAY - HOUR, { tone: "new" }],
  // A day is 25 hours long once a year.
  ["Once a day", ({ pace }) => pace > 0 && pace <= DAY + HOUR, { tone: "new" }],
  ["Less often", ({ pace }) => pace > 0, { tone: "new" }],
  ["Any time", () => true, { tone: "quiet" }],
];
const ORDER = ["Late", "Failed", "Every hour or less", "Several times a day", "Once a day", "Less often", "Any time", "Off"];
const HEADS = Object.fromEntries(GROUPS.map(([name, , head]) => [name, head]));
const groupOf = (one: Schedule) => GROUPS.find(([, is]) => is(one))![0];
/** By group, and in each as they came: the next one first. */
export const inGroups = (all: readonly Schedule[]) => all.toSorted((a, b) => ORDER.indexOf(groupOf(a)) - ORDER.indexOf(groupOf(b)));

/** A day with a run missed is not a whole one, however often it runs. */
const dayOf = (one: DayRuns) => (!one || !one.planned ? "off" : one.ran < one.planned * 0.9 ? "bad" : "good");
function Weeks({ days }: { days: readonly DayRuns[] }) {
  const of = days.map(dayOf);
  return <Squares of={of} says={`${say.times(of.filter((one) => one === "bad").length, "day")} with a run missed`} />;
}

/** As wide as the longest of these, so that the days get all that is left. */
const widthOf = (texts: readonly string[], letter: number, around: number, most: number) => Math.min(most, Math.ceil(Math.max(5, ...texts.map(({ length }) => length)) * letter) + around);
type Widths = { name: number; when: number; next: number };
const FIRST: Widths = { name: 228, when: 124, next: 110 };
/** The day is what is read here: a name longer than this keeps its two ends. */
const LONGEST = 228;

const row = columnsOf<Schedule>();
const columnsFor = ({ name, when, next }: Widths, now: number, day: number, weeks: boolean): Columns<Schedule> => [
  row.accessor("name", { header: "Schedule", enableSorting: false, cell: (cell) => <Ends>{cell.getValue()}</Ends>, meta: { width: `minmax(176px, ${name}px)`, phone: "minmax(0, 1fr)", waits: "name" } }),
  row.accessor(whenOf, { id: "when", header: "Runs", enableSorting: false, cell: (cell) => <span className={css.quiet}>{cell.getValue()}</span>, meta: { width: `${when}px`, phone: false } }),
  weeks
    ? row.accessor((one) => one.days.length, { id: "days", header: `${say.day(day - 13 * DAY)} to today`, enableSorting: false, cell: ({ row: { original } }) => <Weeks days={original.days} />, meta: { width: "minmax(136px, 1fr)", phone: false, waits: "bar" } })
    : row.accessor((one) => one.ran.length, { id: "day", header: () => <span className={css.across}><DayHours /></span>, enableSorting: false, cell: ({ row: { original } }) => <DayStrip runs={minutes([...original.ran, ...original.ahead], day)} missed={minutes(original.missed, day)} now={(now - day) / 60_000} />, meta: { width: "minmax(136px, 1fr)", phone: false, waits: "bar" } }),
  row.accessor((one) => one.next ?? 0, { id: "next", header: "Next", enableSorting: false, cell: ({ row: { original } }) => <span className={css.quiet}>{nextOf(original, day)}</span>, /* Where the day has no room it goes to the edge. */ meta: { width: `minmax(${next}px, auto)`, align: "end" } }),
];

/** What starts on a clock, what is late first: its day, or its two weeks. Without rows, as many wait as last time, in the same columns. */
export function Schedules({ asked, rows, now, day, weeks, selected, onSelect, empty, children }: { /** What stands over the list. */ children: ReactNode; asked: Asked<unknown>; rows?: Schedule[]; now: number; day: number; weeks: boolean; selected?: string; onSelect: (id: string) => void; empty: ReactNode }) {
  const open = useOpen();
  const { name, when, next } = usePlan("schedules", rows?.length ? { name: widthOf(rows.map((one) => one.name), 7.9, 30, LONGEST), when: widthOf(rows.map(whenOf), 7.7, 28, 220), /* "Wed 03:00" is the widest for its letters, 73 px. */ next: widthOf(rows.map((one) => nextOf(one, day)), 8.2, 36, 180) } : undefined, FIRST);
  const columns = useMemo(() => columnsFor({ name, when, next }, now, day, weeks), [name, when, next, now, day, weeks]);
  return <Block list title="Schedules">{children}<Table label="Schedules" of={asked} columns={columns} rows={rows} rowId={({ id }) => id} selected={selected} onSelect={onSelect} onOpen={(id) => { if (!id.startsWith("beat:")) open({ is: "job", name: id }); }} group={groupOf} heads={HEADS} empty={empty} /></Block>;
}
