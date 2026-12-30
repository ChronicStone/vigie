import { type Answer, certain, clockOf, count, lasting, unexplained } from "../../answers/answer.ts";
import { HttpError } from "../../api/http.ts";
import { here } from "../../api/process-board.ts";
import { isOfVisits, visitFile, visitNames } from "../../api/visits.ts";
import { processDetail, processInstance } from "../../api/processes.ts";
import { toldAs } from "../../api/standing.ts";
import { type RoadFile, thingFile } from "../../api/thing-file.ts";
import { suggest } from "../../contract/suggest.ts";
import { flowsIn } from "../../definitions/flows.ts";
import { followed } from "../../definitions/followed.ts";
import { filled } from "../envelope.ts";
import { ref } from "../ids.ts";
import { DAY, iso } from "../period.ts";
import { processesNow, troubleOf } from "../processes-now.ts";
import { refuse } from "../refuse.ts";
import { scopeIn } from "../search.ts";
import { type Call } from "../tool.ts";
import { people } from "../who.ts";
import { traceSays } from "./run.ts";
import { link, type Opened } from "./shape.ts";

/** "order 7781", and "order_7781" when the key already says it. */
const nameOf = (subject: string, key: string) => (key.toLowerCase().startsWith(subject.toLowerCase()) ? key : `${subject} ${key}`);
const days = (ms: number) => `${Math.round(ms / DAY)} days`;
const stateOf = (state: string) => (state === "stuck" ? "late" : state);

export async function openProcess(id: string, call: Call): Promise<Opened> {
  const [name, ...rest] = id.split("/");
  const process = followed().find((each) => each.id === name);
  const flows = Object.keys(flowsIn(here()));
  if (rest.length && (process || flows.includes(name!))) return openInstance(name!, rest.join("/"), call);
  if (process) return openWhole(name!, call);
  if (flows.includes(name!)) return openFlow(name!, call);
  if (isOfVisits(name!)) return openVisits(name!, call);
  const known = flowNames();
  return refuse(`There is no flow "${name}" here.`, known.length ? suggest(name!, known) : "No flow is defined for this app.");
}

/** Every flow of this project, whatever it follows. */
export const flowNames = () => [...new Set([...followed().map(({ id }) => id), ...Object.keys(flowsIn(here())), ...visitNames()])];

/** One that a visit goes through: many begin, fewer finish, and nobody waits. */
async function openVisits(id: string, call: Call): Promise<Opened> {
  const flow = await visitFile({ ...scopeIn(call), id }, call.actor);
  const { began, done, usual, steps } = flow;
  const at = steps.findIndex(({ drop }) => drop);
  const drop = steps[at];
  const percent = (share: number | null) => (share === null ? undefined : `${Math.round(share * 100)}%`);
  const said = `${began.toLocaleString("en-GB")} began, ${done.toLocaleString("en-GB")} finished${usual?.through != null ? `. Usually ${percent(usual.through)} finish` : ""}.`;
  return {
    title: flow.title,
    state: drop ? "fewer than usual" : "healthy",
    answers: [
      !began ? unexplained("Nobody began it in this period") : drop ? certain(`Far fewer come to "${drop.label}" than usual: ${percent(drop.share)} instead of ${percent(drop.usual)}`, said) : certain(`Nothing unusual: ${percent(done / began)} finish`, said),
      ...(drop ? steps[at - 1]!.left.filter(({ failed }) => failed).slice(0, 3).map(({ label, why, count: n }) => certain(`${n.toLocaleString("en-GB")} stopped at ${label}${why ? `: ${why}` : ""}`)) : []),
    ],
    facts: filled({ follows: flow.follow, usualTime: flow.took ? lasting(flow.took) : undefined, steps: steps.map((step) => filled({ says: step.label, on: step.key, reached: step.reached, share: percent(step.share), usually: percent(step.usual), left: step.left.map(({ label, count: n }) => `${label} ${n}`).join(", ") || undefined })) }),
    connected: [link("behind it", "issue", flow.issue)],
  };
}

const boardOf = async (id: string, call: Call) => (await processesNow(call)).find((each) => each.id === id);
type Board = NonNullable<Awaited<ReturnType<typeof boardOf>>>;
/** The steps where nothing moves, and who is in the way. */
const blockedIn = ({ noun, steps }: Board) =>
  steps.flatMap(({ label, waiting, blocker }) => (blocker && waiting ? [certain(`${waiting} ${noun} ${waiting === 1 ? "waits" : "wait"} at "${label}" since ${clockOf(blocker.since)}: ${blocker.name}, ${blocker.why}`)] : []));

/** One that was written with flow(). */
async function openFlow(id: string, call: Call): Promise<Opened> {
  const flow = await boardOf(id, call);
  if (!flow) return refuse(`Vigie saw nothing in "${id}" in the last hour.`);
  const { underWay, stuck, late, finished, ended = [], usual } = flow;
  const said = `In the last hour: ${underWay} under way, ${[`${finished} finished`, ...ended.map(({ as, count }) => `${count} ended as "${as}"`)].join(", ")}.${flow.tooMany ? " Those that began again after that are not counted: too many steps in this period." : ""}`;
  return {
    title: flow.title,
    state: stuck ? "stuck" : late ? "late" : "healthy",
    answers: [certain(troubleOf(flow) || "Nothing is stuck or late now", said), ...blockedIn(flow)],
    facts: filled({ usualTime: usual ? lasting(usual) : undefined, steps: flow.steps.map((step) => filled({ says: step.label, waiting: step.waiting || undefined, late: step.late || undefined, failed: step.failed || undefined })) }),
  };
}

async function openWhole(id: string, call: Call): Promise<Opened> {
  const from = Math.min(call.from, call.now - 7 * DAY);
  const [process, board] = await Promise.all([processDetail({ ...scopeIn(call), from, id }), boardOf(id, call)]);
  const { started, completed, failed, stuck, p50 } = process.stats;
  const why = [...Map.groupBy(process.attention.filter((each) => each.why), (each) => `${each.at}: ${each.why}`)].toSorted((a, b) => b[1].length - a[1].length);
  const over = `${days(call.now - from)}: ${count(started, process.subject)}, ${completed} done${failed ? `, ${failed} failed` : ""}${stuck ? `, ${stuck} late` : ""}.`;
  const said = board ? `Now: ${board.underWay} under way, ${board.finished} finished in the last hour.` : "";
  const reasons = why.slice(0, 3).map(([reason, held]) => `${reason} (${held.length} in ${days(call.now - from).toLowerCase()})`);
  const answers: Answer[] = !started && !board?.underWay
    ? [unexplained(`Vigie saw no ${process.subject} in this flow since ${iso(from)}`)]
    : board?.stuck || board?.late
      ? [certain(troubleOf(board), said, ...reasons)]
      : [certain(`Nothing is stuck or late now among the ${board?.noun ?? `${process.subject}s`}`, ...(said ? [said] : []), ...reasons)];
  const row = (each: { key: string; state: string; at?: string; why?: string; waited?: number }) => filled({ ...ref("flow", `${id}/${each.key}`), says: nameOf(process.subject, each.key), state: stateOf(each.state), waitingAt: each.at, waited: each.waited ? lasting(each.waited) : undefined, why: each.why });
  const blocked = board ? blockedIn(board) : [];
  return {
    title: process.title,
    state: board?.stuck ? "stuck" : board?.late ? "late" : "healthy",
    answers: [...blocked, ...answers],
    facts: filled({ about: process.description, over, late: process.attention.slice(0, 5).map(row), usualTime: p50 ? lasting(p50) : undefined, steps: process.steps.flatMap(({ parallel }) => parallel).map((step) => filled({ says: step.label, job: step.kind, reached: step.reached, done: step.done, waiting: step.waiting || undefined, failed: step.failed || undefined, late: step.stuck || undefined })) }),
    parts: {
      late: () => ({ data: process.attention.map(row), nothing: process.attention.length ? undefined : { because: "none", says: "Nothing is late or failed." } }),
      recent: () => ({ data: process.recent.map(row) }),
    },
    notes: [`steps and late are counted over ${days(call.now - from).toLowerCase()}, the first sentence is what is so now, as on the page Flows.`],
  };
}

async function openInstance(process: string, key: string, call: Call): Promise<Opened> {
  const unknown = (error: unknown) => (error instanceof HttpError && error.status === 404 ? null : Promise.reject(error as Error));
  const [instance, file] = await Promise.all([processInstance({ ...scopeIn(call), id: process, key }).catch(unknown), thingFile({ process, key, env: call.environment, from: call.from, to: call.now }, call.actor).catch(unknown)]);
  const step = file?.road && !file.road.ended ? file.road.steps[file.road.at] : undefined;
  // A run that has not ended a try says nothing in the log yet. The page knows it from the queue.
  if (step && step.state !== "ahead" && !instance?.destinations.some(({ kind, taskId }) => kind === step.kind && taskId)) return openWaiting(file!.road!, process, call, instance?.accountId, file!.thing?.events.find(({ task }) => task && task === step.run)?.why);
  if (!instance && file?.road?.ended) return openOver(file.road, process, call);
  if (!instance) return refuse(`${process} follows no "${key}" here.`, "Vigie looked at the last 30 days. find flows lists what is late.");
  const who = await people(call);
  const { process: whole, destinations, events, state, at, waited } = instance;
  const held = destinations.find((step) => step.label === at);
  const lastTry = events.findLast((event) => event.taskId === held?.taskId);
  const due = held?.expectWithin ? `It should take ${held.expectWithin} at most.` : "";
  const answers: Answer[] = [];
  if (state === "done") answers.push(certain(`Done in ${lasting(instance.lastAt - instance.firstAt)}`));
  else if (state === "running") answers.push(certain(`Under way since ${clockOf(instance.firstAt)}, and on time`));
  else {
    const waits = `Waiting at "${at}" for ${lasting(waited || call.now - (held?.first || instance.lastAt))}`;
    const failures = events.filter((event) => event.taskId === held?.taskId && event.outcome === "failed").length;
    const why = held?.why || instance.why;
    answers.push(why ? certain(`${waits}: ${why}`, ...(failures ? [`${count(failures, "try", "tries")} failed.`] : []), ...(due ? [due] : [])) : unexplained(`${waits}. The app recorded no reason`, ...(due ? [due] : [])));
    answers.push(...(await traceSays(lastTry?.traceId ?? "", call)));
  }
  return {
    title: `${nameOf(whole.subject, key)} in ${whole.title}`,
    state: stateOf(state),
    answers,
    fix: instance.fix,
    when: { started: iso(instance.firstAt), last: iso(instance.lastAt) },
    who: filled({ account: who.account(instance.accountId) }),
    facts: { steps: destinations.map((step) => filled({ says: step.label, state: toldAs(step.state), at: step.last ? iso(step.last) : undefined, tries: step.attempts > 1 ? step.attempts : undefined, run: step.taskId && `run:${step.taskId}`, worker: step.worker, why: step.state === "done" ? undefined : step.why })) },
    connected: [link("job it waits for", "run", held?.taskId, held?.label), link("last try", "trace", lastTry?.traceId), link("whole flow", "flow", process, whole.title)],
    parts: { tries: () => ({ data: events.map((event) => filled({ ...(event.traceId ? ref("trace", event.traceId) : ref("run", event.taskId)), at: iso(event.t), says: event.label, state: event.outcome, why: event.outcome === "succeeded" ? undefined : event.why || event.code, worker: event.worker, took: lasting(event.duration) })) }) },
  };
}

const stepsOf = (road: RoadFile) => road.steps.map((each) => filled({ says: each.label, state: each.state === "ahead" ? "pending" : toldAs(each.state), at: each.from ? iso(each.from) : undefined, run: each.run && `run:${each.run}` }));
/** Something ended it before, and it began again: its steps are those of the last time. */
const begunAgain = ({ again }: RoadFile) => (!again ? { beganAgain: "not known: too many steps in this period" } : again.length ? { beganAgain: again.map((at) => iso(at)).join(", ") } : {});

/** One that is through its flow, or that something ended before. */
async function openOver(road: RoadFile, process: string, call: Call): Promise<Opened> {
  const last = road.steps[road.at]!;
  const isEnded = last.state === "ended";
  const took = lasting(road.ended - road.began);
  return {
    title: `${nameOf(road.process.noun, road.name)} in ${road.process.title}`,
    state: isEnded ? "ended" : "done",
    answers: [certain(isEnded ? `Ended as "${last.label}" after ${took}` : `Done in ${took}`)],
    when: { started: iso(road.began), ...begunAgain(road), last: iso(road.ended) },
    who: filled({ account: (await people(call)).account(road.account) }),
    facts: { steps: stepsOf(road) },
    connected: [link("whole flow", "flow", process, road.process.title)],
  };
}

/** One whose step has not ended a try: held by a worker, or waiting for its turn. */
async function openWaiting(road: RoadFile, process: string, call: Call, account = "", failure = ""): Promise<Opened> {
  const step = road.steps[road.at]!;
  const who = await people(call);
  const { blocker, behind } = road;
  const failed = step.state === "failed";
  const why = failed ? failure && `: ${failure}` : blocker ? `: ${blocker.name}, ${blocker.why}` : "";
  const proof = [...(step.limit ? [`It should take ${lasting(step.limit)} at most.`] : []), ...(behind ? [`${count(behind, "other")} behind it.`] : [])];
  return {
    title: `${nameOf(road.process.noun, road.name)} in ${road.process.title}`,
    state: failed ? "failed" : step.state === "held" ? "blocked" : step.late ? "late" : "waiting",
    answers: [certain(`${failed ? "Failed, and stopped" : step.state === "held" ? "Blocked" : "Waiting"} at "${step.label}" for ${lasting(call.now - step.from)}${why}`, ...proof)],
    when: { started: iso(road.began), ...begunAgain(road) },
    who: filled({ account: who.account(account) }),
    facts: { steps: stepsOf(road) },
    connected: [link(failed ? "run that failed" : "job it waits for", "run", step.run, step.label), link("has the slot", "run", blocker?.run === step.run ? undefined : blocker?.run), link("whole flow", "flow", process, road.process.title)],
  };
}
