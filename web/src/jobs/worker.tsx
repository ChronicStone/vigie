import type { WorkerFile, WorkerRow } from "@server/api/workers.ts";
import { workerFileFn } from "@web/fns/jobs.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Answer, Beats, Block, ButtonLink, Chart, ChartGroup, type Figure, Figures, Hole, Line, Lines, Measure, Pairs, Read, Tag, usePlan } from "../kit/index.ts";
import { RunButton } from "../shell/act.tsx";
import css from "./list.module.css";

/** The machine speaks in MB. */
export const memoryOf = (mb: number) => say.figure(mb, "MB");
const useWorker = (name: string | undefined) => useScoped(workerFileFn, { name: name ?? "" }, { enabled: name !== undefined });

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
      note: held ? `held ${say.since(held.since, to)}` : say.times(runs, "run"),
      bad: held !== undefined,
    };
  });
}
const HOUR = 3_600_000;
export function WorkerQueues({ name, now }: { name?: string; now: number }) {
  const asked = useWorker(name);
  const count = usePlan("queues of a worker", asked.data?.lanes.length, 6);
  const page = (file?: WorkerFile) => (
    <Block kind="queue" title={name ? `Queues of ${name}` : "Queues"} meta={file && (file.lanes.length ? say.times(file.runs, "run") : "nothing run")}>
      {!file ? <Beats waiting={count} from={now - HOUR} to={now} now /> : file.lanes.length > 0 && <Beats rows={lanesOf(file)} from={file.from} to={file.to} now />}
    </Block>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

const isBad = (level: string) => level === "error" || level === "fatal";
const OpenLogs = ({ name }: { name: string }) => <ButtonLink render={<Go to="/logs" search={{ q: `workerId:${name}` }} />}>Open logs</ButtonLink>;

/** One worker: since when it works or what it holds, its memory, what it said last. Without it, the same blocks wait. */
export function WorkerRail({ worker, now }: { worker?: WorkerRow; now: number }) {
  const asked = useWorker(worker?.name);
  // Those that went silent stand first: one of them is what the page opens on, until it is known.
  const plan = usePlan("worker", asked.data && worker && { logs: asked.data.logs.length > 0, memory: asked.data.memory !== null, silent: worker.silent }, { logs: true, memory: true, silent: true });
  const rest = (file?: WorkerFile) => (
    <>
      {plan.memory && (
        <Block kind="service" title="Memory" meta={worker && worker.memory !== null && <Amount>{memoryOf(worker.memory)}</Amount>}>
          <ChartGroup period={[file?.from ?? now - HOUR, file?.to ?? now]} now={file?.to ?? now}>
            {file?.memory ? <Chart quiet title="Memory" start={file.from} step={file.step} height={140} format={memoryOf} series={[{ id: "memory", label: "Memory", tone: 1, fill: true, values: file.memory }]} /> : <Chart waiting title="Memory" height={140} />}
          </ChartGroup>
        </Block>
      )}
      {plan.logs && (
        <Block kind="logs" title="Last logs" actions={worker?.silent && <OpenLogs name={worker.name} />}>
          <Lines label="Last logs" waiting={!file}>{file?.logs.map((one, nth) => <Line key={one.id} nth={nth} to={{ is: "event", id: one.id }} name={one.kind || one.says} note={say.clock(one.at, "second")} state={one.kind !== "" && isBad(one.level) ? <Tag>Failed</Tag> : undefined} bad={isBad(one.level)} figure={one.kind ? say.length(one.took) : undefined} />)}</Lines>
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

const DAY_OR_MORE = { id: "since", label: "Up", value: "24", unit: "h", note: "or more" } as const;
/** Since when it is there, on which release, and what it could not do. */
function Working({ worker, file }: { worker?: WorkerRow; file?: WorkerFile }) {
  const facts: Figure[] | undefined = file && [
    file.since ? { id: "since", label: "Since", value: say.clock(file.since) } : DAY_OR_MORE,
    ...(file.release ? [{ id: "release", label: "Release", value: file.release.slice(0, 8) }] : []),
    { id: "failed", label: "Failed", value: say.count(file.failed), note: `of ${say.times(file.runs, "run")}`, tone: file.failed ? "bad" : undefined },
  ];
  return (
    <Block kind="worker" title={worker?.name ?? <Hole w={96} />} tag={worker?.stopped && <Tag tone="quiet">{`Stopped ${say.clock(worker.last)}`}</Tag>} actions={worker ? <OpenLogs name={worker.name} /> : <Hole w={92} as="control" />}>
      {facts ? <Figures label="This worker" figures={facts} /> : <Figures waiting label="This worker" figures={[{ id: "since", label: "Since" }, { id: "release", label: "Release" }, { id: "failed", label: "Failed", note: true }]} />}
    </Block>
  );
}

/** It stopped answering with runs in its hands: for how long, which ones, and who waits behind. */
function Silent({ worker, file, now }: { worker?: WorkerRow; file?: WorkerFile; now: number }) {
  if (!worker) return <Block kind="worker" title={<Hole w={96} />} actions={<><Hole w={92} as="control" /><Hole w={92} as="control" /></>}><Measure /><Pairs of="what a worker holds" waiting={["Holds", "About", "Customer", "Last sign", "Release"]} /></Block>;
  const { name, holds, behind, last } = worker;
  const held = holds[0]!;
  return (
    <Block
      kind="worker"
      tone="bad"
      title={name}
      actions={<><ButtonLink render={<Go {...toOf({ is: "run", id: held.id })} />}>Open run</ButtonLink><RunButton id={held.id} about={held.about} verb="requeue" on={{ job: held.kind, stands: "held" }} kind="primary">Hand over</RunButton></>}
    >
      <Measure value={<strong className={css.late}><Amount>{say.since(last, now)}</Amount></strong>} label="silent" aside={behind > 0 ? `${say.count(behind)} waiting` : undefined} />
      <Pairs
        of="what a worker holds"
        rows={[
          ["Holds", <Go key="holds" {...toOf({ is: "run", id: held.id })}><Read>{held.kind}</Read></Go>],
          held.about !== "" && ["About", held.about],
          held.customer !== "" && ["Customer", held.customer],
          holds.length > 1 && ["Others", say.times(holds.length - 1, "more run")],
          ["Last sign", say.at(last, "full", now)],
          file?.release !== "" && ["Release", file?.release.slice(0, 8) ?? <Hole key="release" w={64} />],
        ]}
      />
    </Block>
  );
}
