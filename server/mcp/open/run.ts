import { environmentSaid } from "../place.ts";
import { type Answer, certain, clockOf, count, lasting, unexplained } from "../../answers/answer.ts";
import { GOES_ON } from "../../answers/tries.ts";
import { actWords, type Act } from "../../api/acts.ts";
import { deliveredIn, receivedIn, refusalIn } from "../../api/deliveries.ts";
import { HttpError } from "../../api/http.ts";
import { runFile } from "../../api/run-file.ts";
import { toldAs } from "../../api/standing.ts";
import { taskRun } from "../../api/tasks.ts";
import { readTrace } from "../../api/traces.ts";
import { followed } from "../../definitions/followed.ts";
import { query } from "../../lib/clickhouse.ts";
import { UNKEPT } from "../../lib/counted.ts";
import { filled } from "../envelope.ts";
import { ref } from "../ids.ts";
import { iso } from "../period.ts";
import { refuse } from "../refuse.ts";
import { storyOf } from "../trace-story.ts";
import { type Call } from "../tool.ts";
import { people } from "../who.ts";
import { link, type Opened } from "./shape.ts";
import { fieldsPart } from "./trace.ts";

/** Where else a run with this id was. */
const elsewhere = async (id: string) => (await query<{ environment: string }>("SELECT Environment AS environment FROM logs WHERE TaskId = {id:String} AND Kind = 'task' LIMIT 1", { params: { id } }))[0]?.environment;

const orNull = (error: unknown) => (error instanceof HttpError && error.status === 404 ? null : Promise.reject(error as Error));

const heldWhy = ({ by: worker, taken, passed }: NonNullable<Awaited<ReturnType<typeof runFile>>["held"]>, by = worker || (taken ? "whoever works for its queue" : "")) => (!by ? "nobody took it, and its queue went on without it" : passed ? `${by} took it and never said how it ended, and its queue went on without it` : `${by} took it and is silent`);

/** A run that never ended a try: it waits in its queue, or a worker has it. What its page says of it. */
async function openUnfinished(id: string, call: Call): Promise<Opened> {
  const run = await runFile({ id, env: call.environment, to: call.now }, call.actor).catch(orNull);
  const other = run ? undefined : await elsewhere(id);
  if (other) refuse(`This run is from ${environmentSaid(call, other)}.`, `Ask with environment "${environmentSaid(call, other)}".`);
  if (!run) return refuse(`There is no job run "${id}" here.`, "Vigie knows a run from when it was asked for, and keeps it 90 days. find runs lists those that ended a try.");
  const who = await people(call);
  const last = run.tries.at(-1);
  const since = run.held?.since || last?.start || run.recorded?.at || 0;
  const long = since ? ` for ${lasting(call.now - since)}` : "";
  const act = run.acts.at(-1);
  if (act && run.state === "CANCELLED") return { title: [run.kind, run.about].filter(Boolean).join(" "), state: "cancelled", answers: [actAnswer(act), certain("No worker ever took it")], when: filled({ asked: run.recorded ? iso(run.recorded.at) : undefined, cancelled: iso(act.at) }), who: filled({ account: who.account(run.customer?.id ?? "") }), connected: [link("started in", "trace", run.recorded?.trace, run.recorded?.by?.name), link("every run of this job", "job", run.kind)] };
  const off = run.switch;
  const planned = !off && !run.held && !last && (run.recorded?.later ?? 0) > call.now ? run.recorded!.later : 0;
  const says = planned ? `Planned for ${iso(planned)}` : run.held ? `Blocked${long}: ${heldWhy(run.held)}` : last ? (last.worker ? `Under way${long} on ${last.worker}` : `Began ${lasting(call.now - last.start)} ago, and has not said how it ended`) : `Waiting${long}${off ? ` behind the switch ${off.key}, ${off.unavailable ? "which the app cannot read" : `off${off.since ? ` since ${clockOf(off.since)}` : ""}`}${off.reason ? `: ${off.reason}` : ""}` : run.waitsFor ? ` for ${run.waitsFor.name}: ${run.waitsFor.why}` : " for its turn"}`;
  return {
    title: [run.kind, run.about].filter(Boolean).join(" "),
    state: planned ? "scheduled" : toldAs(run.state.toLowerCase()),
    answers: [certain(says, ...(run.waiting ? [`${count(run.waiting, "other run")} of this job ${run.waiting === 1 ? "waits" : "wait"} too.`] : []))],
    when: filled({ asked: run.recorded ? iso(run.recorded.at) : undefined, started: last && iso(last.start) }),
    who: filled({ account: who.account(run.customer?.id ?? "") }),
    facts: filled({ worker: last?.worker }),
    connected: [link("has the slot", "run", run.waitsFor?.run), link("started in", "trace", run.recorded?.trace, run.recorded?.by?.name), link("every run of this job", "job", run.kind)],
  };
}

export async function openRun(id: string, call: Call): Promise<Opened> {
  const run = await taskRun(id, call.environment).catch(orNull);
  if (!run) return openUnfinished(id, call);
  const who = await people(call);
  const attempts = run.attempts as Exclude<typeof run.attempts, never[]>;
  const last = attempts.at(-1);
  const act = run.acts.at(-1);
  // What a person did after its last attempt says how it stands now.
  const answers = [...(act && act.at >= (last ? last.start + (last.duration ?? 0) : 0) ? [actAnswer(act)] : []), ...(await answersOf(run, attempts, call)), ...(await sentAnswers(last?.fields ?? {}, last?.traceId ?? ""))];
  const processes = followed().filter(({ steps }) => steps.some((step) => (step.parallel ?? [step]).some(({ kind }) => kind === run.kind)));
  const subject = run.subject?.id || run.key;
  return {
    title: [run.kind, run.key].filter(Boolean).join(" "),
    state: toldAs(run.state),
    answers,
    fix: last?.fix,
    when: filled({ first: attempts[0] && iso(attempts[0].start), last: last && iso(last.start), took: last && last.duration !== null ? lasting(last.duration) : undefined, planned: run.runAt ? iso(run.runAt) : undefined }),
    who: filled({ startedBy: who.person(run.createdBy), account: who.account(run.accountId) }),
    facts: filled({ tries: attempts.length || undefined, ...(run.rounds.length > 1 && { runsWithThisId: run.rounds.length, every: run.pace ? lasting(run.pace) : undefined }), worker: last?.worker, follows: run.subject?.id ? `${run.subject.type} ${run.subject.id}` : undefined }),
    connected: [
      link("last try", "trace", last?.traceId),
      link("started in", "trace", run.producer?.traceId, run.producer?.name),
      link("caused by", "run", run.causedBy),
      ...processes.map(({ id: process, title }) => link("flow", "flow", subject && `${process}/${subject}`, title)),
      link("every run of this job", "job", run.kind),
      ...run.related.slice(0, 5).map((other) => link("same key", "run", other.id, `${other.kind}, ${toldAs(other.state)}`)),
    ],
    parts: {
      tries: () => ({ data: attempts.map((attempt) => filled({ ...(attempt.traceId ? ref("trace", attempt.traceId) : ref("log", attempt.eventId)), try: attempt.number, at: iso(attempt.start), state: attempt.outcome, why: attempt.why || attempt.message || attempt.reason || attempt.code || (attempt.outcome === "failed" ? "No cause recorded" : undefined), worker: attempt.worker, took: attempt.duration === null ? undefined : lasting(attempt.duration), waitedBefore: attempt.waitMs ? lasting(attempt.waitMs) : undefined })) }),
      // A schedule may keep one id for ever: each wake is a run, and the page above tells the last one.
      ...(run.rounds.length > 1 && { runs: () => ({ data: (run.rounds as Exclude<typeof run.rounds, never[]>).toReversed().map((one) => filled({ ...(one.trace ? ref("trace", one.trace) : ref("log", one.event)), at: iso(one.at), state: one.outcome, took: one.took === null ? undefined : lasting(one.took), tries: one.tries > 1 ? one.tries : undefined })) }) }),
      fields: () => fieldsPart(last?.fields ?? {}),
      logs: () => ({ data: run.logs.map((log) => ({ at: iso(log.t), level: log.level, says: log.body })), nothing: run.logs.length ? undefined : { because: "none", says: run.unkept ? UNKEPT : "Its tries wrote no log line." } }),
    },
  };
}

const actAnswer = (act: Act) => certain(`${actWords(act)}`.replace(/\.$/, ""), `At ${clockOf(act.at)}.`);
/** What the run sent and received, when that is worth a word. */
async function sentAnswers(fields: Record<string, string>, trace: string): Promise<Answer[]> {
  const [sent, came] = [deliveredIn(fields), receivedIn(fields)];
  const answers: Answer[] = [];
  const why = sent?.unknown || sent?.refused ? await refusalIn(trace) : "";
  const proof = why ? [`The error was: ${why.replace(/\.$/, "")}.`] : [];
  if (sent?.unknown) answers.push(certain(`${count(sent.unknown, "message")} of ${sent.name} may have left: the answer was lost`, ...proof, "Nothing sends it again by itself. Look at the provider first, then queue it again if it never arrived."));
  else if (sent) answers.push(certain(sent.already ? `${sent.name} had nothing left to send, so nothing left twice` : `${sent.name}: ${sent.sent} sent${sent.refused ? `, ${sent.refused} refused` : ""}${sent.skipped ? `, ${sent.skipped} skipped` : ""}`, ...proof));
  if (came?.duplicate) answers.push(certain(`${came.consumer} had this message before, so nothing was done twice`));
  return answers;
}

/** What the trace of an attempt says besides its message, such as a provider that is slow for everyone. */
export async function traceSays(trace: string, call: Call): Promise<Answer[]> {
  if (!trace) return [];
  const { spans, logs } = await readTrace(trace);
  if (!spans.length) return [];
  const { answers, failed } = await storyOf(spans, logs, call.environment);
  return failed ? answers.slice(1) : answers;
}

type Attempt = { outcome: string; type: string; why: string; message: string; code: string; reason: string; start: number; duration: number | null; traceId: string; worker: string };

/** What becomes of a run whose last try ended, when that is not where it stands. */
const goesOn = (state: string, passed: boolean) =>
  state === "waiting" ? "It waits to be tried again." : state === "scheduled" ? "It is planned again for later." : state === "running" ? "A worker has it again." : state === "held" ? (passed ? "It is blocked: it was to be tried again, and its queue went on without it." : "It is blocked: the worker that took it again is silent.") : "";

async function answersOf({ state, passed }: { state: string; passed: boolean }, attempts: readonly Attempt[], call: Call): Promise<Answer[]> {
  // One that is over is told by the attempt that ended it, even when it was put back since.
  const last = (goesOn(state, passed) ? undefined : attempts.findLast(({ type }) => !(GOES_ON as readonly string[]).includes(type))) ?? attempts.at(-1);
  if (!last) return [certain(`Not started yet: it is ${toldAs(state)}`)];
  const failures = attempts.filter(({ outcome }) => outcome === "failed");
  const tries = `${count(failures.length, "try", "tries")} failed since ${clockOf(failures[0]?.start ?? last.start)}`;
  if (last.outcome === "failed") {
    const why = last.why || last.message || last.reason || last.code;
    const waits = state === "waiting" ? `It will be tried again, and ${count(attempts.length, "try", "tries")} ran.` : goesOn(state, passed) || "It will not be tried again.";
    const others = await traceSays(last.traceId, call);
    return why ? [certain(why.replace(/\.$/, ""), `${tries}.`, waits), ...others] : [unexplained("The last try failed with no cause recorded", `${tries}.`, waits), ...others];
  }
  const worker = last.worker ? ` on ${last.worker}` : "";
  if (last.outcome === "denied") return [certain(`Refused: ${(last.message || last.reason || last.code || "no reason was given").replace(/\.$/, "")}`, `At ${clockOf(last.start + (last.duration ?? 0))}${worker}. Its own code refused it, and that is no failure.`, ...(goesOn(state, passed) ? [goesOn(state, passed)] : []))];
  return [certain(`${last.outcome === "succeeded" ? "Done" : state === "cancelled" ? "Cancelled" : "Stopped with nothing to do"} at ${clockOf(last.start + (last.duration ?? 0))}${worker}${last.duration === null ? "" : `, in ${lasting(last.duration)}`}`, ...(failures.length ? [`${tries} before that.`] : []), ...(goesOn(state, passed) ? [goesOn(state, passed)] : []))];
}
