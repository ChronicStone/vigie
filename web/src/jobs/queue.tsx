import { useMemo } from "react";
import type { QueueFile } from "@server/api/queue-file.ts";
import type { RunState } from "@server/api/runs.ts";
import { runTotalsFn } from "@web/fns/jobs.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Subject, toOf, whoIs } from "@web/lib/subject.ts";
import { Amount, ButtonLink, Chart, type ChartEvent, ChartGroup, type ChartSeries, Hole, Line, type LineProps, Lines, MenuItem, Named, ObjectHeader, Tag, ThingMenu, usePlan, Within } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { RunButton, useCanAct } from "../shell/act.tsx";
import { RunsOfQueue } from "./few.tsx";
import { ManyButtons } from "./many.tsx";
import { endedAt, isStuck, stateOf } from "./words.ts";

const opens = (of: Subject, label = "Open") => <ButtonLink render={<Go {...toOf(of)} />}>{label}</ButtonLink>;
const sum = (values: readonly (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);

type Plan = { state: number; /** How many letters say how it goes. */ said: number; acts: number; facts: number };
/** The first of the list needs a person more often than not: who is in its way, and the alert that rings for it. */
const FIRST: Plan = { state: 0, said: 18, acts: 0, facts: 2 };
const HEIGHT = 264;
/** Whoever is in the way, and what comes next. What else there is to open is in the menu. */
const FACTS = 2;
/** How wide a letter of a tag is, more or less. */
const LETTER = 6.6;

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
/** How long a bar is, in the words of the title. Steps of the file go into each a whole number of times. */
const everyOf = (long: number, narrow: boolean) => (long <= 90 * MINUTE ? [narrow ? 5 * MINUTE : MINUTE, narrow ? "5 min" : "minute"] as const : long <= 7 * HOUR ? [10 * MINUTE, "10 min"] as const : long <= 8 * DAY ? (narrow && long > 2 * DAY ? [6 * HOUR, "6 h"] as const : [HOUR, "hour"] as const) : [DAY, "day"] as const);

/** One queue: how it stands, who is in its way, how its runs went, and the runs themselves. Its name is known at once, the rest comes with its file. */
export function QueueRead({ kind, isChosen, file, state, onState }: { kind?: string; /** Somebody asked for it. The first of the list waits by its own plan: which one it will be is not known yet. */ isChosen: boolean; file?: QueueFile; state?: RunState; onState: (state: RunState) => void }) {
  const { custom, to, params } = useScope();
  const narrow = useNarrow();
  const totals = useScoped(runTotalsFn, { kind: kind ?? "" }, { enabled: kind !== undefined });
  const said = file && stateOf(file.queue, file.now);
  const all = file && factsOf(file);
  const facts = all?.slice(0, FACTS);
  const [go, canAct] = [useGo(), useCanAct()];
  const stuck = file !== undefined && isStuck(file.queue);
  const { queue, start = 0, step = MINUTE, again = [] } = file ?? {};
  const oldest = queue && ((queue.held ?? queue.jam).oldest);
  const long = params.to - params.from;
  const lasts = say.length(Math.round(long / MINUTE) * MINUTE);
  const goes = queue ? [...(oldest ? [`Oldest ${say.since(0, oldest)}`] : []), `${say.count(queue.finished)} finished in ${lasts}`] : [];
  const plan = usePlan(isChosen ? `queue ${kind}` : "the first queue", file && facts && { state: said?.length ?? 0, said: goes.join("  ").length, acts: actsOn(file.queue, canAct), facts: facts.length }, FIRST);
  const series = useMemo(() => file && seriesOf(file), [file]);
  const [every, each] = everyOf(long, narrow);
  return (
    <>
      <ObjectHeader
        kind="queue"
        tone={stuck ? "bad" : undefined}
        name={kind}
        tag={said ? <Tag tone={stuck ? "bad" : "quiet"}>{said}</Tag> : !file && plan.state > 0 && <Hole w={Math.round(plan.state * LETTER) + 16} as="tag" />}
        menu={kind && <ThingMenu of={{ is: "job", name: kind }} isOpen kind="secondary">{all?.slice(FACTS).map(({ id, says, icon, to: of }) => of && <MenuItem key={id} icon={icon} onSelect={() => go(toOf(of).to, toOf(of).search)}>{says}</MenuItem>)}</ThingMenu>}
        actions={file ? <Acts file={file} /> : Array.from({ length: plan.acts }, (_, nth) => <Hole key={nth} w={92} as="control" />)}
        facts={
          <>
            {(facts ? facts.length > 0 : plan.facts > 0) && <Lines across label="Around this queue" waiting={facts ? false : plan.facts}>{facts?.map((fact, nth) => <Line key={fact.id} nth={nth} {...fact} />)}</Lines>}
            <Within title={`Runs per ${each}`} meta={lasts}>
              <ChartGroup period={[params.from, params.to]} now={custom ? undefined : to} events={file && eventsOf(file, start + again.length * step)}>
                {series ? <Chart key="runs" title="Runs" kind="bars" parts names="all" every={every} start={start} step={step} height={HEIGHT} series={series} /> : <Chart key="to come" waiting title="Runs" kind="bars" height={HEIGHT} series={[PARTS.again, PARTS.finished]} />}
              </ChartGroup>
            </Within>
          </>
        }
      >
        {queue ? <>{oldest ? <span>Oldest <b><Amount>{say.since(0, oldest)}</Amount></b></span> : null}<span><b>{say.count(queue.finished)}</b> finished in {lasts}</span></> : <Hole w={Math.round(plan.said * LETTER)} />}
      </ObjectHeader>
      <RunsOfQueue kind={kind} isChosen={isChosen} isStuck={stuck} asked={totals} state={state} onState={onState} />
    </>
  );
}

/** How many buttons there are: a wait has as many. */
const actsOn = ({ blocker, stopped, waiting }: QueueFile["queue"], canAct: boolean) => (blocker?.run ? 1 + Number(canAct) : Number(blocker?.kind === "provider") + Number(canAct && Boolean(blocker || stopped) && waiting > 0));
/** What solves it is white, and stands last. */
function Acts({ file: { queue } }: { file: QueueFile }) {
  const canAct = useCanAct();
  const { id, blocker, waiting } = queue;
  if (blocker?.run) return <>{opens({ is: "run", id: blocker.run }, "Open run")}<RunButton id={blocker.run} about={id} verb="requeue" on={{ job: id, stands: "held" }} kind="primary">Hand over</RunButton></>;
  const provider = blocker?.kind === "provider" ? whoIs(blocker) : undefined;
  return <>{provider && opens(provider, "Open provider")}{canAct && (blocker || queue.stopped) && waiting > 0 && <ManyButtons main="first" verbs={["run-now"]} count={waiting} which={{ filter: { state: "waiting", kind: id } }} />}</>;
}

type Fact = LineProps & { to?: Subject; id: string; /** In the menu, where there is no room beside the first two. */ says: string; icon: "run" | "issue" | "alert" | "clock" };
/** Whoever is in the way, the last error, whose page has its advice, when it is tried again, and what rings because of it: each one opens its page. Each run says when it is tried again, in the list under them. */
export function factsOf({ queue, provider, alerts, last, again, next, every, now }: QueueFile): Fact[] {
  const { blocker, stopped } = queue;
  const who = blocker && whoIs(blocker);
  const inTheWay = blocker && { id: "blocker", says: blocker.name, icon: "run" as const, name: <Named kind={blocker.kind} bad>{blocker.name}</Named>, note: provider?.now ? `${say.count(provider.allowed)} of ${say.count(provider.now)} a minute go through` : blocker.why, figure: say.since(blocker.since, now) };
  const retried = sum(again);
  const error = last && { id: "last", says: "Last error", icon: "issue" as const, name: <Named kind="issue" bad>{last.message || last.name}</Named>, note: retried && !inTheWay ? `${say.count(retried)} tried again` : undefined, figure: endedAt(last.at), to: last.issue ? { is: "issue" as const, id: last.issue } : { is: "run" as const, id: last.run } };
  const [first, ...causes] = [
    ...(inTheWay ? [who ? { ...inTheWay, to: who } : inTheWay] : []),
    ...(error ? [error] : []),
    ...(stopped?.run ? [{ id: "stopped", says: "Last run", icon: "run" as const, name: <Named kind="run">Last run</Named>, note: stopped.worker, figure: endedAt(stopped.at), to: { is: "run" as const, id: stopped.run } }] : []),
  ];
  return [
    ...(first ? [first] : []),
    ...causes.filter((cause) => cause === error),
    ...(next || every ? [{ id: "next", says: "Next retry", icon: "clock" as const, name: <Named kind="clock">{next ? "Next retry" : every}</Named>, ...(next && { note: say.ahead(next, now), figure: say.at(next) }) }] : []),
    ...alerts.map((one) => ({ id: `alert ${one.incident}`, says: one.name, icon: "alert" as const, name: <Named kind="alert" bad>{one.name}</Named>, figure: say.since(one.since, now), to: { is: "incident" as const, id: String(one.incident) } })),
    ...causes.filter((cause) => cause !== error),
  ];
}

const PARTS = {
  again: { id: "again", label: "Tried again", tone: 7 },
  finished: { id: "finished", label: "Finished", tone: 1 },
  refused: { id: "refused", label: "Refused", tone: "warn" },
  failed: { id: "failed", label: "Failed", tone: "bad" },
  waiting: { id: "waiting", label: "Waiting", tone: "bad", level: true },
} as const;
/** A bar is every try of its time: tried again, finished, refused, and what failed. What waits is a line over them, from the first that still does: runs that come and go in a second are no queue. */
function seriesOf({ queue, again, start, step, now }: QueueFile): ChartSeries[] {
  const { trend, waiting: waits } = queue;
  const since = now - queue.oldest;
  return [
    ...(isStuck(queue) || queue.late ? [{ ...PARTS.waiting, whole: waits, values: trend.waiting.map((value, i) => (start + (i + 1) * step < since ? null : i === trend.waiting.length - 1 ? waits : value)) }] : []),
    ...(sum(again) ? [{ ...PARTS.again, values: again }] : []),
    { ...PARTS.finished, whole: queue.finished, values: trend.finished },
    ...(sum(trend.refused) ? [{ ...PARTS.refused, whole: queue.refused, values: trend.refused }] : []),
    ...(sum(trend.gaveUp) ? [{ ...PARTS.failed, whole: queue.gaveUp, values: trend.gaveUp }] : []),
  ];
}
/** Once nothing goes through, since when is what one looks for. */
const eventsOf = ({ queue }: QueueFile, end: number): ChartEvent[] => (isStuck(queue) && queue.lastFinished && queue.lastFinished < end - 10 * MINUTE ? [{ at: queue.lastFinished, label: "Last finished", says: say.at(queue.lastFinished, "full") }] : []);
