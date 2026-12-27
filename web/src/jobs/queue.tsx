import type { ReactNode } from "react";
import type { QueueFile } from "@server/api/queue-file.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Team } from "../shell/team.tsx";
import { Beats, Block, ButtonLink, Chart, ChartGroup, Code, Hole, Measure, ObjectHeader, Pairs, Stack, Tag, ThingMenu, usePlan } from "../kit/index.ts";
import { RunButton } from "../shell/act.tsx";
import { endedAt, isStuck, stateOf } from "./words.ts";

const opens = (of: Subject, label = "Open") => <ButtonLink kind="quiet" render={<Go {...toOf(of)} />}>{label}</ButtonLink>;

/** How wide a letter of a tag is, more or less: on a phone a long one has a line of its own. */
const LETTER = 6.6;
/** Its name is in its address, so it is there at once. Its state and what can be done come with its file. `more`: the way to what is around it, where there is no rail. */
export function QueueHead({ kind, file, more }: { kind: string; file?: QueueFile; more?: ReactNode }) {
  const state = file && stateOf(file.queue, file.now, true);
  const blocked = file?.queue.blocker?.run;
  const plan = usePlan(`queue ${kind}`, file && { state: state?.length ?? 0, acts: Boolean(blocked) }, { state: 0, acts: false });
  const stuck = file !== undefined && isStuck(file.queue);
  return (
    <ObjectHeader
      kind="queue"
      tone={stuck ? "bad" : undefined}
      name={kind}
      tag={<>{state ? <Tag tone={stuck ? "bad" : "quiet"}>{state}</Tag> : !file && plan.state > 0 && <Hole w={Math.round(plan.state * LETTER) + 16} as="tag" />}<Team job={kind} /></>}
      menu={<ThingMenu of={{ is: "job", name: kind }} isOpen kind="secondary" />}
      actions={
        <>
          {more}
          {blocked ? <><ButtonLink render={<Go {...toOf({ is: "run", id: blocked })} />}>Open run</ButtonLink><RunButton id={blocked} about={kind} verb="requeue" on={{ job: kind, stands: "held" }} kind="primary">Hand over</RunButton></> : !file && plan.acts && <><Hole w={84} as="control" /><Hole w={92} as="control" /></>}
        </>
      }
    >
      {file?.every}
    </ObjectHeader>
  );
}

/** Which blocks there are around it, and how many lanes and lines they have. */
type Plan = { provider: boolean; workers: number; /** How many alerts it makes ring. */ alerts: number; last: boolean; time: boolean; error: number; why: string[] };
const FIRST: Plan = { provider: false, workers: 0, alerts: 0, last: false, time: true, error: 0, why: [] };
const textOf = ({ stack, name, message }: NonNullable<QueueFile["last"]>) => stack || `${name}: ${message}`;
const whyOf = ({ why, fix }: NonNullable<QueueFile["last"]>) => ([["Why", why], ["What to do", fix]] as const).filter(([, said]) => said !== "");
const planOf = ({ queue, provider, worker, last, alerts }: QueueFile): Plan => ({
  provider: provider !== null,
  workers: worker?.rows.length ?? 0,
  alerts: alerts.length,
  last: Boolean(queue.stopped?.run),
  time: !isStuck(queue) && queue.finished > 0,
  error: last ? textOf(last).split("\n").length : 0,
  why: last ? whyOf(last).map(([name]) => name) : [],
});
const HOUR = 3_600_000;
const ASKED = [{ id: "asked", label: "Asked", tone: 1 }, { id: "refused", label: "Refused", tone: "bad" }] as const;

/** Who is in the way, or how long its runs take when nobody is, and the last thing that went wrong. Without a file, the blocks of last time wait. */
export function QueueAround({ kind, file }: { kind: string; file?: QueueFile }) {
  const { live, to, params } = useScope();
  const plan = usePlan(`around ${kind}`, file && planOf(file), FIRST);
  const end = live ? to : undefined;
  const { queue, provider, worker, durations, last, alerts, now = to } = file ?? {};
  const { blocker, stopped } = queue ?? {};
  return (
    <>
      {plan.provider && (
        <Block kind="provider" tone={provider ? "bad" : undefined} title={provider?.name ?? <Hole w={96} />} tag={provider ? <Tag>{blocker!.why}</Tag> : <Hole w={88} as="tag" />} actions={provider ? opens({ is: "provider", name: provider.host }) : <Hole w={52} as="control" />}>
          <Measure value={provider && say.count(provider.now)} label="asked a minute" aside={provider?.allowed ? `${say.count(provider.allowed)} went through` : "none went through"} />
          <ChartGroup period={provider ? [provider.start, provider.start + provider.asked.length * provider.step] : [params.from, params.to]} now={end}>
            {provider ? <Chart title="Asked a minute" kind="bars" start={provider.start} step={provider.step} height={140} limit={provider.allowed ? { value: provider.allowed, label: "" } : undefined} series={ASKED.map((one) => ({ ...one, values: provider[one.id] }))} /> : <Chart waiting title="Asked a minute" height={140} series={ASKED} />}
          </ChartGroup>
        </Block>
      )}
      {plan.workers > 0 && (
        <Block kind="worker" title="Workers" meta={plan.workers} actions={worker ? opens({ is: "worker", name: blocker!.name }) : <Hole w={52} as="control" />}>
          {worker ? <Beats from={worker.from} to={worker.to} now rows={worker.rows.map((row) => ({ name: row.name, beats: row.beats, bad: row.silent, note: row.silent ? `silent ${say.since(row.last, now)}` : `${say.rate(row.perMinute)} a minute` }))} /> : <Beats waiting={plan.workers} from={to - HOUR} to={to} now />}
        </Block>
      )}
      {Array.from({ length: plan.alerts }, (_, i) => {
        const one = alerts?.[i];
        return <Block key={one?.incident ?? i} kind="bell" tone={one && "bad"} title={one?.name ?? <Hole w={132} />} tag={one ? <Tag>{say.since(one.since, now)}</Tag> : <Hole w={64} as="tag" />} actions={one ? opens({ is: "incident", id: String(one.incident) }) : <Hole w={52} as="control" />} />;
      })}
      {plan.last && (
        <Block kind="run" tone={stopped ? "bad" : undefined} title="Last run" meta={stopped && endedAt(stopped.at)} actions={stopped?.run && opens({ is: "run", id: stopped.run })}>
          {stopped ? <Pairs rows={[["By", <Go key="worker" {...toOf({ is: "worker", name: stopped.worker })}>{stopped.worker}</Go>], ["Now", "It answers"]]} /> : <Pairs waiting={["By", "Now"]} />}
        </Block>
      )}
      {plan.time && (
        <Block kind="run" title="Time of a run">
          <Measure {...(queue && say.read(say.length(queue.usual)))} label="half take less" />
          <ChartGroup period={durations ? [durations.start, durations.start + durations.half.length * durations.step] : [params.from, params.to]} now={end}>
            {durations ? <Chart quiet title="Time of a run" start={durations.start} step={durations.step} height={140} format={say.length} series={[{ id: "half", label: "Half take less", tone: 1, fill: true, values: durations.half }]} /> : <Chart waiting title="Time of a run" height={140} />}
          </ChartGroup>
        </Block>
      )}
      {plan.error > 0 && (
        <Block kind="issue" title="Last error" meta={last && endedAt(last.at)} actions={last?.issue && opens({ is: "issue", id: last.issue }, "Open issue")}>
          {last ? <Stack>{textOf(last)}</Stack> : <Code lang="text" waiting={plan.error} />}
          {plan.why.length > 0 && (last ? <Pairs rows={whyOf(last)} /> : <Pairs waiting={plan.why} />)}
        </Block>
      )}
    </>
  );
}
/** Nothing is known around it: a queue that never ran in this period and has nobody in its way. */
export const isAlone = (file: QueueFile) => Object.values(planOf(file)).every((one) => !one || (Array.isArray(one) && !one.length));
