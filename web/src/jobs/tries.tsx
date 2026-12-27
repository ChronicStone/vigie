import { useState } from "react";
import type { Round, RunFile, RunStep, Try } from "@server/api/run-file.ts";
import * as say from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Go } from "@web/lib/go.tsx";
import { BeatLine, Block, Button, ButtonLink, columnsOf, Compared, Hole, Ident, Jam, Level, Line, Lines, LogLine, Read, Table, Timeline, type Columns, type Kind, type TimelineStep } from "../kit/index.ts";
import css from "./run.module.css";
import { endedAt, isOver } from "./words.ts";

const FEW = 12;
const MINUTE = 60_000;

/** The status when the provider gave one, or else the short word of the app. */
const answerOf = (run: RunFile, one: Try) => {
  const status = run.steps[one.trace]?.steps.findLast((step) => step.failed && step.status)?.status;
  return status ? String(status) : "failed";
};
const idOf = ({ trace, n, start }: Try) => `${trace} ${n} ${start}`;
const nextOf = (run: RunFile) => { const last = run.tries.at(-1); return last && !isOver(run) && last.ended && last.retryAt > run.now ? last.retryAt : 0; };

/** Whoever the run needed, on the hours of its tries: the worker that went silent, the provider that refuses. */
function laneOf({ lane, now }: RunFile): TimelineStep[] {
  if (!lane) return [];
  const { bars, kind, name, host, bad, share, since } = lane;
  const most = Math.max(1, ...bars.map((bar) => bar?.n ?? 0));
  const isWorker = kind === "worker";
  return [{
    id: "lane", name, kind, bad, start: 0, took: 0,
    to: isWorker ? { is: "worker", name } : { is: "provider", name: host },
    lane: <BeatLine bad={isWorker} beats={bars.map((bar) => bar && bar.n / most)} wrong={isWorker ? undefined : bars.map((bar) => bar !== null && bar.bad * 2 > bar.n)} />,
    note: isWorker ? "silent" : bad ? say.share(share) : undefined,
    figure: isWorker ? say.since(since, now) : bad ? "refused" : "works now",
  }];
}

/** Every try on one clock, and the one that is planned. `few`: only the last ones, and nobody else, for a rail. */
export function TriesLine({ run, few, picked, onPick }: { run?: RunFile; few?: number; picked?: string; onPick?: (trace: string) => void }) {
  const label = few ? "Last tries" : "Tries";
  if (!run?.clock) return run ? null : <Timeline waiting label={label} />;
  const { tries, clock: { from, to }, now } = run;
  const [last, next] = [tries.at(-1)!, nextOf(run)];
  const shown = few ? tries.slice(-few) : tries;
  const steps = shown.map((one): TimelineStep => {
    const held = one === last && !one.ended && run.state !== "RUNNING";
    const took = (one.ended || now) - one.start;
    return { id: idOf(one), name: `Try ${one.n}`, by: few ? undefined : one.worker, start: one.start - from, took, bad: one.failed || held, note: held ? "silent" : one.failed ? answerOf(run, one) : undefined, figure: one.ended ? say.length(took) : say.since(one.start, now) };
  });
  if (next) steps.push({ id: "next", name: `Try ${last.n + 1}`, planned: true, start: next - from, took: 0, figure: next - now < 60 * MINUTE ? say.ahead(next, now) : say.at(next) });
  const [first, end] = to - from < 5 * MINUTE ? [say.clock(from, "second"), say.clock(to, "second")] : [say.at(from), say.at(to)];
  return (
    <Timeline
      label={label}
      steps={few ? steps : [...steps, ...laneOf(run)]}
      whole={to - from}
      format={say.length}
      hours={{ from: first, to: next || last.ended ? end : "Now", ...(next > 0 && { now: { at: now - from } }) }}
      picked={onPick && tries.length > 1 ? idOf(shown.findLast(({ trace }) => trace === picked) ?? last) : undefined}
      onPick={onPick && tries.length > 1 ? (id) => onPick(id.split(" ")[0]!) : undefined}
    />
  );
}

export function TriesBlock({ run, picked, onPick }: { run?: RunFile; picked: string; onPick: (trace: string) => void }) {
  const [all, setAll] = useState(false);
  if (run && !run.clock) return null;
  const { tries = [], of = 0 } = run ?? {};
  const many = tries.length > FEW;
  return (
    <Block kind="run" title="Tries" meta={run && (of ? `${say.count(tries.length)} of ${say.count(Math.max(of, tries.length))}` : say.count(tries.length))} actions={many && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}>
      <TriesLine run={run && many && !all ? { ...run, tries: tries.slice(-FEW) } : run} picked={picked} onPick={onPick} />
    </Block>
  );
}

const MADE: Record<RunStep["kind"], { kind: Kind; as?: TimelineStep["as"] }> = { service: { kind: "service" }, database: { kind: "database", as: "database" }, provider: { kind: "provider", as: "provider" }, cache: { kind: "cache", as: "cache" }, queue: { kind: "queue", as: "queue" } };
/** What one try did, on its own time. A try that never ended is drawn on the time it usually takes. */
export function StepsBlock({ run, trace, title }: { run?: RunFile; trace: string; /** Beside something else than its run: whose steps they are. */ title?: string }) {
  const [found, one] = [run?.steps[trace], run?.tries.find((each) => each.trace === trace)];
  if (run && (!found || !one)) return null;
  const open = one && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "trace", id: trace })} />}>Open trace</ButtonLink>;
  if (!run || !found || !one) return <Block kind="steps" title={title ?? "Steps"}><Timeline waiting label="Steps" /></Block>;
  const { steps, more, ended, lasted } = found;
  const silent = !ended && run.state !== "RUNNING";
  const reached = Math.max(0, ...steps.map((step) => step.start + step.duration));
  const whole = (ended ? lasted : Math.max(reached * 1.1, run.usual.took)) || 1;
  const lanes = steps.map((step): TimelineStep => ({
    id: step.id, name: step.name, ...MADE[step.kind], start: step.start, took: step.duration, marks: step.marks, bad: step.failed,
    note: step.failed && step.status ? String(step.status) : step.times > 1 ? `${say.count(step.times)} ×` : undefined,
    figure: say.length(step.duration),
  }));
  if (silent) lanes.push({ id: "silent", name: "Silent", kind: "worker", bad: true, start: reached, took: whole - reached, figure: say.since(one.start + reached, run.now) });
  return (
    <Block kind="steps" title={title ?? "Steps"} meta={title || run.tries.length < 2 ? undefined : `try ${one.n}`} actions={open}>
      <Timeline label="Steps" steps={lanes} whole={whole} format={say.length} more={more > 0 ? `${say.count(more)} shorter` : undefined} hours={{ from: say.clock(one.start, "second"), to: ended ? say.length(lasted) : silent ? `usually ${say.length(run.usual.took)}` : "Now" }} />
    </Block>
  );
}

const STATE: Partial<Record<Round["state"], string>> = { FAILED: "Failed", HELD: "Blocked", RUNNING: "Running", SKIPPED: "Nothing to do", CANCELLED: "Cancelled" };
const lastedOf = ({ start, ended }: Round, now: number) => (ended || now) - start;
const round = columnsOf<Round>();
/** The runs of a job that keeps its id, the last one first. The one that is open is the row that is lit: a press opens another. */
export function RoundsBlock({ run, picked, onPick }: { run?: RunFile; picked: string; onPick: (trace: string) => void }) {
  const { rounds, now = 0, pace = 0 } = run ?? {};
  const at = rounds?.findIndex(({ trace }) => trace === picked) ?? 0;
  const [all, setAll] = useState(false);
  const whole = all || at >= FEW;
  const shown = whole ? rounds : rounds?.slice(0, FEW);
  const longest = Math.max(1, ...(shown ?? []).map((one) => lastedOf(one, now)));
  const columns: Columns<Round> = [
    round.accessor("start", { header: "Started", enableSorting: false, cell: (cell) => <Read>{endedAt(cell.getValue())}</Read>, meta: { width: "minmax(92px, max-content)", waits: "word" } }),
    round.accessor("state", { header: "", enableSorting: false, cell: ({ row: { original: { state, tries } } }) => <span className={css.how} data-bad={state === "FAILED" || state === "HELD" || undefined}>{[STATE[state], tries > 1 && say.times(tries, "try", "tries")].filter(Boolean).join(", ")}</span>, meta: { width: "minmax(0, 1fr)", waits: "nothing" } }),
    round.accessor((one) => lastedOf(one, now), { id: "took", header: "Took", enableSorting: false, cell: ({ row: { original } }) => <Compared share={lastedOf(original, now) / longest} bad={original.state === "FAILED"}>{say.length(lastedOf(original, now))}</Compared>, meta: { width: "clamp(150px, 48%, 280px)", align: "end", waits: "compared" } }),
  ];
  return (
    <Block kind="clock" title="Runs" meta={run && !pace && say.count(rounds!.length)} actions={rounds && rounds.length > FEW && at < FEW && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}>
      <Table label="Runs of this job" fit bare columns={columns} rows={shown} rowId={({ trace }) => trace} selected={picked} onSelect={onPick} isBad={({ state }) => state === "FAILED" || state === "HELD"} empty="No run" />
    </Block>
  );
}

type Log = RunFile["logs"][number];
const log = columnsOf<Log>();
const LINES: Columns<Log> = [
  log.accessor("at", { header: "At", cell: (cell) => <Read>{say.clock(cell.getValue(), "second")}</Read>, meta: { width: "104px", phone: "88px", waits: "word" } }),
  log.accessor("level", { header: "Level", cell: (cell) => <Level>{cell.getValue()}</Level>, meta: { width: "72px", phone: "minmax(0, 1fr)" } }),
  log.accessor("says", { header: "Line", cell: (cell) => <LogLine>{cell.getValue()}</LogLine>, meta: { width: "minmax(200px, 1fr)", phone: "under", waits: "name" } }),
];
export function LogsBlock({ run, onOpen }: { run?: RunFile; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const logs = run?.logs;
  if (logs && !logs.length) return null;
  const many = logs !== undefined && logs.length > FEW;
  return (
    <Block kind="logs" title="Logs" meta={logs && say.count(logs.length)} actions={run && <>{many && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}<ButtonLink kind="quiet" render={<Go to="/logs" search={{ q: run.id }} />}>Open logs</ButtonLink></>}>
      <Table label="Logs of a run" dense bare fit columns={LINES} rows={many && !all ? logs.slice(-FEW) : logs} rowId={({ id }) => id} onOpen={onOpen} empty="No log" />
    </Block>
  );
}

/** Its neighbours in the queue: those behind it while it has the slot, those before it while it waits. */
export function OthersBlock({ run, held }: { run?: RunFile; held: boolean }) {
  if (run && !run.others.length) return null;
  return (
    <Block kind="queue" title={held ? "Behind it" : "Before it"} meta={run && held ? say.count(run.waiting) : undefined} actions={run && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "job", name: run.kind })} />}>Open queue</ButtonLink>}>
      <Lines label="Its neighbours" waiting={!run}>{run?.others.map((one, nth) => <Line key={one.id} nth={nth} to={{ is: "run", id: one.id }} name={<Ident>{one.about || one.id}</Ident>} note={one.customer} figure={say.since(one.since, run.now)} />)}</Lines>
    </Block>
  );
}

/** A run that has not started: who has the slot it waits for. */
export function WaitsBlock({ run, holds }: { run?: RunFile; /** One run has the slot, and can be opened. */ holds: boolean }) {
  if (run && !run.waitsFor) return null;
  const { name, why, kind, since: at, run: holder } = run?.waitsFor ?? {};
  return (
    <Block kind={kind ?? "worker"} tone={run && "bad"} title={name ?? <Hole w={72} />} link={kind === "worker" ? <Go {...toOf({ is: "worker", name: name! })} /> : undefined} footer={holder ? <ButtonLink render={<Go {...toOf({ is: "run", id: holder })} />}>Open run</ButtonLink> : !run && holds && <Hole w={132} as="control" />}>
      <div className={css.top}>{run ? <Jam waiting={run.waiting + 1} kind={kind!} name={name!} why={`${why} ${say.since(at!, run.now)}`} /> : <Jam />}</div>
    </Block>
  );
}
