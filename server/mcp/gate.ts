import { reach } from "../access/can.ts";
import { PERMISSIONS, type ProjectPermission } from "../access/permissions.ts";
import { asCaller } from "../api/caller.ts";
import { HttpError, type Actor } from "../api/http.ts";
import { config } from "../config.ts";
import { ClickHouseError } from "../lib/clickhouse.ts";
import { wholeMinutes } from "../lib/period.ts";
import { ask, mustAsk } from "../state/approvals.ts";
import { isSession } from "../triggers/sessions.ts";
import { lastLook, noteCall } from "./activity.ts";
import { EVERYWHERE, named, read, type Everywhere } from "./arguments.ts";
import { NOTICE, said, wrap } from "./envelope.ts";
import { allowed } from "./offered.ts";
import { DAY, inOrder, iso, momentOf } from "./period.ts";
import { environmentSaid, placeFor } from "./place.ts";
import { Forbidden, Refusal, refuse } from "./refuse.ts";
import { type Call, type Change, rightsFor, type Tool, waysToUse } from "./tool.ts";

const PER_MINUTE = 120;
const AT_ONCE = 2;
const recent = new Map<string, number[]>();
const typing = new Map<string, number>();

/** One agent in a loop must not slow Vigie down for everybody. */
function pace(actor: Actor, now: number) {
  const calls = (recent.get(actor.id) ?? []).filter((at) => now - at < 60_000);
  if (calls.length >= PER_MINUTE) refuse(`This is more than ${PER_MINUTE} calls in a minute.`, `Wait ${Math.ceil((60_000 - (now - calls[0]!)) / 1000)} seconds.`);
  recent.set(actor.id, [...calls, now]);
  if (recent.size > 1_000) for (const [id, times] of recent) if (now - times.at(-1)! > 60_000) recent.delete(id);
}

async function oneOfTwo<T>(actor: Actor, run: () => Promise<T>): Promise<T> {
  const running = typing.get(actor.id) ?? 0;
  if (running >= AT_ONCE) refuse(`You already have ${AT_ONCE} SQL queries running.`, "Wait for one of them.");
  typing.set(actor.id, running + 1);
  try {
    return await run();
  } finally {
    const left = (typing.get(actor.id) ?? 1) - 1;
    if (left) typing.set(actor.id, left);
    else typing.delete(actor.id);
  }
}

export type Answered = { text: string; failed: boolean };
type Defaults = { project?: string; environment?: string };

/**
 * The one way an agent's call runs: how often, what it said, where, with which right. Then the answer is cut to size
 * and the call is noted, under the name and the right of the tool that really ran.
 */
export async function call(called: Tool, given: unknown, actor: Actor, defaults: Defaults = {}): Promise<Answered> {
  const now = Date.now();
  const started = performance.now();
  let running = { tool: called, given };
  let where: { project?: string; environment?: string } = {};
  let rights = waysToUse(called)[0]!;
  const note = (result: "done" | "refused" | "failed", characters: number, truncated = false) =>
    noteCall(actor, { tool: running.tool.name, permission: rights.join(" "), ...where, arguments: running.given, result, characters, truncated, ms: performance.now() - started }, now);
  try {
    // Refusals of the place itself are thrown before a project is known, and must reach the audit log too.
    return await asCaller(actor, null, async () => {
      pace(actor, now);
      running = called.inner?.(given) ?? running;
      const { tool } = running;
      rights = waysToUse(tool)[0]!;
      const { asked, input, heard } = understand(tool, running.given);
      rights = rightsFor(tool, input);
      mayUse(tool, rights, actor);
      const { project, environment } = placeFor(actor.access, rights, { ...defaults, ...asked });
      where = { project: project.id, environment };
      const { from, to } = when(asked, now, heard, () => lastLook(actor, project.id, environment));
      const here: Call = { actor, project: project.id, environment, from, to, now, limit: asked.limit ?? tool.rows };
      const run = async () => {
        if (tool.change && mustAsk(actor.access)) agreed(tool, input, rights[0]!, here, await tool.change(input as never, here));
        return tool.run(input as never, here);
      };
      const typesSql = rights.includes("sql:run") || rights.includes("app-data:sql");
      const result = await asCaller(actor, project.id, () => (typesSql ? oneOfTwo(actor, run) : run()));
      const { text, truncated } = wrap(result, { project: project.slug, environment: environmentSaid(here), from, to }, { size: asked.size, heard });
      note("done", text.length, truncated);
      return { text, failed: false };
    });
  } catch (error) {
    const { says, fix, because, ours } = explain(error);
    const text = JSON.stringify({ error: { says: said(says), fix: fix && said(fix), because }, notice: ours ? undefined : NOTICE });
    note(because ? "refused" : "failed", text.length);
    return { text, failed: true };
  }
}

/** Goes on only with a yes of the person, which is spent here. */
function agreed(tool: Tool, input: Record<string, unknown>, permission: ProjectPermission, { actor, project, environment }: Call, change: Change) {
  const verdict = ask(actor, { tool: tool.name, arguments: input, permission, place: { project, environment }, change });
  if (verdict.is === "refused") throw new Refusal(`They said no to this: ${change.says}.`, "Do not ask again. Tell them what you would have done.");
  if (verdict.is === "waiting" && isSession(actor.access)) throw new Refusal(`This waits for a yes: ${change.says}.`, `Whoever may do it answers in Vigie, and Vigie does it then${verdict.after ? ", once the issue is fixed" : ""}. Nothing is left for you to do about it: go on, and do not ask again.`, "waiting for approval");
  if (verdict.is === "waiting") throw new Refusal(`This waits for a yes: ${change.says}.`, `Ask them to open ${config.publicUrl}/approvals/${verdict.id}, then call ${tool.name} again with the same arguments. It waits until ${iso(verdict.expires)}.`, "waiting for approval");
}

function mayUse(tool: Tool, rights: readonly ProjectPermission[], actor: Actor) {
  if (tool.changes && allowed() !== "all") refuse("On this Vigie, agents may read and change nothing.", "Whoever runs the server set VIGIE_MCP=read.");
  const missing = rights.find((permission) => !reach(actor.access, permission).length);
  if (missing) throw new Forbidden(`You may not use ${tool.name}. It needs this right: ${PERMISSIONS[missing].says}.`, "The person who connected you can change what you may do in Settings.", missing);
}

function understand(tool: Tool, given: unknown) {
  const own = Object.keys(tool.input.shape);
  const { args, heard } = named(given, [...own, ...Object.keys(EVERYWHERE.shape)]);
  // A tool may give a common argument a meaning of its own.
  const [mine, common] = [true, false].map((wanted) => Object.fromEntries(Object.entries(args).filter(([name]) => own.includes(name) === wanted)));
  return { asked: read(EVERYWHERE, common!), input: read(tool.input, mine!), heard };
}

function when(asked: Everywhere, now: number, heard: string[], look: () => number | undefined) {
  const to = asked.until ? momentOf(asked.until, now, "until") : now;
  if (asked.since !== "last_look") return wholeMinutes(inOrder({ from: asked.since ? momentOf(asked.since, now) : to - DAY, to }), now);
  const last = look();
  heard.push(last ? '"last_look" is your last call to now' : 'You never called now here, so "last_look" was read as 24h');
  return wholeMinutes(inOrder({ from: last ?? to - DAY, to }), now);
}

/** What went wrong inside Vigie stays in its own logs. */
function explain(error: unknown): { says: string; fix?: string; because?: "not allowed" | Refusal["because"]; /** It names nothing that was recorded. */ ours?: true } {
  if (error instanceof Refusal) return error;
  if (error instanceof HttpError && !(error instanceof ClickHouseError)) return { says: error.text, fix: error instanceof Forbidden ? error.fix : undefined, because: error.status === 403 ? "not allowed" : undefined };
  console.error("An agent's call failed:", error);
  if (!(error instanceof ClickHouseError)) return { ours: true, says: "Something failed in Vigie.", fix: "Try again. The server's logs say why." };
  return { ours: true, says: "Vigie couldn't read its database.", fix: error.problem === "heavy" ? "Ask for a shorter period, or add a filter." : error.problem === "busy" ? "Try again in a moment. If it goes on, ask for a shorter period." : "Try again." };
}
