import type { Schedule, ScheduleFile } from "@server/api/schedules.ts";
import { scheduleFileFn } from "@web/fns/jobs.ts";
import { useFn } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Answer, Block, ButtonLink, Feed, FeedItem, Hole, Ident, Jam, Measure, Pairs, Read, RunBars, Tag, usePlan } from "../kit/index.ts";
import css from "./list.module.css";
import { useHeartbeat } from "./heartbeat.tsx";

const DAY = 86_400_000;
const UNIT = { s: "second", m: "minute", h: "hour", d: "day" } as const;
/** "15m" is Every 15 min. An hour is said where the reader is, as every other time on the page. */
export function whenOf({ every, at, words, next }: Pick<Schedule, "every" | "at" | "words" | "next">) {
  const [, count, unit] = every.match(/^(\d+)([smhd])$/) ?? [];
  if (!count) return next ? (at || words).replace(/\d\d:\d\d$/, say.clock(next)) : at || words;
  const name = UNIT[unit as "s"];
  return count === "1" ? `Every ${name}` : `Every ${count} ${unit === "m" ? "min" : unit === "h" ? "h" : `${name}s`}`;
}
/** The hour today, then its day. */
export function nextAt(at: number, day: number, short = false) {
  if (at < day + DAY) return say.clock(at);
  if (at < day + 2 * DAY && !short) return `Tomorrow ${say.clock(at)}`;
  return `${at < day + 7 * DAY ? say.weekday(at).slice(0, 3) : say.day(at)} ${say.clock(at)}`;
}

/** What is known of it once it is opened: which blocks there are. */
type Plan = { runs: boolean; switched: number; handler: boolean; flag: boolean };
const [MOST_BARS, MOST_CHANGES] = [14, 6];
/** The first that did not come since the last run. */
const firstMissed = ({ missed, last }: Schedule) => missed.find((at) => at > last);
/** Its last runs. What did not come since is a frame of its own, as long as they fit. */
const barsOf = (schedule: Schedule, { runs }: ScheduleFile) => [
  ...runs.map((run) => ({ id: `${run.id} ${run.at}`, took: run.missed ? null : run.took, bad: run.bad })),
  ...(schedule.state === "late" && !schedule.heartbeat ? schedule.missed.filter((at) => at > schedule.last).slice(0, 6).map((at) => ({ id: `missed ${at}`, took: null })) : []),
].slice(-MOST_BARS);

/** One schedule: how late or how soon it is, who should have started it, its last runs. What its row says is there at once. Without it, the same blocks wait. */
export function ScheduleRail({ schedule, now, day }: { schedule?: Schedule; now: number; day: number }) {
  const { env, to } = useScope();
  const asked = useFn(scheduleFileFn, { env, to, id: schedule?.id ?? "" }, { enabled: schedule !== undefined });
  const late = schedule?.state === "late";
  const heartbeat = schedule?.heartbeat ?? false;
  const beat = useHeartbeat(schedule?.name ?? "", schedule && heartbeat ? { id: schedule.id.slice("beat:".length), paused: schedule.state === "off", fromSdk: asked.data?.beat?.fromSdk ?? true } : null);
  const parts = usePlan<Plan>(heartbeat ? "heartbeat" : "schedule", asked.data && schedule && { runs: barsOf(schedule, asked.data).length > 0, switched: Math.min(MOST_CHANGES, asked.data.switched.length), handler: asked.data.handler !== "", flag: asked.data.switch !== "" }, { runs: true, switched: 0, handler: !heartbeat, flag: false });
  if (beat?.address) return beat.address;
  return (
    <>
      <Opening schedule={schedule} worker={asked.data?.worker} alert={asked.data?.alert} waits={!asked.data} late={late} now={now} day={day} beat={beat} />
      <Answer of={asked} waiting={<Rest plan={parts} />}>{(file) => <Rest plan={parts} schedule={schedule} file={file} now={now} />}</Answer>
    </>
  );
}

function Opening({ schedule, worker, alert, waits, late, now, day, beat }: { schedule?: Schedule; worker?: ScheduleFile["worker"]; alert?: string | null; waits: boolean; late: boolean; now: number; day: number; beat: ReturnType<typeof useHeartbeat> }) {
  const { jam } = usePlan("schedule late", schedule && (!late || !waits) ? { jam: late && Boolean(worker) } : undefined, { jam: false });
  if (!schedule) return <Block kind="clock" title={<Hole w={132} />} actions={<Hole w={92} as="control" />}><Measure /><Pairs of="when it runs" waiting={["Runs", "Last run", "Next"]} />{jam && <Jam />}</Block>;
  const { id, name, state, missed, next, last, heartbeat } = schedule;
  const since = firstMissed(schedule) ?? now;
  const failed = state === "failed";
  return (
    <Block
      kind="clock"
      tone={late || failed ? "bad" : undefined}
      title={name}
      actions={heartbeat ? beat?.actions : <ButtonLink render={<Go to="/jobs/runs" search={{ kind: id, s: failed ? "failed" : "done" }} />}>Open runs</ButtonLink>}
      tag={late ? <Tag>{`Missed ${say.at(since)}`}</Tag> : failed ? <Tag>{`Failed ${say.at(last)}`}</Tag> : state === "off" ? <Tag tone="quiet">Off</Tag> : undefined}
      footer={
        heartbeat ? alert && <ButtonLink render={<Go {...toOf({ is: "alert", id: alert })} />}>Open alert</ButtonLink>
          : worker && late && <ButtonLink render={<Go {...toOf({ is: "worker", name: worker.name })} />}>Open worker</ButtonLink>
      }
    >
      {late ? <Measure value={<strong className={css.late}><Amount>{say.since(since, now)}</Amount></strong>} label="late" aside={missed.length > 1 ? `${say.count(missed.length)} missed` : undefined} />
        : next ? <Measure {...say.read(say.since(now, next))} label="until the next" />
        : last ? <Measure {...say.read(say.since(last, now))} label="since the last" /> : <Measure value="Never" label="ran" />}
      <Pairs of="when it runs" rows={[["Runs", whenOf(schedule)], ["Last run", last ? say.at(last, "full", now) : "Never"], ["Next", next ? nextAt(next, day) : state === "off" ? "Off" : "Not known"]]} />
      {late && (worker ? <Jam waiting={Math.max(1, missed.length)} kind="worker" name={worker.name} why="silent" opens={{ is: "worker", name: worker.name }} /> : waits && jam && <Jam />)}
      {beat?.below}
    </Block>
  );
}

function Rest({ plan, schedule, file, now = 0 }: { plan: Plan; schedule?: Schedule; file?: ScheduleFile; now?: number }) {
  const first = file?.runs[0]?.at ?? now;
  return (
    <>
      {plan.runs && (
        <Block kind="run" title="Last runs" meta={file && file.usual > 0 && `usually ${say.length(file.usual)}`}>
          {file && schedule ? <RunBars runs={barsOf(schedule, file)} format={say.length} from={say.at(first, "full", now)} to={schedule.state === "late" ? "Now" : say.at(schedule.last, "full", now)} /> : <RunBars waiting />}
        </Block>
      )}
      {plan.switched > 0 && (
        <Block kind="person" title="Switch">
          {file ? <Feed>{file.switched.slice(0, MOST_CHANGES).map((change) => <FeedItem key={change.at} at={say.at(change.at, "short", now)} by={change.who || undefined} kind="clock">{`${change.on ? "Turned on" : "Turned off"}${change.who ? ` by ${change.who}` : ""}${change.reason ? `: ${change.reason}` : ""}`}</FeedItem>)}</Feed> : <Feed waiting={plan.switched} />}
        </Block>
      )}
      {plan.handler && (
        <Block kind="file" title="Code">
          {file ? <Pairs rows={[["Handler", <Read key="at" wraps>{file.handler}</Read>], file.switch !== "" && ["Switch", <Ident key="on">{file.switch}</Ident>]]} /> : <Pairs waiting={["Handler", ...(plan.flag ? ["Switch"] : [])]} />}
        </Block>
      )}
    </>
  );
}
