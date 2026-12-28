import { useMemo } from "react";
import type { RunLine, runTotals, RunState } from "@server/api/runs.ts";
import { runListFn } from "@web/fns/jobs.ts";
import { useScoped } from "@web/lib/api.ts";
import { useWithinOf } from "@web/lib/known.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { written } from "@web/lib/write.ts";
import { type Columns, columnsOf, Empty, Ident, Meter, Name, nameWidth, Squares, usePlan } from "../kit/index.ts";
import css from "./list.module.css";
import { endedAt, isToday } from "./words.ts";

export type Totals = Awaited<ReturnType<typeof runTotals>>;
export const LABELS = [["waiting", "Waiting"], ["running", "Running"], ["failed", "Failed for good"], ["done", "Finished"]] as const;
/** Opens on what needs a person. */
export const firstOf = ({ late, held, gaveUp, waiting }: Totals): RunState => (late || waiting ? "waiting" : gaveUp ? "failed" : held ? "running" : "done");

export const ORDERS = {
  waiting: [{ value: "oldest", label: "Oldest" }, { value: "next", label: "Next try" }],
  running: [{ value: "oldest", label: "Oldest" }, { value: "newest", label: "Newest" }],
  failed: [{ value: "grouped", label: "Grouped" }, { value: "newest", label: "Newest" }],
  done: [{ value: "newest", label: "Newest" }, { value: "slowest", label: "Slowest" }],
} as const;
const NONE = { waiting: "Nothing waits", running: "Nothing runs", failed: "No run failed for good", done: "No run finished" } as const;

/** What the rows have to say: a column that would be empty from top to bottom is not there. */
type Told = { /** The width of their names. */ name: number; of: number; /** They all ended today. */ today: boolean; said: boolean; customer: boolean; tries: boolean; next: boolean; worker: boolean; own: { label: string; kind?: string }[] };
export const TOLD: Told = { name: 140, of: 0, today: true, said: false, customer: true, tries: false, next: false, worker: true, own: [] };
const toldBy = (rows: readonly RunLine[], of: number, kind?: string): Told => ({
  name: Math.min(200, Math.max(140, ...rows.map((one) => 44 + (nameWidth(one.about || one.id) ?? 0)))),
  of,
  today: rows.every(({ at }) => isToday(at)),
  said: rows.some((one) => one.said),
  customer: rows.some((one) => one.customer !== ""),
  tries: of > 0 && rows.some((one) => one.tries + one.putOff > 0),
  next: rows.some((one) => one.next > 0),
  worker: rows.some((one) => one.worker !== ""),
  // The team's own columns are those of one job. In a list of many they would be holes.
  own: (kind && rows.find((one) => one.columns)?.columns?.map((fact) => ({ label: fact.label, kind: fact.kind }))) || [],
});

const row = columnsOf<RunLine>();
const RUN = (said: boolean, name: number) => row.accessor((one) => one.about || one.id, { id: "run", header: "Run", enableSorting: false, cell: ({ row: { original }, getValue }) => (original.said ? getValue() : <Ident>{getValue()}</Ident>), meta: said ? { width: "minmax(190px, 1fr)", phone: "minmax(140px, 1fr)", waits: "name" } : { width: `minmax(${name}px, 0.5fr)`, phone: "minmax(124px, 1fr)", waits: "name" } });
const NUMBERS = new Set(["number", "money", "duration", "reading"]);
/** A column that the team added to the runs of this job. */
const OWN = (label: string, kind?: string) => row.accessor((one) => { const fact = one.columns?.find((each) => each.label === label); return fact?.hidden ? "Hidden" : written(fact?.value, fact); }, { id: `own ${label}`, header: label, enableSorting: false, meta: { width: "minmax(90px, 0.5fr)", phone: false, ...(NUMBERS.has(kind ?? "") && { align: "end" as const }) } });
const QUEUE = row.accessor("kind", { header: "Queue", cell: (cell) => <Name plain of={{ is: "job", name: cell.getValue() }} />, meta: { width: "minmax(190px, 0.8fr)", phone: false, waits: "name" } });
const CUSTOMER = row.accessor("customer", { header: "Customer", cell: (cell) => cell.getValue(), meta: { width: "minmax(144px, 1fr)", phone: false, waits: "name" } });
const TRIES = (of: number) => row.accessor("tries", { header: "Tries", cell: (cell) => (cell.getValue() ? <Squares isSaid of={Array.from({ length: of }, (_, i) => (i < cell.getValue() ? "bad" : "off"))} says={`${Math.min(cell.getValue(), of)} of ${of}`} /> : <span className={css.none}>{cell.row.original.putOff ? `Put off ${say.count(cell.row.original.putOff)}` : "Not yet"}</span>), meta: { width: `${of * 11 + 80}px`, phone: false } });
const NEXT = (asked: boolean) => row.accessor((one) => one.next || Number.MAX_SAFE_INTEGER, { id: "next", header: "Next try", cell: ({ row: { original } }) => <span className={css.quiet}>{original.next ? say.at(original.next) : ""}</span>, meta: { width: "88px", align: "end", phone: asked ? "88px" : false } });
const WAITED = (now: number) => row.accessor((one) => (one.later ? -1 : now - one.at), { id: "waited", header: "Waiting", cell: ({ row: { original } }) => (original.later ? <span className={css.none}>Not yet</span> : say.since(original.at, now)), meta: { width: "112px", align: "end" } });
const AGAINST = (now: number) => row.accessor((one) => (one.usual ? (now - one.at) / one.usual : 0), { id: "against", header: "Against usual", cell: ({ row: { original: { at, usual, held } } }) => (usual ? <Meter value={now - at} usual={usual} of={usual * 2} bad={held} label={`${say.length(now - at)}, usually ${say.length(usual)}`} /> : null), meta: { width: "200px", phone: false, waits: "bar" } });
const RAN = (now: number) => row.accessor((one) => now - one.at, { id: "ran", header: "Running", cell: (cell) => say.length(cell.getValue()), meta: { width: "112px", align: "end" } });
const WORKER = row.accessor("worker", { header: "Worker", cell: (cell) => <span className={css.quiet}><Ident>{cell.getValue()}</Ident></span>, meta: { width: "minmax(124px, 0.4fr)", phone: false } });
const TOOK = (within: (kind: string) => number) => row.accessor("took", { header: "Took", cell: ({ row: { original } }) => { const most = within(original.kind); return most && original.took > most ? <span className={css.slow} title={`Should take ${say.length(most)} at most`}>{say.length(original.took)}</span> : say.length(original.took); }, meta: { width: "88px", align: "end", phone: false } });
const ENDED = (today: boolean) => row.accessor("at", { header: "Ended", cell: (cell) => <span className={css.quiet}>{endedAt(cell.getValue())}</span>, meta: { width: today ? "104px" : "124px", align: "end", phone: today ? "104px" : "124px" } });

export function columnsFor(state: RunState, { name, of, today, said, customer, tries, next, worker, own }: Told, { now, queue, byNext, within }: { now: number; queue: boolean; byNext: boolean; within: (kind: string) => number }): Columns<RunLine> {
  const who = [RUN(said, name), ...own.map(({ label, kind }) => OWN(label, kind)), ...(queue ? [QUEUE] : []), ...(customer ? [CUSTOMER] : [])];
  if (state === "waiting") return [...who, ...(tries ? [TRIES(of)] : []), ...(next || byNext ? [NEXT(byNext)] : []), WAITED(now)];
  if (state === "running") return [...who, AGAINST(now), RAN(now)];
  return [...who, TOOK(within), ...(worker && !own.length ? [WORKER] : []), ENDED(today)];
}

type Asking = { state: RunState; /** Only the runs of this queue. */ kind?: string; q?: string; cause?: string; by: string };
/** The runs in one state, and the columns they have something to say in. */
export function useRuns({ state, kind, q = "", cause, by }: Asking, of: number) {
  const grouped = by === "grouped";
  const asked = useScoped(runListFn, { state, ...(kind && { kind }), ...(q && { q }), ...(by === "slowest" && { order: "slowest" as const }), ...(!grouped && cause && { cause }) });
  const rows = asked.data?.rows;
  const told = usePlan(`runs ${state} ${kind ?? ""}`, rows?.length ? toldBy(rows, of, kind) : undefined, TOLD);
  const within = useWithinOf();
  const [now, columns] = [useScope().params.to, JSON.stringify(told)];
  const shown = useMemo(() => columnsFor(state, JSON.parse(columns) as Told, { now, queue: !kind, byNext: by === "next", within }), [state, columns, now, kind, by, within]);
  const isBad = state === "running" ? (one: RunLine) => one.held || (within(one.kind) > 0 && now - one.at > within(one.kind)) : undefined;
  return { asked, rows, causes: asked.data?.causes, all: asked.data?.all ?? 0, columns: shown, isBad };
}
export const Without = ({ state }: { state: RunState }) => <Empty kind="run">{NONE[state]}</Empty>;
