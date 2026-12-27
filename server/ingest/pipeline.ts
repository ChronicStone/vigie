import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../config.ts";
import { ClickHouseError, insert, onTheDisk, whenFree } from "../lib/clickhouse.ts";
import { withoutValues } from "../lib/store-problem.ts";
import { noteIssues, repairUnread } from "../state/issues.ts";
import { type Signal } from "./proto.ts";
import { enrich, registry } from "../extensions/index.ts";
import { maskAdded, type Masking } from "../lib/redact.ts";
import { staying, writeLeftOut } from "../state/left-out.ts";
import { type SwitchChange } from "../state/stands.ts";
import { maskingFor } from "../state/redaction.ts";
import { isApart, linesApart, type Refusal, type StoreApart } from "./apart.ts";
import { FromSpans } from "./from-spans.ts";
import { readModelCall } from "./model-call.ts";
import { learnVersions, noteVersions } from "./from-page.ts";
import { HERE, type Origin } from "./origin.ts";
import { refuses, takes } from "../state/hearing.ts";
import { batchOf, Spool, type SpoolFile } from "./spool.ts";
import { readStands } from "./stands.ts";
import { lookAtStoreDisk, storeIsShort } from "./store-disk.ts";
import { forgetAside } from "./taken-early.ts";
import { normalizeLogs, normalizeMetrics, normalizeTraces } from "./normalize.ts";
import { answeredTo, type SignedIn } from "./signed-in.ts";
import { putBack } from "./stacks.ts";
import { type Counter, type Histogram, learnt, SinceLast } from "./since-last.ts";
import { mustNotUnfold } from "./unfold.ts";
import { fillMessage, fillWhy } from "./why.ts";
import { keepVisits, type Place } from "./visit.ts";

export type Table = "spans" | "logs" | "metrics_gauge" | "metrics_sum" | "metrics_histogram" | "switch_changes" | "visits" | "bots";
/** `sending`: the bytes on their way to the store. They are in memory until it has them. */
type Queue = { lines: string[]; bytes: number; sending: number };

const TABLES: Table[] = ["spans", "logs", "metrics_gauge", "metrics_sum", "metrics_histogram", "switch_changes", "visits", "bots"];
const each = <T>(make: (table: Table) => T) => Object.fromEntries(TABLES.map((table) => [table, make(table)])) as Record<Table, T>;
const queues = each<Queue>(() => ({ lines: [], bytes: 0, sending: 0 }));
/** Metrics get a quarter of the place, so that they never push out events. */
const spools = each((table) => new Spool(config.dataDir, table, config.ingest.maxSpoolBytes * (table.startsWith("metrics") ? 0.25 : 1)));

export const ingestStats = {
  accepted: { spans: 0, logs: 0, metrics: 0 },
  rejected: 0,
  /** Rows on disk, waiting for the store. */
  spooled: 0,
  /** Rows that had no place on disk when Vigie stopped. */
  dropped: 0,
  /** Rows the store will never take, such as a number out of range. The last ones are in `refused.ndjson`. */
  refused: 0,
  lastEventAt: 0,
  lastFlushMs: 0,
  flushErrors: 0,
  lastError: "",
};

type Listener = (rows: any[]) => void;
const listeners = new Set<Listener>();

/** Live tail: subscribers get each accepted wide event as it arrives. */
export function subscribeLive(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const inMemory = () => TABLES.reduce((sum, table) => sum + queues[table].bytes + queues[table].sending, 0) + early.reduce((sum, { bytes }) => sum + bytes, 0);
let closing = false;

function push(table: Table, rows: any[]) {
  const apart = linesApart(table);
  if (apart) return void rows.forEach((row) => apart.push(JSON.stringify(row)));
  const queue = queues[table];
  for (const row of rows) {
    const line = JSON.stringify(row);
    queue.lines.push(line);
    queue.bytes += line.length;
  }
  if (queue.lines.length >= config.ingest.maxBatchRows) void flush(table);
}

/** What somebody turned from here. The app says it too, but by then it is nothing new. */
export const keepSwitched = (changes: SwitchChange[]) => push("switch_changes", changes);

/** Who some visits are of: the rest of their lines is made of the views themselves. */
export const keepSignedIn = (rows: SignedIn[]) => push("visits", rows);
/** A view of a bot that says its name is not kept. How many there were is. */
export const countBots = ({ project, environment, service }: Place, now = Date.now()) =>
  push("bots", [{ Project: project, Environment: environment, ServiceName: service, Hour: new Date(Math.floor(now / 3_600_000) * 3_600_000).toISOString().slice(0, 19).replace("T", " "), Views: 1 }]);

export class Backpressure extends Error {}

const TABLES_OF: Record<Signal, Table[]> = { traces: ["spans"], logs: ["logs"], metrics: ["metrics_gauge", "metrics_sum", "metrics_histogram"] };
/** The store is away and their place on disk is full. What came before that is in memory, and no more is taken. */
const full = new Set<Table>();
/** The store did not take the last of these. Until it does, what comes goes to disk within the second, and never waits for it in memory. */
const away = new Set<Table>();
/** A row is larger than what was sent of it: each has the facts of its app beside its own. */
const AS_ROWS = 4;

/** Said before a payload is read: reading it takes memory too. */
export function mustHaveRoom(fromPage = false) {
  if (closing) throw new Backpressure("Vigie is stopping");
  // Anyone can send as a page. Half of the place is for what servers say.
  if (fromPage) {
    if (inMemory() > config.ingest.maxQueueBytes / 2) throw new Backpressure("queue full");
    if (storeIsShort()) throw new Backpressure("almost no place left in the store");
    return;
  }
  if (inMemory() > config.ingest.maxQueueBytes) {
    refuses("memory");
    throw new Backpressure("queue full");
  }
  takes("memory");
}

/** A Redis command is not a SQL statement. It keeps its own field, so Queries and its rollups stay about the database. */
export function moveRedisStatement(attributes: Record<string, string>, masking: Masking) {
  if (attributes["db.system"] !== "redis" && attributes["db.system.name"] !== "redis") return;
  const statement = attributes["db.statement"] ?? attributes["db.query.text"];
  // Queues pack the data of a job in what follows. It is not text, and it is not the name of anything.
  if (statement) maskAdded(attributes, masking, () => void (attributes["redis.command"] = statement.split(/[^\P{Cc}\s]|\ufffd/u, 1)[0]!.trimEnd()));
  delete attributes["db.statement"];
  delete attributes["db.query.text"];
}

/** The requests and jobs of apps that send spans, and no line of their own for them. */
let fromSpans = new FromSpans();
/** Lines that were made and are not stored yet: Vigie's own database, which has the issues, was held by another. */
let held: (ReturnType<FromSpans["due"]>[number] & { since: number })[] = [];
/** It waits up to five seconds for that database, and the whole server with it. */
let tryAgainAt = 0;
const HELD = 60_000;
const MOST_HELD = 5_000;
/** Gives those that waited long enough the line their app did not send. */
export function makeLines(now = Date.now(), all = false) {
  const made = [...held, ...fromSpans.due(now, all).map((one) => ({ ...one, since: now }))];
  held = [];
  if (!made.length) return;
  let isAway = !all && now < tryAgainAt;
  const ready: (typeof made)[number][] = [];
  for (const one of made) {
    const { line, project, since } = one;
    const { LogAttributes: fields, SeverityText } = line;
    const masking = maskingFor(project.id);
    if (registry.enrichers.length && since === now) enrich(fields, "logs", masking);
    // The span said its error when it came. One that only says 500 is the same problem as a line that does.
    const isIssue = !fields["vigie.fingerprint"] && (SeverityText === "error" || Boolean(fields["error.message"]));
    if (!fields["vigie.fingerprint"] && !(isIssue && isAway)) {
      try {
        noteIssues([line], "log", project);
      } catch (error) {
        noted(error);
        isAway = true;
        tryAgainAt = now + 10_000;
      }
    }
    // The request counts in the end, also when its issue cannot be written.
    if (isIssue && isAway && !fields["vigie.fingerprint"] && !all && now - since < HELD && held.length < MOST_HELD) held.push(one);
    else {
      fillWhy(line, masking);
      ready.push(one);
    }
  }
  // A request that the project leaves out does not come back by its span.
  for (const [project, lines] of Map.groupBy(ready, (one) => one.project.id)) {
    const made = lines.map(({ line }) => line);
    keepSignedIn(answeredTo(made));
    pushLines(staying(project, made));
  }
}
/** Nobody waits for it, so what goes wrong in it ends here. */
function makeLinesNow(all = false) {
  try {
    makeLines(Date.now(), all);
  } catch (error) {
    noted(error);
  }
}
function pushLines(rows: any[]) {
  push("logs", rows);
  for (const listener of listeners) listener(rows);
}
/** Until it knows who sends lines of their own, it makes none. */
export async function learnWhoSendsLines(again = false): Promise<unknown> {
  if (again) fromSpans = new FromSpans();
  return fromSpans.start().catch((error: unknown) => {
    noted(error);
    return Bun.sleep(10_000).then(() => learnWhoSendsLines());
  });
}

/** Accepts one OTLP payload that an app sent, and says how many metrics of it are not taken. Throws Backpressure when the bounded queue is full, so exporters retry. */
export function accept(signal: Signal, payload: any, origin: Origin = HERE, /** Of what was sent. */ bytes = 0): number {
  // What waits on disk waits a little more: a counter that is not placed yet would stay in memory, and its file would go.
  if (signal === "metrics" && learning && isApart()) throw new Backpressure("still reading the last totals");
  mustHaveRoomFor(signal, bytes, origin.page);
  mustNotUnfold(signal, payload, bytes, origin.page === true);
  ingestStats.lastEventAt = Date.now();
  return take(signal, payload, origin);
}
/** What Vigie measures by itself: a database, an address, a heartbeat. No app is heard in it: when they all go silent, this goes on. */
export function keepOwn(payload: any, origin: Origin = HERE) {
  mustHaveRoomFor("metrics");
  take("metrics", payload, origin);
}
/** An app that is refused sends it again, so nothing of what it sent may be taken by then: all of it is asked for at once. */
export function mustHaveRoomFor(signal: Signal, bytes = 0, fromPage = false) {
  mustHaveRoom(fromPage);
  if (fromPage && TABLES_OF[signal].some((table) => away.has(table) && spools[table].bytes > spools[table].maxBytes / 2)) throw new Backpressure("no place left on disk");
  if (TABLES_OF[signal].some((table) => full.has(table) || (away.has(table) && !spools[table].hasPlace(queues[table].bytes + bytes * AS_ROWS, inMemory())))) {
    refuses(signal);
    throw new Backpressure("no place left on disk");
  }
  takes(signal);
}

function take(signal: Signal, payload: any, origin: Origin): number {
  const masking = maskingFor(origin.project.id);
  if (signal === "traces") {
    const rows = normalizeTraces(payload, origin);
    for (const row of rows) {
      moveRedisStatement(row.SpanAttributes, masking);
      readModelCall(row, masking);
    }
    // What a page says of a trace is no request, no route and no job of the app that answered it.
    if (!origin.page) {
      noteVersions(rows);
      fromSpans.name(rows);
    }
    if (registry.enrichers.length) for (const row of rows) enrich(row.SpanAttributes, "spans", masking);
    ingestStats.accepted.spans += rows.length;
    putBack(rows, origin.project, origin.page);
    noteIssues(rows, "span", { ...origin.project, page: origin.page });
    repairUnread(origin.project.id);
    // After the issues, which go by what the app said.
    for (const row of rows) fillMessage(row);
    if (!origin.page) fromSpans.spans(rows, origin.project);
    // Last of all: what is left out has still said what it had to of issues, and of who sends lines of their own.
    push("spans", staying(origin.project.id, rows));
  } else if (signal === "logs") {
    const said = normalizeLogs(payload, origin);
    if (!origin.page) noteVersions(said);
    const { lines: rows, gauges, changes } = readStands(said, origin.project);
    ingestStats.accepted.metrics += gauges.length;
    push("metrics_gauge", staying(origin.project.id, gauges));
    push("switch_changes", changes);
    if (registry.enrichers.length) for (const row of rows) enrich(row.LogAttributes, "logs", masking);
    ingestStats.accepted.logs += rows.length;
    // Before the issues: where it broke is what tells them apart.
    putBack(rows, origin.project, origin.page);
    noteIssues(rows, "log", { ...origin.project, page: origin.page });
    repairUnread(origin.project.id);
    for (const row of rows) fillWhy(row, masking);
    if (!origin.page) {
      fromSpans.lines(rows);
      keepSignedIn(answeredTo(rows));
    }
    pushLines(staying(origin.project.id, rows));
  } else {
    const { gauge, sum: sums, histogram: histograms } = normalizeMetrics(payload, origin);
    const [sum, histogram] = origin.page ? [sums.filter(isOfNow), histograms.filter(isOfNow)] : [sums, histograms];
    ingestStats.accepted.metrics += gauge.length + sum.length + histogram.length;
    push("metrics_gauge", staying(origin.project.id, gauge));
    if (learning) early.push({ project: origin.project.id, sum, histogram, bytes: (sum.length + histogram.length) * EACH });
    else pushTotals(origin.project.id, sum, histogram);
    return sums.length + histograms.length - sum.length - histogram.length;
  }
  return 0;
}
/**
 * How much there was since a page was opened says nothing: thousands are open, and none has a name. Each would be one more
 * series to remember, and whoever reads the key in the page could fill the memory that the counters of the servers need.
 */
const isOfNow = ({ AggregationTemporality, IsMonotonic = true }: { AggregationTemporality: number; IsMonotonic?: boolean }) => AggregationTemporality !== 2 || !IsMonotonic;
export const TOTALS_OF_A_PAGE = "A page cannot send how much it counted since it was opened. Send what is new each time: delta temporality.";
/** Services of a project whose counters are too low, for they send more series than Vigie remembers. */
export const servicesWithTooManyLabels = (dataKey: string) => sinceLast.tooMany(dataKey);

// ── Metrics that count since the start of their app ──────────────────────────────────────────────────────────────────

let sinceLast = new SinceLast();
/** Until the last sending of each series is read back, those that arrive wait: without it, nobody knows what is new in them. */
let learning = false;
let early: { project: string; sum: Counter[]; histogram: Histogram[]; bytes: number }[] = [];
/** What one takes in memory, more or less. */
const EACH = 1_000;
/** Worked out before what the project leaves out goes: one that is taken again later has a time before. */
function pushTotals(project: string, sum: Counter[], histogram: Histogram[]) {
  push("metrics_sum", staying(project, sum.map((row) => sinceLast.counter(row))));
  push("metrics_histogram", staying(project, histogram.map((row) => sinceLast.histogram(row))));
}
function pushEarly() {
  learning = false;
  for (const { project, sum, histogram } of early.splice(0)) pushTotals(project, sum, histogram);
}
/** Those that the store did not take before Vigie stopped are later than all it has. */
async function learnFromDisk() {
  for (const table of ["metrics_sum", "metrics_histogram"] as const)
    for (let batch = spools[table].next(); batch; batch = spools[table].next(batch.files.at(-1))) {
      for (const line of batch.lines) sinceLast.waiting(JSON.parse(line) as Counter | Histogram);
      // Somebody may ask for something meanwhile.
      await Bun.sleep(0);
    }
}
/** Vigie starts, or a test wants it to. `onDisk`: what waits there is ready to be read. */
export async function learnLastTotals(patience?: number, onDisk: Promise<unknown> = Promise.resolve()) {
  [sinceLast, learning] = [new SinceLast(), true];
  await Promise.all([onDisk.then(learnFromDisk).catch(noted), learnt(sinceLast, patience)]);
  try {
    pushEarly();
  } catch (error) {
    noted(error);
  }
}

const ofContent = /CANNOT_PARSE|CANNOT_READ_ALL_DATA|CANNOT_CONVERT|INCORRECT_DATA|TYPE_MISMATCH|ARGUMENT_OUT_OF_BOUND|VALUE_IS_OUT_OF_RANGE|DECIMAL_OVERFLOW|TOO_LARGE_STRING_SIZE|ILLEGAL_COLUMN|INVALID_JSON/;
const ONE_BY_ONE = 5;
/**
 * The store has none of it: it was never reached, or could not read what was sent. Anything else may hide that it has the
 * rows: its answer was cut or came too late, or the table took them and a count made from them failed after that.
 */
const NEVER_THERE = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|FailedToOpenSocket/;
/** Said before anything of it is written. */
const OF_MANY_DAYS = "Too many partitions for single INSERT block";
const hasNone = (why: string) => NEVER_THERE.test(why) || ((ofContent.test(why) || why.includes(OF_MANY_DAYS)) && !why.includes("while pushing to view"));
/** Tried again it would be refused again: a row that cannot be read, or lines of more days than the store takes at once. */
const forGood = (why = "") => ofContent.test(why) || why.includes(OF_MANY_DAYS);
/** `sent`: the store may have them. */
type Left = { lines: string[]; sent: boolean; why?: string };

/** The store takes a hundred days at once, and one app that sends its past would hold up what all the others say with it. */
const DAYS = 50;
const DAY_OF = /"(?:Timestamp|TimeUnix|Hour)":"(\d{4}-\d\d-\d\d)/;
function byDays(lines: readonly string[]): string[][] {
  const days = [...Map.groupBy(lines, (line) => DAY_OF.exec(line)?.[1] ?? "")].toSorted(([a], [b]) => (a < b ? -1 : 1));
  return Array.from({ length: Math.ceil(days.length / DAYS) }, (_, i) => days.slice(i * DAYS, (i + 1) * DAYS).flatMap(([, those]) => those));
}

/**
 * Sends rows, and returns those to send again later. One row the store cannot read must not hold back the others: it is
 * set aside, with what was wrong. Anything else, from a full disk to a store that is away, is no reason to give up rows.
 */
async function store(table: Table, lines: string[]): Promise<Left[]> {
  let rest = lines;
  let why = "";
  for (let found = 0; rest.length; ) {
    try {
      const skipped = await insertWhenFree(table, rest.join("\n"), found >= ONE_BY_ONE);
      // The store did not say which, nor what was wrong with each: most likely the same as with the one before.
      if (skipped) setAside(table, why, { rows: skipped });
      return [];
    } catch (error) {
      const { problem, raw } = error instanceof ClickHouseError ? error : { problem: "unreachable" as const, raw: String(error) };
      ingestStats.flushErrors++;
      ingestStats.lastError = withoutValues(raw).slice(0, 300);
      if (problem === "heavy" && rest.length > 100) {
        const half = Math.ceil(rest.length / 2);
        const first = await store(table, rest.slice(0, half));
        return first.length ? [...first, { lines: rest.slice(half), sent: false }] : store(table, rest.slice(half));
      }
      const parts = raw.includes(OF_MANY_DAYS) ? byDays(rest) : [];
      if (parts.length > 1) {
        for (const [i, part] of parts.entries()) {
          const left = await store(table, part);
          if (left.length) return [...left, ...parts.slice(i + 1).map((lines) => ({ lines, sent: false }))];
        }
        return [];
      }
      if (problem !== "refused" || !ofContent.test(raw) || found >= ONE_BY_ONE) return [{ lines: rest, sent: !hasNone(raw), why: raw }];
      const row = Number(/\(at row (\d+)\)/.exec(raw)?.[1] ?? (rest.length === 1 ? 1 : 0)) - 1;
      found++;
      why = raw;
      if (!rest[row]) {
        found = ONE_BY_ONE;
        continue;
      }
      setAside(table, raw, { row: rest[row].slice(0, 4_000) });
      rest = rest.filter((_, i) => i !== row);
    }
  }
  return [];
}

const refusedPath = join(config.dataDir, "refused.ndjson");
const MAX_REFUSED_BYTES = 5 * 1024 * 1024;
function setAside(table: Table, why: string, what: { row: string } | { rows: number }) {
  ingestStats.refused += "rows" in what ? what.rows : 1;
  try {
    if (existsSync(refusedPath) && statSync(refusedPath).size > MAX_REFUSED_BYTES) renameSync(refusedPath, `${refusedPath}.old`);
    appendFileSync(refusedPath, `${JSON.stringify({ at: new Date().toISOString(), table, why: why.slice(0, 300), ...what })}\n`, { mode: 0o600 });
  } catch (error) {
    console.error(`Could not write ${refusedPath}, which holds the rows ClickHouse cannot store: ${String(error)}`);
  }
}

export type Refused = { table: Table; /** The number ClickHouse gives to what was wrong. null: it did not say. */ code: number | null; n: number; last: number };
/** What the store refused in the last 30 days, without the rows: what was wrong with one can quote it, and not everyone who runs the server may read it. */
export async function refusedSoFar(now = Date.now()): Promise<Refused[]> {
  const found = new Map<string, Refused>();
  for (const path of [`${refusedPath}.old`, refusedPath]) {
    if (!existsSync(path)) continue;
    for (const line of (await Bun.file(path).text()).split("\n")) {
      const [, at = "", table, why = ""] = /^\{"at":"([^"]+)","table":"(\w+)","why":"(.{0,40})/.exec(line) ?? [];
      const last = Date.parse(at);
      if (!table || now - last > KEPT_REFUSED) continue;
      const code = Number(/^Code: (\d+)/.exec(why)?.[1] ?? 0) || null;
      const known = found.get(`${table} ${code}`);
      const n = Number(/,"rows":(\d+)\}$/.exec(line)?.[1] ?? 1);
      found.set(`${table} ${code}`, { table: table as Table, code, n: n + (known?.n ?? 0), last: Math.max(last, known?.last ?? 0) });
    }
  }
  return [...found.values()].toSorted((a, b) => b.last - a.last);
}

export type OnDisk = { table: Table; rows: number; bytes: number; most: number; since: number };
/** What waits on disk for the store, of each kind that has some. */
export const onDisk = (): OnDisk[] => TABLES.flatMap((table) => {
  const { rows, bytes, maxBytes: most, since } = spools[table];
  return since === null ? [] : [{ table, rows, bytes, most, since }];
});

/** They are events too, so they do not stay for ever. */
const KEPT_REFUSED = 30 * 86_400_000;
export function forgetRefused(now = Date.now()) {
  forgetAside(config.dataDir, KEPT_REFUSED, now);
  for (const path of [refusedPath, `${refusedPath}.old`]) {
    if (!existsSync(path)) continue;
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    const recent = lines.filter((line) => now - Date.parse(/^\{"at":"([^"]+)"/.exec(line)?.[1] ?? "") < KEPT_REFUSED);
    if (!recent.length) rmSync(path);
    else if (recent.length < lines.length) writeFileSync(path, `${recent.join("\n")}\n`, { mode: 0o600 });
  }
}

/** A busy store frees up within seconds: wait for it rather than write to disk. `skipping` leaves out the rows it cannot read, and says how many. */
const insertWhenFree = (table: Table, body: string, skipping: boolean) => whenFree(() => insert(table, body, { skipping }), 4);

/**
 * Stores what was read from the disk, and nothing else in the same sending. Sent again as it is, what the store has is known by
 * its token. One payload that is refused for good holds up no other: what was refused with it is sent again one payload at a time.
 */
export const storeApart: StoreApart = async (payloads) => {
  const refused: Refusal[] = [];
  for (const table of TABLES) {
    const all = payloads.flatMap(({ of, lines }) => (lines.get(table) ?? []).map((line) => ({ of, line })));
    for (let rest = all; rest.length; ) {
      const batch = rest.slice(0, batchOf(rest.map(({ line }) => line)));
      rest = rest.slice(batch.length);
      const left = await store(table, batch.map(({ line }) => line));
      if (!left.length) continue;
      const why = left.find((one) => forGood(one.why))?.why;
      if (why === undefined) return null;
      const missing = new Set(left.flatMap(({ lines }) => lines));
      const each = Map.groupBy(batch.filter(({ line }) => missing.has(line)), ({ of }) => of);
      for (const [of, own] of each) {
        const still = each.size > 1 ? await store(table, own.map(({ line }) => line)) : left;
        if (!still.length) continue;
        const itsOwn = still.find((one) => forGood(one.why))?.why;
        if (itsOwn === undefined) return null;
        refused.push({ of, table, rows: still.reduce((sum, { lines }) => sum + lines.length, 0), why: itsOwn });
      }
    }
  }
  if (payloads.length) await onTheDisk().catch(noted);
  return refused;
};
/** Said where all that the store refused is said. `path`: where it is kept. */
export function sayAside({ table, rows, why }: Refusal, path: string) {
  // What could not be read does not say what it is. Most of what apps send is lines.
  setAside((table as Table | undefined) ?? "logs", why, { rows });
  console.error(`What an app sent while Vigie started ${table ? "is refused by the store" : "cannot be read"}, and is kept in ${path}: ${withoutValues(why).slice(0, 300)}`);
}

/** One batch at a time for each table. What arrives meanwhile waits in the queue, where it counts against the limit. */
const flushing = new Map<Table, Promise<void>>();
function flush(table: Table): Promise<void> {
  const known = flushing.get(table);
  if (known) return known;
  if (!queues[table].lines.length) return Promise.resolve();
  const run = send(table).catch(noted).finally(() => flushing.delete(table));
  flushing.set(table, run);
  return run;
}

/** Nobody waits for this work, so its failures end here: one that went further would stop the server, with all that is in memory. */
function noted(error: unknown) {
  ingestStats.flushErrors++;
  ingestStats.lastError = String(error).slice(0, 300);
  console.error(`Could not store what arrived: ${String(error)}`);
}

async function send(table: Table) {
  const queue = queues[table];
  if (away.has(table) && !full.has(table)) {
    queue.bytes = 0;
    return toDisk(table, [{ lines: queue.lines.splice(0), sent: false }]);
  }
  while (queue.lines.length) {
    const lines = queue.lines.splice(0, batchOf(queue.lines));
    queue.sending = queue.lines.length ? lines.reduce((sum, line) => sum + line.length, 0) : queue.bytes;
    queue.bytes -= queue.sending;
    const start = performance.now();
    onTheirWay.set(table, lines);
    const left = await store(table, lines);
    // The server is stopping and did not wait: these rows are on disk already.
    if (onTheirWay.get(table) !== lines) return;
    onTheirWay.delete(table);
    queue.sending = 0;
    if (left.length) {
      away.add(table);
      // What waits behind goes too, or a store that hangs for 30 seconds each time fills the memory while the disk has room.
      queue.bytes = 0;
      return toDisk(table, [...left, { lines: queue.lines.splice(0), sent: false }]);
    }
    full.delete(table);
    away.delete(table);
    ingestStats.lastFlushMs = Math.round(performance.now() - start);
  }
}
const onTheirWay = new Map<Table, string[]>();

const countSpooled = () => void (ingestStats.spooled = TABLES.reduce((sum, table) => sum + spools[table].rows, 0));
/** What finds no place on disk goes back to memory, and senders are told to wait. */
function toDisk(table: Table, left: Left[]) {
  const rest = left.flatMap(({ lines, sent }) => {
    const over = spools[table].keep(lines, sent);
    return over ? lines.slice(-over) : [];
  });
  countSpooled();
  if (!rest.length) return void full.delete(table);
  if (closing) return void (ingestStats.dropped += rest.length);
  full.add(table);
  queues[table].lines = [...rest, ...queues[table].lines];
  queues[table].bytes += rest.reduce((sum, line) => sum + line.length, 0);
}

/** Each table on its own, each file on its own: what one cannot do holds up no other. */
let replaying: Promise<unknown> | undefined;
const replaySpool = () => (replaying ??= Promise.all(TABLES.map((table) => replay(table).catch(noted))).finally(() => (replaying = undefined)));
async function replay(table: Table) {
  const spool = spools[table];
  let failed = 0;
  let after = stoppedAt[table];
  stoppedAt[table] = undefined;
  for (let batch = spool.next(after); batch && !closing; batch = spool.next(after)) {
    catchingUp.set(table, batch);
    const left = await store(table, batch.lines);
    const none = left.reduce((sum, { lines }) => sum + lines.length, 0) === batch.lines.length;
    if (!none) await onTheDisk().catch(noted);
    // The server is stopping and did not wait: these are on disk as they were sent.
    if (catchingUp.get(table) !== batch) return;
    catchingUp.delete(table);
    // What it may have is kept as it was sent: one file, known as such.
    if (!none || left.some(({ sent }) => sent && !batch.files[0]!.sent)) spool.done(batch.files, left);
    else after = batch.files.at(-1);
    // The next round goes on from here, so that files the store refuses are never in front of the others for good.
    if (none && ++failed === 3) return void (stoppedAt[table] = after);
    if (!none) {
      full.delete(table);
      away.delete(table);
    }
    countSpooled();
  }
  // Nothing is left to say whether it is back: the next to come does.
  if (!spool.rows) away.delete(table);
}
const stoppedAt = each<SpoolFile | undefined>(() => undefined);
/** What is on its way from the disk to the store, until the store says that it has it on its own. */
const catchingUp = new Map<Table, NonNullable<ReturnType<Spool["next"]>>>();

function writeCounts() {
  try {
    writeLeftOut();
  } catch (error) {
    noted(error);
  }
}

let timers: ReturnType<typeof setInterval>[] = [];

export function startPipeline() {
  countSpooled();
  const adopted = Promise.all(TABLES.map((table) => spools[table].adopt(config.dataDir))).then(countSpooled).catch(noted);
  void learnWhoSendsLines();
  void learnVersions().catch(noted);
  // It reads what waits on disk before any of it goes to the store: a file that is stored is deleted.
  void learnLastTotals(undefined, adopted);
  void adopted.then(replaySpool);
  void lookAtStoreDisk();
  timers = [setInterval(() => sinceLast.forget(), 3_600_000), setInterval(makeLinesNow, 1_000), setInterval(() => void flushAll(), config.ingest.flushMs), setInterval(() => void replaySpool(), config.ingest.replayMs), setInterval(writeCounts, 10_000), setInterval(() => keepVisits(), 10_000), setInterval(() => void lookAtStoreDisk(), 60_000)];
}

/** Takes nothing more, sends what it holds, and writes to disk what the store did not take in time. Docker waits 10 seconds. */
export async function stopPipeline(patience = 7_000) {
  closing = true;
  timers.forEach(clearInterval);
  makeLinesNow(true);
  if (learning) pushEarly();
  writeCounts();
  keepVisits();
  // What the store has just taken leaves the disk before the end: the next start would send it again with what came since, as another batch.
  await Promise.race([Promise.all([flushAll(), replaying]), Bun.sleep(patience)]);
  for (const table of TABLES) {
    // The store may have these too. Kept in one file, as they were sent, they go again alone, and it knows them.
    const batch = catchingUp.get(table);
    catchingUp.delete(table);
    try {
      if (batch) spools[table].done(batch.files, [{ lines: batch.lines, sent: true }]);
    } catch (error) {
      // A disk that is full: they stay in the files they came from.
      noted(error);
    }
    // The store may have taken these without saying so.
    const left = [{ lines: onTheirWay.get(table) ?? [], sent: true }, { lines: queues[table].lines.splice(0), sent: false }];
    onTheirWay.delete(table);
    toDisk(table, left);
  }
}

export function flushAll() {
  return Promise.all(TABLES.map(flush));
}

export function pipelineHealth() {
  return { ...ingestStats, queuedBytes: inMemory() };
}
