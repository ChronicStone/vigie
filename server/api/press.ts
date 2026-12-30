import { actFor, canPress, type Press, PRESS, type PressAct, type Presses, type Pressed } from "../../sdk/press.ts";
import { can } from "../access/can.ts";
import { allow } from "../access/door.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { type Doer } from "../access/types.ts";
import { appAddress, callApp } from "../definitions/calls.ts";
import { query } from "../lib/clickhouse.ts";
import { audit } from "../state/audit.ts";
import { readable } from "../state/readable.ts";
import { standsIn } from "../state/stands.ts";
import { refusalIn } from "./deliveries.ts";
import { HttpError, type Actor } from "./http.ts";
import { placeSaid, projectHere, toAct } from "./place.ts";
import { inQueue, type Stand, standing } from "./standing.ts";
import type { TaskAction } from "./tasks.ts";

const PATIENCE = 15_000;
const DONE: Record<PressAct, string> = { requeue: "Requeued a job", cancel: "Cancelled a job", "run-now": "Ran a job now", ignore: "Ignored a job", purge: "Ignored a job" };
const STANDS: Record<Stand["state"], string> = { waiting: "waits for its turn", scheduled: "is planned for later", running: "is running", held: "is in the hands of a worker that says nothing. The app takes it back by itself", failed: "failed for good", refused: "was refused", done: "is done", skipped: "had nothing to do", cancelled: "was cancelled" };

type Can = Presses["can"];
const placeOf = (environment: string) => ({ project: projectHere() ?? DEFAULT_PROJECT, environment });
/** What the outbox of the app lets Vigie do to jobs of this kind. Undefined when it says nothing of them: they are not its own, or it does not allow it. */
export const outboxCan = (environment: string, kind: string): Can | undefined => standsIn(environment).presses.findLast(({ kinds }) => kinds.includes(kind))?.can;
/** Lets someone act on jobs here: through the outbox of an app that allows it, or through the application's own API. */
export function letIn(by: Doer, environment: string) {
  if (standsIn(environment).presses.length) allow(by.access, "tasks:act", placeOf(environment));
  else toAct(by, environment);
}

/** Whether an app anywhere lets Vigie act on the jobs of its outbox. Who may, and on which, is asked when they do. */
export const someAppAllows = () => readable().query("SELECT 1 FROM queue_stands WHERE json_array_length(said, '$.presses') > 0 LIMIT 1").get() !== null;

/** What this person may press here on the jobs of an outbox, for the buttons. */
export function pressesHere({ access }: Doer, environment: string): Presses[] {
  const place = placeOf(environment);
  return can(access, "tasks:act", place) && appAddress(place.project, environment) ? standsIn(environment).presses : [];
}

/** What Vigie knows of a job that whoever presses must know too. */
export type Before = { /** How often it ran. */ runs: number; /** What it sent whose fate nobody knows: "1 invoice-mail". Empty when all is known. */ unknown: string; trace: string };
export async function before(ids: readonly string[], environment: string): Promise<Map<string, Before>> {
  if (!ids.length) return new Map();
  const field = (name: string) => `LogAttributes['${name}']`;
  const last = (what: string) => `argMaxIf(${what}, Timestamp, ${field("delivery.name")} != '')`;
  const rows = await query<{ id: string; runs: number; unknown: number; name: string; trace: string }>(
    `SELECT TaskId AS id, max(toUInt32OrZero(${field("task.run")})) AS runs, ${last(`toUInt32OrZero(${field("delivery.unknown")})`)} AS unknown, ${last(field("delivery.name"))} AS name, ${last("TraceId")} AS trace
    FROM logs WHERE TaskId IN {ids:Array(String)} AND Environment = {env:String} AND (Kind = 'task' OR LogAttributes['action'] = 'task.started') GROUP BY id`,
    { params: { ids: [...ids], env: environment } },
  );
  return new Map(rows.map(({ id, runs, unknown, name, trace }) => [id, { runs: Number(runs), unknown: Number(unknown) ? `${Number(unknown)} ${name}` : "", trace }]));
}

const ended = (text: string) => text.replace(/[.\s]+$/, "");
/** What is not usual about doing this to this one. The person says yes to this sentence, on the page or in the approval of an agent. */
export async function warning(own: Can, action: TaskAction, known: Before | undefined): Promise<string> {
  if (actFor(own, action) === "purge") return "The app deletes it for good: it cannot be queued again";
  if (action !== "requeue" || !known?.unknown) return "";
  const why = ended(await refusalIn(known.trace));
  return `${known.unknown} may have left already${why ? ` (${why})` : ", and nobody knows"}. Queued again, it can arrive twice`;
}

export type PressIn = { id: string; env: string; action: TaskAction; reason: string; /** They read the warning, and want it all the same. */ sure?: boolean };
/** `ask`: nothing was done, and this must be said before they press again, `sure`. */
export type PressOut = { ok: true } | { ok: false; ask: string };

/** Acts on one job of an outbox, through the app that has it. */
export async function press({ id, env, action, reason, sure }: PressIn, by: Actor, /** One of many, that were looked at together. They are one line of the audit. */ many?: { stand: Stand; known?: Before }): Promise<PressOut> {
  const place = placeOf(env);
  allow(by.access, "tasks:act", place);
  if (!reason.trim()) throw new HttpError(400, "The app records a reason for everything done to a job. Give one.");
  const now = many?.stand ?? (await standing({ env, to: Date.now() }, [id])).get(id);
  if (!now) throw new HttpError(404, "Nothing is known of this run.");
  const own = outboxCan(env, now.kind);
  if (!own) throw new HttpError(409, `The app does not let Vigie act on ${now.kind}. Nothing was changed.`);
  if (!appAddress(place.project, env)) throw new HttpError(409, `The app of ${placeSaid(env, place.project)} has no address. Give it with project("…", { app: { … } }).`);
  if (!canPress(own, action, inQueue(now))) throw new HttpError(409, `This run ${STANDS[now.state]}. Nothing was changed.`);
  const known = many ? many.known : (await before([id], env)).get(id);
  const says = sure ? "" : await warning(own, action, known);
  if (says) return { ok: false, ask: `${says}.` };

  const act = actFor(own, action);
  const details = { target: { type: "task", id, name: id }, permission: "tasks:act" as const, at: place };
  const failed = (text: string) => many ?? audit(by, DONE[act], { ...details, result: "failed", reason: `${reason} (${text})` });
  let said: Pressed;
  try {
    said = (await callApp({ ...place, does: PRESS, input: { act, id, reason, seen: known?.runs ?? 0, sure } satisfies Press, asker: { id: by.id, name: by.name, through: by.through }, patience: PATIENCE })) as Pressed;
    if (!said || !("done" in said || "ask" in said || typeof said.refused === "string")) throw new HttpError(502, "Your app answered nothing Vigie understands.");
  } catch (error) {
    const text = error instanceof HttpError ? error.text : String(error);
    failed(text);
    // It was asked, and nobody knows what it did.
    throw new HttpError(502, `${ended(text)}. If it was done all the same, that shows here within a minute.`);
  }
  if ("ask" in said) return { ok: false, ask: said.ask };
  if ("refused" in said) {
    failed(said.refused);
    throw new HttpError(said.gone ? 404 : 409, `${said.refused} Nothing was changed.`);
  }
  if (!many) audit(by, DONE[act], { ...details, reason });
  return { ok: true };
}
