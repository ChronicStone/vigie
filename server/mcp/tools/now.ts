import { z } from "zod";
import { alarmRecord } from "../../answers/alarm-record.ts";
import { count } from "../../answers/answer.ts";
import { releaseEffect } from "../../answers/release-effect.ts";
import { type RightNow, rightNow } from "../../answers/right-now.ts";
import { alarmScores } from "../../api/alarm-score.ts";
import { processSummaries } from "../../api/processes.ts";
import { queueBoard } from "../../api/queues.ts";
import { releases } from "../../api/reliability.ts";
import { scopeOf } from "../../api/http.ts";
import { taskHealth } from "../../api/tasks.ts";
import { uptime } from "../../api/uptime.ts";
import { summaryOf } from "../../alerts.ts";
import { rulesNow } from "../../definitions/drift.ts";
import { followed } from "../../definitions/followed.ts";
import { alertsHere } from "../alerts-here.ts";
import { filled } from "../envelope.ts";
import { lastHeard, nothing } from "../heard.ts";
import { idFor, ref } from "../ids.ts";
import { DAY, iso } from "../period.ts";
import { called, processesNow, weekOf } from "../processes-now.ts";
import { leftOutNow } from "../left-out.ts";
import { readable } from "../../state/readable.ts";
import { mayHere } from "../place.ts";
import { cameBack, isNew, type Problem, problemRow, problemsHere, seenIn } from "../problems.ts";
import { mayJudge } from "../rights.ts";
import { scopeIn } from "../search.ts";
import { type Call, tool } from "../tool.ts";
import { verdictsHere } from "../verdicts.ts";

const TWICE = 2;
const FEWEST = 10;
/** An app that said nothing for this long is not silent yet. */
const PAUSE = 10 * 60_000;

export const nowTool = tool({
  name: "now",
  about: 'What needs someone, in one sentence, then only that: issues that are new, came back or grow, alerts that fire, work that is late, addresses that do not answer, and the last release. What someone already judged is only counted. since is "last_look" for what changed since you last asked, or a time (default 24h). Call it first.',
  rows: 5,
  input: z.strictObject({}),
  async run(_, call) {
    const [{ started, returned, growing, known }, firing, late, release, heard] = await Promise.all([problems(call), Promise.resolve(alarms(call)), lateWork(call), lastRelease(call), arrived(call)]);
    const down = uptime().rows.filter(({ state, paused }) => state === "down" && !paused);
    const answer = rightNow({ started: started.length, cameBack: returned.length, growing: growing.length, known, firing: firing.length, down: down.length, late: late.map(({ late: n = 0, stuck, waiting, putOff, what }) => (stuck ? { n: stuck, what, is: "stuck" as const } : waiting ? { n: waiting, what, is: "waiting" as const } : putOff ? { n: putOff, what, is: "put off" as const } : { n, what })), heard } satisfies RightNow);
    const top = <T>(rows: T[]) => rows.slice(0, call.limit);
    const first = started[0] ?? returned[0] ?? growing[0];
    const lists: Record<string, unknown[]> = { new: started.map(problemRow), cameBack: returned.map(problemRow), growing: growing.map((problem) => ({ ...problemRow(problem), before: problem.before })), firing, late, notAnswering: down.map(({ name, url, last_error: error }) => filled({ says: name, address: url, why: error })) };
    const cut = Object.entries(lists).filter(([, rows]) => rows.length > call.limit);
    return {
      data: filled({ says: answer.says, sure: answer.sure, proof: answer.proof, ...Object.fromEntries(Object.entries(lists).map(([name, rows]) => [name, top(rows)])), release }),
      nothing: answer.sure === "unexplained" ? await nothing("logs", call) : undefined,
      notes: [...(first ? [] : elsewhere(call)), ...rulesNow(call.project), ...leftOutNow(), ...cut.map(([name, rows]) => `${rows.length - call.limit} more under ${name}. limit shows more.`)],
      next: first ? `open ${idFor("issue", first.fingerprint)} says why and who is hit.${mayJudge(call) ? " judge what you understood, so that it is not here tomorrow." : ""}` : undefined,
    };
  },
});

/** On the first day nothing runs in production yet, and "nothing needs you" there is no answer about the app someone is writing. */
function elsewhere({ actor, project, environment, from }: Call) {
  const rows = readable().query<{ key: string; n: number }, [string, number]>("SELECT environment AS key, count(*) AS n FROM issues WHERE environment != ? AND status = 'open' AND first_seen >= ? GROUP BY environment").all(environment, from);
  return rows.filter(({ key }) => mayHere(actor.access, "telemetry:read", { project, environment: key })).map(({ key, n }) => `${count(n, "new issue")} in ${key}. Ask with environment "${key}".`);
}

async function arrived(call: Call) {
  const [logs, traces] = await Promise.all([lastHeard("logs", call), lastHeard("traces", call)]);
  return Math.max(logs ?? 0, traces ?? 0) >= call.from - PAUSE;
}

/** Each problem is in one list only. Growing is twice the same length of time before, with 10 or more. */
async function problems(call: Call) {
  const [all, before] = await Promise.all([problemsHere(call), seenIn({ from: call.from - (call.to - call.from), to: call.from }, call.environment)]);
  const mine = all.filter((problem) => problem.seen.n && problem.status === "open");
  const open = mine.filter(({ known }) => !known).toSorted((a, b) => b.seen.n - a.seen.n || b.seen.people - a.seen.people);
  const started = open.filter((problem) => isNew(problem, call));
  const returned = open.filter((problem) => cameBack(problem, call));
  const growing = open
    .filter((problem) => !started.includes(problem) && !returned.includes(problem))
    .map((problem): Problem & { before: number } => ({ ...problem, before: before.get(problem.fingerprint)?.n ?? 0 }))
    .filter(({ seen, before: was }) => seen.n >= FEWEST && seen.n >= was * TWICE);
  return { started, returned, growing, known: mine.length - open.length };
}

/** With how often each was right, so that one that cries wolf is read as such. */
function alarms(call: Call) {
  const said = verdictsHere(call.environment, call.now);
  const score = alarmScores(call.now);
  return alertsHere(call)
    .filter(({ id, state, paused, last_fired: fired }) => {
      const verdict = said.get(`alert:${id}`);
      // What was said about an earlier firing says nothing about this one.
      return state === "firing" && !paused && !(verdict && verdict.at >= (fired ?? 0));
    })
    .map((alert) => filled({ ...ref("alert", alert.id), says: alert.name, since: alert.since ? iso(alert.since) : undefined, why: alert.value === null ? alert.error : summaryOf(alert.rule, alert.value), record: alarmRecord(score(alert.id)).says }));
}

/** Work that is past the time it should take: what processes follow, then jobs that should have started. */
async function lateWork(call: Call) {
  const scope = scopeOf({ ...scopeIn(call), from: call.now - 7 * DAY });
  const [week, now, jobs, { queues }] = await Promise.all([followed().length ? processSummaries(scope) : [], processesNow(call), taskHealth(scopeIn(call)), queueBoard({ env: call.environment, from: call.now - 3_600_000, to: call.now })]);
  const blocked = queues.flatMap(({ id, jam, blocker }) => (blocker && jam.runs ? [filled({ id: idFor("job", id), ...(jam.says === "waiting" ? { waiting: jam.runs } : { putOff: jam.runs }), why: `${blocker.name}, ${blocker.why}`, since: iso(blocker.since), heldBy: blocker.run && idFor("run", blocker.run) })] : []));
  const due = queues.reduce((sum, { waiting }) => sum + waiting, 0);
  const stopped = queues.reduce((sum, { jam, blocker }) => sum + (blocker ? jam.runs : 0), 0);
  return [
    ...now.flatMap((process) => {
      const { late = 0, failed = 0 } = weekOf(week, process.id);
      if (!process.stuck && !process.late && !late && !failed) return [];
      const [fullest] = process.steps.toSorted((a, b) => b.waiting + b.failed - a.waiting - a.failed);
      return [filled({ ...ref("flow", process.id), says: process.title, stuck: process.stuck || undefined, late: process.late || undefined, what: called(process, process.stuck || process.late), waitingAt: fullest && fullest.waiting + fullest.failed ? fullest.label : undefined, in7Days: late || failed ? filled({ late: late || undefined, failed: failed || undefined }) : undefined })];
    }),
    ...(jobs.verdict.flow.state === "bad" && due ? [{ says: "Jobs that should have started", waiting: due, what: due === 1 ? "job" : "jobs", ...(blocked.length && { blocked }) }] : stopped ? [{ says: "Jobs that something holds up", ...(queues.some(({ jam, blocker }) => blocker && jam.runs && jam.says === "waiting") ? { waiting: stopped } : { putOff: stopped }), what: stopped === 1 ? "job" : "jobs", blocked }] : []),
  ] as { says: string; late?: number; stuck?: number; waiting?: number; putOff?: number; what: string }[];
}

async function lastRelease(call: Call) {
  const { rows } = await releases({ env: call.environment });
  const [last] = rows;
  if (!last || last.first < Math.min(call.from, call.now - 7 * DAY)) return undefined;
  return { ...ref("release", last.version), at: iso(last.first), says: releaseEffect({ ...last, cameBack: last.regressedIssues }).says, ...(rows.filter(({ first }) => first >= call.from).length > 1 && { others: `${count(rows.filter(({ first }) => first >= call.from).length - 1, "other release")} in this period` }) };
}
