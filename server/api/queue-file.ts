import { config } from "../config.ts";
import { registry } from "../extensions/index.ts";
import { ownWhy } from "../ingest/why.ts";
import { query } from "../lib/clickhouse.ts";
import { sourceAround } from "../lib/source.ts";
import { firingOn } from "./alerts.ts";
import { clockOf, FIGURES, line, paramsOf, SLOT } from "./clock.ts";
import { HttpError, where, type Scope, type ScopeInput } from "./http.ts";
import { GAVE_UP, readQueues, WENT_THROUGH } from "./queues.ts";
import { switchedOf } from "./switches.ts";
import { triesOf } from "./runs.ts";
import { beatsOf } from "./workers.ts";

const MINUTE = 60_000;
/** One queue: how it goes, whoever blocks it, and the last thing that went wrong in it. */
export async function queueFile(input: ScopeInput & { kind: string }) {
  const { kind, ...rest } = input;
  const { queues, runs, start, step, now, scope, life, switches } = await readQueues(rest, kind);
  const queue = queues[0]!;
  const definition = registry.catalog.tasks[kind];
  if (!definition && !queue.lastRun && !queue.waiting && !queue.running && !queue.held) throw new HttpError(404, "Nothing ran in this queue in this period.");
  const { blocker } = queue;
  const flag = switches.find(({ queues: held }) => held.includes(kind));
  const [provider, worker, again, last, switched] = await Promise.all([
    blocker?.kind === "provider" ? askedOf(scope, blocker) : null,
    blocker?.kind === "worker" ? beatsOf(scope, [...life.values()].filter((one) => one.last > now - 60 * MINUTE || one.worker === blocker.name), blocker.since) : null,
    againOf(input),
    blocker?.kind === "worker" ? null : lastError(scope, kind),
    flag ? switchedOf({ key: flag.key, env: scope.env }) : [],
  ]);
  return { queue, start, step, now, of: triesOf(), provider, worker, /** Tries after which its run goes on, over the steps of its curves: refused, or too early. */ again, last, /** The switch that can hold it, and what happened to it. */ switch: flag ?? null, switched, /** When the first of those that were refused is tried again, or 0. */ next: runs.reduce((first, { next }) => (next > now && (!first || next < first) ? next : first), 0), /** What rings because of it. Alerts watch one environment. */ alerts: scope.env === config.alertEnvironment ? firingOn(kind).filter(({ since }) => since <= scope.to) : [], every: definition?.clock ?? definition?.every ?? definition?.at ?? "" };
}
export type QueueFile = Awaited<ReturnType<typeof queueFile>>;

const [BEFORE, BARS] = [12, 36];
const middle = (values: readonly number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
/** What a provider was asked a minute, and what it refused: from a little before it started, so the change shows. */
async function askedOf(scope: Scope, { host = "", since, name }: { host?: string; since: number; name: string }) {
  const long = Math.max(1, Math.ceil(((scope.to - since) / MINUTE + BEFORE) / BARS));
  const step = long * MINUTE;
  // The minute that is still filling would read as a fall.
  const start = Math.floor(scope.to / MINUTE) * MINUTE - BARS * step;
  const rows = await query<{ slot: number; asked: number; refused: number }>(
    "SELECT intDiv(toUnixTimestamp(Timestamp) * 1000 - {start:Int64}, {step:Int64}) AS slot, count() AS asked, countIf(Failed) AS refused FROM provider_calls WHERE Timestamp >= fromUnixTimestamp64Milli({start:Int64}) AND Timestamp <= fromUnixTimestamp64Milli({to:Int64}) AND Environment = {env:String} AND Host = {host:String} GROUP BY slot",
    { params: { start, step, to: scope.to, env: scope.env, host } },
  );
  const at = new Map(rows.map((row) => [Number(row.slot), row]));
  const perMinute = (of: "asked" | "refused") => Array.from({ length: BARS }, (_, i) => Math.round((at.get(i)?.[of] ?? 0) / long));
  const [asked, refused] = [perMinute("asked"), perMinute("refused")];
  const whole = asked.map((_, i) => i).filter((i) => refused[i]! > 0 && start + i * step > since);
  return { name, host, start, step, asked, refused, now: middle(whole.map((i) => asked[i]!)), allowed: middle(whole.map((i) => asked[i]! - refused[i]!)) };
}

async function againOf(input: ScopeInput & { kind: string }) {
  const clock = clockOf(input, FIGURES);
  const rows = await query<{ slot: number; tries: number }>(`SELECT ${SLOT("Timestamp")} AS slot, count() AS tries FROM logs WHERE ${where(clock.scope)} AND Kind = 'task' AND TaskKind = {kind:String} AND NOT (${WENT_THROUGH}) AND NOT (${GAVE_UP}) GROUP BY slot`, { params: { ...paramsOf(clock), kind: input.kind } });
  return line(clock, rows, ({ tries }) => tries, 0);
}

/** The last thing that went wrong here, with the line it came from. */
async function lastError(scope: Scope, kind: string) {
  const [row] = await query<{ at: number; attrs: Record<string, string>; version: string; id: string }>(`SELECT toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, LogAttributes AS attrs, ServiceVersion AS version, TaskId AS id FROM logs WHERE ${where(scope)} AND Kind = 'task' AND TaskKind = {kind:String} AND Outcome = 'failed' ORDER BY Timestamp DESC LIMIT 1`, { params: { ...paramsOf(clockOf({ ...scope, services: scope.services.join(",") }, 60)), kind } });
  if (!row) return null;
  const { attrs } = row;
  const stack = attrs["error.stack"] ?? "";
  return { at: row.at, run: row.id, name: attrs["error.name"] ?? attrs["taskOutcome.code"] ?? "", message: attrs["error.message"] ?? "", why: ownWhy(attrs), fix: attrs.fix ?? "", stack, issue: attrs["vigie.fingerprint"] ?? "", source: await sourceAround(stack, row.version).catch(() => null) };
}
