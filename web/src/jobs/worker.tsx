import type { WorkerFile, WorkerRow } from "@server/api/workers.ts";
import { workerFileFn } from "@web/fns/jobs.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Beats, Block, ButtonLink, Chart, ChartGroup, Hole, Jam, Line, Lines, Measure, Tag, usePlan } from "../kit/index.ts";
import { RunButton } from "../shell/act.tsx";
import css from "./run.module.css";

/** The machine speaks in MB. */
export const memoryOf = (mb: number) => say.figure(mb, "MB");
export const useWorker = (name: string | undefined) => useScoped(workerFileFn, { name: name ?? "" }, { enabled: name !== undefined });

/** What it ran in each of its queues on one hour, and what it can still take. A run it holds without a word is a line up to now. */
function lanesOf({ lanes, from, step, to }: WorkerFile) {
  const most = Math.max(1, ...lanes.flatMap(({ bars }) => bars));
  return lanes.map(({ kind, bars, taken, slots, runs }) => {
    const held = taken.find((run) => run.held);
    const begun = held && Math.max(0, Math.floor((held.since - from) / step));
    return {
      name: kind,
      kind: "queue" as const,
      beats: bars.map((n, i) => (i === begun ? n / most : n ? n / most : null)),
      note: held ? `held ${say.since(held.since, to)}` : slots ? `${say.count(taken.length)} of ${say.times(slots, "slot")}` : say.times(runs, "run"),
      bad: held !== undefined,
    };
  });
}
const HOUR = 3_600_000;
export function WorkerQueues({ name, now }: { name?: string; now: number }) {
  const asked = useWorker(name);
  const count = usePlan("queues of a worker", asked.data?.lanes.length, 6);
  const page = (file?: WorkerFile) => (
    <Block kind="queue" title={name ? `Queues of ${name}` : "Queues"} meta={file && !file.lanes.length ? "nothing run" : undefined}>
      {!file ? <Beats waiting={count} from={now - HOUR} to={now} now /> : file.lanes.length > 0 && <Beats rows={lanesOf(file)} from={file.from} to={file.to} now />}
    </Block>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** One worker: what it does or what it holds, what it said last, its memory. Without it, the same blocks wait. */
export function WorkerRail({ worker, now }: { worker?: WorkerRow; now: number }) {
  const asked = useWorker(worker?.name);
  const plan = usePlan("worker", asked.data && { logs: asked.data.logs.length > 0, memory: asked.data.memory !== null }, { logs: true, memory: true });
  const rest = (file?: WorkerFile) => (
    <>
      {plan.logs && (
        <Block kind="logs" title="Last logs" actions={worker && <ButtonLink kind="quiet" render={<Go to="/logs" search={{ q: `workerId:${worker.name}` }} />}>Open logs</ButtonLink>}>
          <Lines label="Last logs" waiting={!file}>{file?.logs.map((one, nth) => <Line key={one.id} nth={nth} to={{ is: "event", id: one.id }} name={one.says} bad={one.level === "error" || one.level === "fatal"} figure={say.clock(one.at, "second")} />)}</Lines>
        </Block>
      )}
      {plan.memory && (
        <Block kind="service" title="Memory" meta={worker && worker.memory !== null && memoryOf(worker.memory)}>
          <ChartGroup period={[file?.from ?? now - HOUR, file?.to ?? now]} now={file?.to ?? now}>
            {file?.memory ? <Chart quiet title="Memory" start={file.from} step={file.step} height={140} format={memoryOf} series={[{ id: "memory", label: "Memory", tone: worker?.silent ? "bad" : 1, fill: true, values: file.memory }]} /> : <Chart waiting title="Memory" height={140} />}
          </ChartGroup>
        </Block>
      )}
    </>
  );
  return (
    <>
      <Opening worker={worker} now={now} />
      <Answer of={asked} waiting={rest()}>{rest}</Answer>
    </>
  );
}

function Opening({ worker, now }: { worker?: WorkerRow; now: number }) {
  const plan = usePlan("worker held", worker && { held: worker.silent }, { held: false });
  if (!worker) return <Block kind="worker" title={<Hole w={96} />} footer={plan.held && <Hole w={92} as="control" />}>{plan.held ? <div className={css.top}><Jam /></div> : <Measure />}</Block>;
  const { name, silent, stopped, holds, behind, perMinute, last } = worker;
  const held = silent ? holds[0] : undefined;
  return (
    <Block
      kind="worker"
      tone={silent ? "bad" : undefined}
      title={name}
      tag={silent ? <Tag>{`Silent ${say.since(last, now)}`}</Tag> : stopped ? <Tag tone="quiet">{`Stopped ${say.clock(last)}`}</Tag> : undefined}
      footer={held && <><RunButton id={held.id} about={held.about} verb="requeue" on={{ job: held.kind, stands: "held" }} kind="primary">Hand over</RunButton><ButtonLink render={<Go {...toOf({ is: "run", id: held.id })} />}>Open run</ButtonLink></>}
    >
      {held ? <div className={css.top}><Jam waiting={behind} kind="run" name={held.about || held.id} why={holds.length > 1 ? `and ${holds.length - 1} more blocked` : "blocked"} opens={{ is: "run", id: held.id }} /></div> : <Measure value={say.count(Math.round(perMinute))} label="runs a minute now" aside={holds.length ? `${say.count(holds.length)} running` : undefined} />}
    </Block>
  );
}
