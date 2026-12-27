import { z } from "zod";
import { PERMISSIONS } from "../../access/permissions.ts";
import { someAppAllows } from "../../api/press.ts";
import { actionsEnabled } from "../../api/tasks.ts";
import { suggest } from "../../contract/suggest.ts";
import { ACTIONS, jobActions } from "../catalogue/actions.ts";
import { BEFORE } from "../catalogue/before.ts";
import { READS } from "../catalogue/reads.ts";
import { RENAMED, V1 } from "../before.ts";
import { written } from "../catalogue/written.ts";
import { offered } from "../offered.ts";
import { refuse } from "../refuse.ts";
import { type Tool, tool, waysToUse } from "../tool.ts";

/** Actions on jobs go through the application as the person signed in there, or through the outbox of an app that allows it. Without either they could only refuse. */
const works = (each: Tool) => !jobActions.includes(each) || actionsEnabled() || someAppAllows();

export const everything = (): Tool[] => [...READS, ...ACTIONS, ...written()];
export const catalogue = () => everything().filter(works);

const asked = z.looseObject({ name: z.string().optional(), arguments: z.looseObject({}).optional() });

/** `arguments` holds those of the tool that runs. The ones every tool has may sit beside it: agents put them in both places. */
function resolve(given: unknown, changes: boolean): { tool: Tool; given: unknown } {
  const read = asked.safeParse(given ?? {});
  if (!read.success) return refuse("arguments must be an object.");
  const { name: asked_, arguments: own = {}, ...around } = read.data;
  const name = asked_ && (RENAMED[asked_] ?? asked_);
  const all = everything();
  if (!name) return refuse('"name" is missing.', "search_tools lists them.");
  const found = [...all, ...BEFORE].find((each) => each.name === name);
  if (!found && V1[name]) return refuse(`${name} is from version 1.`, `Now: ${V1[name]}.`);
  if (!found) return refuse(`There is no tool "${name}".`, suggest(name, all.filter((each) => each.changes === changes).map((each) => each.name)));
  if (!works(found)) return refuse(whyNot(found));
  if (found.changes && !changes) return refuse(`${name} changes something.`, `Run it with run_action.`);
  if (!found.changes && changes) return refuse(`${name} only reads.`, `Run it with run_tool.`);
  return { tool: found, given: { ...around, ...own } };
}

const input = z.strictObject({
  name: z.string().describe("As search_tools gives it."),
  arguments: z.looseObject({}).optional().describe("Those of that tool."),
});
const never = () => refuse("Say which tool to run.");

export const searchTools = tool({
  name: "search_tools",
  about: "Other tools, for what the eight do not cover: metrics, machines, workers, schedules, e-mails, AI cost, SQL statements, alerts of every kind, dashboards, the status page, and everything that changes something. Without words, it lists all of them; with words, it also gives their arguments.",
  rows: 100,
  input: z.strictObject({ query: z.string().max(1_000).optional().describe('Such as "requeue job" or "ai cost".') }),
  run({ query = "" }, { actor }) {
    const mine = (each: Tool) => works(each) && offered(each, actor);
    const line = (each: Tool) => ({ name: each.name, does: each.about, run_with: each.changes ? "run_action" : "run_tool" });
    const words = query.toLowerCase().split(/\W+/).filter((word) => word.length > 1).map(starting);
    if (!words.length) return { ours: true, data: everything().filter(mine).map(line), next: "search_tools with words gives the arguments." };
    const score = (each: Tool) => words.reduce((sum, word) => sum + (word.test(each.name) ? 3 : word.test(each.about) ? 1 : 0), 0);
    const found = everything().map((each) => ({ each, score: score(each) })).filter((row) => row.score).toSorted((a, b) => b.score - a.score);
    const yours = found.filter(({ each }) => mine(each));
    // Without this, "requeue" would answer with tools about something else, as if nothing could requeue.
    const closed = found.filter(({ each, score }) => !mine(each) && score >= Math.max(3, yours[0]?.score ?? 0)).slice(0, 3).map(({ each }) => whyNot(each));
    if (!yours.length) return { ours: true, data: [], notes: closed, nothing: { because: "none", says: `No other tool you may use is about "${query}". The eight main ones may already answer: now, find, open, compare, query, describe, sql, judge.` } };
    return { ours: true, data: yours.slice(0, 5).map(({ each }) => ({ ...line(each), arguments: schemaOf(each).properties, required: schemaOf(each).required })), more: Math.max(0, yours.length - 5), notes: closed };
  },
});
/** "schedules" finds "schedule", and the other way round. A short word such as "ai" must be a whole one. */
const starting = (word: string) => new RegExp(word.length > 3 ? `\\b${word.replace(/(es|s)$/, "")}` : `\\b${word}\\b`, "i");
const whyNot = (each: Tool) => (works(each) ? `${each.name} exists, and you may not use it. It needs this right: ${PERMISSIONS[waysToUse(each)[0]![0]!].says}.` : `${each.name} works only when an app lets Vigie act on the jobs of its outbox, or when Vigie uses the application's own sign-in. Here, people act on jobs in the application.`);

export const schemaOf = (each: Pick<Tool, "input">) => {
  const { $schema: _, ...schema } = z.toJSONSchema(each.input, { io: "input" }) as { $schema?: string; properties?: Record<string, unknown>; required?: string[] } & Record<string, unknown>;
  return schema;
};

export const runTool: Tool = { ...tool({ name: "run_tool", about: "Runs a tool that search_tools found, one that only reads. since, until, environment and limit work here too.", input, run: never }), inner: (given) => resolve(given, false) };
export const runAction: Tool = {
  ...tool({ name: "run_action", about: "Runs a tool that search_tools found, one that changes something. A person may have to agree first: the answer then gives a link for them, and the same call works once they said yes.", needs: "telemetry:read", input, run: never }),
  changes: true,
  inner: (given) => resolve(given, true),
};
