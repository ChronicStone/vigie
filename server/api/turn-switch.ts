import { TURN, type Turn, type Turned } from "../../sdk/outbox.ts";
import { can } from "../access/can.ts";
import { allow } from "../access/door.ts";
import { DEFAULT_PROJECT, projectNamed } from "../access/store.ts";
import { appAddress, callApp } from "../definitions/calls.ts";
import { keepSwitched } from "../ingest/pipeline.ts";
import { query } from "../lib/clickhouse.ts";
import { audit } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { isOff, noteTurned } from "../state/stands.ts";
import { DAY } from "./clock.ts";
import { dt, HttpError, type Actor } from "./http.ts";
import { placeSaid, projectHere } from "./place.ts";
import { queueBoard, type SwitchRow } from "./queues.ts";
import { switchedOf } from "./switches.ts";

const [HOUR, PATIENCE, LONGEST] = [3_600_000, 15_000, 366 * DAY];

/** One queue of a switch, with what turning it does there. */
export type Behind = {
  id: string;
  /** How many wait for the switch, and how long the first of them does. They all start once it is on. */
  held: number;
  oldest: number;
  /** These go on when it is turned off. */
  running: number;
  /** These would wait for it. */
  waiting: number;
  /** How many ended in an hour the last time it was on, or in the hour that ends now. That many would wait after one hour off. */
  hourly: number;
};
export type SwitchFile = {
  switch: SwitchRow;
  queues: Behind[];
  /** Who turned it, the last one first. */
  history: Awaited<ReturnType<typeof switchedOf>>;
  /** Why it cannot be turned from here, or by this person. Empty when it can. */
  why: string;
};

const placeOf = (environment: string) => ({ project: projectHere() ?? DEFAULT_PROJECT, environment });

/** Why nobody can turn it from here, whoever they are. */
function closed({ key, turns }: SwitchRow, { project, environment }: ReturnType<typeof placeOf>) {
  if (!turns) return `The app does not let Vigie turn ${key}. With adonis-outbox it does once config/vigie.ts has "answers" and allow: { switches: true }.`;
  return appAddress(project, environment) ? "" : `The app of ${environment} has no address. Give it with project("…", { app: { … } }).`;
}

async function rowOf(env: string, key: string): Promise<{ row: SwitchRow; board: Awaited<ReturnType<typeof queueBoard>> }> {
  const now = Date.now();
  const board = await queueBoard({ env, from: now - HOUR, to: now });
  const row = board.switches.find((one) => one.key === key);
  if (!row) throw new HttpError(404, `The app has no switch "${key}" in ${placeSaid(env)}.`);
  return { row, board };
}

/** All that is known of a switch before somebody turns it. */
export async function switchFile({ env, key }: { env: string; key: string }, by: Actor): Promise<SwitchFile> {
  const { row, board } = await rowOf(env, key);
  const off = isOff({ enabled: row.on, unavailable: row.unavailable });
  const until = off && row.since ? row.since : board.now;
  const [ended, history] = await Promise.all([
    query<{ kind: string; n: number }>("SELECT TaskKind AS kind, count() AS n FROM logs WHERE Kind = 'task' AND Environment = {env:String} AND TaskKind IN {kinds:Array(String)} AND Outcome != 'failed' AND Timestamp > toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) GROUP BY kind", { params: { env, kinds: row.queues, from: dt(until - HOUR), to: dt(until) } }),
    switchedOf({ key, env }),
  ]);
  const queues = row.queues.map((id): Behind => {
    const queue = board.queues.find((one) => one.id === id);
    return { id, held: queue?.held?.runs ?? 0, oldest: queue?.held?.runs ? queue.held.oldest : 0, running: queue?.running ?? 0, waiting: queue?.waiting ?? 0, hourly: Number(ended.find(({ kind }) => kind === id)?.n ?? 0) };
  });
  const place = placeOf(env);
  return { switch: row, queues: queues.toSorted((a, b) => b.held - a.held || b.waiting - a.waiting || b.hourly - a.hourly), history, why: closed(row, place) || (can(by.access, "tasks:act", place) ? "" : "You need the right to act on jobs here.") };
}

export type TurnIn = { env: string; key: string; to: Turn["to"]; reason: string; /** When it goes back by itself. */ until?: number; /** The `revision` of the switch as whoever asks saw it. */ seen: string | null };
const TITLE = { on: "Turned a switch on", off: "Turned a switch off", default: "Put a switch back to its default" } as const;

/** Turns a switch of the app, through the app. What it holds is not touched: it waits, or it starts. */
export async function turnSwitch({ env, key, to, reason, until, seen }: TurnIn, by: Actor): Promise<SwitchRow> {
  const place = placeOf(env);
  allow(by.access, "tasks:act", place);
  const why = reason.trim();
  if (!why) throw new HttpError(400, "Say why. It is kept with the change, and the app keeps it too.");
  if (!Object.hasOwn(TITLE, to)) throw new HttpError(400, "A switch is turned on, off, or back to its default.");
  if (until !== undefined && (to === "default" || !(until > Date.now() && until < Date.now() + LONGEST))) throw new HttpError(400, to === "default" ? "Its default has no end." : "The end is a time to come, at most a year away.");
  const { row: before } = await rowOf(env, key);
  const never = closed(before, place);
  if (never) throw new HttpError(409, never);
  if (before.revision !== seen) throw new HttpError(409, `${before.who || "Somebody"} turned ${key} ${before.on ? "on" : "off"} since${before.reason ? `: ${before.reason.replace(/[.\s]+$/, "")}` : ""}. Nothing was changed.`);
  if (!before.unavailable && to !== "default" && before.on === (to === "on") && !until && !before.until) throw new HttpError(409, `${key} is ${to} already. Nothing was changed.`);

  const ends = (at: number | undefined) => (at ? new Date(at).toISOString() : null);
  const asked = to === "default" ? before.usual : to === "on";
  const details = { target: { type: "switch", id: key, name: key }, permission: "tasks:act" as const, at: place, changes: { on: { before: before.on, after: asked }, ...((until || before.until) && { until: { before: ends(before.until), after: ends(until) } }) } };
  const failed = (text: string) => audit(by, TITLE[to], { ...details, result: "failed", reason: `${why} (${text})` });
  const input = { key, to, reason: why, until: ends(until) ?? undefined, revision: seen } satisfies Turn;
  let said: Turned;
  try {
    said = (await callApp({ ...place, does: TURN, input, asker: { id: by.id, name: by.name, through: by.through }, patience: PATIENCE })) as Turned;
    if (!said || !("switch" in said || typeof said.refused === "string")) throw new HttpError(502, "Your app answered nothing Vigie understands.");
  } catch (error) {
    const text = error instanceof HttpError ? error.text : String(error);
    failed(text);
    // It was asked, and nobody knows what it did.
    throw new HttpError(502, `${text.replace(/[.\s]+$/, "")}. If it was turned all the same, that shows here within a minute.`);
  }
  if (said.refused !== undefined) {
    failed(said.refused);
    throw new HttpError(409, `${said.refused} Nothing was changed.`);
  }
  audit(by, TITLE[to], { ...details, reason: why });
  keepSwitched(noteTurned({ project: projectNamed(authDb, place.project)!, environment: env }, Date.now(), said.switch));
  return (await rowOf(env, key)).row;
}
