import { environmentSaid } from "../place.ts";
import { z } from "zod";
import { count } from "../../answers/answer.ts";
import { updateIssue } from "../../api/reliability.ts";
import { audit } from "../../state/audit.ts";
import { issueOf } from "../../state/grouping.ts";
import { readable } from "../../state/readable.ts";
import { isSession, session } from "../../triggers/sessions.ts";
import { flowNames } from "../open/process.ts";
import { idFor, idOf } from "../ids.ts";
import { DAY, iso, momentOf } from "../period.ts";
import { type Problem, problemsHere, seenIn } from "../problems.ts";
import { refuse } from "../refuse.ts";
import { type Call, tool } from "../tool.ts";
import { type Judged, lastVerdict, saveVerdict, SPOKEN, undoVerdict, VERDICTS } from "../verdicts.ts";
import { JUDGE } from "../rights.ts";

const MOST = 100;
type Target = { kind: Judged; value: string; problem?: Problem; usual: number };

export const judgeTool = tool({
  name: "judge",
  about: 'Say what an issue, an alert or a flow is, so that nobody works it out again. verdict: "expected" (normal, or not worth acting on: it comes back by itself if it grows to 3 times its usual), "watch", "ticket" (someone is on it: put the link in note), "fixed" (comes back if it happens again), or "undo" (takes back the last one). It is recorded with your name and needs no approval. note says why, in one sentence.',
  needs: JUDGE,
  changes: true,
  input: z.strictObject({
    ids: z.array(z.string().min(1)).min(1).max(MOST).describe("Such as issue:…, alert:…, flow:…. Several can share one verdict."),
    verdict: z.enum([...VERDICTS, "undo"]),
    note: z.string().max(500).optional().describe("Why, in one sentence."),
    // "until" is taken by the period of every other tool, so this one says what it means.
    for: z.string().optional().describe('How long it holds, such as "30d". Default: until it changes.'),
  }),
  async run({ ids, verdict, note = "", for: lasts }, call) {
    if (verdict !== "undo" && verdict !== "fixed" && !note.trim()) return refuse("A verdict needs a note.", "Say in one sentence what you found, so that the next one can trust it.");
    const until = lasts ? 2 * call.now - momentOf(lasts, call.now, "for") : null;
    if (until !== null && until <= call.now) return refuse(`"${lasts}" is not a length of time.`, 'Such as "30d".');
    const targets = await targetsOf(ids, call);
    if (isSession(call.actor.access)) onlyItsOwn(targets, verdict, call);
    const saved = targets.map((target) => (verdict === "undo" ? undo(target, call) : save(target, verdict, note.trim(), until, call)));
    const what = verdict === "undo" ? "Took back the last verdict on" : "Saved as";
    return {
      data: saved,
      understood: verdict === "undo" ? `${what} ${count(saved.length, "id")}` : `${what} ${SPOKEN[verdict]}${until ? ` until ${iso(until)}` : ""}: ${count(saved.length, "id")}`,
      next: verdict === "undo" ? undefined : 'verdict "undo" takes it back.',
    };
  },
});

/**
 * An agent that Vigie started has nobody beside it, and reads what the application recorded. It says what it was started
 * about and nothing else. That something is fixed is what the runs a person allowed wait for: people say that, or a release.
 */
function onlyItsOwn(targets: Target[], verdict: (typeof VERDICTS)[number] | "undo", { actor, environment }: Call) {
  if (verdict === "fixed") refuse("A person says that it is fixed, not you.", 'Call report with state "fix" and the address of your pull request.');
  const about = session(actor.id);
  const isOwn = ({ kind, value }: Target) => about?.about_kind === kind && value === (kind === "issue" ? issueOf(about.about) : about.about);
  if (!targets.every(isOwn)) refuse("You may judge only what you were started about. Nothing was saved.", "Say the rest in report.");
  if (verdict === "undo" && targets.some(({ kind, value }) => { const last = lastVerdict(environment, kind, value); return last && last.author_id !== actor.id; })) refuse("Somebody else said that, so you cannot take it back.");
}

/** All of them are found before any is written: a wrong id must not leave half of the work done. */
async function targetsOf(ids: string[], call: Call): Promise<Target[]> {
  const [problems, today] = await Promise.all([problemsHere(call, { from: call.now - 7 * DAY, to: call.now }), seenIn({ from: call.now - DAY, to: call.now }, call.environment)]);
  return ids.map((id): Target => {
    const said = idOf(id);
    const { value } = said;
    const is = (kind: Judged) => said.kind === kind || said.kind === null;
    const problem = is("issue") ? problems.find(({ fingerprint }) => fingerprint === value) : undefined;
    // The busier of the two: something that began today has no week behind it.
    if (problem) return { kind: "issue", value, problem, usual: Math.max(problem.seen.n / 7, today.get(value)?.n ?? 0) };
    if (is("alert") && readable().query("SELECT 1 FROM alerts WHERE id = ?").get(value)) return { kind: "alert", value, usual: 0 };
    if (is("flow") && flowNames().includes(value.split("/")[0]!)) return { kind: "flow", value, usual: 0 };
    if (said.kind && !["issue", "alert", "flow"].includes(said.kind)) return refuse(`${id} cannot be judged.`, "Only issues, alerts and flows can. open it to find its issue.");
    return refuse(`There is no issue, alert or flow "${id}" in ${environmentSaid(call)}.`, "find issues lists them.");
  });
}

function save(target: Target, verdict: (typeof VERDICTS)[number], note: string, until: number | null, call: Call) {
  const { kind, value, problem, usual } = target;
  saveVerdict({ project: call.project, environment: call.environment, kind, target: value, verdict, note, until, usual, before: problem?.status ?? null }, call.actor, call.now);
  if (problem && verdict === "fixed" && problem.status !== "resolved") updateIssue({ fp: value, status: "resolved", comment: note || undefined }, call.actor);
  record(`Judged ${SPOKEN[verdict]}`, target, note, call);
  return { id: idFor(kind, value), says: SPOKEN[verdict], note: note || undefined };
}

function undo(target: Target, call: Call) {
  const { kind, value, problem } = target;
  const last = lastVerdict(call.environment, kind, value);
  if (!last) return { id: idFor(kind, value), says: "had no verdict" };
  undoVerdict(last.id, call.actor, call.now);
  if (problem && last.verdict === "fixed" && problem.status === "resolved" && last.before && last.before !== "resolved") updateIssue({ fp: value, status: last.before as "open" | "archived" }, call.actor);
  record("Took back a verdict", target, "", call);
  return { id: idFor(kind, value), says: `no longer ${SPOKEN[last.verdict]}` };
}

const record = (did: string, { kind, value, problem }: Target, reason: string, { actor, project, environment }: Call) =>
  audit(actor, did, { target: { type: kind, id: value, name: problem?.name ?? value }, permission: JUDGE, at: { project, environment }, ...(reason && { reason }) });
