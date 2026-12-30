import type { Schedule, ScheduleFile } from "@server/api/schedules.ts";
import { scheduleFileFn } from "@web/fns/jobs.ts";
import { useFn } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { usePresent } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Answer, Block, ButtonLink, Code, Feed, FeedItem, type Figure, Figures, type FigureToCome, Hole, Line, Lines, Named, Read, RunBars, Tag, usePlan } from "../kit/index.ts";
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
type Plan = { runs: boolean; switched: number; /** The lines of its code. */ code: number };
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
  const { env, to } = usePresent();
  const asked = useFn(scheduleFileFn, { env, to, id: schedule?.id ?? "" }, { enabled: schedule !== undefined });
  const late = schedule?.state === "late";
  const heartbeat = schedule?.heartbeat ?? false;
  const beat = useHeartbeat(schedule?.name ?? "", schedule && heartbeat ? { id: schedule.id.slice("beat:".length), paused: schedule.state === "off", fromSdk: asked.data?.beat?.fromSdk ?? true } : null);
  const parts = usePlan<Plan>(heartbeat ? "heartbeat" : "schedule", asked.data && schedule && { runs: barsOf(schedule, asked.data).some(({ took }) => took !== undefined), switched: Math.min(MOST_CHANGES, asked.data.switched.length), code: asked.data.declared ? asked.data.declared.split("\n").length : 0 }, { runs: true, switched: 0, code: heartbeat ? 0 : 5 });
  if (beat?.address) return beat.address;
  return (
    <>
      <Opening schedule={schedule} worker={asked.data?.worker} alert={asked.data?.alert} waits={!asked.data} late={late} now={now} day={day} beat={beat} />
      <Answer of={asked} waiting={<Rest plan={parts} />}>{(file) => <Rest plan={parts} schedule={schedule} file={file} now={now} />}</Answer>
    </>
  );
}

const WHEN = [{ id: "stands", label: "Next in" }, { id: "last", label: "Last run", as: "text" }, { id: "next", label: "Next", as: "text" }] as const satisfies readonly FigureToCome[];
/** How it stands, in one amount: how late, or how long until the next. */
function standsOf(schedule: Schedule, now: number): Pick<Figure, "label" | "value" | "tone"> {
  const { state, last, next } = schedule;
  if (state === "late") return { label: "Late", tone: "bad", value: say.since(firstMissed(schedule) ?? now, now) };
  if (next) return { label: "Next in", value: say.since(now, next) };
  return last ? { label: "Ran", value: say.ago(last, now) } : { label: "Ran", value: "Never" };
}

function Opening({ schedule, worker, alert, waits, late, now, day, beat }: { schedule?: Schedule; worker?: ScheduleFile["worker"]; alert?: string | null; waits: boolean; late: boolean; now: number; day: number; beat: ReturnType<typeof useHeartbeat> }) {
  const { jam } = usePlan("schedule late", schedule && (!late || !waits) ? { jam: late && Boolean(worker) } : undefined, { jam: false });
  if (!schedule) return <Block kind="clock" title={<Hole w={132} />} actions={<Hole w={92} as="control" />}><Figures waiting label="When it runs" figures={WHEN} />{jam && <Held />}</Block>;
  const { id, name, state, missed, next, last, heartbeat } = schedule;
  const failed = state === "failed";
  return (
    <Block
      kind="clock"
      tone={late || failed ? "bad" : undefined}
      title={name}
      actions={heartbeat ? <>{alert && <ButtonLink render={<Go {...toOf({ is: "alert", id: alert })} />}>Open alert</ButtonLink>}{beat?.actions}</> : <ButtonLink render={<Go to="/jobs/runs" search={{ kind: id, s: failed ? "failed" : "done" }} />}>Open runs</ButtonLink>}
      tag={failed ? <Tag>{`Failed ${say.at(last)}`}</Tag> : state === "off" ? <Tag tone="quiet">Off</Tag> : undefined}
    >
      <Figures label="When it runs" figures={[{ id: "stands", ...standsOf(schedule, now) }, { id: "last", label: "Last run", as: "text", value: last ? say.at(last, "full", now) : "Never" }, { id: "next", label: "Next", as: "text", value: next ? nextAt(next, day) : state === "off" ? "Off" : "Not known" }]} />
      {late && (worker ? <Held worker={worker.name} many={Math.max(1, missed.length)} /> : waits && jam && <Held />)}
      {beat?.below}
    </Block>
  );
}
/** Who should have started it, and does not answer. */
const Held = ({ worker, many = 0 }: { worker?: string; many?: number }) => (
  <Lines label="Why it is late">{worker ? <Line bad name={<Named kind="worker" bad>{worker}</Named>} note="silent" figure={`${say.count(many)} missed`} to={{ is: "worker", name: worker }} /> : <Line name={<Hole w={64} />} />}</Lines>
);

function Rest({ plan, schedule, file, now = 0 }: { plan: Plan; schedule?: Schedule; file?: ScheduleFile; now?: number }) {
  const first = file?.runs[0]?.at ?? now;
  return (
    <>
      {plan.runs && (
        <Block fills kind="run" title="Last runs" actions={file && file.usual > 0 && <span>usually <b className={css.lit}><Amount>{say.length(file.usual)}</Amount></b></span>}>
          {file && schedule ? <RunBars runs={barsOf(schedule, file)} format={say.length} from={say.at(first, "full", now)} to={schedule.state === "late" ? "Now" : say.at(schedule.last, "full", now)} /> : <RunBars waiting />}
        </Block>
      )}
      {plan.switched > 0 && (
        <Block kind="person" title="Switch">
          {file ? <Feed>{file.switched.slice(0, MOST_CHANGES).map((change) => <FeedItem key={change.at} at={say.at(change.at, "short", now)} tone={change.who ? "act" : undefined} detail={change.who || undefined}>{`${change.on ? "Turned on" : "Turned off"}${change.reason ? `: ${change.reason}` : ""}`}</FeedItem>)}</Feed> : <Feed waiting={plan.switched} />}
        </Block>
      )}
      {plan.code > 0 && (
        <Block kind="file" title="Code" meta={file?.file && <Read key="at">{file.file.path}</Read>} actions={file?.file?.url && <ButtonLink render={<a href={file.file.url} target="_blank" rel="noreferrer" />}>Open file</ButtonLink>}>
          <div className={css.declared}>{file ? <Code lang="declared">{file.declared}</Code> : <Code lang="declared" waiting={Math.max(8, plan.code)} />}</div>
        </Block>
      )}
    </>
  );
}
