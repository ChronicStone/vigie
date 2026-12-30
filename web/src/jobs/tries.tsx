import { useState } from "react";
import type { Round, RunFile, RunStep, Try } from "@server/api/run-file.ts";
import * as say from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { Amount, type Attempt, Attempts, Block, Button, ButtonLink, columnsOf, Compared, Hole, Ident, Jam, Level, LogLine, Note, Read, Sketch, Table, Timeline, type Columns, type Kind, type TimelineStep, UNKEPT, usePlan } from "../kit/index.ts";
import css from "./run.module.css";
import { endedAt, isOver } from "./words.ts";

const FEW = 12;
/** How wide a letter beside a title is, more or less. */
const LETTER = 6.6;

/** The status when the provider gave one, or else the short word of the app. */
const answerOf = (run: RunFile, one: Try) => {
  const status = run.steps[one.trace]?.steps.findLast((step) => step.failed && step.status)?.status;
  return status ? String(status) : "failed";
};
const idOf = ({ trace, n, start }: Try) => `${trace} ${n} ${start}`;
/** It looked, and it was too early. */
const isPutOff = ({ type }: Try) => type === "WAIT";
/** A run that keeps coming back has no tries to number: each time is known by its hour. */
const nameOf = (run: RunFile, one: Try) => (run.putOff && isPutOff(one) ? endedAt(one.start) : `Try ${one.n}`);
const nextOf = (run: RunFile) => { const last = run.tries.at(-1); return last && !isOver(run) && last.ended && last.retryAt > run.now ? last.retryAt : 0; };

const attemptOf = (run: RunFile, one: Try): Attempt => {
  const isOpen = !one.ended && run.state !== "RUNNING";
  return { id: idOf(one), name: nameOf(run, one), at: one.start, took: one.ended && !one.timed ? null : (one.ended || run.now) - one.start, bad: one.failed, open: isOpen, note: isOpen ? "silent" : one.failed ? answerOf(run, one) : one.refused ? "refused" : undefined };
};
/** Its tries, and the one that is planned. `few`: only the last ones, for a rail. */
export function Tried({ run, few, picked, onPick }: { run?: RunFile; few?: number; picked?: string; onPick?: (trace: string) => void }) {
  if (!run) return <Attempts waiting label="Tries" />;
  const tries = run.putOff ? run.tries.filter((one) => !isPutOff(one)) : run.tries;
  const [last, at] = [tries.at(-1), nextOf(run)];
  if (!last) return null;
  const isRead = onPick && tries.length > 1;
  return (
    <Attempts
      label="Tries"
      tries={(few ? tries.slice(-few) : tries).map((one) => attemptOf(run, one))}
      next={at ? { name: `Try ${last.n + 1}`, at } : undefined}
      now={run.now}
      format={say.length}
      picked={isRead ? idOf(tries.findLast(({ trace }) => trace === picked) ?? last) : undefined}
      onPick={isRead ? (id) => onPick(id.split(" ")[0]!) : undefined}
    />
  );
}

/** One try that its worker took and never ended says nothing: what does is the worker, up to where it stopped. */
const stoppedIn = (run?: RunFile) => (run?.held && run.tries.length === 1 && run.lane?.kind === "worker" && run.clock ? { ...run.lane, clock: run.clock } : null);
export function TriesBlock({ run, picked, onPick }: { run?: RunFile; picked: string; onPick: (trace: string) => void }) {
  const { isStopped } = usePlan("tries of a run", run && { isStopped: stoppedIn(run) !== null }, { isStopped: false });
  if (isStopped) return <Stopped run={run} />;
  const tries = run?.tries.filter((one) => !run.putOff || !isPutOff(one));
  if (run && (!run.clock || !tries!.length)) return null;
  const took = (tries ?? []).flatMap(({ start, ended, timed }) => (ended && timed ? [ended - start] : []));
  const [least, most] = [say.length(Math.min(...took)), say.length(Math.max(...took))];
  return (
    <Block kind="clock" title="Tries" meta={tries && say.count(tries.length)} actions={took.length > 1 && <span>{least === most ? least : `${least} to ${most}`}</span>}>
      <Tried run={run} picked={picked} onPick={onPick} />
    </Block>
  );
}
function Stopped({ run }: { run?: RunFile }) {
  const lane = stoppedIn(run);
  if (!lane) return <Block kind="worker" title={<Hole w={72} />}><Sketch height={SIGNS} /></Block>;
  const { name, bars, since, clock: { from, to } } = lane;
  const most = Math.max(1, ...bars.map((bar) => bar?.n ?? 0));
  return (
    <Block kind="worker" tone="bad" title={name} link={<Go {...toOf({ is: "worker", name })} />} meta="silent" actions={<span><Amount>{say.since(since, run!.now)}</Amount></span>}>
      <Sketch of={{ is: "signs", values: bars.map((bar) => bar && bar.n / most), gone: true }} axis={{ start: from, step: (to - from) / bars.length, isNow: true, format: String }} height={SIGNS} />
    </Block>
  );
}
const SIGNS = 164;

const MADE: Record<RunStep["kind"], { kind: Kind; as?: TimelineStep["as"] }> = { service: { kind: "service" }, database: { kind: "database", as: "database" }, provider: { kind: "provider", as: "provider" }, cache: { kind: "cache", as: "cache" }, queue: { kind: "queue", as: "queue" } };
/** What one try did, on its own time. A try that never ended is drawn on the time it usually takes. */
export function StepsBlock({ run, trace, title }: { run?: RunFile; trace: string; /** Beside something else than its run: whose steps they are. */ title?: string }) {
  const [found, one] = [run?.steps[trace], run?.tries.find((each) => each.trace === trace)];
  const silent = found !== undefined && !found.ended && run?.state !== "RUNNING";
  const meta = title || !run || !found || !one ? "" : [found.ended ? say.length(found.lasted) : "", one.worker, silent && run.usual.took ? `usually ${say.length(run.usual.took)}` : ""].filter(Boolean).join(", ");
  const { said } = usePlan("steps of a run", found && one && { said: meta.length }, { said: 8 });
  if (run && (!found || !one)) return null;
  const open = one && <ButtonLink render={<Go {...toOf({ is: "trace", id: trace })} />}>Open trace</ButtonLink>;
  if (!run || !found || !one) return <Block kind="traces" title={title ?? <Hole w={64} />} meta={!title && said > 0 && <Hole w={Math.round(said * LETTER)} />} under actions={<Hole w={96} as="control" />}><Timeline waiting ruled label="Steps" /></Block>;
  const { steps, more, ended, lasted } = found;
  const reached = Math.max(0, ...steps.map((step) => step.start + step.duration));
  const whole = (ended ? lasted : Math.max(reached * 1.1, run.usual.took)) || 1;
  const lanes = steps.map((step): TimelineStep => ({
    id: step.id, name: step.name, ...MADE[step.kind], start: step.start, took: step.duration, marks: step.marks, bad: step.failed,
    note: step.failed && step.status ? String(step.status) : step.times > 1 ? `${say.count(step.times)} ×` : undefined,
    figure: say.length(step.duration),
  }));
  if (silent) lanes.push({ id: "silent", name: "Silent", kind: "worker", bad: true, start: reached, took: whole - reached, figure: say.since(one.start + reached, run.now) });
  return (
    <Block kind="traces" title={title ?? endedAt(one.start)} meta={meta || undefined} under actions={open}>
      <Timeline ruled label="Steps" steps={lanes} whole={whole} format={say.length} more={more > 0 ? `${say.count(more)} shorter` : undefined} />
    </Block>
  );
}

const look = columnsOf<Try>();
/** Each time that it came back and was too early, the last one first. A press shows what it did that time. */
export function PutOffBlock({ run, picked, onPick }: { run?: RunFile; picked: string; onPick: (trace: string) => void }) {
  const [all, setAll] = useState(false);
  if (run && !run.putOff) return null;
  const looks = run?.tries.filter(isPutOff).toReversed();
  const at = looks?.findIndex(({ trace }) => trace === picked) ?? 0;
  const shown = all || at >= FEW ? looks : looks?.slice(0, FEW);
  const longest = Math.max(1, ...(shown ?? []).map(({ start, ended }) => ended - start));
  const columns: Columns<Try> = [
    look.accessor("start", { header: "At", enableSorting: false, cell: (cell) => <Read>{endedAt(cell.getValue())}</Read>, meta: { width: "minmax(92px, max-content)", waits: "word" } }),
    look.accessor("code", { header: "", enableSorting: false, cell: (cell) => run && !run.putOff!.why && cell.getValue() && <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(0, 1fr)", waits: "nothing" } }),
    look.accessor((one) => (one.timed ? one.ended - one.start : null), { id: "took", header: "Took", enableSorting: false, cell: (cell) => <Compared share={(cell.getValue() ?? 0) / longest}>{say.took(cell.getValue())}</Compared>, meta: { width: "clamp(150px, 48%, 280px)", align: "end", waits: "compared" } }),
  ];
  return (
    <Block kind="clock" title="Looks" meta={run && say.count(run.putOff!.times)} actions={looks && looks.length > FEW && at < FEW && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}>
      <Table label="Times it was put off" fit bare columns={columns} rows={shown} rowId={idOf} selected={shown?.find(({ trace }) => trace === picked) && idOf(shown.find(({ trace }) => trace === picked)!)} onSelect={(id) => onPick(id.split(" ")[0]!)} empty="Never" />
    </Block>
  );
}

const STATE: Partial<Record<Round["state"], string>> = { FAILED: "Failed", REFUSED: "Refused", HELD: "Blocked", RUNNING: "Running", SKIPPED: "Nothing to do", CANCELLED: "Cancelled" };
const lastedOf = ({ start, ended, timed }: Round, now: number) => (ended && !timed ? null : (ended || now) - start);
const round = columnsOf<Round>();
/** The runs of a job that keeps its id, the last one first. The one that is open is the row that is lit: a press opens another. */
export function RoundsBlock({ run, picked, onPick }: { run?: RunFile; picked: string; onPick: (id: string) => void }) {
  const { rounds, now = 0, pace = 0 } = run ?? {};
  const at = rounds?.findIndex(({ id }) => id === picked) ?? 0;
  const [all, setAll] = useState(false);
  const whole = all || at >= FEW;
  const shown = whole ? rounds : rounds?.slice(0, FEW);
  const longest = Math.max(1, ...(shown ?? []).map((one) => lastedOf(one, now) ?? 0));
  const columns: Columns<Round> = [
    round.accessor("start", { header: "Started", enableSorting: false, cell: (cell) => <Read>{endedAt(cell.getValue())}</Read>, meta: { width: "minmax(92px, max-content)", waits: "word" } }),
    round.accessor("state", { header: "", enableSorting: false, cell: ({ row: { original: { state, tries } } }) => <span className={css.how} data-bad={state === "FAILED" || state === "HELD" || undefined} data-warn={state === "REFUSED" || undefined}>{[STATE[state], tries > 1 && say.times(tries, "try", "tries")].filter(Boolean).join(", ")}</span>, meta: { width: "minmax(0, 1fr)", waits: "nothing" } }),
    round.accessor((one) => lastedOf(one, now), { id: "took", header: "Took", enableSorting: false, cell: ({ row: { original } }) => <Compared share={(lastedOf(original, now) ?? 0) / longest} bad={original.state === "FAILED"}>{say.took(lastedOf(original, now))}</Compared>, meta: { width: "clamp(150px, 48%, 280px)", align: "end", waits: "compared" } }),
  ];
  return (
    <Block kind="clock" title="Runs" meta={run && !pace && say.count(rounds!.length)} actions={rounds && rounds.length > FEW && at < FEW && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}>
      <Table label="Runs of this job" fit bare columns={columns} rows={shown} rowId={({ id }) => id} selected={picked} onSelect={onPick} isBad={({ state }) => state === "FAILED" || state === "HELD"} empty="No run" />
    </Block>
  );
}

type Log = RunFile["logs"][number];
const log = columnsOf<Log>();
const linesOf = (dated: boolean): Columns<Log> => [
  log.accessor("at", { header: "At", cell: (cell) => <Read>{(dated ? endedAt : (at: number) => say.clock(at, "second"))(cell.getValue())}</Read>, meta: { width: dated ? "132px" : "104px", phone: dated ? "112px" : "88px", waits: "word" } }),
  log.accessor("level", { header: "Level", cell: (cell) => <Level>{cell.getValue()}</Level>, meta: { width: "72px", phone: false } }),
  log.accessor("says", { header: "Line", cell: (cell) => <LogLine>{cell.getValue()}</LogLine>, meta: { width: "minmax(200px, 1fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
];
const [LINES, DATED] = [linesOf(false), linesOf(true)];
export function LogsBlock({ run, fills, onOpen }: { run?: RunFile; /** It ends its column. */ fills?: boolean; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const logs = run?.logs;
  if (logs && !logs.length && !run!.unkept) return null;
  const many = logs !== undefined && logs.length > FEW;
  const shown = many && !all ? logs.slice(-FEW) : logs;
  return (
    <Block fills={fills} kind="logs" title="Logs" meta={logs && logs.length > 0 && say.count(logs.length)} actions={run && <>{many && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}{logs!.length > 0 && <ButtonLink render={<Go to="/logs" search={{ q: run.id }} />}>Open logs</ButtonLink>}</>}>
      {(!logs || logs.length > 0) && <Table label="Logs of a run" dense bare fit columns={shown && shown.length > 0 && say.day(shown[0]!.at) !== say.day(shown.at(-1)!.at) ? DATED : LINES} rows={shown} rowId={({ id }) => id} isBad={({ level }) => level === "error" || (level === "warn" && "warn")} onOpen={onOpen} empty="No log" />}
      {run?.unkept && <Note>{UNKEPT}</Note>}
    </Block>
  );
}

const OTHERS = { behind: "Behind it", also: "Also waiting", before: "Before it" };
type Other = RunFile["others"][number];
const other = columnsOf<Other>();
const othersIn = (now: number): Columns<Other> => [
  other.accessor((one) => one.about || one.id, { id: "run", header: "Run", enableSorting: false, cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(96px, 0.8fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
  other.accessor("customer", { header: "Customer", enableSorting: false, cell: (cell) => <span className={css.how}>{cell.getValue()}</span>, meta: { width: "minmax(0, 1fr)", phone: "under", waits: "name" } }),
  other.accessor("since", { header: "Age", enableSorting: false, cell: (cell) => <Amount>{say.since(cell.getValue(), now)}</Amount>, meta: { width: "104px", align: "end" } }),
];
export function OthersBlock({ run, as }: { run?: RunFile; as: keyof typeof OTHERS }) {
  const open = useOpen();
  if (run && !run.others.length) return null;
  return (
    <Block kind="queue" title={OTHERS[as]} meta={run && as !== "before" ? say.count(run.waiting) : undefined} actions={run && <ButtonLink render={<Go {...toOf({ is: "job", name: run.kind })} />}>Open queue</ButtonLink>}>
      <Table low fit label="Its neighbours" columns={othersIn(run?.now ?? 0)} rows={run?.others} rowId={({ id }) => id} onOpen={(id) => open({ is: "run", id })} empty="" />
    </Block>
  );
}

/** A run that has not started: who has the slot it waits for. */
export function WaitsBlock({ run, holds }: { run?: RunFile; /** One run has the slot, and can be opened. */ holds: boolean }) {
  if (run && !run.waitsFor) return null;
  const { name, why, kind, since: at, run: holder } = run?.waitsFor ?? {};
  return (
    <Block kind={kind ?? "worker"} tone={run && "bad"} title={name ?? <Hole w={72} />} link={kind === "worker" ? <Go {...toOf({ is: "worker", name: name! })} /> : undefined} footer={holder ? <ButtonLink render={<Go {...toOf({ is: "run", id: holder })} />}>Open run</ButtonLink> : !run && holds && <Hole w={132} as="control" />}>
      {run ? <Jam waiting={run.waiting + 1} kind={kind!} name={name!} why={`${why} ${say.since(at!, run.now)}`} /> : <Jam />}
    </Block>
  );
}
