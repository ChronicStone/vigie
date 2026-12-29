import { cacheCallOf, doesOf } from "../lib/said-calls.ts";
import { failed, kindOf, type StepKind, type StepSpan } from "./trace-steps.ts";

/** Turns the spans of one call into what it waited for: a lane for each thing, however often it was asked, and one for the code between. */
export type LaneSpan = Pick<StepSpan, "id" | "parent" | "name" | "kind" | "service" | "start" | "duration" | "status" | "attrs" | "statement" | "peer" | "httpStatus">;
/** One call, or those that ran together or too close to be told apart: `times` of them. They have a name when all of them did the same. */
export type LaneBar = { step: string; at: number; /** How long the bar is. */ took: number; /** How long they took on the clock: less, when they have pauses too short to be seen. */ spent: number; name: string; times: number; bad: boolean; /** The longest call of them all. */ longest: boolean };
/** `took` is time on the clock: what ran together counts once. */
export type TimeLane = { id: string; kind: StepKind; name: string; times: number; took: number; bad: boolean; bars: LaneBar[] };
export type TimeLanes = { /** In ms: until it answered. */ lasted: number; lanes: TimeLane[]; /** Other things it waited for, a shorter time. */ more: number };
/** What an engine and a host are called. */
export type LaneNames = { engine: (system: string) => string; host: (peer: string) => string };

const MOST = 5;
/** A gap under this part of the whole is thinner than a pixel. */
const GAP = 1 / 600;
/** The same for the code between many short calls: its pieces that stand closer than that are a comb nobody reads, so they are one. */
const COMB = 1 / 125;
/** A bar under this part of it says nothing by itself: its neighbour may take it. */
const THIN = 1 / 100;

/**
 * The spans of the one call that `span` is part of. A page that opens calls the app twenty times in one trace, on a clock
 * of its own: what a route waited for is under its own call only. A span that is not there leaves them all.
 */
export function callOf<T extends Pick<LaneSpan, "id" | "parent" | "kind">>(spans: readonly T[], span: string): readonly T[] {
  const byId = new Map(spans.map((one) => [one.id, one]));
  const seen = new Set<T>();
  let entry = byId.get(span);
  if (!entry) return spans;
  while (entry.kind !== "Server" && entry.kind !== "Consumer" && !seen.has(entry)) {
    seen.add(entry);
    const by = byId.get(entry.parent);
    if (!by) break;
    entry = by;
  }
  const inside = Map.groupBy(spans, ({ parent }) => parent);
  const its = new Set([entry]);
  for (const one of its) for (const below of inside.get(one.id) ?? []) its.add(below);
  return spans.filter((one) => its.has(one));
}

type Called = { step: string; at: number; took: number; name: string; bad: boolean };
const pathOf = (url: string) => { try { return new URL(url).pathname.replace(/\/$/, ""); } catch { return ""; } };
function calledOf(span: LaneSpan, kind: StepKind) {
  if (kind === "database" && span.statement) { const { verb, table } = doesOf(span.statement); return table || verb; }
  if (kind === "cache") return cacheCallOf(span.attrs["redis.command"] || span.statement || span.name);
  if (kind === "provider") return span.attrs["provider.operation"] || pathOf(span.attrs["url.full"] ?? "") || span.name;
  return span.name;
}
function laneName(span: LaneSpan, kind: StepKind, { engine, host }: LaneNames) {
  if (kind === "database" || kind === "cache") return engine(span.attrs["db.system"] ?? "") || (kind === "cache" ? "Cache" : "Database");
  if (kind === "queue") return "Queue";
  return host(span.peer) || span.name;
}

export function lanesOf(spans: readonly LaneSpan[], names: LaneNames): TimeLanes | null {
  const here = new Set(spans.map(({ id }) => id));
  const sorted = spans.toSorted((a, b) => a.start - b.start);
  const root = sorted.find(({ parent }) => !here.has(parent));
  if (!root) return null;
  const lasted = root.duration;
  const lanes = new Map<string, { kind: StepKind; name: string; calls: Called[] }>();
  for (const span of sorted) {
    if (span === root) continue;
    const found = kindOf(span);
    const kind = found === "code" && span.kind === "Producer" ? "queue" : found;
    // What a job it started did after the answer was never waited for.
    const at = Math.max(0, span.start - root.start);
    // On a machine whose clock is behind, it was over before the call began: nobody knows where it stands.
    const isOver = span.start + span.duration < root.start;
    if (kind === "code" || at >= lasted || isOver) continue;
    const name = laneName(span, kind, names);
    const id = `${kind} ${name}`;
    let lane = lanes.get(id);
    if (!lane) lanes.set(id, (lane = { kind, name, calls: [] }));
    lane.calls.push({ step: span.id, at, took: Math.min(span.start - root.start + span.duration, lasted) - at, name: calledOf(span, kind), bad: failed(span) });
  }
  const all = [...lanes.values()].flatMap(({ calls }) => calls);
  const longest = all.reduce<Called | undefined>((most, one) => (!most || one.took > most.took ? one : most), undefined);
  const told = [...lanes].map(([id, { kind, name, calls }]): TimeLane => ({ id, kind, name, times: calls.length, took: clockOf(calls), bad: calls.some(({ bad }) => bad), bars: barsOf(calls, lasted, longest) }));
  const own = betweenOf(all, lasted).map(([at, took]): Called => ({ step: root.id, at, took, name: "", bad: false }));
  if (own.length) told.push({ id: "code", kind: "code", name: root.service, times: 0, took: own.reduce((sum, { took }) => sum + took, 0), bad: false, bars: togetherOf(own, lasted) });
  told.sort((a, b) => b.took - a.took);
  // What failed is never among those that are left out.
  const kept = told.length > MOST ? told.toSorted((a, b) => Number(b.bad) - Number(a.bad)).slice(0, MOST - 1).sort((a, b) => b.took - a.took) : told;
  return { lasted, lanes: kept, more: told.length - kept.length };
}

/** From when to when something ran, what ran together once. `calls` begin one after the other. */
function* unions(calls: readonly Pick<Called, "at" | "took">[]) {
  let [from, to] = [0, -1];
  for (const { at, took } of calls) {
    if (to < 0) [from, to] = [at, at + took];
    else if (at <= to) to = Math.max(to, at + took);
    else { yield [from, to] as const; [from, to] = [at, at + took]; }
  }
  if (to >= 0) yield [from, to] as const;
}
const clockOf = (calls: readonly Called[]) => { let sum = 0; for (const [from, to] of unions(calls)) sum += to - from; return sum; };
/** The time where no call ran: the code at work. */
function betweenOf(calls: readonly Called[], lasted: number) {
  const gaps: (readonly [at: number, took: number])[] = [];
  let at = 0;
  for (const [from, to] of unions(calls.toSorted((a, b) => a.at - b.at))) {
    if (from - at > 0.05) gaps.push([at, from - at]);
    at = to;
  }
  if (lasted - at > 0.05) gaps.push([at, lasted - at]);
  return gaps;
}

/** The pieces of the code, those that nearly touch as one: how much of it was the code says how pale it is. */
function togetherOf(own: readonly Called[], lasted: number) {
  const bars: LaneBar[] = [];
  for (const { step, at, took } of own) {
    const last = bars.at(-1);
    if (last && at - last.at - last.took < lasted * COMB) { last.spent += took; last.took = at + took - last.at; last.times++; } else bars.push({ step, at, took, spent: took, name: "", times: 1, bad: false, longest: false });
  }
  return bars;
}

/** At most one bar for each place that can be seen, so that five thousand calls are never five thousand drawings. */
function barsOf(calls: readonly Called[], lasted: number, longest?: Called) {
  const bars: LaneBar[] = [];
  for (const { step, at, took, name, bad } of calls) {
    const last = bars.at(-1);
    const gap = last ? at - last.at - last.took : 1;
    const isThin = took < lasted * THIN;
    // One that failed among good ones keeps its place, unless it is too thin to be seen.
    const isAlike = last?.bad === bad || (last?.took ?? 0) < lasted * GAP;
    if (last && (gap < 0 || (gap < lasted * GAP && isThin && isAlike && (last.times > 1 || last.took < lasted * THIN)))) {
      last.spent += Math.max(0, at + took - Math.max(at, last.at + last.took));
      last.took = Math.max(last.took, at + took - last.at);
      last.times++;
      if (last.name !== name) last.name = "";
      last.bad ||= bad;
    } else bars.push({ step, at, took, spent: took, name, times: 1, bad, longest: false });
  }
  const found = longest && bars.findLast((bar) => bar.at <= longest.at);
  // Among many that touch it is one of them, and they are not white for it.
  if (found && calls.includes(longest!) && longest!.took >= found.took / 2) found.longest = true;
  return bars;
}
