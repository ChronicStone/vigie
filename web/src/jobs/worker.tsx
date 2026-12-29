import type { WorkerDay, WorkerFile, WorkerRow } from "@server/api/workers.ts";
import { workerDayFn, workerFileFn } from "@web/fns/jobs.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { usePresent } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Answer, Beats, Block, ButtonLink, Chart, ChartGroup, columnsOf, type Columns, type Figure, Figures, type FigureToCome, Hole, Line, Lines, Lives, Named, Read, Table, Tag, usePlan } from "../kit/index.ts";
import { RunButton } from "../shell/act.tsx";
import css from "./list.module.css";

/** The machine speaks in MB. */
export const memoryOf = (mb: number) => say.figure(mb, "MB");
const useWorker = (name: string | undefined) => useFn(workerFileFn, { ...usePresent(), name: name ?? "" }, { enabled: name !== undefined });

/** How many runs it did in each of its queues on one hour. One it holds without a word is a line up to now. */
function lanesOf({ lanes, from, step, to }: WorkerFile) {
  const most = Math.max(1, ...lanes.flatMap(({ bars }) => bars));
  return lanes.map(({ kind, bars, taken, runs }) => {
    const held = taken.find((run) => run.held);
    const begun = held && Math.max(0, Math.floor((held.since - from) / step));
    return {
      name: kind,
      kind: "queue" as const,
      beats: bars.map((n, i) => (i === begun ? n / most : n ? n / most : null)),
      note: held ? `held ${say.since(held.since, to)}` : say.count(runs),
      bad: held !== undefined,
    };
  });
}
const HOUR = 3_600_000;
export function WorkerQueues({ name, now }: { name?: string; now: number }) {
  const asked = useWorker(name);
  const count = usePlan("queues of a worker", asked.data?.lanes.length, 6);
  const page = (file?: WorkerFile) => (
    <Block list kind="queue" title={name ? `Queues of ${name}` : "Queues"} actions={file && <span className={css.sums}><b><Amount>{say.times(file.runs, "run")}</Amount></b></span>}>
      {!file ? <Beats low waiting={count} from={now - HOUR} to={now} now /> : <Beats low rows={lanesOf(file)} from={file.from} to={file.to} now />}
    </Block>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** Who was there today, and the releases that changed them. */
export function WorkersToday({ to }: { to: number }) {
  const { env } = usePresent();
  const day = new Date(to).setHours(0, 0, 0, 0);
  const asked = useFn(workerDayFn, { env, to, day });
  const block = (file?: WorkerDay) => (
    <Block kind="release" title="Today" actions={file && <span className={css.sums}><b><Amount>{say.times(file.workers, "worker")}</Amount></b>{file.releases.length > 0 && <b><Amount>{say.times(file.releases.length, "release")}</Amount></b>}</span>}>
      <Lives from={day} to={file?.to ?? to} lives={file?.lanes.slice(0, MOST_LANES).map((lane, i) => ({ id: String(i), held: lane.map((one) => ({ ...one, isHere: file.to - one.to < HERE })), isGone: file.to - lane.at(-1)!.to >= HERE }))} came={file?.releases.map(({ name, at }) => ({ name: name.slice(0, 8), at }))} />
    </Block>
  );
  return <Answer of={asked} waiting={block()}>{(file) => (file.lanes.length ? block(file) : null)}</Answer>;
}
/** It said something this long ago at most: it is still there. */
const HERE = 5 * 60_000;
const MOST_LANES = 6;

const isBad = (level: string) => level === "error" || level === "fatal";
const OpenLogs = ({ name }: { name: string }) => <ButtonLink render={<Go to="/logs" search={{ q: `workerId:${name}` }} />}>Open logs</ButtonLink>;

/** One worker: since when it works or what it holds, its memory, what it said last. Without it, the same blocks wait. */
type Said = WorkerFile["logs"][number];
const said = columnsOf<Said>();
const LOGS: Columns<Said> = [
  said.accessor("at", { header: "When", cell: ({ getValue }) => <span className={css.quiet}>{say.clock(getValue(), "second")}</span>, meta: { width: "96px", waits: "word" } }),
  said.accessor(({ kind, says }) => kind || says, { id: "what", header: "What", cell: ({ getValue }) => <Read>{getValue()}</Read>, meta: { width: "minmax(0, 1fr)", waits: "name" } }),
  said.accessor("took", { header: "Took", cell: ({ row: { original: { kind, took, level } } }) => (kind ? <span className={isBad(level) ? css.slow : undefined}>{isBad(level) ? "Failed" : <Amount>{say.length(took)}</Amount>}</span> : ""), meta: { width: "88px", align: "end" } }),
];
const MOST_LOGS = 12;
export function WorkerRail({ worker, now }: { worker?: WorkerRow; now: number }) {
  const go = useGo();
  const asked = useWorker(worker?.name);
  // Those that went silent stand first: one of them is what the page opens on, until it is known.
  const plan = usePlan("worker", asked.data && worker && { logs: asked.data.logs.length > 0, memory: asked.data.memory !== null, silent: worker.silent }, { logs: true, memory: true, silent: true });
  const rest = (file?: WorkerFile) => (
    <>
      {plan.memory && (
        <Block fills kind="service" title="Memory">
          <ChartGroup period={[file?.from ?? now - HOUR, file?.to ?? now]} now={file?.to ?? now}>
            {file?.memory ? <Chart title="Memory" start={file.from} step={file.step} height={140} format={memoryOf} series={[{ id: "memory", label: "Memory", tone: 1, fill: true, values: file.memory, whole: worker?.memory }]} /> : <Chart waiting title="Memory" height={140} />}
          </ChartGroup>
        </Block>
      )}
      {plan.logs && (
        <Block kind="logs" title="Last logs" actions={worker?.silent && <OpenLogs name={worker.name} />}>
          <Table low bare fit label="Last logs" columns={LOGS} rows={file?.logs} rowId={({ id }) => id} onOpen={(id) => go(toOf({ is: "event", id }).to)} most={MOST_LOGS} empty="Nothing said" />
        </Block>
      )}
    </>
  );
  return (
    <>
      {(worker?.silent ?? plan.silent) ? <Silent worker={worker} file={asked.data} now={now} /> : <Working worker={worker} file={asked.data} />}
      <Answer of={asked} waiting={rest()}>{rest}</Answer>
    </>
  );
}

/** Since when it is there, on which release, and what it could not do. */
function Working({ worker, file }: { worker?: WorkerRow; file?: WorkerFile }) {
  const facts: Figure[] | undefined = file && [
    { id: "since", label: "Since", as: "text", value: file.since ? say.clock(file.since) : "Yesterday" },
    { id: "release", label: "Release", as: "release", value: file.release ? file.release.slice(0, 8) : "Not said" },
    { id: "failed", label: "Failed", value: say.count(file.failed), unit: `of ${say.count(file.runs)}`, tone: file.failed ? "bad" : undefined },
  ];
  return (
    <Block kind="worker" title={worker?.name ?? <Hole w={96} />} tag={worker?.stopped && <Tag tone="quiet">{`Stopped ${say.clock(worker.last)}`}</Tag>} actions={worker ? <OpenLogs name={worker.name} /> : <Hole w={92} as="control" />}>
      {facts ? <Figures label="This worker" figures={facts} /> : <Figures waiting label="This worker" figures={[{ id: "since", label: "Since", as: "text" }, { id: "release", label: "Release", as: "text" }, { id: "failed", label: "Failed" }]} />}
    </Block>
  );
}

const SILENT = [{ id: "silent", label: "Silent" }, { id: "last", label: "Last sign", as: "text" }, { id: "release", label: "Release", as: "text" }] as const satisfies readonly FigureToCome[];
/** Of the runs in its hands, so many are lines. */
const FIRST_HELD = 3;
/** It stopped answering with runs in its hands: for how long, which ones, and who waits behind. */
function Silent({ worker, file, now }: { worker?: WorkerRow; file?: WorkerFile; now: number }) {
  if (!worker) return <Block kind="worker" title={<Hole w={96} />} actions={<><Hole w={92} as="control" /><Hole w={92} as="control" /></>}><Figures waiting label="This worker" figures={SILENT} /><Lines label="In its hands" waiting={1} /></Block>;
  const { name, holds, behind, last } = worker;
  const held = holds[0]!;
  return (
    <Block
      kind="worker"
      tone="bad"
      title={name}
      actions={<><ButtonLink render={<Go {...toOf({ is: "run", id: held.id })} />}>Open run</ButtonLink><RunButton id={held.id} about={held.about} verb="requeue" on={{ job: held.kind, stands: "held" }} kind="primary">Hand over</RunButton></>}
    >
      <Figures label="This worker" figures={[{ id: "silent", label: "Silent", tone: "bad", value: say.since(last, now) }, { id: "last", label: "Last sign", as: "text", value: say.at(last, "full", now) }, { id: "release", label: "Release", as: "release", value: file ? file.release.slice(0, 8) || "Not said" : "\u2013" }]} />
      <Lines label="In its hands">
        {holds.slice(0, FIRST_HELD).map((run, nth) => <Line key={run.id} nth={nth} bad name={<Named kind="queue" bad>{run.kind}</Named>} note={run.about || run.customer} figure={nth === 0 && behind > 0 ? `${say.count(behind)} waiting` : undefined} to={{ is: "run", id: run.id }} />)}
        {holds.length > FIRST_HELD && <Line name={say.times(holds.length - FIRST_HELD, "more run")} />}
      </Lines>
    </Block>
  );
}
