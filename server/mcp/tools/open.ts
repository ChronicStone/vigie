import { environmentSaid } from "../place.ts";
import { issueOf } from "../../state/grouping.ts";
import { z } from "zod";
import { readable } from "../../state/readable.ts";
import { followed } from "../../definitions/followed.ts";
import { registry } from "../../extensions/index.ts";
import { query } from "../../lib/clickhouse.ts";
import { PARTS } from "../before.ts";
import { type Id, idOf, type Kind, KINDS, ref } from "../ids.ts";
import { openAccount, openJob, openPerson, openProvider, openRoute, openStatement } from "../open/parts-of-the-app.ts";
import { openProblem } from "../open/problem.ts";
import { flowNames, openProcess } from "../open/process.ts";
import { openRun } from "../open/run.ts";
import { openSession } from "../open/session.ts";
import { type Opener, show } from "../open/shape.ts";
import { openCall, openLog, openTrace } from "../open/trace.ts";
import { openAlert, openRelease } from "../open/watch.ts";
import { DAY } from "../period.ts";
import { refuse } from "../refuse.ts";
import { type Call, tool } from "../tool.ts";

const OPENERS: Record<Kind, Opener> = {
  issue: openProblem, request: openTrace, trace: openTrace, run: openRun, log: openLog, call: openCall, person: openPerson, account: openAccount, release: openRelease,
  flow: openProcess, alert: openAlert, provider: openProvider, route: openRoute, statement: openStatement, job: openJob, session: openSession,
};

export const openTool = tool({
  name: "open",
  about: `One object: what happened, why, who is hit, when, and what it leads to. id is what the other tools give, such as "issue:…", or a link to a page of Vigie, or a bare id. Kinds: ${KINDS.join(", ")}. Ids that people know work too: "release:2.8.1", "route:GET /orders", "job:parcels.book", "provider:Parcelo", "flow:shipping/order_12". The answer lists its longer parts: ask for one with part.`,
  input: z.strictObject({
    id: z.string().min(1).describe("Such as run:0192…, a link, or a bare id."),
    part: z.string().optional().describe("steps, logs, fields, statements, tries, occurrences, stack, activity, slow… as the answer lists them."),
  }),
  async run({ id, part }, call) {
    const said = idOf(id);
    const { kind, value } = said.kind ? said : await whatIs(said.value, call);
    // Something that has an id of its own is looked for further back than the 24 hours a list starts with.
    const opened = await OPENERS[kind](value, HAPPENED.has(kind) ? { ...call, from: Math.min(call.from, call.now - 7 * DAY) } : call);
    return { understood: said.kind ? undefined : `"${id}" is ${ref(kind, value).id}`, ...(await show(kind, value, opened, part && (PARTS[part] ?? part))) };
  },
});
const HAPPENED: ReadonlySet<Kind> = new Set(["issue", "release", "flow"]);

/** What a bare id belongs to. Several things may have it, and then the agent chooses. */
async function whatIs(value: string, call: Call): Promise<Id> {
  if (/^[A-Z]{3,7} \//.test(value)) return { kind: "route", value };
  const [process] = value.split("/");
  const here: Id[] = [];
  if (flowNames().includes(process!)) here.push({ kind: "flow", value });
  if (readable().query("SELECT 1 FROM issues WHERE fingerprint = ?").get(issueOf(value))) here.push({ kind: "issue", value });
  if (readable().query("SELECT 1 FROM deployments WHERE version = ? AND environment = ?").get(value, call.environment)) here.push({ kind: "release", value });
  if (readable().query("SELECT 1 FROM alerts WHERE id = ?").get(value)) here.push({ kind: "alert", value });
  if (Object.entries(registry.catalog.providers).flat().some((name) => name.toLowerCase() === value.toLowerCase())) here.push({ kind: "provider", value });
  const params = { id: value, env: call.environment };
  const [[seen], [traced]] = await Promise.all([
    query<{ log: number; run: number; job: number; person: number; account: number; release: number; trace: number; subject: number }>(
      "SELECT countIf(EventId = {id:String}) AS log, countIf(TaskId = {id:String}) AS run, countIf(TaskKind = {id:String}) AS job, countIf(UserId = {id:String}) AS person, countIf(AccountId = {id:String}) AS account, countIf(ServiceVersion = {id:String}) AS release, countIf(TraceId = {id:String}) AS trace, countIf(LogAttributes['task.subject.id'] = {id:String} OR LogAttributes['task.key'] = {id:String}) AS subject FROM logs WHERE Environment = {env:String} AND Timestamp >= now() - INTERVAL 30 DAY",
      { params },
    ),
    query<{ trace: number }>("SELECT count() AS trace FROM spans WHERE TraceId = {id:String}", { params }),
  ]);
  for (const kind of ["log", "run", "job", "person", "account", "release"] as const) if (seen?.[kind] && !here.some((each) => each.kind === kind)) here.push({ kind, value });
  if (seen?.trace || traced?.trace) here.push({ kind: "trace", value });
  if (seen?.subject) here.push(...(await followedAs(value, call)));
  // People paste order_7781. The key of its jobs says order:order_7781.
  if (!here.length) for (const prefix of new Set(followed().flatMap(({ keyPrefix }) => keyPrefix ?? []))) here.push(...(await followedAs(prefix + value, call)));
  if (here.length === 1) return here[0]!;
  if (here.length) return refuse(`"${value}" is the name of several: ${here.map((each) => ref(each.kind, each.value).id).join(", ")}.`, "Open one of them.");
  return refuse(`Vigie knows nothing called "${value}" in ${environmentSaid(call)}, over 30 days.`, `find searches by words. An id starts with its kind: ${KINDS.slice(0, 4).join(", ")}…`);
}

/** An order, a booking: what flows follow is what people paste most. */
async function followedAs(value: string, call: Call): Promise<Id[]> {
  const kinds = (await query<{ kind: string }>("SELECT DISTINCT TaskKind AS kind FROM logs WHERE Environment = {env:String} AND Kind = 'task' AND Timestamp >= now() - INTERVAL 30 DAY AND (LogAttributes['task.subject.id'] = {id:String} OR LogAttributes['task.key'] = {id:String})", { params: { id: value, env: call.environment } })).map(({ kind }) => kind);
  return followed().filter(({ steps }) => steps.some((step) => (step.parallel ?? [step]).some(({ kind }) => kinds.includes(kind)))).map(({ id }) => ({ kind: "flow" as const, value: `${id}/${value}` }));
}
