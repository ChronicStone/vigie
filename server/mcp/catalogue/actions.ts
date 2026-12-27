import { addMarker, MARKER_KINDS } from "../../api/markers.ts";
import { z } from "zod";
import { count } from "../../answers/answer.ts";
import { asName, asNames, quotedName } from "../../lib/as-name.ts";
import { muteRuleFor } from "../../state/issues.ts";
import { dashboard, dashboards, deleteDashboard } from "../../api/dashboards.ts";
import { createAlert, createLinearIssue, deleteAlert, muteLike, pauseAlert, unmute, updateAlert, updateIssue } from "../../api/reliability.ts";
import { checkAddressLive, mayUsePrivateAddress } from "../../lib/checked-url.ts";
import { APPLICATION } from "../../api/place.ts";
import { mergeIssues, splitIssue } from "../../api/grouping.ts";
import { declareIncident, postStatusUpdate, statusModel } from "../../api/status.ts";
import { before, outboxCan, warning } from "../../api/press.ts";
import { standing, wentThrough } from "../../api/standing.ts";
import { taskAction, taskRun } from "../../api/tasks.ts";
import { HttpError } from "../../api/http.ts";
import { query } from "../../lib/clickhouse.ts";
import { readable } from "../../state/readable.ts";
import { standsIn } from "../../state/stands.ts";
import { declareRelease } from "../../state/releases.ts";
import { idFor, type Kind } from "../ids.ts";
import { environmentSaid, noSuch } from "../place.ts";
import { nameOf } from "../problems.ts";
import { refuse } from "../refuse.ts";
import { type Call, tool } from "../tool.ts";
import { draftTool, metricTool } from "./draft.ts";
import { watchShape } from "./reads.ts";
import { turnSwitchTool } from "./turn-switch.ts";

const id = z.string().min(1);
const why = z.string().min(1).max(500).describe("Why, in one sentence. It is kept.");
const bare = (kind: Kind, text: string) => text.replace(new RegExp(`^${kind}:`), "");

/** The thing an action is about, by its name, so that the person who agrees reads words and not an id. */
const issue = (text: string, { environment }: Call) => {
  const all = readable().query<{ fingerprint: string; name: string; message: string }, [string]>("SELECT fingerprint, name, message FROM issues WHERE environment = ?").all(environment);
  return all.find(({ fingerprint }) => fingerprint === bare("issue", text)) ?? noSuch("issue", text, all.map(({ fingerprint }) => fingerprint));
};
const alert = (text: string) => {
  const all = readable().query<{ id: string; name: string }, []>("SELECT id, name FROM alerts").all();
  return all.find((each) => each.id === bare("alert", text)) ?? noSuch("alert", text, all.map((each) => each.id));
};
const board = (text: string) => (dashboards().some((each) => each.id === text) ? dashboard(text) : noSuch("dashboard", text, dashboards().map((each) => each.id)));
/** A name the application chose, in the sentence a person agrees to: always in quotes, and never longer than the sentence. */
const quoted = quotedName;
const done = (says: string, more: Record<string, unknown> = {}) => ({ data: { says, ...more } });

type Act = "requeue" | "run-now" | "cancel" | "ignore";
const ACTS: Record<string, { action: Act; says: string; did: string }> = {
  requeue: { action: "requeue", says: "Requeue", did: "Requeued" },
  run: { action: "run-now", says: "Run now", did: "Started" },
  cancel: { action: "cancel", says: "Cancel", did: "Cancelled" },
  ignore: { action: "ignore", says: "Ignore", did: "Ignored" },
};

const MOST_JOBS = 200;
type Job = { id: string; says: string; kind: string };
const jobOf = (id: string, kind: string, key: string): Job => ({ id, kind, says: [kind, key].filter(Boolean).join(" ") });
async function jobsNamed(given: readonly string[], { project, environment }: Call): Promise<Job[]> {
  const application = project === APPLICATION.project && environment === APPLICATION.environment;
  const { presses } = standsIn(environment);
  // Two places can each have a job 42, and the application would take the one it knows.
  if (!application && !presses.length) refuse(`Vigie acts only on job runs of ${environmentSaid(APPLICATION)}, in the project of its application. Nothing was changed.`, `Ask with environment "${environmentSaid(APPLICATION)}".`);
  const ids = [...new Set(given.map((each) => bare("run", each)))];
  // One that was taken and never ended is known by its start alone: a silent worker holds it.
  const [ran, stands] = await Promise.all([
    query<{ id: string; kind: string; key: string }>("SELECT TaskId AS id, replaceOne(any(LogAttributes['operation']), 'task.', '') AS taken, if(max(toString(TaskKind)) != '', max(toString(TaskKind)), taken) AS kind, any(LogAttributes['task.key']) AS key FROM logs WHERE (Kind = 'task' OR LogAttributes['action'] = 'task.started') AND Environment = {env:String} AND TaskId IN {ids:Array(String)} GROUP BY id", { params: { ids, env: environment } }),
    presses.length ? standing({ env: environment, to: Date.now() }, ids) : new Map<string, { kind: string }>(),
  ]);
  const known = new Map(ran.map(({ id: run, kind, key }) => [run, jobOf(run, kind, key)]));
  for (const [run, { kind }] of stands) if (!known.has(run)) known.set(run, jobOf(run, kind, ""));
  // One that has not run yet is known to the application only.
  const jobs = await Promise.all(ids.map(async (each) => known.get(each) ?? (await taskRun(each, environment).then(({ kind, key }) => jobOf(each, kind, key), (error: unknown) => (error instanceof HttpError && error.status === 404 ? refuse(`There is no job run "${each}" in ${environmentSaid({ project, environment })}.`, "find runs lists them.") : Promise.reject(error as Error))))));
  const closed = application ? undefined : jobs.find(({ kind }) => !outboxCan(environment, kind));
  if (closed) refuse(`The app does not let Vigie act on ${closed.kind}. Nothing was changed.`, "Its config says what Vigie may do: allow: { jobs: true }.");
  return jobs;
}
/** What the person must read about each of these before they say yes. Those whose mail may leave twice are named by whoever asks, so that the yes is for them. */
async function warnings(action: Act, jobs: readonly Job[], twice: readonly string[], { environment }: Call): Promise<Map<string, string>> {
  const own = jobs.filter(({ kind }) => outboxCan(environment, kind));
  const known = await before(own.map((job) => job.id), environment);
  const said = new Map<string, string>();
  for (const job of own) {
    const says = await warning(outboxCan(environment, job.kind)!, action, known.get(job.id));
    if (says) said.set(job.id, says);
  }
  const unsaid = action === "requeue" ? [...said].filter(([run]) => !twice.includes(run)) : [];
  if (unsaid.length) refuse(`${unsaid.slice(0, 5).map(([run, says]) => `${idFor("run", run)}: ${says}`).join(". ")}. Nothing was changed.`, `Ask without ${unsaid.length === 1 ? "it" : "them"}, or name ${unsaid.length === 1 ? "it" : "them"} in twice: the person then reads this before they say yes.`);
  return said;
}
/** "Requeue 14 parcels.book jobs" */
const jobsSpoken = (says: string, jobs: readonly Job[]) => {
  const kinds = [...new Set(jobs.map(({ kind }) => kind))];
  return jobs.length === 1 ? `${says} ${jobs[0]!.says}` : `${says} ${jobs.length} ${kinds.length === 1 ? `${kinds[0]} ` : ""}jobs`;
};

const TWICE = z.array(id).max(MOST_JOBS).optional().describe("Those of ids whose mail may have left already, so that it can arrive twice. The person reads it before they say yes.");
const twiceIn = (args: object) => ((args as { twice?: string[] }).twice ?? []).map((each) => bare("run", each));

/** On jobs, by id. The person agrees to these ones, and these ones are what runs, whatever a filter would find later. */
export const jobActions = Object.entries(ACTS).map(([name, { action, says, did }]) =>
  tool({
    name: `jobs.${name}`,
    about: `${says} one or several job runs, through the application. ids come from find runs or open.`,
    needs: "tasks:act",
    input: z.strictObject({ ids: z.array(id).min(1).max(MOST_JOBS), why, ...(action === "requeue" && { twice: TWICE }) }),
    async change(args, call) {
      const jobs = await jobsNamed(args.ids, call);
      // Said before a person is asked: the application is not asked to run these.
      const over = action === "requeue" ? await wentThrough(jobs.map((job) => job.id), call.environment) : [];
      if (over.length) refuse(`${over.map((one) => idFor("run", one)).join(", ")} went through. Nothing was changed.`, "Ask without it. A person can run it once more from its page.");
      const said = await warnings(action, jobs, twiceIn(args), call);
      const warned = [...new Set(said.values())];
      return { says: `${jobsSpoken(says, jobs)}${warned.length ? ` (${warned[0]}${warned.length > 1 ? `, and ${count(warned.length - 1, "more warning")}` : ""})` : ""}: ${args.why}`, items: jobs.map((job) => [job.says, said.get(job.id)].filter(Boolean).join(": ")) };
    },
    async run(args, call) {
      const jobs = await jobsNamed(args.ids, call);
      // Whoever does not ask a person, such as an API key, reads it here.
      const said = await warnings(action, jobs, twiceIn(args), call);
      const refused: { id: string; why: string }[] = [];
      for (const job of jobs) {
        // One that cannot be done must not hide what happened to the others.
        await taskAction({ id: job.id, env: call.environment, action, reason: args.why, sure: said.has(job.id) }, call.actor).then(
          (did) => { if (!did.ok) refused.push({ id: idFor("run", job.id), why: did.ask }); },
          (error: unknown) => {
            if (!(error instanceof HttpError)) throw error;
            refused.push({ id: idFor("run", job.id), why: error.text });
          },
        );
      }
      const well = jobs.length - refused.length;
      if (!well) return refuse(`${jobsSpoken(says, jobs)} did not work: ${refused[0]!.why}`);
      return { ...done(`${did} ${count(well, "job")}`, refused.length ? { refused } : {}), next: "open run:… in a minute says whether it went well." };
    },
  }),
);

/** Of what a change touches, how many are named to the person. */
const MOST_NAMED = 50;

/** Everything that changes something. Each one says what in words, for the person who may have to agree. */
export const ACTIONS = [
  tool({
    name: "issues.update",
    about: "Reopen, resolve or set aside an issue, give it to someone or set its priority. To say what it is, use judge instead.",
    needs: "issues:write",
    input: z.strictObject({ id, status: z.enum(["open", "resolved", "archived"]).optional(), days: z.int().min(1).max(365).optional().describe("How long it is set aside."), priority: z.enum(["high", "medium", "low"]).nullable().optional().describe("null takes it back."), assignee: z.string().max(200).nullable().optional(), comment: z.string().max(2_000).optional() }),
    change(args, call) {
      const does = [args.status && { open: "Reopen", resolved: "Resolve", archived: `Set aside for ${count(args.days ?? 1, "day")}` }[args.status], args.priority && `Set priority ${args.priority} on`, args.priority === null && "Take back the priority of", args.assignee && `Give ${asName(args.assignee)}`, args.assignee === null && "Take away from its owner", args.comment && "Comment on"].filter(Boolean);
      if (!does.length) refuse("Say what to change.", "status, priority, assignee or comment.");
      return { says: `${does.join(" and ")} the issue ${quoted(nameOf(issue(args.id, call)))}`, ...(args.comment && { items: [args.comment] }) };
    },
    run({ id: which, ...args }, call) {
      const { fingerprint } = issue(which, call);
      updateIssue({ fp: fingerprint, ...args }, call.actor);
      return done("Saved", { id: idFor("issue", fingerprint) });
    },
  }),
  tool({
    name: "issues.mute",
    about: "Stop showing issues like this one. Their events are still stored.",
    needs: "issues:write",
    input: z.strictObject({ id, why, pattern: z.string().max(500).optional().describe("Mute every issue whose name or message has this. Default: this name."), everywhere: z.boolean().optional().describe("In every service and environment.") }),
    change({ id: which, why: reason, pattern, everywhere }, call) {
      const found = issue(which, call);
      const { service, environment } = readable().query<{ service: string; environment: string }, [string]>("SELECT service, environment FROM issues WHERE fingerprint = ?").get(found.fingerprint)!;
      const text = pattern?.trim() || found.name;
      const rule = { id: "", pattern: text, service: everywhere ? null : service, environment: everywhere ? null : environment };
      const muted = readable().query<{ name: string; message: string; service: string; environment: string }, []>("SELECT name, message, service, environment FROM issues WHERE muted_by IS NULL").all().filter((one) => muteRuleFor(one.name, one.message, one.service, one.environment, [rule]));
      const others = muted.length > MOST_NAMED ? [`${muted.length - MOST_NAMED} more`] : [];
      return { says: `Mute ${count(muted.length, "issue")} ${everywhere ? "in every service and environment" : `of ${asName(service)}`}, and those to come, whose name or message has ${quoted(text)}: ${reason}`, items: [...muted.slice(0, MOST_NAMED).map(nameOf), ...others] };
    },
    run({ id: which, why: reason, pattern, everywhere }, call) {
      const made = muteLike({ fp: issue(which, call).fingerprint, reason, pattern, everywhere }, call.actor);
      return done("Muted", { id: made.id });
    },
  }),
  tool({
    name: "issues.unmute",
    about: "Show muted issues again. id is what issues.mute gave.",
    needs: "issues:write",
    input: z.strictObject({ id }),
    change({ id: mute }) {
      const all = readable().query<{ id: string; pattern: string }, []>("SELECT id, pattern FROM mute_rules").all();
      return { says: `Show again the issues whose name or message has ${quoted((all.find((each) => each.id === mute) ?? noSuch("mute", mute, all.map((each) => each.id))).pattern)}` };
    },
    run({ id: mute }, { actor }) {
      unmute({ id: mute }, actor);
      return done("Shown again");
    },
  }),
  tool({
    name: "issues.ticket",
    about: "File an issue in Linear, once. The server needs a Linear key.",
    needs: "issues:write",
    input: z.strictObject({ id }),
    change: ({ id: which }, call) => ({ says: `File ${quoted(nameOf(issue(which, call)))} in Linear` }),
    async run({ id: which }, call) {
      const { url } = await createLinearIssue({ fp: issue(which, call).fingerprint }, call.actor);
      return done("Filed", { ticket: url });
    },
  }),
  tool({
    name: "issues.merge",
    about: "Make one issue of several that have the same cause. Each can be taken out again with issues.split.",
    needs: "issues:write",
    input: z.strictObject({ into: id.describe("The one that stays."), ids: z.array(id).min(1).max(50), why }),
    change({ into, ids, why: reason }, call) {
      const others = ids.map((each) => nameOf(issue(each, call)));
      return { says: `Merge ${others.length === 1 ? quoted(others[0]!) : count(others.length, "issue")} into ${quoted(nameOf(issue(into, call)))}: ${reason}`, ...(others.length > 1 && { items: others }) };
    },
    run({ into, ids, why: reason }, call) {
      const { fp } = mergeIssues({ into: issue(into, call).fingerprint, fps: ids.map((each) => issue(each, call).fingerprint), why: reason }, call.actor);
      return done("Merged", { id: idFor("issue", fp) });
    },
  }),
  tool({
    name: "issues.split",
    about: "Take something out of an issue: one that was merged into it (part), or from now on the errors that say this (message). issues.makeup gives both.",
    needs: "issues:write",
    input: z.strictObject({ id, part: z.string().optional(), message: z.string().optional().describe("What the errors to take out say, as issues.makeup gave it.") }),
    change({ id: which, part, message }, call) {
      if (!part && !message) refuse("Say what to take out.", "part or message, both from issues.makeup.");
      return { says: `Take ${message ? `the errors that say ${quoted(message)}` : "what was merged"} out of the issue ${quoted(nameOf(issue(which, call)))}` };
    },
    run({ id: which, part, message }, call) {
      const { fp } = splitIssue({ fp: issue(which, call).fingerprint, part, message }, call.actor);
      return done("Taken out", { id: idFor("issue", fp) });
    },
  }),
  tool({
    name: "alerts.create",
    about: "Make an alert of any kind: a value past a limit, a limit inside each request, an address to check. It starts paused. Run alerts.preview first: it says how often it would have fired.",
    needs: "alerts:write",
    input: z.strictObject({ name: z.string().min(1).max(200), watch: watchShape, family: z.string().default("Custom") }),
    change: ({ name, watch }) => ({ says: `Make the alert ${quoted(name)}, paused`, items: [JSON.stringify(watch)] }),
    async run({ name, watch, family }, { actor }) {
      if (watch.when.source === "address" && typeof watch.when.url === "string") await checkAddressLive(watch.when.url, { allowPrivate: mayUsePrivateAddress(actor) });
      const made = createAlert({ name, family, rule: watch as never }, actor);
      pauseAlert({ id: made.id, paused: true }, actor);
      return { ...done("Made, and paused", { id: idFor("alert", made.id) }), next: `run_action alerts.resume with id "${made.id}" starts it.` };
    },
  }),
  tool({
    name: "alerts.update",
    about: "Change the name of an alert made on screen, or what it watches. One written in code is changed in its file.",
    needs: "alerts:write",
    input: z.strictObject({ id, name: z.string().max(200).optional(), watch: watchShape.optional() }),
    change: ({ id: which, name, watch }) => ({ says: `Change the alert ${quoted(alert(which).name)}`, items: [name && `name: ${name}`, watch && `watch: ${JSON.stringify(watch)}`].filter((each) => typeof each === "string") }),
    async run({ id: which, name, watch }, { actor }) {
      const current = alert(which);
      if (watch?.when.source === "address" && typeof watch.when.url === "string") {
        const stored = readable().query<{ rule: string }, [string]>("SELECT rule FROM alerts WHERE id = ?").get(current.id);
        const oldWhen = stored ? (JSON.parse(stored.rule) as { when?: { source?: string; url?: string } }).when : null;
        const unchanged = oldWhen?.source === "address" && oldWhen.url === watch.when.url;
        if (!unchanged) await checkAddressLive(watch.when.url, { allowPrivate: mayUsePrivateAddress(actor) });
      }
      updateAlert({ id: current.id, name, rule: watch as never }, actor);
      return done("Changed", { id: idFor("alert", current.id) });
    },
  }),
  ...([["pause", true, "Pause"], ["resume", false, "Start"]] as const).map(([name, paused, says]) =>
    tool({
      name: `alerts.${name}`,
      about: `${says} an alert.`,
      needs: "alerts:write",
      input: z.strictObject({ id }),
      change: ({ id: which }) => ({ says: `${says} the alert ${quoted(alert(which).name)}` }),
      run({ id: which }, { actor }) {
        pauseAlert({ id: alert(which).id, paused }, actor);
        return done(paused ? "Paused" : "Started", { id: idFor("alert", alert(which).id) });
      },
    }),
  ),
  tool({
    name: "alerts.delete",
    about: "Delete an alert made on screen.",
    needs: "alerts:write",
    input: z.strictObject({ id }),
    change: ({ id: which }) => ({ says: `Delete the alert ${quoted(alert(which).name)}` }),
    run({ id: which }, { actor }) {
      deleteAlert(alert(which).id, actor);
      return done("Deleted");
    },
  }),
  tool({
    name: "incidents.declare",
    about: "Open an incident on the public status page. Visitors read title and message as they are: plain words, nothing internal. components are keys from status_page.read.",
    needs: "incidents:write",
    input: z.strictObject({ title: z.string().min(1).max(200), message: z.string().min(1).max(5_000), impact: z.enum(["minor", "major", "critical", "maintenance"]), state: z.enum(["investigating", "identified", "monitoring", "scheduled"]).default("investigating"), components: z.array(z.string().max(200)).max(100).default([]) }),
    change: ({ title, message, impact, state, components }) => ({ says: `Tell the public: ${quoted(title)}, ${impact}, ${state}`, items: [message, ...(components.length ? [`On ${asNames(components)}`] : [])] }),
    run({ components, ...said }, { actor }) {
      const known = statusModel().components.map(({ key }) => key);
      for (const key of components) if (!known.includes(key)) noSuch("component", key, known);
      return done("Published", { incident: declareIncident({ ...said, monitors: components }, actor).id });
    },
  }),
  tool({
    name: "incidents.update",
    about: "Add an update to an incident on the public status page. State resolved closes it.",
    needs: "incidents:write",
    input: z.strictObject({ incident: z.int().describe("The number in status_page.read: i12 is 12."), state: z.enum(["investigating", "identified", "monitoring", "resolved"]), message: z.string().min(1).max(5_000) }),
    change({ incident, state, message }) {
      const title = statusModel().active.find((each) => each.id === `i${incident}`)?.title;
      return { says: `Tell the public that ${quoted(title ?? `incident ${incident}`)} is ${state}`, items: [message] };
    },
    run({ incident, state, message }, { actor }) {
      postStatusUpdate({ incidentId: incident, state, message }, actor);
      return done("Published");
    },
  }),
  tool({
    name: "releases.declare",
    about: "Say that a release went out. The deploy step usually does.",
    needs: "releases:write",
    input: z.strictObject({ service: z.string().min(1).max(200), version: z.string().min(1).max(200) }),
    change: ({ service, version }, call) => ({ says: `Say that ${asName(service)} ${asName(version)} went out in ${environmentSaid(call)}` }),
    run({ service, version }, { actor, project, environment }) {
      declareRelease({ service, version, environment, project }, actor);
      return done("Declared", { id: idFor("release", version) });
    },
  }),
  tool({
    name: "markers.add",
    about: "Put something that happened on every chart: a migration, a campaign, a note.",
    needs: "releases:write",
    input: z.strictObject({ title: z.string().min(1).max(200), kind: z.enum(MARKER_KINDS).default("note"), detail: z.string().max(2_000).optional(), at: z.iso.datetime({ offset: true }).optional().describe("Default: now."), until: z.iso.datetime({ offset: true }).optional().describe("For what lasted.") }),
    change: ({ title, detail, at, until }, call) => ({ says: `Mark ${quoted(title)} on the charts of ${environmentSaid(call)}${at ? `, at ${at}` : ""}${until ? `, until ${until}` : ""}`, items: detail ? [detail] : [] }),
    run: (args, { actor, environment }) => done("Marked", { marker: addMarker({ ...args, environment }, actor).id }),
  }),
  draftTool,
  metricTool,
  tool({
    name: "dashboards.delete",
    about: "Delete a dashboard made on screen.",
    needs: "dashboards:write",
    input: z.strictObject({ id }),
    change: ({ id: which }) => ({ says: `Delete the dashboard ${quoted(board(which).title)}` }),
    run({ id: which }, { actor }) {
      deleteDashboard(board(which).id, actor);
      return done("Deleted");
    },
  }),
  ...jobActions,
  turnSwitchTool,
];
